/**
 * OCR and Multimodal AI vision engine for payment receipts and bank transfers
 * Optimized with Venezuelan Banking Rules & Pattern Cross-Validation
 * Proveedores: OpenAI, Gemini, OCR.space, Tesseract.js (local)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { matchBankByVisualSignature as matchVisualPattern } from '@/shared/lib/visual-signature.js';
import { OCR_ADMIN_CONFIG_MESSAGE, OCR_ADMIN_KEY_MESSAGE } from '@/shared/lib/ocr-messages.js';

export { matchBankByVisualSignature } from '@/shared/lib/visual-signature.js';

const nodeRequire = createRequire(import.meta.url);

let _tesseractModule = null;
async function getTesseract() {
  if (_tesseractModule) return _tesseractModule;
  patchTesseractWorkerErrors();
  const mod = await import('tesseract.js');
  _tesseractModule = mod.default || mod;
  return _tesseractModule;
}

/**
 * tesseract.js asigna `worker.onerror = fn`, pero el Worker de Node es un
 * EventEmitter y no invoca esa propiedad. Si el worker muere al cargar una dependencia
 * (por ejemplo bmp-js en Vercel), createWorker() nunca rechaza y la petición
 * termina en timeout. Registramos `error`/`exit` y reenviamos el error al
 * handler que tesseract.js sí intenta usar.
 */
let _workerErrorPatched = false;
function patchTesseractWorkerErrors() {
  if (_workerErrorPatched) return;
  try {
    const workerThreads = nodeRequire('worker_threads');
    const NativeWorker = workerThreads.Worker;
    if (!NativeWorker || NativeWorker.__credifluxErrorPatched) return;

    class CrediFluxWorker extends NativeWorker {
      constructor(...args) {
        super(...args);
        const record = (err, source) => {
          const message = String(err?.message || err || 'worker error');
          globalThis.__credifluxOcrWorkerError = {
            message,
            stack: err?.stack || null,
            source,
            at: Date.now()
          };
          try {
            if (typeof this.onerror === 'function') {
              this.onerror({ message, error: err, type: source });
            }
          } catch {
            // El handler de tesseract.js puede no estar asignado todavía.
          }
        };
        this.on('error', (err) => record(err, 'error'));
        this.on('exit', (code) => {
          if (code === 0) return;
          const last = globalThis.__credifluxOcrWorkerError;
          if (!last || Date.now() - last.at > 2000) {
            record(new Error(`worker terminó con código ${code}`), 'exit');
          }
        });
      }
    }

    CrediFluxWorker.__credifluxErrorPatched = true;
    workerThreads.Worker = CrediFluxWorker;
    _workerErrorPatched = true;
  } catch {
    // Si no se puede parchear, se mantiene el comportamiento original.
  }
}

function readWorkerLogTail(maxChars = 4000) {
  try {
    const logPath = process.env.OCR_WORKER_LOG_PATH || path.join('/tmp', 'crediflux-ocr-worker.log');
    if (!fs.existsSync(/*turbopackIgnore: true*/ logPath)) return null;
    return fs.readFileSync(/*turbopackIgnore: true*/ logPath, 'utf8').slice(-maxChars);
  } catch {
    return null;
  }
}

const DEFAULT_TESSERACT_TIMEOUT_MS = 45000;

function isRemotePath(value) {
  return /^https?:\/\//i.test(String(value || ''));
}

function resolveFromModule(relativePath) {
  try {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), relativePath);
  } catch {
    return null;
  }
}

function firstExisting(candidates, predicate = (candidate) => fs.existsSync(candidate)) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (predicate(candidate)) return candidate;
    } catch {
      // Ignorar rutas inaccesibles y probar la siguiente.
    }
  }
  return null;
}

/**
 * Localiza un directorio con los traineddata empaquetados en el proyecto.
 * `public/tessdata` es la ubicación canónica: se sirve como /tessdata/* y
 * outputFileTracingIncludes la copia dentro de la función serverless de Vercel.
 */
function resolveLocalTrainedDataPath(preferredDir) {
  const moduleDir = resolveFromModule('.');
  const candidates = [
    preferredDir,
    process.env.TESSERACT_LANG_PATH,
    path.join(process.cwd(), 'public', 'tessdata'),
    path.join(process.cwd(), 'tessdata'),
    process.cwd(),
    path.join(process.cwd(), 'app', 'lib', 'traineddata'),
    moduleDir && path.join(moduleDir, 'tessdata'),
  ].filter((dir) => dir && !isRemotePath(dir));

  return firstExisting(candidates, (dir) => (
    fs.existsSync(path.join(dir, 'eng.traineddata')) ||
    fs.existsSync(path.join(dir, 'spa.traineddata'))
  ));
}

/**
 * El worker propio sustituye el core con variantes .wasm.js (WASM embebido),
 * evitando los sidecars .wasm que Vercel puede omitir al tracear la función.
 */
function resolveTesseractWorkerPath() {
  return firstExisting([
    process.env.TESSERACT_WORKER_PATH,
    resolveFromModule('ocr/tesseract-worker.cjs'),
    path.join(process.cwd(), 'lib', 'ocr', 'tesseract-worker.cjs'),
  ]);
}

function resolveTesseractCorePath() {
  return firstExisting([
    process.env.TESSERACT_CORE_PATH,
    path.join(process.cwd(), 'node_modules', 'tesseract.js-core'),
    resolveFromModule('../node_modules/tesseract.js-core'),
  ], (dir) => fs.existsSync(path.join(dir, 'tesseract-core-simd-lstm.wasm.js')));
}

/**
 * Ejecuta OCR local con Tesseract.js (server-safe para Next.js con serverExternalPackages)
 * y devuelve resultado detallado.
 *
 * Producción (Vercel): usa los .traineddata locales (evita depender de CDNs externos),
 * desactiva la caché de escritura (FS de solo lectura) y aplica un timeout con
 * terminación garantizada del worker para no dejar peticiones colgadas.
 */
export async function runTesseractRecognition(imageBuffer, langs = 'spa+eng', options = {}) {
  const Tesseract = await getTesseract();
  const startedAt = Date.now();
  if (globalThis.__credifluxOcrWorkerError) delete globalThis.__credifluxOcrWorkerError;
  const timeoutMs = Number(
    options.timeoutMs || process.env.OCR_TESSERACT_TIMEOUT_MS || DEFAULT_TESSERACT_TIMEOUT_MS
  );

  const diagnostics = {
    phase: 'init',
    cwd: process.cwd(),
    langs,
    requestedLangPath: null,
    langPath: null,
    langSource: null,
    gzip: null,
    corePath: null,
    coreStrategy: 'embedded-wasm-js',
    workerPath: null,
    workerExists: null,
    workerError: null,
    workerLogTail: null,
    localLangPath: null,
    progress: []
  };

  const captureWorkerDiagnostics = () => {
    const lastError = globalThis.__credifluxOcrWorkerError;
    if (lastError && Date.now() - lastError.at < 5 * 60 * 1000) {
      diagnostics.workerError = lastError;
    }
    diagnostics.workerLogTail = readWorkerLogTail();
  };

  const baseLogger = options.logger || (() => { });
  const workerOptions = {
    cacheMethod: 'none',
    ...(options.workerOptions || {})
  };

  if (!workerOptions.corePath) {
    workerOptions.corePath = resolveTesseractCorePath() || undefined;
  }
  diagnostics.corePath = workerOptions.corePath || '(default de tesseract.js-core)';

  // Worker propio: fuerza las variantes .wasm.js autocontenidas de tesseract.js-core
  // para no depender de sidecars .wasm en el filesystem serverless.
  const customWorkerPath = resolveTesseractWorkerPath();
  if (!workerOptions.workerPath && customWorkerPath) {
    workerOptions.workerPath = customWorkerPath;
  }
  diagnostics.workerPath = workerOptions.workerPath || '(default de tesseract.js)';
  diagnostics.workerExists = workerOptions.workerPath === '(default de tesseract.js)'
    ? null
    : fs.existsSync(workerOptions.workerPath);

  workerOptions.logger = (event) => {
    try {
      const status = String(event?.status || 'progress');
      const pct = Number.isFinite(Number(event?.progress)) ? Math.round(Number(event.progress) * 100) : null;
      diagnostics.progress.push(pct === null ? status : `${status} ${pct}%`);
      if (diagnostics.progress.length > 20) diagnostics.progress.shift();
    } catch { }
    try { baseLogger(event); } catch { }
  };

  const requestedLangPath = workerOptions.langPath || options.langPath || process.env.TESSERACT_LANG_PATH || null;
  diagnostics.requestedLangPath = requestedLangPath;

  if (options.gzip !== undefined && workerOptions.gzip === undefined) {
    workerOptions.gzip = options.gzip;
  }

  const requestedIsRemote = isRemotePath(requestedLangPath);
  const localLangPath = requestedIsRemote ? null : resolveLocalTrainedDataPath(requestedLangPath);
  diagnostics.localLangPath = localLangPath;

  if (localLangPath) {
    workerOptions.langPath = localLangPath;
    // Los modelos empaquetados en public/tessdata no están comprimidos.
    workerOptions.gzip = false;
    diagnostics.langSource = requestedLangPath && !requestedIsRemote ? 'configured-local' : 'bundled';
  } else if (requestedIsRemote) {
    workerOptions.langPath = requestedLangPath;
    if (workerOptions.gzip === undefined) workerOptions.gzip = true;
    diagnostics.langSource = 'remote';
  } else if (!options.disableDefaultLangPath) {
    workerOptions.langPath = 'https://tessdata.projectnaptha.com/4.0.0';
    if (workerOptions.gzip === undefined) workerOptions.gzip = true;
    diagnostics.langSource = 'default-cdn';
  }

  diagnostics.langPath = workerOptions.langPath || null;
  diagnostics.gzip = Boolean(workerOptions.gzip);

  const buildError = (message) => {
    const error = new Error(message);
    error.diagnostics = diagnostics;
    return error;
  };

  let worker = null;
  let timedOut = false;
  let timer = null;

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      captureWorkerDiagnostics();
      const workerDetail = diagnostics.workerError ? ` (worker: ${diagnostics.workerError.message})` : '';
      reject(buildError(`Tesseract.js no respondió en ${Math.round(timeoutMs / 1000)} s${workerDetail}`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  diagnostics.phase = 'createWorker';
  const createWorkerPromise = Tesseract.createWorker(langs, 1, workerOptions).then((createdWorker) => {
    worker = createdWorker;
    diagnostics.phase = 'workerReady';
    if (timedOut) {
      // Si el timeout ganó la carrera, liberar el worker en cuanto exista.
      createdWorker.terminate().catch(() => { });
    }
    return createdWorker;
  }).catch((err) => {
    diagnostics.phase = 'createWorkerFailed';
    diagnostics.lastError = String(err?.message || err || 'error desconocido');
    throw err;
  });

  const run = (async () => {
    const activeWorker = await createWorkerPromise;
    if (timedOut) throw buildError('Tesseract.js cancelado por timeout antes de reconocer');
    diagnostics.phase = 'recognize';
    const { data } = await activeWorker.recognize(
      imageBuffer,
      options.recognizeOptions || undefined,
      options.output || undefined
    );
    diagnostics.phase = 'done';
    const rawText = String(data?.text || '');
    return {
      success: true,
      rawText,
      confidence: Number(data?.confidence),
      data,
      responseTimeMs: Date.now() - startedAt,
      engine: 'Tesseract.js',
      langs,
      diagnostics
    };
  })();

  try {
    return await Promise.race([run, timeoutPromise]);
  } catch (err) {
    captureWorkerDiagnostics();
    const lastProgress = diagnostics.progress.slice(-3).join(' → ') || 'sin eventos de progreso';
    const workerDetail = diagnostics.workerError ? ` Worker: ${diagnostics.workerError.message}.` : '';
    if (timedOut) {
      throw buildError(
        `Tesseract.js excedió el tiempo límite de ${Math.round(timeoutMs / 1000)} s ` +
        `(fase: ${diagnostics.phase}; último estado: ${lastProgress}).${workerDetail} ` +
        `Verifica worker=${diagnostics.workerPath}, core=${diagnostics.corePath}, ` +
        `langPath=${diagnostics.langPath} (origen: ${diagnostics.langSource}) en el bundle del API route.`
      );
    }
    if (typeof err === 'string') {
      throw buildError(`${err}${workerDetail ? ` (${workerDetail.trim()})` : ''}`);
    }
    if (err && typeof err === 'object') {
      err.message = `${err.message || 'error de Tesseract'}${workerDetail ? ` (${workerDetail.trim()})` : ''}`;
      if (!err.diagnostics) err.diagnostics = diagnostics;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (worker) {
      try {
        await Promise.race([
          worker.terminate(),
          new Promise((resolve) => setTimeout(resolve, 3000))
        ]);
      } catch {
        // La terminación es best-effort.
      }
    }
  }
}

import { INTERNAL_OCR_CONFIG, getInternalOcrConfig } from '@/server/settings/settings-shared';

export { INTERNAL_OCR_CONFIG, getInternalOcrConfig };


/**
 * Parsea y normaliza números con formato venezolano (1.450,50 o 500,00)
 */
export function parseVenezuelanNumber(strNum) {
  if (typeof strNum === 'number' && Number.isFinite(strNum)) {
    // Misma validación que la ruta de string: los montos deben ser positivos
    // y estar en rango, de lo contrario se normalizan a 0.
    if (strNum <= 0 || strNum > 999999999.99) return 0;
    return Number(strNum.toFixed(2));
  }
  if (!strNum) return 0;

  let clean = String(strNum).trim();
  clean = clean.replace(/[^\d.,]/g, '').trim();
  if (!clean) return 0;

  const hasDot = clean.includes('.');
  const hasComma = clean.includes(',');

  if (hasDot && hasComma) {
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      clean = clean.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = clean.split(',');
    const isDecimal = parts.length === 2 && parts[1].length <= 2;
    const isThousands = parts.length > 1 && parts.every((p, i) => i === 0 ? p.length <= 3 : p.length === 3);
    if (isDecimal) {
      clean = clean.replace(/,/g, '.');
    } else if (isThousands) {
      clean = clean.replace(/,/g, '');
    } else {
      return 0;
    }
  } else if (hasDot) {
    const parts = clean.split('.');
    const isThousandsVE = parts.length > 1 && parts.every((p, i) => i === 0 ? p.length <= 3 : p.length === 3);
    const isDecimal = parts.length === 2 && parts[1].length <= 2 && !isThousandsVE;
    if (isThousandsVE && !isDecimal) {
      clean = clean.replace(/\./g, '');
    } else if (isDecimal) {
      // ok
    } else {
      return 0;
    }
  }

  const result = parseFloat(clean);
  if (isNaN(result) || !Number.isFinite(result)) return 0;
  if (result <= 0 || result > 999999999.99) return 0;
  return Number(result.toFixed(2));
}

/**
 * Extractor secundario con Regex para filtrar comisiones, teléfonos y cédulas
 */
export function extractVenezuelanAmount(rawText) {
  if (typeof rawText === 'number' && Number.isFinite(rawText)) {
    if (rawText > 0 && rawText <= 999999999.99) return Number(rawText.toFixed(2));
    return 0;
  }
  if (!rawText) return 0;

  let text = String(rawText);
  text = text.replace(/(?:0414|0424|0412|0416|0426)[-\s]?\d{3}[-\s]?\d{4}/g, ' [TEL] ');
  text = text.replace(/[VvJjEeGg][-\s]?\d{1,2}(?:\.\d{3}){2}/g, ' [CEDULA] ');
  text = text.replace(/\b(?:ref(?:erencia)?|nro|n[uú]m(?:ero)?|operaci[oó]n|identificaci[oó]n|c[eé]dula|rif)\.?\s*(?:n[uú]mero)?\s*[:=]?\s*[\d*][\d*.\-]{3,}/gi, ' [REF] ');
  text = text
    .split(/\n|;|\|| {2,}/)
    .filter(line => !/(comisi[oó]n|igtf|iva|tasa|d[oó]lar|usd|bs\.?\s*\/|convivencia)/i.test(line))
    .join('\n');

  // Acepta 1 o 2 decimales (algunos comprobantes imprimen "Bs 7,446.4") y exige
  // que el número no continúe con otro dígito para no truncar/deformar cifras.
  const numberShape = '(?:(?:[0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]+)(?:[.,][0-9]{1,2})?|[0-9]{1,3}(?:[.,][0-9]{3})*[.,][0-9]{1,2})(?![0-9])';

  const amountPattern = new RegExp(
    `(?:monto|importe|total|debitado|por\\s*bs\\.?|bs\\.?\\s*por)\\s*(?:\\(\\s*bs\\.?\\s*\\))?(?:\\s*(?:de|operaci[oó]n))?\\s*[:=]?\\s*(${numberShape})`,
    'i'
  );
  const match = text.match(amountPattern);
  if (match && match[1]) {
    const parsed = parseVenezuelanNumber(match[1]);
    if (parsed > 0) return parsed;
  }

  const bsPattern = new RegExp(`(?:bs\\.?\\s*\\)?|ves)\\s*[:=]?\\s*(${numberShape})`, 'i');
  const bsMatch = text.match(bsPattern);
  if (bsMatch && bsMatch[1]) {
    const parsed = parseVenezuelanNumber(bsMatch[1]);
    if (parsed > 0) return parsed;
  }

  const postBsPattern = new RegExp(`(${numberShape})\\s*(?:bs\\.?|ves)\\b`, 'i');
  const postBsMatch = text.match(postBsPattern);
  if (postBsMatch && postBsMatch[1]) {
    const parsed = parseVenezuelanNumber(postBsMatch[1]);
    if (parsed > 0) return parsed;
  }

  const fallbackPattern = new RegExp(`\\b(${numberShape})\\b`, 'g');
  const candidates = [];
  let m;
  while ((m = fallbackPattern.exec(text)) !== null) {
    const parsed = parseVenezuelanNumber(m[1]);
    if (parsed > 0) candidates.push(parsed);
  }
  if (candidates.length === 1) return candidates[0];

  return 0;
}

/**
 * Extrae el alias/apodo de la contraparte en capturas de Binance.
 * Binance alterna entre "Alias del comprador/vendedor" y
 * "Apodo del comprador/vendedor" según idioma/versión de la app.
 */
export function extractBinanceCounterparty(rawText) {
  const text = String(rawText || '');
  if (!text) return '';
  const match = text.match(
    /(?:(?:alias|apodo)\s+del\s+(?:comprador|vendedor)|counterparty(?:'s)?\s+(?:nickname|name)|(?:buyer|seller)\s+(?:nickname|alias))[ \t]*[:\-]?[ \t]*(?:\r?\n[ \t]*)?([^\n\r]+)/i
  );
  if (!match) return '';
  const value = String(match[1] || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[|].*$/, '')
    .trim();
  // Evitar capturar líneas de UI que a veces siguen pegadas.
  if (!value || /^(necesito ayuda|dejar comentario|seguir|help|chat)$/i.test(value)) return '';
  return value.slice(0, 60);
}

/**
 * Extrae la cantidad de USDT de una captura de Binance. El monto correcto es el
 * número grande de la parte superior del comprobante (con signo + o -): en las
 * compras coincide con "Cantidad a recibir" y en las ventas con el bruto de la
 * orden. La comisión se descarta y, si el número superior no fue legible, se
 * usa la primera cantidad con USDT que aparezca en el texto.
 */
export function extractUsdtAmount(rawText) {
  if (typeof rawText === 'number' && Number.isFinite(rawText)) {
    return rawText > 0 && rawText <= 999999999.99 ? Number(rawText.toFixed(2)) : 0;
  }
  let text = String(rawText || '');
  if (!text) return 0;

  // La comisión también viene en USDT (a veces con signo): se elimina para no
  // tomarla por el monto.
  text = text.replace(/(?:comisi[oó]n|fee)\s*[:\-]?\s*[+-]?[\d.,]+\s*(?:USDT|USD₮)/gi, ' ');

  // El importe principal es el primero que aparece en USDT (parte superior):
  // "+27.20 USDT", "-30.22 USDT" o, si el OCR no leyó el número grande,
  // "Cantidad total 201.43 USDT". NO se usa "Cantidad liberada" ni la comisión.
  const matches = text.matchAll(/[+-]?\s*([\d.,]+)\s*(?:USDT|USD₮)/gi);
  for (const match of matches) {
    const value = parseVenezuelanNumber(match[1]);
    if (value > 0) return value;
  }

  return 0;
}

/** Los patrones inactivos nunca deben influir en el reconocimiento. */
function getActiveRecognitionPatterns(patterns) {
  return (Array.isArray(patterns) ? patterns : []).filter((pat) => pat && pat.isActive !== false);
}

/**
 * Códigos bancarios venezolanos (SUDEBAN). Muchos comprobantes —sobre todo los
 * de BDV— no imprimen el nombre del banco: solo el código de la cuenta
 * (`Origen: 0102****0981`). Sin este mapa el patrón no tiene texto con qué
 * compararse y el registro queda como "Desconocido".
 */
export const VENEZUELAN_BANK_CODES = {
  '0102': 'Banco de Venezuela',
  '0104': 'Banco Venezolano de Crédito',
  '0105': 'Mercantil',
  '0108': 'BBVA Provincial',
  '0114': 'Bancaribe',
  '0115': 'Banco Exterior',
  '0128': 'Banco Caroní',
  '0134': 'Banesco',
  '0137': 'Banco Sofitasa',
  '0138': 'Banco Plaza',
  '0146': 'Banco de la Gente Emprendedora',
  '0151': 'Banco Fondo Común',
  '0156': '100% Banco',
  '0157': 'DelSur',
  '0163': 'Banco del Tesoro',
  '0166': 'Banco Agrícola de Venezuela',
  '0168': 'Bancrecer',
  '0169': 'Mi Banco',
  '0171': 'Banco Activo',
  '0172': 'Bancamiga',
  '0174': 'Banplus',
  '0175': 'Banco Bicentenario',
  '0177': 'Banfanb',
  '0191': 'Banco Nacional de Crédito',
  '0601': 'Instituto Municipal de Crédito Popular',
};

/**
 * Detecta el banco emisor por el código SUDEBAN impreso en el comprobante.
 * Da prioridad al campo "Origen" para no confundirlo con el banco destino.
 */
export function detectBankByVenezuelanCode(rawText) {
  const text = String(rawText || '');
  if (!text) return '';

  const originMatch = text.match(
    /(?:cuenta\s*(?:de\s*)?origen|banco\s*(?:de\s*)?origen|origen)\s*[:=\-]?\s*(0[1-9]\d{2})\b/i
  );
  const originBank = originMatch ? VENEZUELAN_BANK_CODES[originMatch[1]] : '';
  if (originBank) return originBank;

  // Segundo intento: cualquier código SUDEBAN conocido en el texto.
  const codePattern = /\b(0[1-9]\d{2})\b/g;
  let match;
  while ((match = codePattern.exec(text)) !== null) {
    const bank = VENEZUELAN_BANK_CODES[match[1]];
    if (bank) return bank;
  }

  return '';
}

/**
 * Valida o empareja el banco emisor contra los patrones registrados por el Administrador.
 *
 * Además del nombre/clave textual, usa la dirección de la operación
 * (venta/compra) para desempatar patrones casi idénticos como
 * "Binance Venta" vs "Binance Compra", donde el OCR suele no incluir la marca
 * y la firma visual puede confundirse.
 */
export function matchBankWithPatterns(detectedText, detectedBank, patterns = []) {
  const activePatterns = getActiveRecognitionPatterns(patterns);
  const codeBank = detectBankByVenezuelanCode(detectedText);
  if (activePatterns.length === 0) {
    return detectedBank || codeBank || 'Desconocido';
  }

  // El código SUDEBAN se agrega al texto de búsqueda para que el patrón
  // registrado (p. ej. "Venezuela") pueda coincidir aunque el comprobante no
  // mencione el nombre del banco.
  const textHaystack = String(detectedText || '').toLowerCase();
  const guessHaystack = `${detectedBank || ''} ${codeBank || ''}`.toLowerCase();
  const searchHaystack = `${textHaystack} ${guessHaystack}`;
  const codeHaystack = String(codeBank || '').toLowerCase();
  const direction = detectOperationDirection(detectedText);
  const source = detectReceiptSource(detectedText);

  // El origen del comprobante define la familia de patrones válida. En una
  // captura de Binance, "Método de pago: Banco de Venezuela/Provincial/
  // Mercantil" es el banco con el que se pagó, NO el emisor del comprobante:
  // si se le deja competir, su palabra clave (más larga) gana al patrón
  // Binance y el registro queda con banco emisor errado.
  const isBinanceReceipt = source === 'binance';
  const isBankReceipt = source === 'banco';

  let best = null;
  for (const pat of activePatterns) {
    const bankNameLower = String(pat.bankName || '').toLowerCase();
    const keywords = Array.isArray(pat.keywords) ? pat.keywords : [];
    const identity = `${bankNameLower} ${keywords.join(' ').toLowerCase()}`;
    const patternIsBinance = /\bbinance\b/.test(identity);

    // Cada comprobante solo compite contra los patrones de su familia.
    if (isBinanceReceipt && !patternIsBinance) continue;
    if (isBankReceipt && patternIsBinance) continue;

    const patternDirection = detectOperationDirection(identity);

    let score = 0;
    // El código SUDEBAN de la cuenta de origen manda sobre una línea "Banco:"
    // que puede referirse al banco destino (comportamiento histórico).
    if (codeHaystack) {
      if (bankNameLower && codeHaystack.includes(bankNameLower)) {
        score = Math.max(score, 200 + bankNameLower.length);
      }
      for (const kw of keywords) {
        const kwLower = String(kw || '').toLowerCase().trim();
        if (kwLower && codeHaystack.includes(kwLower)) {
          score = Math.max(score, 200 + kwLower.length);
        }
      }
    }
    // El nombre completo impreso en el texto es una señal fuerte; una
    // coincidencia que proviene solo de la sugerencia del modelo pesa menos.
    if (bankNameLower && textHaystack.includes(bankNameLower)) {
      score = Math.max(score, bankNameLower.length + 100);
    } else if (bankNameLower && guessHaystack.includes(bankNameLower)) {
      score = Math.max(score, bankNameLower.length);
    }
    for (const kw of keywords) {
      const kwLower = String(kw || '').toLowerCase().trim();
      if (kwLower && searchHaystack.includes(kwLower)) {
        score = Math.max(score, kwLower.length);
      }
    }

    // Capturas de Binance: sus patrones suelen diferir solo por la dirección,
    // así que el texto puede no contener "binance" (solo "Vender/Comprar USDT").
    // La dirección solo puede "rescatar" un patrón sin coincidencia textual
    // cuando el comprobante es realmente de Binance.
    const eligible = score > 0 || (source === 'binance' && patternIsBinance);
    if (!eligible) continue;
    if (source === 'binance' && patternIsBinance) score += 40;
    if (direction && patternDirection === direction) score += 60;
    if (direction && patternDirection && patternDirection !== direction) score -= 50;

    if (score <= 0) continue;
    if (!best || score > best.score) best = { pat, score };
  }

  if (best) return best.pat.bankName;
  // Sin patrón Binance registrado, una captura de Binance nunca debe caer en
  // el nombre del banco de pago: se marca como Binance y el operador podrá
  // afinar el patrón concreto (Compra/Venta) por la dirección del texto.
  if (isBinanceReceipt) return detectedBank || 'Binance';
  return detectedBank || codeBank || 'Desconocido';
}

/**
 * Clasifica el origen del comprobante a partir del texto OCR:
 * - `binance`: capturas de Binance (montos en USDT, P2P/Spot, redes TRC20/BEP20…).
 * - `banco`: transferencias y pago móvil de bancos venezolanos (VES).
 * - `desconocido`: cuando no hay señales concluyentes.
 * `modelHint` permite confiar en la clasificación del modelo de visión.
 */
export function detectReceiptSource(rawText, modelHint = null) {
  const hint = String(modelHint || '').trim().toLowerCase();
  if (hint === 'binance') return 'binance';
  if (hint === 'banco' || hint === 'bank' || hint === 'transferencia' || hint === 'transfer') return 'banco';

  const text = String(rawText || '').toLowerCase();
  // Señales inequívocas de Binance/cripto. Se evalúan antes que las bancarias
  // porque una captura P2P de Binance suele incluir también el banco de pago.
  if (/usdt|usd[\s-]?t|tether|trc20|erc20|bep20|\bp2p\b|detalles\s+de\s+la\s+orden|order\s+details/.test(text)) return 'binance';

  const hasBankSignals = /banco|pago\s*m[oó]vil|transferencia|beneficiario|titular|sudeban|\bbs\.?\b|bol[ií]vares|\bves\b|referencia\s*bancaria/.test(text);
  // La palabra "Binance" puede aparecer solo como concepto en un pago móvil
  // bancario ("Concepto: Binance 600"); no basta por sí sola para clasificar.
  if (/binance/.test(text)) return hasBankSignals ? 'banco' : 'binance';
  if (hasBankSignals) return 'banco';
  return 'desconocido';
}

/**
 * Detecta si la operación es una venta o compra de USDT a partir del texto.
 * Devuelve `''` cuando el texto menciona ambas o ninguna.
 */
export function detectOperationDirection(rawText) {
  const text = String(rawText || '').toLowerCase();
  const sale = /(?:^|[^a-záéíóúñ])(?:vendiste|vendid[oa]|vendi[oó]|vende(?:r|ste)?|venta|has vendido|sold|sell(?:ing)?|you sold)(?:[^a-záéíóúñ]|$)/;
  const purchase = /(?:^|[^a-záéíóúñ])(?:compraste|compr[eé]|compr[oó]|compra(?:r|ste)?|has comprado|bought|buy(?:ing)?|you bought)(?:[^a-záéíóúñ]|$)/;
  const isSale = sale.test(text);
  const isPurchase = purchase.test(text);
  if (isSale && !isPurchase) return 'venta';
  if (isPurchase && !isSale) return 'compra';
  return '';
}

/**
 * Corrige un nombre de patrón obtenido por firma visual cuando el texto del
 * comprobante indica la dirección opuesta (p. ej. el visual dijo
 * "Binance Compra" pero el comprobante dice "Vender USDT").
 */
export function reconcileBankWithReceiptDirection(bankName, rawText, patterns = []) {
  const direction = detectOperationDirection(rawText);
  if (!direction) return bankName;

  const currentDirection = detectOperationDirection(bankName);
  if (!currentDirection || currentDirection === direction) return bankName;

  const stem = (value) => String(value || '')
    .toLowerCase()
    .replace(/vend\w*|venta|sell\w*|sold|compr\w*|compra|buy\w*|bought/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const currentStem = stem(bankName);

  const candidates = getActiveRecognitionPatterns(patterns).filter((pat) => {
    const identity = `${pat.bankName || ''} ${Array.isArray(pat.keywords) ? pat.keywords.join(' ') : ''}`;
    return detectOperationDirection(identity) === direction;
  });

  // Preferir el patrón de la misma "familia" (p. ej. Binance → Binance) para no
  // saltar a un patrón de otra entidad que también mencione venta/compra.
  const sameFamily = candidates.find((pat) => {
    const candidateStem = stem(pat.bankName);
    return currentStem && candidateStem && (candidateStem.includes(currentStem) || currentStem.includes(candidateStem));
  });

  const candidate = sameFamily || candidates[0];
  return candidate ? candidate.bankName : bankName;
}

/**
 * Descarta una coincidencia visual cuando el patrón es de Binance pero el
 * comprobante es de un banco venezolano. Las capturas bancarias comparten
 * encuadre/fondo con las de Binance y la firma visual puede caer dentro del
 * umbral (falso positivo); en ese caso debe mandar el texto del comprobante.
 */
export function resolveTrustedVisualBank(visualBankName, rawText, modelHint = null) {
  const name = String(visualBankName || '').trim();
  if (!name) return null;

  const source = detectReceiptSource(rawText, modelHint);
  const visualIsBinance = /\bbinance\b/i.test(name);

  // La firma visual y el texto deben pertenecer a la misma familia. Una
  // captura bancaria comparte encuadre/fondo con las de Binance (y viceversa),
  // así que un falso positivo visual no debe imponer el banco emisor.
  if (visualIsBinance && source !== 'binance') return null;
  if (!visualIsBinance && source === 'binance') return null;

  return name;
}

/**
 * Separa el texto del comprobante en bloque de origen y bloque de destino.
 * En transferencias venezolanas la línea "Banco" bajo "Destino" identifica al
 * banco RECEPTOR; usarla como emisor producía registros con el banco equivocado
 * (p. ej. una transferencia de BBVA Provincial guardada como Banesco).
 */
export function splitReceiptBankSections(rawText) {
  const text = String(rawText || '');
  const destIndex = text.search(/\bdestino\b/i);
  if (destIndex < 0) return { originText: text, destinationText: '' };
  const afterDest = text.slice(destIndex);
  const endMatch = afterDest.match(
    /\n\s*(?:concepto|correo|descripci[oó]n|motivo|nota|referencia|n[uú]mero\s+de\s+operaci[oó]n)\b/i
  );
  const destinationText = endMatch ? afterDest.slice(0, endMatch.index) : afterDest;
  return { originText: text.slice(0, destIndex), destinationText };
}

/** Descarta líneas genéricas ("Transferencia a otro banco") como nombre de banco. */
function isGenericBankLine(value) {
  const text = String(value || '').trim();
  if (text.length < 4) return true;
  return /transferencia|operaci[oó]n|pago\s*m[oó]vil|otro\s+banco|a\s+terceros|cuenta|origen|destino|beneficiario|concepto|monto|fecha|comisi[oó]n/i.test(text);
}

/**
 * Estructura el texto plano devuelto por OCR en los campos financieros esperados.
 */
export function structurePlainOcrText(rawText, registeredPatterns = [], visualBankName = null) {
  const text = String(rawText || '');
  const activePatterns = getActiveRecognitionPatterns(registeredPatterns);

  const monto = extractVenezuelanAmount(text);

  let fecha = '';
  const dateMatch = text.match(
    /\b(\d{4}-\d{2}-\d{2})|(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})\b/
  );
  if (dateMatch) {
    if (dateMatch[1]) {
      fecha = dateMatch[1];
    } else {
      const [, , d, m, y] = dateMatch;
      let year = parseInt(y, 10);
      if (year < 100) year += 2000;
      const mm = String(parseInt(m, 10)).padStart(2, '0');
      const dd = String(parseInt(d, 10)).padStart(2, '0');
      if (mm >= '01' && mm <= '12' && dd >= '01' && dd <= '31' && year >= 2000 && year <= 2100) {
        fecha = `${year}-${mm}-${dd}`;
      }
    }
  }

  let referencia = 'N/A';
  const refKeyword = text.match(
    /(?:orden\s*(?:n[uú]mero|no\.?|#)|order\s*(?:number|no\.?|#)|ref(?:erencia)?|operaci[oó]n|nro\.?\s*n[uú]m(?:ero)?|n[uú]mero de (?:operaci[oó]n|referencia))\s*[:=]?\s*(\d[\d.\-]{5,}\d)/i
  );
  if (refKeyword && refKeyword[1]) {
    referencia = refKeyword[1].replace(/[.\-\s]/g, '').replace(/^0+(?=\d)/, '');
  } else {
    const cleaned = text
      .replace(/(?:0414|0424|0412|0416|0426)[-\s]?\d{3}[-\s]?\d{4}/g, ' ')
      .replace(/[VvJjEeGg][-\s]?\d{1,2}(?:\.\d{3}){2}/g, ' ');
    const loose = cleaned.match(/\b(\d{6,12})\b/);
    if (loose) referencia = loose[1];
  }

  const { originText, destinationText } = splitReceiptBankSections(text);

  let detectedBank = '';
  const bankLineMatch = originText.match(/^(.*\bbanco\b.*)$/im);
  if (bankLineMatch) {
    let line = bankLineMatch[1].trim();
    const labelStripped = line.replace(/^(?:banco\s*(?:emisor|de\s*origen|receptor)?)\s*[:\-]?\s*/i, '');
    if (labelStripped && labelStripped !== line) {
      line = labelStripped;
      if (!/^\s*banco/i.test(line) && /^\s*de\s/i.test(line)) line = 'Banco ' + line.trim();
    }
    const codeName = line.match(/^\d{3,4}\s*[-–]\s*(.+)$/);
    if (codeName) line = codeName[1].trim();
    detectedBank = line.replace(/\s*[:].*$/, '').trim();
  }
  if (detectedBank && isGenericBankLine(detectedBank)) detectedBank = '';
  const trustedVisualBank = resolveTrustedVisualBank(visualBankName, text);
  const ocrBankName = trustedVisualBank || matchBankWithPatterns(originText, detectedBank, activePatterns);
  const bancoOrigen = reconcileBankWithReceiptDirection(ocrBankName, text, activePatterns);
  // El banco del bloque "Destino" es el receptor, nunca el emisor.
  const destinationBank = destinationText
    ? matchBankWithPatterns(destinationText, '', activePatterns)
    : '';
  const bancoDestino = destinationBank && destinationBank !== 'Desconocido' && !isGenericBankLine(destinationBank)
    ? destinationBank
    : 'Desconocido';

  // Regla específica del banco detectado: el patrón activo puede afinar la
  // referencia cuando el regex genérico no alcanza a extraerla.
  const matchedPattern = activePatterns.find(
    (pat) => String(pat.bankName || '').toLowerCase() === String(bancoOrigen || '').toLowerCase()
  );
  const customRegexSource = matchedPattern?.referenceRegex || matchedPattern?.analysisRules?.customRegex;
  if (customRegexSource) {
    try {
      const customRegex = new RegExp(customRegexSource, 'i');
      for (const line of text.split(/\r?\n/)) {
        const match = line.match(customRegex);
        if (match) {
          referencia = String(match[1] || match[0])
            .replace(/[.\-\s]/g, '')
            .replace(/^0+(?=\d)/, '');
          break;
        }
      }
    } catch {
      // Regex inválido en un patrón: se ignora sin romper el OCR.
    }
  }

  const origenComprobante = detectReceiptSource(text);
  const counterpartyAlias = origenComprobante === 'binance' ? extractBinanceCounterparty(text) : '';

  return {
    monto,
    montoUsdt: extractUsdtAmount(text),
    fecha: fecha || new Date().toISOString().split('T')[0],
    referencia,
    bancoOrigen,
    bancoDestino,
    counterpartyAlias,
    origenComprobante,
    bankMatchSource: trustedVisualBank ? 'visual-pattern' : (activePatterns.length > 0 ? 'text-pattern' : 'model'),
    textoIdentificado: text.slice(0, 500),
    confianza: monto > 0 ? '85%' : '0%'
  };
}

function emptyOcrData() {
  return {
    monto: 0,
    montoUsdt: 0,
    fecha: new Date().toISOString().split('T')[0],
    referencia: 'N/A',
    bancoOrigen: 'Desconocido',
    bancoDestino: 'Desconocido',
    counterpartyAlias: '',
    origenComprobante: 'desconocido',
    confianza: '0%'
  };
}

/**
 * Imagen PNG mínima de prueba (para "Probar Conexión"). Válida para procesamiento por motores OCR/VLM.
 */
export function createTestReceiptPngBuffer() {
  const width = 320;
  const height = 120;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const raw = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const inBox = x >= 30 && x <= 290 && y >= 35 && y <= 85;
      const idx = rowStart + 1 + x * 3;
      raw[idx] = inBox ? 30 : 255;
      raw[idx + 1] = inBox ? 30 : 255;
      raw[idx + 2] = inBox ? 30 : 255;
    }
  }

  const zlibChunks = [Buffer.from([0x78, 0x01])];
  let offset = 0;
  while (offset < raw.length) {
    const remaining = raw.length - offset;
    const blockLen = Math.min(65535, remaining);
    const isFinal = offset + blockLen >= raw.length ? 1 : 0;
    const header = Buffer.alloc(5);
    header[0] = isFinal;
    header.writeUInt16LE(blockLen, 1);
    header.writeUInt16LE(0xffff ^ blockLen, 3);
    zlibChunks.push(header);
    zlibChunks.push(raw.subarray(offset, offset + blockLen));
    offset += blockLen;
  }
  let a = 1, b = 0;
  for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(((b << 16) | a) >>> 0, 0);
  zlibChunks.push(adler);

  const idat = Buffer.concat(zlibChunks);
  const iend = Buffer.alloc(0);
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', iend)]);
}

export const DEFAULT_OCR_ENDPOINTS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
  ocrspace: 'https://api.ocr.space/parse/image',
  tesseract: 'local'
};

export const DEFAULT_OCR_MODELS = {
  openai: 'gpt-4o-mini',
  gemini: 'gemini-1.5-flash',
  ocrspace: 'Engine2',
  tesseract: 'spa+eng'
};

/**
 * Mejora el contraste y el tamaño de comprobantes antes de pasarlos por motores
 * OCR. En capturas de baja resolución los dígitos 8 y 6 (u 0/9) se confunden
 * porque los trazos se cierran o se pierden; ampliar hasta 2x y normalizar en
 * escala de grises con enfoque suave reduce esas lecturas erróneas.
 * Si el procesamiento falla, se conserva la imagen original sin romper el OCR.
 */
export async function preprocessReceiptImage(imageBuffer, mimeType = 'image/jpeg') {
  try {
    if (!imageBuffer || typeof imageBuffer.length !== 'number' || imageBuffer.length === 0) {
      return { buffer: imageBuffer, mimeType };
    }
    const sharpModule = await import('sharp');
    const sharp = sharpModule.default || sharpModule;
    const metadata = await sharp(imageBuffer, { failOn: 'none' }).metadata();
    const sourceWidth = Number(metadata.width) || 0;
    let targetWidth = sourceWidth > 0 && sourceWidth < 1600 ? sourceWidth * 2 : sourceWidth;
    if (!targetWidth || targetWidth < 1) targetWidth = 1600;
    targetWidth = Math.min(2400, Math.round(targetWidth));

    const buffer = await sharp(imageBuffer, { failOn: 'none' })
      .rotate()
      .resize({ width: targetWidth, withoutEnlargement: false, fit: 'inside' })
      .grayscale()
      .normalize()
      .sharpen()
      .png()
      .toBuffer();
    if (!buffer || buffer.length === 0) return { buffer: imageBuffer, mimeType };
    return { buffer, mimeType: 'image/png' };
  } catch {
    return { buffer: imageBuffer, mimeType };
  }
}

export const DEFAULT_OCR_THRESHOLDS = {
  ocrConfidenceMin: 0.8,
  minAmount: 0.01,
  maxAmount: 999999999.99,
  strictBankMatch: false,
  requireReferenceMatch: true,
  crossValidateBank: true
};

export const DEFAULT_AI_ROUTING_RULES = {
  receipt: 'ocrspace',
  document: 'openai',
  fallback: 'tesseract'
};

export async function parseReceiptWithAI({
  imageBuffer,
  mimeType,
  apiKey,
  provider = 'openai',
  registeredPatterns = [],
  ocrSpaceApiKey = null,
  endpoint = null,
  model = null,
  confidenceThreshold = null,
  visualSignature = null
}) {
  const base64Data = imageBuffer.toString('base64');

  const activePatterns = getActiveRecognitionPatterns(registeredPatterns);

  // Comparación visual FIRST: la imagen del comprobante se coteja con las
  // firmas de los patrones antes de cualquier interpretación del texto.
  const visualMatch = visualSignature ? matchVisualPattern(visualSignature, registeredPatterns) : null;
  const visualBankName = visualMatch?.bankName || null;
  const fallbackBankSource = activePatterns.length > 0 ? 'text-pattern' : 'model';
  const patternBankList = activePatterns.map(p => p.bankName).filter(Boolean);
  const patternFormatList = activePatterns
    .filter(p => p.bankName && p.referenceFormat)
    .map(p => `${p.bankName}: ${p.referenceFormat}`);
  const patternBankContext = patternBankList.length > 0
    ? `Bancos prioritarios reconocidos en el sistema: [${patternBankList.join(', ')}]. Formatos de referencia esperados: [${patternFormatList.join('; ')}]. Si el membrete, colores o logotipo coinciden con alguno, usa ese nombre exacto.`
    : '';
  const visualContext = visualMatch
    ? `COMPARACIÓN VISUAL CON PATRÓN REGISTRADO: la imagen coincide con el patrón de ${visualMatch.bankName} (similitud ${(visualMatch.similarity * 100).toFixed(1)}%). El banco emisor (bancoOrigen) DEBE ser "${visualMatch.bankName}" exactamente, aunque el texto mencione otros bancos.`
    : '';

  const SYSTEM_PROMPT = `Eres un perito bancario auditor y especialista en comprobantes de Pago Móvil (P2P/C2P), transferencias de bancos venezolanos (Banesco, Banco de Venezuela BDV, Mercantil, BBVA Provincial, Bancaribe, BNC, Banco Bicentenario, etc.) y capturas de operaciones en Binance (P2P/Spot en USDT).

${patternBankContext}
${visualContext}

REGLAS ESTRICTAS DE EXTRACCIÓN FINANCIERA VENEZOLANA:
1. MONTO EXACTO (montoBs):
   - Extrae el Monto Principal de la transacción en Bolívares (Bs / VES).
   - REGLA DE DESCARTE OBLIGATORIA:
     * NO confundas el monto con números de teléfono (ej: 04141234567, 0412...).
     * NO confundas el monto con Cédulas o RIF (ej: V-18.452.910).
     * NO tomes el monto de Comisión bancaria o IGTF (ej: Bs. 4,50 o 0,3%). Toma el Monto de la Operación.
   - En Venezuela el punto (.) separa miles y la coma (,) separa decimales (ej: "Bs. 1.850,50" -> 1850.50). Devuelve un número puro con máximo 2 decimales.
   - VERIFICA EL MONTO DÍGITO POR DÍGITO antes de responder, uno a uno en el orden impreso. Transcribe exactamente lo que ves: NO redondees, NO completes cifras y NO sustituyas dígitos. Presta especial atención a las confusiones típicas 6/8, 0/9, 3/5 y 1/7; en un monto como "Bs. 708.000,00" cada dígito debe coincidir con la imagen.

2. BANCO EMISOR (bancoOrigen):
   - El banco que emite o transfiere el dinero. Identifícalo por el logotipo, membrete o color del comprobante.
   - Si coincide con algún banco prioritario, nómbralo idéntico.

3. BANCO RECEPTOR (bancoDestino):
   - El banco que recibe los fondos (banco destino).

4. REFERENCIA:
   - Número de confirmación o referencia bancaria (típicamente entre 6 y 12 dígitos).
   - En capturas de Binance usa el "Orden número" / "Order number" (puede ser largo, solo dígitos).

5. ALIAS CONTRAPARTE (aliasContraparte) — SOLO Binance:
   - El nombre/alias/apodo de la contraparte, sin importar si la etiqueta dice
     "Alias del comprador/vendedor" o "Apodo del comprador/vendedor"
     (en inglés "Buyer/Seller nickname").
   - Si no es Binance o no aparece, devuelve "".

6. ORIGEN DEL COMPROBANTE (origenComprobante):
   - "binance" si es una captura de Binance: aparece la marca Binance, montos en USDT/USD₮, operación P2P/Spot, red TRC20/BEP20/ERC20, etc.
   - "banco" si es un comprobante de banco venezolano: transferencia o pago móvil con montos en Bs/VES.
   - "desconocido" si no es posible determinarlo con certeza.

7. MONTO EN USDT (montoUsdt) — SOLO capturas de Binance:
   - Es SIEMPRE el número grande de la parte superior de la captura, con su signo (+/-).
     En una COMPRA coincide con "Cantidad a recibir" (ej: "+27.20 USDT").
     En una VENTA es el bruto mostrado arriba (ej: "-30.22 USDT").
   - NO uses "Cantidad total" cuando difiera del número superior, ni "Cantidad liberada",
     ni la comisión ("Comisión 0.06 USDT"), ni el monto en bolívares convertido a dólares.
   - Si el número superior no es legible, usa la primera cantidad con USDT que aparezca.
   - Devuelve el número puro positivo (ej: 27.20). Si el comprobante no es de Binance, devuelve 0.

Responde ÚNICAMENTE en JSON válido con este formato:
{
  "montoBs": number (ej: 1850.50),
  "montoUsdt": number (ej: 201.43, o 0 si no aplica),
  "fecha": "YYYY-MM-DD",
  "referencia": string,
  "aliasContraparte": string,
  "bancoOrigen": string,
  "bancoDestino": string,
  "origenComprobante": "banco" | "binance" | "desconocido",
  "textoIdentificado": string,
  "confianza": "99%"
}`;

  // 1. Proveedor OpenAI (GPT-4o-mini Vision u otro modelo/endpoint configurado)
  if (provider === 'openai' && apiKey) {
    try {
      const openAiEndpoint = endpoint || DEFAULT_OCR_ENDPOINTS.openai;
      const openAiModel = model || DEFAULT_OCR_MODELS.openai;
      const response = await fetch(openAiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          model: openAiModel,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user', content: [
                { type: 'text', text: 'Extrae con máxima precisión los datos financieros de este comprobante bancario venezolano:' },
                { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } }
              ]
            }
          ],
          max_tokens: 600,
          temperature: 0.0
        })
      });

      if (response.ok) {
        const result = await response.json();
        const content = result.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content);
          const rawMonto = parsed.montoBs !== undefined ? parsed.montoBs : parsed.monto;
          const cleanMonto = extractVenezuelanAmount(rawMonto);
          const cleanMontoUsdt = extractUsdtAmount(parsed.montoUsdt) || extractUsdtAmount(parsed.textoIdentificado);
          const matchingText = parsed.textoIdentificado || parsed.bancoOrigen;
          const trustedVisualBank = resolveTrustedVisualBank(visualBankName, matchingText, parsed.origenComprobante);
          const ocrBankName = trustedVisualBank || matchBankWithPatterns(matchingText, parsed.bancoOrigen, registeredPatterns);
          const matchedBankOrigin = reconcileBankWithReceiptDirection(ocrBankName, matchingText, registeredPatterns);
          const origenComprobante = detectReceiptSource(parsed.textoIdentificado, parsed.origenComprobante);
          const counterpartyAlias = origenComprobante === 'binance'
            ? (String(parsed.aliasContraparte || '').trim().slice(0, 60) || extractBinanceCounterparty(parsed.textoIdentificado))
            : '';
          return {
            success: true,
            provider: `OpenAI (${openAiModel})`,
            data: {
              monto: cleanMonto,
              montoUsdt: cleanMontoUsdt,
              fecha: parsed.fecha || new Date().toISOString().split('T')[0],
              referencia: parsed.referencia || 'N/A',
              bancoOrigen: matchedBankOrigin,
              bancoDestino: parsed.bancoDestino || 'Desconocido',
              counterpartyAlias,
              origenComprobante,
              bankMatchSource: trustedVisualBank ? 'visual-pattern' : fallbackBankSource,
              visualSimilarity: visualMatch?.similarity ?? null,
              confianza: parsed.confianza || '98%'
            }
          };
        }
      }
    } catch (err) {
      console.warn('OpenAI Vision OCR error:', err.message);
    }
  }

  // 2. Proveedor Google Gemini (Gemini 1.5 Flash con Structured JSON)
  if (provider === 'gemini' && apiKey) {
    try {
      const geminiModel = model || DEFAULT_OCR_MODELS.gemini;
      const baseEndpoint = (endpoint || DEFAULT_OCR_ENDPOINTS.gemini).replace(/\/+$/, '');
      const geminiUrl = `${baseEndpoint}/${geminiModel}:generateContent?key=${apiKey}`;
      const response = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          generationConfig: { responseMimeType: 'application/json', temperature: 0.0 },
          contents: [{
            parts: [
              { text: `${SYSTEM_PROMPT}\n\nAnaliza la imagen adjunta y devuelve ÚNICAMENTE el objeto JSON estructurado.` },
              { inline_data: { mime_type: mimeType, data: base64Data } }
            ]
          }]
        })
      });

      if (response.ok) {
        const result = await response.json();
        const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const cleanText = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
          const parsed = JSON.parse(cleanText);
          const rawMonto = parsed.montoBs !== undefined ? parsed.montoBs : parsed.monto;
          const cleanMonto = extractVenezuelanAmount(rawMonto);
          const cleanMontoUsdt = extractUsdtAmount(parsed.montoUsdt) || extractUsdtAmount(parsed.textoIdentificado);
          const matchingText = parsed.textoIdentificado || parsed.bancoOrigen;
          const trustedVisualBank = resolveTrustedVisualBank(visualBankName, matchingText, parsed.origenComprobante);
          const ocrBankName = trustedVisualBank || matchBankWithPatterns(matchingText, parsed.bancoOrigen, registeredPatterns);
          const matchedBankOrigin = reconcileBankWithReceiptDirection(ocrBankName, matchingText, registeredPatterns);
          const origenComprobante = detectReceiptSource(parsed.textoIdentificado, parsed.origenComprobante);
          const counterpartyAlias = origenComprobante === 'binance'
            ? (String(parsed.aliasContraparte || '').trim().slice(0, 60) || extractBinanceCounterparty(parsed.textoIdentificado))
            : '';
          return {
            success: true,
            provider: `Google Gemini (${geminiModel})`,
            data: {
              monto: cleanMonto,
              montoUsdt: cleanMontoUsdt,
              fecha: parsed.fecha || new Date().toISOString().split('T')[0],
              referencia: parsed.referencia || 'N/A',
              bancoOrigen: matchedBankOrigin,
              bancoDestino: parsed.bancoDestino || 'Desconocido',
              counterpartyAlias,
              origenComprobante,
              bankMatchSource: trustedVisualBank ? 'visual-pattern' : fallbackBankSource,
              visualSimilarity: visualMatch?.similarity ?? null,
              confianza: parsed.confianza || '99%'
            }
          };
        }
      }
    } catch (err) {
      console.warn('Gemini Vision OCR error:', err.message);
    }
  }

  // 3. Proveedor OCR.space (API)
  if (provider === 'ocrspace') {
    const spaceKey = ocrSpaceApiKey || apiKey;
    if (!spaceKey) {
      return { success: false, provider: 'OCR.space (API)', error: OCR_ADMIN_KEY_MESSAGE, data: emptyOcrData() };
    }
    try {
      const preprocessed = await preprocessReceiptImage(imageBuffer, mimeType);
      const ocrBase64 = preprocessed.buffer.toString('base64');
      const ocrSpaceEndpoint = endpoint || DEFAULT_OCR_ENDPOINTS.ocrspace;
      const engineMode = model ? (String(model).includes('1') ? '1' : '2') : '2';
      const formData = new URLSearchParams();
      formData.append('apikey', spaceKey);
      formData.append('base64Image', `data:${preprocessed.mimeType};base64,${ocrBase64}`);
      formData.append('language', 'spa');
      formData.append('isOverlayRequired', 'false');
      formData.append('detectOrientation', 'true');
      formData.append('scale', 'true');
      formData.append('isTable', 'true');
      formData.append('OCREngine', engineMode);

      const response = await fetch(ocrSpaceEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'apikey': spaceKey },
        signal: AbortSignal.timeout(25000),
        body: formData.toString()
      });
      const rawResult = await response.json().catch(() => null);
      if (!response.ok || !rawResult) {
        return {
          success: false, provider: 'OCR.space (API)',
          error: response.status === 429 ? 'Se alcanzó el límite de la API. Espera unos minutos o cambia de proveedor.' : 'El servicio OCR.space no está disponible ahora. Intenta de nuevo o cambia de proveedor.',
          data: emptyOcrData()
        };
      }
      if (rawResult.IsErroredOnProcessing || (rawResult.ErrorMessage && rawResult.ErrorMessage.length > 0)) {
        const errMsg = Array.isArray(rawResult.ErrorMessage) ? rawResult.ErrorMessage.join(' | ') : rawResult.ErrorMessage;
        return {
          success: false, provider: 'OCR.space (API)',
          error: /invalid|incorrect|api ?key/i.test(String(errMsg)) ? 'La clave de OCR.space no es válida o caducó. Cámbiala o selecciona otro proveedor.' : 'No se pudo procesar la imagen con OCR.space. Intenta con otra foto más clara o cambia de proveedor.',
          data: emptyOcrData()
        };
      }
      const rawText = rawResult.ParsedResults?.[0]?.ParsedText || '';
      if (!rawText.trim()) return { success: false, provider: 'OCR.space (API)', error: 'No se detectó texto en la imagen. Sube una foto más nítida.', data: emptyOcrData() };
      const structured = structurePlainOcrText(rawText, registeredPatterns, visualBankName);
      if (visualMatch) {
        structured.visualSimilarity = visualMatch.similarity;
      }
      if (structured.monto <= 0) return { success: false, provider: 'OCR.space (API)', error: 'No se pudo identificar el monto con certeza. Regístralo manualmente o sube una foto más nítida.', data: structured, rawOcrText: rawText };
      return { success: true, provider: 'OCR.space (API)', data: structured, rawOcrText: rawText };
    } catch (err) {
      return { success: false, provider: 'OCR.space (API)', error: 'No hay conexión con OCR.space. Revisa tu internet o cambia de proveedor.', data: emptyOcrData() };
    }
  }

  // 4. Proveedor Tesseract.js (motor local, sin API key ni límites)
  if (provider === 'tesseract') {
    try {
      const langs = model || 'spa+eng';
      const preprocessed = await preprocessReceiptImage(imageBuffer, mimeType);
      const rec = await runTesseractRecognition(preprocessed.buffer, langs, { logger: () => { } });
      const rawText = String(rec.rawText || '');
      if (!rawText.trim()) {
        return { success: false, provider: 'Tesseract.js (Motor Local)', error: 'No se detectó texto en la imagen con el motor local. Sube una foto más nítida y bien iluminada.', data: emptyOcrData() };
      }
      const structured = structurePlainOcrText(rawText, registeredPatterns, visualBankName);
      if (visualMatch) {
        structured.visualSimilarity = visualMatch.similarity;
      }
      if (Number.isFinite(rec.confidence) && rec.confidence > 0) structured.confianza = `${Math.round(rec.confidence)}%`;
      if (structured.monto <= 0) {
        return { success: false, provider: 'Tesseract.js (Motor Local)', error: 'El motor local leyó la imagen pero no pudo identificar el monto con certeza. Regístralo manualmente o sube una foto más clara.', data: structured, rawOcrText: rawText };
      }
      return { success: true, provider: 'Tesseract.js (Motor Local)', data: structured, rawOcrText: rawText };
    } catch (err) {
      return { success: false, provider: 'Tesseract.js (Motor Local)', error: `No se pudo ejecutar el motor OCR local: ${err?.message || 'error desconocido'}`, data: emptyOcrData() };
    }
  }

  // 5. Fallback
  return { success: false, provider: 'Motor Heurístico / Validación Cruzada de Patrones', error: OCR_ADMIN_CONFIG_MESSAGE, data: emptyOcrData() };
}
