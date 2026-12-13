/**
 * Validación de imágenes subidas por usuarios.
 *
 * El `Content-Type` que envía el navegador es trivial de falsificar: un archivo
 * con extensión `.png` y `type: 'image/png'` puede ser HTML, SVG con scripts o
 * cualquier binario. Antes de guardar un comprobante se inspeccionan los bytes
 * de cabecera (magic numbers) y se deriva el MIME/extensión real del contenido.
 *
 * Formatos aceptados: PNG, JPEG y WebP. SVG queda fuera a propósito porque
 * puede contener scripts y ejecutarse al abrirse directamente.
 */

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

const EXTENSION_BY_MIME: Record<SupportedImageMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export function normalizeImageMime(value: unknown): SupportedImageMime | null {
  const mime = String(value || '').trim().toLowerCase();
  if (mime === 'image/jpg') return 'image/jpeg';
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp') return mime;
  return null;
}

/** Devuelve el MIME real según la firma del archivo, o null si no es imagen. */
export function sniffImageMime(buffer: Uint8Array): SupportedImageMime | null {
  if (!buffer || buffer.length < 3) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: "RIFF" (0-3) + ... + "WEBP" (8-11)
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export type ImageValidation = {
  ok: boolean;
  mime?: SupportedImageMime;
  extension?: string;
  error?: string;
};

/**
 * Valida el contenido real del archivo. Si el cliente declaró un MIME que no
 * está permitido se rechaza sin leer la firma; si el MIME declarado es
 * permitido pero los bytes no lo confirman, también se rechaza.
 */
export function validateImageBuffer(buffer: Uint8Array, declaredMime?: unknown): ImageValidation {
  const declared = String(declaredMime || '').trim();
  if (declared && !normalizeImageMime(declared)) {
    return { ok: false, error: 'El archivo debe ser una imagen PNG, JPG o WebP.' };
  }

  const detected = sniffImageMime(buffer);
  if (!detected) {
    return { ok: false, error: 'El archivo no es una imagen PNG, JPG o WebP válida.' };
  }

  return { ok: true, mime: detected, extension: EXTENSION_BY_MIME[detected] };
}
