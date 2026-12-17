import { describe, expect, it } from 'vitest'
import {
  DEFAULT_AI_ROUTING_RULES,
  DEFAULT_OCR_ENDPOINTS,
  DEFAULT_OCR_MODELS,
  DEFAULT_OCR_THRESHOLDS,
  INTERNAL_OCR_CONFIG,
  createTestReceiptPngBuffer,
  detectOperationDirection,
  detectReceiptSource,
  extractBinanceCounterparty,
  extractUsdtAmount,
  extractVenezuelanAmount,
  getInternalOcrConfig,
  matchBankByVisualSignature,
  matchBankWithPatterns,
  parseVenezuelanNumber,
  preprocessReceiptImage,
  reconcileBankWithReceiptDirection,
  structurePlainOcrText,
} from '@/server/services/ocr.js'

describe('M-004: ocrEngine.js — funciones puras y configuración', () => {
  describe('parseVenezuelanNumber', () => {
    it('interpreta la coma como decimal y el punto como millar', () => {
      expect(parseVenezuelanNumber('500,00')).toBe(500)
      expect(parseVenezuelanNumber('1.234,50')).toBe(1234.5)
      expect(parseVenezuelanNumber('1.234')).toBe(1234)
      expect(parseVenezuelanNumber('Bs. 1.850,75')).toBe(1850.75)
    })

    it('redondea números y descarta entradas inválidas o fuera de rango', () => {
      expect(parseVenezuelanNumber(12.345)).toBe(12.35)
      expect(parseVenezuelanNumber('abc')).toBe(0)
      expect(parseVenezuelanNumber('')).toBe(0)
      expect(parseVenezuelanNumber(-5)).toBe(0)
      expect(parseVenezuelanNumber(1_000_000_000)).toBe(0)
    })
  })

  describe('extractVenezuelanAmount', () => {
    it('extrae el monto de etiquetas comunes', () => {
      expect(extractVenezuelanAmount('Monto: 500,00')).toBe(500)
      expect(extractVenezuelanAmount('Total: 1.000')).toBe(1000)
      expect(extractVenezuelanAmount('Bs. 1.234,50')).toBe(1234.5)
    })

    it('ignora teléfonos, cédulas y comisiones', () => {
      expect(extractVenezuelanAmount('Pago móvil 0414-123-4567 Monto: 250,00')).toBe(250)
      expect(extractVenezuelanAmount('Cédula V-18.452.910\nMonto: 300,00')).toBe(300)
      expect(extractVenezuelanAmount('Comisión: Bs. 5,00\nMonto: 500,00')).toBe(500)
    })

    it('conserva montos con un solo decimal (comprobante Binance 22966667446877216768)', () => {
      const text = [
        'Detalles de la Orden',
        '+6.93 USDT',
        'Completado',
        'Comprar USDT',
        'Cantidad en fiat Bs 7,446.4',
        'Precio Bs 1,064.589',
        'Cantidad a recibir 6.93 USDT',
        'Comisión -0.06 USDT',
        'Orden número 22966667446877216768',
      ].join('\n')
      expect(extractVenezuelanAmount(text)).toBe(7446.4)
      expect(extractVenezuelanAmount('Bs 7446.4')).toBe(7446.4)
      expect(extractVenezuelanAmount('Bs 7.446,4')).toBe(7446.4)
    })
  })

  describe('extractUsdtAmount', () => {
    it('toma el número grande superior de una compra (= Cantidad a recibir) y descarta la comisión', () => {
      const text = [
        'Detalles de la Orden',
        '+27.2 USDT',
        'Completado',
        'Comprar USDT',
        'Cantidad en fiat Bs 30,000',
        'Precio Bs 1,100.22',
        'Cantidad a recibir 27.20 USDT',
        'Cantidad total 27.26 USDT',
        'Comisión -0.06 USDT',
      ].join('\n')
      expect(extractUsdtAmount(text)).toBe(27.2)
    })

    it('en una venta toma el número grande superior (bruto) y no la cantidad liberada', () => {
      const text = [
        'Detalles de la Orden',
        '-30.22 USDT',
        'Vender USDT',
        'Cantidad en fiat Bs 32,700',
        'Precio Bs 1,083.901',
        'Cantidad total 30.22 USDT',
        'Cantidad liberada 30.16 USDT',
        'Comisión 0.06 USDT',
      ].join('\n')
      expect(extractUsdtAmount(text)).toBe(30.22)
    })

    it('si el número superior no es legible usa la primera cantidad en USDT', () => {
      const text = [
        'Vender USDT',
        'Cantidad en fiat Bs 220,000',
        'Precio Bs 1,092.502',
        'Cantidad total 201.43 USDT',
        'Cantidad liberada 201.37 USDT',
        'Comisión 0.06 USDT',
      ].join('\n')
      expect(extractUsdtAmount(text)).toBe(201.43)
    })

    it('soporta etiquetas en inglés y números directos', () => {
      expect(extractUsdtAmount('You will receive 99.5 USDT')).toBe(99.5)
      expect(extractUsdtAmount(201.43)).toBe(201.43)
      expect(extractUsdtAmount('sin montos')).toBe(0)
    })
  })

  describe('matchBankWithPatterns', () => {
    const patterns = [
      { bankName: 'Banesco', keywords: ['banesco', 'banco universal'], isActive: true },
      { bankName: 'Mercantil', keywords: ['mercantil'], isActive: true },
    ]

    it('devuelve el banco detectado cuando no hay patrones activos', () => {
      expect(matchBankWithPatterns('texto', 'Bancaribe', [])).toBe('Bancaribe')
      expect(matchBankWithPatterns('texto', '', [])).toBe('Desconocido')
    })

    it('normaliza el nombre del banco usando palabras clave activas', () => {
      expect(matchBankWithPatterns('Pago desde BANESCO universal', 'Otro banco', patterns)).toBe('Banesco')
      expect(matchBankWithPatterns('Recibo tpago Mercantil', 'Desconocido', patterns)).toBe('Mercantil')
    })

    it('ignora patrones inactivos', () => {
      const inactive = [{ bankName: 'Banesco', keywords: ['banesco'], isActive: false }]
      expect(matchBankWithPatterns('Banesco', 'Otro banco', inactive)).toBe('Otro banco')
    })

    it('empareja por código SUDEBAN cuando el comprobante no imprime el nombre del banco', () => {
      const bdvPatterns = [{ bankName: 'Venezuela', keywords: ['venezuela'], isActive: true }]
      const text = [
        'Comprobante de operación',
        'Transferencias a terceros',
        '46.050,60 Bs',
        'Operación: 059137179660',
        'Origen: 0102****0981',
        'Destino: 0102****6057',
      ].join('\n')

      expect(matchBankWithPatterns(text, '', bdvPatterns)).toBe('Venezuela')
      expect(matchBankWithPatterns(text, '', [])).toBe('Banco de Venezuela')
    })

    it('prioriza el código de la cuenta de origen sobre una línea Banco de destino', () => {
      const text = [
        'PagomóvilBDV Personas',
        '220.000,00 Bs',
        'Operación: 008274750694',
        'Origen: 0102****0981',
        'Banco: 0105 - BANCO MERCANTIL',
      ].join('\n')
      const patterns = [
        { bankName: 'Mercantil', keywords: ['mercantil'], isActive: true },
        { bankName: 'Venezuela', keywords: ['venezuela'], isActive: true },
      ]
      expect(matchBankWithPatterns(text, 'BANCO MERCANTIL', patterns)).toBe('Venezuela')
    })

    it('no usa el banco del Método de pago como emisor en una captura Binance', () => {
      const patterns = [
        { bankName: 'Binance Compra', keywords: ['binance compra'], isActive: true },
        { bankName: 'Binance Venta', keywords: ['binance venta'], isActive: true },
        { bankName: 'Venezuela', keywords: ['venezuela'], isActive: true },
        { bankName: 'Provincial', keywords: ['provincial'], isActive: true },
      ]
      const compra = [
        'Detalles de la Orden',
        'Comprar USDT',
        'Cantidad total 29.94 USDT',
        'Método de pago 1 Banco de Venezuela VES',
        'Orden número 22964108746606292992',
      ].join('\n')
      expect(matchBankWithPatterns(compra, 'Banco de Venezuela', patterns)).toBe('Binance Compra')

      const venta = [
        'Detalles de la Orden',
        'Vender USDT',
        'Cantidad total 76.32 USDT',
        'Método de pago 1 Mercantil VES',
      ].join('\n')
      expect(matchBankWithPatterns(venta, 'Mercantil', patterns)).toBe('Binance Venta')
    })

    it('no empareja un comprobante bancario con un patrón Binance', () => {
      const patterns = [
        { bankName: 'Binance Compra', keywords: ['binance compra'], isActive: true },
        { bankName: 'Venezuela', keywords: ['venezuela'], isActive: true },
      ]
      const text = [
        'PagomóvilBDV Personas',
        '32.700,00 Bs',
        'Origen: 0102****0981',
        'Banco: 0134 - BANESCO',
        'Concepto: Binance',
      ].join('\n')
      expect(matchBankWithPatterns(text, '', patterns)).toBe('Venezuela')
    })
  })

  describe('matchBankByVisualSignature', () => {
    const signature = (hash: string, aspectRatio = 0.56) => ({
      algorithm: 'dhash-9x8',
      version: 1,
      hash,
      width: 720,
      height: 1280,
      aspectRatio,
    })

    const patterns = [
      {
        id: 'provincial',
        bankName: 'Banco Provincial',
        keywords: ['banco provincial'],
        isActive: true,
        extra: { visualSignature: signature('0000000000000000') },
      },
      {
        id: 'mercantil',
        bankName: 'Mercantil',
        keywords: ['mercantil'],
        isActive: true,
        extra: { visualSignature: signature('ffffffffffffffff') },
      },
    ]

    it('da prioridad al patrón visual aunque el texto mencione otro banco', () => {
      const match = matchBankByVisualSignature(signature('0000000000000001'), patterns)
      expect(match?.bankName).toBe('Banco Provincial')
      expect(match?.distance).toBe(1)
      expect(match?.similarity).toBeGreaterThan(0.98)
    })

    it('ignora patrones inactivos y firmas ausentes', () => {
      const inactive = patterns.map((pattern) => ({ ...pattern, isActive: false }))
      expect(matchBankByVisualSignature(signature('0000000000000000'), inactive)).toBeNull()
      expect(matchBankByVisualSignature(signature('0000000000000000'), [{ bankName: 'Mercantil' }])).toBeNull()
    })

    it('no decide cuando dos patrones empatan visualmente', () => {
      const ambiguous = [
        { bankName: 'A', isActive: true, extra: { visualSignature: signature('0000000000001111') } },
        { bankName: 'B', isActive: true, extra: { visualSignature: signature('1111000000000000') } },
      ]
      expect(matchBankByVisualSignature(signature('0000000000000000'), ambiguous)).toBeNull()
    })
  })

  describe('detectReceiptSource', () => {
    it('detecta capturas de Binance por la marca y el token', () => {
      expect(detectReceiptSource('Binance P2P\nOrden completada\nMonto: 100 USDT')).toBe('binance')
      expect(detectReceiptSource('Pago recibido\nTransferencia TRC20\n100 USDT')).toBe('binance')
    })

    it('detecta transferencias y pago móvil de bancos venezolanos', () => {
      expect(detectReceiptSource('Banco: Banesco\nPago móvil\nMonto: Bs. 1.234,50')).toBe('banco')
      expect(detectReceiptSource('Transferencia a terceros\n46.050,60 Bs')).toBe('banco')
    })

    it('confía en la clasificación del modelo cuando el texto no concluye', () => {
      expect(detectReceiptSource('Comprobante de operación', 'binance')).toBe('binance')
      expect(detectReceiptSource('Comprobante de operación', 'banco')).toBe('banco')
      expect(detectReceiptSource('Comprobante de operación')).toBe('desconocido')
    })
  })

  describe('dirección de la operación y desempate Binance', () => {
    const binancePatterns = [
      { id: 'compra', bankName: 'Binance Compra', keywords: ['binance compra'], isActive: true },
      { id: 'venta', bankName: 'Binance Venta', keywords: ['binance venta'], isActive: true },
    ]
    // Texto real de una captura de Binance "Vender USDT" (incluye "comprador",
    // que no debe interpretarse como una compra).
    const binanceVentaText = [
      '22:40',
      'Detalles de la Orden',
      'Completado',
      'Vender USDT',
      'Cantidad en fiat Bs 220.000',
      'Precio Bs 1.092,502',
      'Cantidad total 201.43 USDT',
      'Comisión 0.06 USDT',
      'Método de pago Banco de Venezuela',
      'Orden número 22962555917126279168',
      'Alias del comprador vev',
    ].join('\n')

    it('detecta venta y compra a partir del texto', () => {
      expect(detectOperationDirection('Vender USDT\nCantidad 201 USDT')).toBe('venta')
      expect(detectOperationDirection('Compraste USDT\nPago móvil')).toBe('compra')
      expect(detectOperationDirection('Detalles de la Orden\nUSDT')).toBe('')
    })

    it('no confunde "comprador" con una compra', () => {
      expect(detectOperationDirection(binanceVentaText)).toBe('venta')
    })

    it('prefiere el patrón Binance coherente con la dirección aunque venga en segundo lugar', () => {
      expect(matchBankWithPatterns(binanceVentaText, '', binancePatterns)).toBe('Binance Venta')
    })

    it('corrige el patrón visual cuando el texto indica la dirección opuesta', () => {
      expect(reconcileBankWithReceiptDirection('Binance Compra', binanceVentaText, binancePatterns)).toBe('Binance Venta')
      const structured = structurePlainOcrText(binanceVentaText, binancePatterns, 'Binance Compra')
      expect(structured.bancoOrigen).toBe('Binance Venta')
      expect(structured.montoUsdt).toBe(201.43)
    })

    it('extrae la referencia como Orden número en capturas Binance', () => {
      const structured = structurePlainOcrText(binanceVentaText, binancePatterns)
      expect(structured.referencia).toBe('22962555917126279168')
    })

    it('extrae Alias del comprador/vendedor y lo guarda como cliente Binance', () => {
      expect(extractBinanceCounterparty(binanceVentaText)).toBe('vev')
      const structured = structurePlainOcrText(binanceVentaText, binancePatterns)
      expect(structured.counterpartyAlias).toBe('vev')
    })

    it('extrae Apodo del vendedor/comprador como cliente Binance', () => {
      const compraText = [
        'Detalles de la Orden',
        '+27.20 USDT',
        'Comprar USDT',
        'Cantidad a recibir 27.20 USDT',
        'Apodo del vendedor P2P-1125e0rg',
        'Necesito ayuda',
      ].join('\n')
      expect(extractBinanceCounterparty(compraText)).toBe('P2P-1125e0rg')
      const structured = structurePlainOcrText(compraText, binancePatterns)
      expect(structured.counterpartyAlias).toBe('P2P-1125e0rg')

      expect(extractBinanceCounterparty('Apodo del comprador CryptoVendedor99')).toBe('CryptoVendedor99')
      expect(extractBinanceCounterparty('Alias del comprador\nvev')).toBe('vev')
    })
  })

  describe('structurePlainOcrText', () => {
    it('estructura monto, fecha, referencia y banco del texto OCR', () => {
      const text = [
        'Comprobante de pago',
        'Banco: Banesco',
        'Monto: Bs. 1.234,50',
        'Fecha: 15/03/2026',
        'Referencia: 123456789',
      ].join('\n')

      const result = structurePlainOcrText(text, [])
      expect(result.monto).toBe(1234.5)
      expect(result.fecha).toBe('2026-03-15')
      expect(result.referencia).toBe('123456789')
      expect(result.bancoOrigen).toBe('Banesco')
      expect(result.bancoDestino).toBe('Desconocido')
      expect(result.confianza).toBe('85%')
      expect(result.origenComprobante).toBe('banco')
      expect(result.textoIdentificado).toContain('Banco: Banesco')
    })

    it('marca como Binance una captura de USDT', () => {
      const text = 'Binance\nPago P2P\nMonto: 100 USDT\nVES 5.200,00'
      expect(structurePlainOcrText(text, []).origenComprobante).toBe('binance')
    })

    it('respeta el banco impuesto por la comparación visual', () => {
      const text = 'Banco: Mercantil\nMonto: 100,00\nReferencia: 123456789'
      const result = structurePlainOcrText(text, [], 'Banco Provincial')
      expect(result.bancoOrigen).toBe('Banco Provincial')
      expect(result.bankMatchSource).toBe('visual-pattern')
    })

    it('ignora un patrón visual de Binance cuando el comprobante es bancario', () => {
      const text = [
        'Operación exitosa',
        'Tipo de operación',
        'Transferencia a terceros BBVA Provincial',
        'Monto transferido Bs. 200.000,00',
        'Banco BANCO PROVINCIAL BANCO UNIVERSAL',
        'Referencia 123456789',
      ].join('\n')
      const patterns = [{ bankName: 'Provincial', keywords: ['provincial'], isActive: true }]
      const result = structurePlainOcrText(text, patterns, 'Binance Compra')
      expect(result.bancoOrigen).toBe('Provincial')
      expect(result.bankMatchSource).toBe('text-pattern')
    })

    it('conserva el patrón visual de Binance en una captura de Binance', () => {
      const text = 'Binance P2P\nComprar USDT\nCantidad total 25.79 USDT\nMonto Bs 27.900,00'
      const result = structurePlainOcrText(text, [], 'Binance Compra')
      expect(result.bancoOrigen).toBe('Binance Compra')
      expect(result.bankMatchSource).toBe('visual-pattern')
    })

    it('no toma el banco del Método de pago como emisor en una captura Binance', () => {
      const text = [
        'Detalles de la Orden',
        'Comprar USDT',
        'Cantidad total 29.94 USDT',
        'Método de pago 1 Banco de Venezuela VES',
        'Orden número 22964108746606292992',
      ].join('\n')
      const patterns = [
        { bankName: 'Binance Compra', keywords: ['binance compra'], isActive: true },
        { bankName: 'Binance Venta', keywords: ['binance venta'], isActive: true },
        { bankName: 'Venezuela', keywords: ['venezuela'], isActive: true },
      ]
      const result = structurePlainOcrText(text, patterns)
      expect(result.bancoOrigen).toBe('Binance Compra')
      expect(result.origenComprobante).toBe('binance')
    })

    it('descarta un patrón visual bancario en una captura Binance', () => {
      const text = [
        'Detalles de la Orden',
        'Vender USDT',
        'Cantidad total 76.32 USDT',
        'Método de pago 1 Mercantil VES',
      ].join('\n')
      const patterns = [
        { bankName: 'Binance Venta', keywords: ['binance venta'], isActive: true },
        { bankName: 'Mercantil', keywords: ['mercantil'], isActive: true },
      ]
      const result = structurePlainOcrText(text, patterns, 'Mercantil')
      expect(result.bancoOrigen).toBe('Binance Venta')
      expect(result.bankMatchSource).toBe('text-pattern')
    })

    it('no usa el banco del bloque Destino como banco emisor', () => {
      const text = [
        'Operación en proceso',
        'Tipo de operación',
        'Transferencia a otro banco',
        'Origen',
        'CORRIENTE',
        '1711',
        'Monto a transferir',
        'Bs. 66.000,00',
        'Destino',
        'Manuel Monterrey',
        '2073',
        'Banco',
        'BANESCO BANCO COMERCIAL, C.A',
        'Concepto',
        'Pag',
      ].join('\n')
      const patterns = [
        { bankName: 'Provincial', keywords: ['provincial'], isActive: true },
        { bankName: 'Banesco', keywords: ['banesco'], isActive: true },
      ]
      const result = structurePlainOcrText(text, patterns, 'Binance Compra')
      expect(result.bancoOrigen).toBe('Desconocido')
      expect(result.bancoDestino).toBe('Banesco')
    })

    it('conserva el banco emisor explícito y separa el banco destino', () => {
      const text = [
        'Banco: BBVA Provincial',
        'Monto: Bs. 10.000,00',
        'Destino',
        'Jesus Rodriguez',
        'Banco',
        'BANESCO BANCO COMERCIAL, C.A',
        'Concepto',
        'Pago',
      ].join('\n')
      const patterns = [
        { bankName: 'Provincial', keywords: ['provincial'], isActive: true },
        { bankName: 'Banesco', keywords: ['banesco'], isActive: true },
      ]
      const result = structurePlainOcrText(text, patterns)
      expect(result.bancoOrigen).toBe('Provincial')
      expect(result.bancoDestino).toBe('Banesco')
    })

    it('usa la referencia personalizada de un patrón activo coincidente', () => {
      const text = 'Banco: Banesco\nMonto: 100,00\nSecuencia: 987654321'
      const patterns = [{
        bankName: 'Banesco',
        referenceRegex: 'Secuencia:\\s*(\\d+)',
        isActive: true,
      }]
      expect(structurePlainOcrText(text, patterns).referencia).toBe('987654321')
    })

    it('identifica Banco de Venezuela por el código de cuenta de origen', () => {
      const text = [
        'Comprobante de operación',
        'Transferencias a terceros',
        '46.050,60 Bs',
        'Fecha: 03/12/2026',
        'Operación: 059137179660',
        'Origen: 0102****0981',
        'Destino: 0102****6057',
      ].join('\n')
      const patterns = [{ bankName: 'Venezuela', keywords: ['venezuela'], isActive: true }]
      const result = structurePlainOcrText(text, patterns)
      expect(result.bancoOrigen).toBe('Venezuela')
    })
  })

  describe('configuración exportada', () => {
    it('expone los endpoints y modelos por proveedor', () => {
      expect(DEFAULT_OCR_ENDPOINTS.openai).toBe('https://api.openai.com/v1/chat/completions')
      expect(DEFAULT_OCR_ENDPOINTS.ocrspace).toBe('https://api.ocr.space/parse/image')
      expect(DEFAULT_OCR_ENDPOINTS.tesseract).toBe('local')
      expect(DEFAULT_OCR_MODELS.openai).toBe('gpt-4o-mini')
      expect(DEFAULT_OCR_MODELS.tesseract).toBe('spa+eng')
    })

    it('expone umbrales y reglas de enrutado concretos', () => {
      expect(DEFAULT_OCR_THRESHOLDS.ocrConfidenceMin).toBe(0.8)
      expect(DEFAULT_OCR_THRESHOLDS.requireReferenceMatch).toBe(true)
      expect(DEFAULT_OCR_THRESHOLDS.maxAmount).toBe(999999999.99)
      expect(DEFAULT_AI_ROUTING_RULES).toEqual({
        receipt: 'ocrspace',
        document: 'openai',
        fallback: 'tesseract',
      })
    })

    it('marca Tesseract como proveedor interno sin clave de usuario', () => {
      expect(INTERNAL_OCR_CONFIG.tesseract.requiresUserKey).toBe(false)
      expect(INTERNAL_OCR_CONFIG.tesseract.internalLicense).toBe(true)
      expect(getInternalOcrConfig('tesseract')).toBe(INTERNAL_OCR_CONFIG.tesseract)
      expect(getInternalOcrConfig('inexistente')).toBeNull()
    })
  })

  describe('preprocessReceiptImage', () => {
    it('amplía comprobantes pequeños a PNG en escala de grises para evitar confundir dígitos', async () => {
      const source = createTestReceiptPngBuffer() // 320x120
      const result = await preprocessReceiptImage(source, 'image/png')
      expect(result.mimeType).toBe('image/png')
      expect(result.buffer.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      expect(result.buffer.readUInt32BE(16)).toBe(640)
      expect(result.buffer.readUInt32BE(20)).toBe(240)
    })

    it('conserva la imagen original si el procesamiento falla', async () => {
      const invalid = Buffer.from('no-es-una-imagen')
      const result = await preprocessReceiptImage(invalid, 'image/jpeg')
      expect(result.buffer).toBe(invalid)
      expect(result.mimeType).toBe('image/jpeg')
    })
  })

  describe('createTestReceiptPngBuffer', () => {
    it('genera un PNG válido de 320x120 sin invocar Tesseract', () => {
      const buffer = createTestReceiptPngBuffer()
      expect(Buffer.isBuffer(buffer)).toBe(true)
      expect([...buffer.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      expect(buffer.readUInt32BE(16)).toBe(320)
      expect(buffer.readUInt32BE(20)).toBe(120)
    })
  })
})
