# AGENT_CHECKPOINT - memoria de ejecucion

> Reglas completas: AGENTS.md -> "Checkpoint de ejecucion". Archivo conciso; sin logs.

## Estado actual
- **ID / tarea:** `CREDIFLUX-ECOM-KPI-GANANCIA-P2P-ALINEACION`
- **Actualizado:** 2026-12-16T21:30:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Alinear verticalmente el monto de los 6 KPI de e-commerce (títulos de 1 vs 2 líneas) | completado | `app/page.jsx`: `min-h-[2rem]` en cabeceras de las 6 tarjetas KPI |
| 2 | Verificación | completado | `app/page.test.ts` 27/27 OK; `tsc --noEmit` OK |
| 3 | Commit + push + deploy | completado | Commit `b42ba` en `main` pusheado a `origin/main`; Vercel producción READY (`crediflux-nk9q5hzjk-oswaldo-serrano`) → https://crediflux-app.vercel.app (`/api/health` HTTP 200) |

### Próximo paso inmediato
- Ninguno. Cambio desplegado en producción.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-ECOM-OCR-MONTO-DECIMALES`
- **Actualizado:** 2026-12-16T21:15:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Aceptar montos con 1 decimal en el extractor regex (caso `Bs 7,446.4` truncado a 7446) | completado | `server/services/ocr.js`: `numberShape` en `extractVenezuelanAmount` ahora admite 1–2 decimales con lookahead `(?![0-9])` |
| 2 | Pruebas del extractor con el comprobante Binance de referencia `22966667446877216768` | completado | `server/services/ocr.test.ts`: caso con `Bs 7,446.4` + formatos `Bs 7446.4` y `Bs 7.446,4`; 46/46 OK |
| 3 | Verificación | completado | `tsc --noEmit` OK |
| 4 | Corrección del registro histórico `375b6c38` (ref `22966667446877216768`) | completado | Supabase: `amount_bs` 7446 → 7446.4, `raw_ocr.monto` 7446.4, `metadata.operationRate` 1074.5166, `quantityUsd` 6.93 |
| 5 | Commit + push + deploy | completado | Commit `6671f` en `main` pusheado a `origin/main`; Vercel producción READY `dpl_HMYa493RxohFTEVVD3JLA52pNWyU` → https://crediflux-app.vercel.app (`/api/health` HTTP 200) |

### Próximo paso inmediato
- Ninguno. Cambio desplegado en producción.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-ECOM-KPI-COMPRAS-VENTAS-USD`
- **Actualizado:** 2026-12-16T11:55:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Total Compras/Ventas usan el Monto USD real de cada fila (manual = Monto USDT; OCR = Bs/BCV de su fecha), con fallback BCV por fila | completado | `app/page.jsx`: `txUsdAmount` + `calcComprasUSD`/`calcVentasUSD`; tarjetas muestran esos valores en USD; Bs se mantiene como suma de `amountBs` |
| 2 | Verificación | completado | `app/page.test.ts` actualizado; 27/27 OK; `tsc --noEmit` OK |
| 3 | Commit + push + deploy | completado | Commit `2ae74` en `main` pusheado a `origin/main`; Vercel producción READY `dpl_CWHTyEhTRkuRfXJGRQLwwpJt1e9P` → https://crediflux-app.vercel.app (`/api/health` HTTP 200) |

### Próximo paso inmediato
- Ninguno. Tarea desplegada en producción.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-ECOM-KPI-P2P-FORMATO`
- **Actualizado:** 2026-12-16T11:50:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | KPI Ganancia P2P: quitar monto en Bs y descripción "Capital recuperado/consumido" | completado | `app/page.jsx`: tarjeta Ganancia P2P muestra solo USD y debajo "Ganancias P2P" con `text-sm font-bold text-slate-400` igual que Ganancia Cambios |
| 2 | Actualizar pruebas | completado | `app/page.test.ts`: valida "Ganancias P2P" y ausencia de "Capital recuperado/consumido"; 27/27 OK, `tsc --noEmit` OK |

### Próximo paso inmediato
- Ninguno. Pendiente commit/deploy si se solicita.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-DASH-ROI-PATRIMONIO`
- **Actualizado:** 2026-12-16T11:40:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Subtítulo KPI Rendimiento/Ganancias = "Ganancias financiamientos y Ecommerce" | completado | `app/page.jsx` |
| 2 | ROI sobre patrimonio = capital financiamientos (`operatingCapital.available`) + capital P2P (`capitalP2PUsd`) | completado | `modules/dashboard/metrics.ts`: `patrimonioInvertidoUsd`; `app/page.jsx`: etiqueta "ROI sobre patrimonio" |
| 3 | Verificación | completado | `modules/dashboard/metrics.test.ts` y `app/page.test.ts`: 35/35 OK; `tsc --noEmit` OK |

### Próximo paso inmediato
- Ninguno. Pendiente commit/deploy si se solicita.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-ECOM-MANUAL-USD-USDT`
- **Actualizado:** 2026-12-16T11:35:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Registro manual envía Monto USDT como `amountUsd` | completado | `app/page.jsx`: `handleManualRecordSubmit` payload agrega `amountUsd: amountUsdt` (POST y PATCH) |
| 2 | Backend usa el Monto USD declarado también al editar (PATCH) | completado | `app/api/ecommerce-handler/route.ts`: PATCH valida `payload.amountUsd` y lo guarda como `amountUSD`; si no viene usa Bs/BCV |
| 3 | Verificación | completado | `route.test.ts` (casos POST/PATCH manual) + `page.test.ts`: 40/40 OK; `tsc --noEmit` OK |

### Próximo paso inmediato
- Ninguno. Pendiente commit/deploy si se solicita.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-ECOM-OCR-IMG-PREPROCESS`
- **Actualizado:** 2026-12-16T11:20:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Preprocesar imagen de comprobante antes del OCR (ampliar hasta 2x, gris, normalizar, enfoque, PNG) | completado | `server/services/ocr.js`: `preprocessReceiptImage` con `sharp` + fallback a imagen original; aplicado a OCR.space y Tesseract; `package.json`/lock declaran `sharp` |
| 2 | Reforzar transcripción exacta de dígitos en proveedores de visión | completado | `server/services/ocr.js`: instrucción en SYSTEM_PROMPT para verificar dígito a dígito y evitar confusiones 6/8, 0/9, 3/5, 1/7 |
| 3 | Verificación | completado | `server/services/ocr.test.ts`: 45/45 OK (nuevas pruebas de preprocesado y fallback); `tsc --noEmit` OK |

### Próximo paso inmediato
- Ninguno. Pendiente commit/deploy si se solicita.

## Estado actual (anterior)
- **ID / tarea:** `CREDIFLUX-DASH-KPI-GANANCIAS-ACUMULADO`
- **Actualizado:** 2026-12-16T11:05:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | KPI Rendimiento/Ganancias = ganancias netas acumuladas de financiamientos + ganancia P2P + ganancia de cambios de e-commerce | completado | `modules/dashboard/metrics.ts`: `rendimientoUsd` acumulado (ganancias reinvertidas + `capitalP2PProfitUsd` + `capitalP2PChangesUsd`), ROI sobre el acumulado; `app/page.jsx`: subtítulo actualizado |
| 2 | Verificación | completado | `modules/dashboard/metrics.test.ts` (nuevo caso acumulado) + `app/page.test.ts`: 35/35 OK; `tsc --noEmit` OK |
| 3 | Desglose CAPITAL P2P bajo el monto (Patrimonio, Ganancia P2P, Ganancia Cambios) estilo CAPITAL FINANCIAMIENTOS | completado | `modules/dashboard/metrics.ts`: exporta `capitalP2PRegisteredUsd/ProfitUsd/ChangesUsd` redondeados; `app/page.jsx`: chips verticales bajo el KPI; tests actualizados; 35/35 tests y `tsc --noEmit` OK |

### Próximo paso inmediato
- Ninguno. Pendiente commit/deploy si se solicita.

## Estado anterior
- **ID / tarea:** `CREDIFLUX-ECOM-MANUAL-USDT-RATE`
- **Actualizado:** 2026-12-15T20:25:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `completado`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Registro manual: campo Monto USDT junto a Monto en Bs y quitar Tasa operacion | completado | `app/page.jsx`: `createEmptyManualRecord.amountUsdt`, grid 2 columnas Bs/USDT, Comision a ancho completo, campo Tasa operacion eliminado |
| 2 | Resumen con Fecha, Tasa P2P (Bs/USDT) y Monto USD estimado | completado | `app/page.jsx`: `manualP2pRate = amountBs / amountUsdt` y bloque de resumen reestructurado |
| 3 | Enviar operationRate derivado (Bs/USDT) al backend | completado | `handleManualRecordSubmit`: valida USDT > 0 y envia `operationRate = amountBs/amountUsdt` (backend y quantityUsd sin cambios) |
| 4 | Verificacion | completado | `tsc --noEmit` OK; `app/page.test.ts` + `ecommerce-handler/route.test.ts` 53/53 OK; suite completa 443/445 (2 fallos preexistentes en `app/pago/page.test.jsx`, no relacionados) |
| 5 | Comision junto a Monto USDT | completado | `app/page.jsx`: grid de 3 columnas (Monto en Bs, Monto USDT, Comision Bs); tsc OK y 53/53 tests OK |
| 6 | Resumen: quitar Monto USD estimado y renombrar a "Tasa P2P" | completado | `app/page.jsx`: resumen queda Fecha + Tasa P2P; eliminadas variables `manualBcvRate`/`manualUsdPreview`; tsc OK y 53/53 tests OK |
| 7 | Quitar descripcion bajo el titulo del modal | completado | `app/page.jsx`: eliminado parrafo bajo "Registro manual"/"Editar registro P2P"; tsc OK y 53/53 tests OK |
| 8 | Banco emisor como lista y Tasa P2P a 2 decimales | completado | `app/page.jsx`: select con Provincia, Venezuela, Banesco, Mercantil, Bancamiga; `maximumFractionDigits: 2` en la Tasa P2P; tsc OK y 53/53 tests OK |
| 9 | Escaner OCR: quitar descripcion bajo Monto USD | completado | `app/page.jsx`: eliminado parrafo auxiliar del campo Monto USD; tsc OK y 53/53 tests OK |
| 10 | Escaner OCR: checkbox "Tildea si es Pago Movil" bajo Monto USD | completado | `app/page.jsx`: estado `ocrForm.isPagoMovil` + checkbox (solo UI/estado, sin persistencia aun); tsc OK y 53/53 tests OK |
| 11 | Renombrar checkbox a "Selecciona si es Pago Movil" | completado | `app/page.jsx`: solo texto del label; tsc OK y 26/26 tests `page.test.ts` OK |
| 12 | Pago Movil: +0.30% al monto Bs escaneado para Tasa P2P | completado | `app/page.jsx`: envia `isPagoMovil`; `ecommerce-handler/route.ts`: `operationRate = (amountBs*1.003)/amountUsd` y `metadata.isPagoMovil`; test nuevo; tsc OK y 54/54 tests OK |
| 13 | Fix Monto USD en rojo tras procesar comprobante | completado | `app/page.jsx`: al guardar con exito se limpia `ocrExtracted` y `ocrAmountUsdMissing` exige `file` pendiente para marcar rojo; tsc OK y 54/54 tests OK |
| 14 | Tasa P2P de la tabla a 2 decimales | completado | `app/page.jsx`: `maximumFractionDigits: 2` en columna Tasa P2P; tsc OK y 26/26 tests `page.test.ts` OK |
| 15 | Renombrar check a "Aplica si es Pago Movil (0.30%)" | completado | `app/page.jsx`: solo texto del label; tsc OK y 26/26 tests OK |
| 16 | CAPITAL P2P constante en todos los filtros | completado | `app/page.jsx`: `calcCapitalP2PUSD` = capital registrado + ganancias P2P y cambios acumulados historicos (ya no usa el KPI del periodo); test `page.test.ts` actualizado; tsc OK y 26/26 tests OK |
| 17 | Commit + push + deploy | completado | Commit `8582c` en `main` pusheado a `origin/main`; Vercel produccion READY `dpl_3gQU6tehd8xQvfpZcJ8hv717MCvh`, https://crediflux-app.vercel.app (`/api/health` HTTP 200) |
| 18 | Dashboard: KPI Egresos con formato visual de Ingresos | completado | `app/page.jsx`: bloque unico "Consolidado en bolivares" con total Bs + equivalente USD; tsc OK y 26/26 tests OK |
| 19 | Quitar descripcion final del KPI Egresos | completado | `app/page.jsx`: eliminado parrafo "El capital invertido y los financiamientos..."; tsc OK y 26/26 tests OK |
| 20 | Renombrar KPI a CAPITAL FINANCIAMIENTOS | completado | `app/page.jsx`: label del KPI principal; tsc OK y 26/26 tests OK |
| 21 | CAPITAL FINANCIAMIENTOS acumula ganancias reinvertidas | completado | `modules/capital/operating-capital.ts`: `accumulatedProfit` suma al disponible; `modules/dashboard/metrics.ts`: intereses acumulados; subtitulo actualizado; tests 41/41 OK y suite 444/446 (2 fallos preexistentes en `app/pago`); pendiente commit/deploy |
| 22 | CAPITAL FINANCIAMIENTOS excluye e-commerce | completado | Solo intereses de financiamientos como ganancia reinvertida; eliminado chip/detalle E-commerce y `ecommerceNetProfit` de `operating-capital`; tests actualizados (metrics available 6730); tsc OK y 41/41 tests OK |
| 23 | Quitar descripcion bajo el monto del KPI | completado | `app/page.jsx`: eliminado "Patrimonio + ganancias reinvertidas - prestamos - inventario"; tsc OK y 26/26 tests OK |
| 24 | Sustituir KPI Flujo del periodo por CAPITAL P2P | completado | `modules/dashboard/metrics.ts`: nuevo `capitalP2PUsd` (capital_p2p registrado + compras-ventas acumulado + cambios); `app/page.jsx`: tarjeta indigo con icono Wallet y sin descripcion, `flujoNetoUsd` fuera del destructuring; tsc OK y 33/33 tests OK; commit `f4709` y deploy produccion OK |
| 25 | KPI Ganancias Pendientes en Financiamientos y Deudas | completado | `app/page.jsx`: 5.ª tarjeta usa `pendingProfit` (ganancia proyectada proporcional al saldo pendiente de la cartera activa), grid `xl:grid-cols-5`; test nuevo en `app/page.test.ts`; tsc OK y 27/27 tests OK; commit `4d882` y deploy produccion OK |
| 26 | Subtitulos verticales en KPI CAPITAL FINANCIAMIENTOS | completado | `app/page.jsx`: contenedor de chips cambiado a `flex flex-col items-start gap-1.5` (Patrimonio / Prestamos / Inventario en columna); tsc OK y 27/27 tests OK; pendiente commit/deploy |

### Proximo paso inmediato
- Ninguno. Local, GitHub y Vercel sincronizados.

## Estado actual
- **ID / tarea:** `CREDIFLUX-ECOM-MANUAL-USDT-RATE`
- **Actualizado:** 2026-12-15T00:00:00-04:00 - **Modelo/agente:** DeepSeek V4.1 Flash (opencode)
- **Estado general:** `en_progreso`

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Registro manual: campo Monto USDT junto a Monto en Bs y quitar Tasa operacion | pendiente | `app/page.jsx` modal Registro manual |
| 2 | Resumen con Fecha, Tasa P2P (Bs/USDT) y Monto USD estimado | pendiente | `app/page.jsx` vista previa |
| 3 | Enviar operationRate derivado (Bs/USDT) al backend | pendiente | `handleManualRecordSubmit` |
| 4 | Verificacion | pendiente | `tsc --noEmit` + tests |

### Proximo paso inmediato
- Editar `app/page.jsx`: estado `amountUsdt` y campos del modal.

## Estado actual
- **ID / tarea:** `CREDIFLUX-QA-FIXES-P0-P1`
- **Actualizado:** 2026-12-13T10:38:00-04:00 · **Modelo/agente:** Big Pickle (opencode)
- **Estado general:** `completado` (QA-001…QA-008 aplicados y verificados; nuevo fix OCR + commit + push + deploy)

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | QA-001 token obligatorio | completado | `app/api/lead-requests/route.js`: `requirePublicOwner` + guard `lookupDni`; fallback solo `isLegacyAuthAllowed()`; tests env mockeado |
| 2 | QA-002 rate limit | completado | `server/security/rate-limit.ts` + `proxy.ts` (429 + Retry-After + no-store); `binance-p2p?force=1` exige sesión en prod |
| 3 | QA-003 contraste claro | completado | `globals.css`: remapeo sky/cyan/blue/indigo/teal + text-slate-50; slate ya cubierto (bed6d) |
| 4 | QA-005/006 a11y | completado | `app/page.jsx`: Tab trap + foco inicial + restauración al disparador; 3 `aria-label="Cerrar"` |
| 5 | QA-004 errores genéricos | completado | `payment-link`, `lead-requests` y `binance-p2p` registran el detalle en logs y devuelven texto público genérico |
| 6 | QA-007 CSP | completado | `next.config.mjs`: CSP estática (`default-src 'self'`, `object-src 'none'`, Supabase + dolarapi en `connect-src`); e2e valida la cabecera |
| 7 | QA-008 MIME por firma | completado | `server/security/image-signature.ts` (PNG/JPEG/WebP por magic bytes, rechaza SVG/HTML/MIME falsificado) usado en `payment-link`, `ecommerce-handler` y `receipt-patterns` |
| 8 | Fix OCR fecha registro | completado | `app/page.jsx` + `app/api/ecommerce-handler/route.ts`: la fecha del registro ahora es la del sistema al cargar la imagen, no la impresa en el comprobante; `todayLocalIso()` como default; operador puede ajustarla manualmente |
| 9 | Verificación | completado | `tsc --noEmit` OK; 58 archivos / 445 tests OK; `next build` OK; e2e 3/3 OK |
| 10 | Commit + push + deploy | completado | Commit `af949` en `main` pusheado a `origin/main`; Vercel producción `crediflux-app` READY (dpl_CbKKmcQEpN9k4wrqnSxC5jAzHJ4u), https://crediflux-app.vercel.app (HTTP 200 en `/api/health`) |

### Próximo paso inmediato
- Ninguno. QA P0/P1/P2 + fix OCR fecha desplegado en producción.

## Estado anterior (histórico)
- **ID / tarea:** `CREDIFLUX-ECOM-RENAME-TX-LOG`
- **Actualizado:** 2026-12-09T22:43:00-04:00 · **Modelo/agente:** gpt-5.4-mini (opencode)
- **Estado general:** `completado` (commit pusheado y desplegado)

### Plan tarea actual
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Renombrar título de la tabla | completado | `app/page.jsx`: "Registro Cronológico de Transacciones" → "Registros de Transacciones" |
| 2 | Verificación | completado | `app/page.test.ts` 25/25 OK |
| 3 | Filtro Fecha inicio/Fecha fin/Limpiar en Registros de Transacciones | completado | `app/page.jsx`: estados `txStartDate`/`txEndDate`, filtro por rango sobre `tx.date`/`createdAt`, reset de paginación y UI espejo de Historial de Cambios |
| 4 | Verificación | completado | `tsc --noEmit` OK; `app/page.test.ts` 25/25 OK |
| 5 | Renombrar bloque de cálculos y quitar descripción | completado | `app/page.jsx`: título "Resumen Financiero"; eliminado párrafo de totales/balance |
| 6 | Invertir orden de botones en Resumen Financiero | completado | `app/page.jsx`: ahora "Registro Capital P2P" aparece antes que "Registro de Cambios" |
| 7 | Mover Historial de Cambios a Resumen Financiero | completado | `app/page.jsx`: botón retirado de Registros de Transacciones y colocado junto a "Registro de Cambios" (icono `History`) |
| 8 | Orden por defecto de Registros de Transacciones: fecha reciente primero | completado | `app/page.jsx`: `txSortField='date'`, `txSortDir='desc'`; orden por `date` con fallback a `createdAt` |
| 9 | Registros de Transacciones: mostrar solo el día actual por defecto | completado | `app/page.jsx`: `txStartDate`/`txEndDate` inicializados con `todayLocalIso()`; "Limpiar" restaura ese rango y limpia búsqueda |
| 10 | Falso positivo visual "Binance Compra" en comprobantes bancarios | completado | `server/services/ocr.js`: `resolveTrustedVisualBank` descarta patrones Binance si el comprobante es bancario (aplicado a heurístico, OpenAI y Gemini); `shared/lib/visual-signature.js`: umbral 12→10 bits; 3 pruebas nuevas |
| 11 | Corrección de datos históricos mal clasificados | completado | Supabase: `c2a84ec8` y `63433b43` → `Provincial`; `21775dff` corregido luego a `Provincial` (ver paso 16); `raw_ocr.originalBancoOrigen` conserva el valor previo |
| 12 | Verificación | completado | `tsc --noEmit` OK; suite completa 53 archivos / 408 tests OK |
| 13 | Edición rápida (Tipo + Monto USD) en Registros de Transacciones | completado | `app/page.jsx`: botón editar (sky) junto a eliminar, modal pequeño con Tipo/Monto USD, estado `txQuickEdit`; `ecommerce-handler/route.ts`: rama `quickEdit` en PATCH (sin exigir banco/referencia); 2 tests nuevos |
| 14 | Verificación | completado | `tsc --noEmit` OK; suite completa 410 tests OK |
| 15 | Banco emisor tomado del bloque Destino (Banesco en captura Provincial) | completado | `server/services/ocr.js`: `splitReceiptBankSections` separa origen/destino; el banco bajo "Destino" se guarda como `bancoDestino` y nunca como emisor; filtro de líneas genéricas; 2 tests nuevos |
| 16 | Corrección del registro `21775dff…` | completado | Supabase: `bank_origin` Banesco → Provincial; `raw_ocr.bancoOrigen=Provincial`, `bancoDestino=Banesco`, `bankMatchSource=manual-correction` |
| 17 | Verificación | completado | `tsc --noEmit` OK; suite completa 412 tests OK |
| 18 | Análisis KPI Capital P2P vs Ganancia P2P + Cambios | completado | Sin cambios de código. Datos actuales: capital 994.50 (reg. 1000 + compras 1063.15 − ventas 1068.65); cambios +13.86; KPI combinado +8.36. Recomendación: no sumar el combinado (duplicaría −5.50); si se incluyen cambios, sumar solo Ganancia Cambios → 1008.36 |
| 19 | Capital P2P incluye Ganancia P2P + Cambios anual | completado | `app/page.jsx`: `calcCapitalP2PUSD = registrado + (compras−ventas + ganancia cambios) del año en curso`, independiente del filtro de período; subtítulo "Registrado + Ganancia P2P + Cambios (año YYYY)"; test actualizado |
| 20 | Verificación | completado | `tsc --noEmit` OK; suite completa 412 tests OK |
| 21 | Equivalente USD de KPIs Compras/Ventas en Bs por fila y tasa BCV de su fecha | completado | `app/page.jsx`: `bsToUsdAtTransactionDate` (amountBs / resolveTxBcvRate por registro) y totales `calcComprasBsUSD`/`calcVentasBsUSD` usados en las tarjetas; no se divide el acumulado Bs entre una tasa única; test nuevo |
| 22 | Verificación | completado | `tsc --noEmit` OK; suite completa 413 tests OK |
| 23 | Descripción KPI Capital P2P | completado | `app/page.jsx`: subtítulo cambiado a "Ganancias P2P - Cambios"; test actualizado. La fórmula sigue sumando la ganancia de cambios (confirmar si debe restar) |
| 24 | Columna Tipo muestra solo COMPRA/VENTA | completado | `app/page.jsx`: badge de tipo simplificado y opciones del filtro a "COMPRA"/"VENTA" para reducir ancho de la tabla |
| 25 | Quitar botón de edición de registro manual de la tabla | completado | `app/page.jsx`: eliminado botón/manejador `openEditManualRecord`; queda solo edición rápida (tipo + monto USD) y eliminar |
| 26 | Truncar columna Referencia para evitar scroll horizontal | completado | `app/page.jsx`: celda con `max-w-[84px] truncate` + `title` (referencia completa al pasar el cursor) y ancho fijo de encabezado `w-[96px]` |
| 27 | Verificación final | completado | `tsc --noEmit` OK; suite completa 53 archivos / 413 tests OK |
| 28 | Capital P2P = capital registrado + KPI amarillo (Ganancia P2P + Cambios) | completado | `app/page.jsx`: `calcCapitalP2PUSD = calcCapitalP2PRegisteredUSD (histórico) + calcGananciaP2PCambiosUSD (KPI ámbar del período)`; eliminado el bloque anual; test actualizado |
| 29 | Verificación | completado | `tsc --noEmit` OK; suite completa 413 tests OK |
| 30 | Actualizar local/remoto/GitHub/Supabase/Vercel | completado | Commit `f72e9` (`feat(ecommerce): capital P2P con KPI amber, USD por fila BCV y ajustes de tabla/OCR`) pusheado a `origin/main` (GitHub). Supabase remoto `vcsfrmmntmljeikidbkh` verificado: migraciones locales/remotas alineadas (hasta `20261202000100`), conexión OK, correcciones `c2a84ec8/63433b43/21775dff` presentes. Vercel producción `crediflux-app` desplegado (Ready): https://crediflux-app.vercel.app (deploy `crediflux-et8yme9rt-oswaldo-serrano.vercel.app`, HTTP 200). |

## Próximo paso inmediato (Next Action)
- Ninguno. Local, GitHub, Supabase y Vercel sincronizados.

## Historial
- `CREDIFLUX-ECOM-OCR-BINANCE-APODO-CLIENTE` (apodo del vendedor → columna Cliente + 10 registros): completado 2026-12-13T09:14:12-04:00
- `CREDIFLUX-ECOM-OCR-BINANCE-USD-TOP-AMOUNT` (monto USD = número grande superior + 10 registros): completado 2026-12-13T09:03:31-04:00
- `CREDIFLUX-ECOM-OCR-BINANCE-PAYMENT-BANK` (banco emisor en capturas Binance + 11 registros reparados): completado 2026-12-12
- `CREDIFLUX-ECOM-BINANCE-CLIENTE` (alias contraparte + columna Cliente): completado 2026-12-06T04:25:00+00:00
- `CREDIFLUX-ECOM-BINANCE-ORDER-REF` (referencia = Orden número Binance): completado 2026-12-06T04:15:00+00:00
- `CREDIFLUX-ECOM-CHANGE-PERCENTAGES` (5% y 6% en cambios): completado 2026-12-06T04:10:00+00:00
- `CREDIFLUX-ECOM-CHANGE-USDT-OPTION` (USDT en origen/destino de cambios): completado 2026-12-06T04:05:00+00:00
- `CREDIFLUX-ECOM-DAY-FILTER-LOCALDATE` (filtro día/mes usa fecha local): completado 2026-12-06T04:00:00+00:00
- `CREDIFLUX-ECOM-P2P-RATE-REFERENCE` (referencia 1% tasa P2P): completado 2026-12-06T03:55:00+00:00
- `CREDIFLUX-ECOM-CALC-WEEK-FILTER` (filtro Semana en módulo de cálculos): completado 2026-12-06T03:50:00+00:00
- `CREDIFLUX-ECOM-CAPITAL-P2P` (capital P2P + KPI + Ganancia P2P coherente en USD/Bs): completado 2026-12-06T03:45:00+00:00
- `CREDIFLUX-ECOM-OCR-BINANCE-USDT-AMOUNT` (Monto USD = USDT del comprobante): completado 2026-12-06T03:35:00+00:00
- `CREDIFLUX-ECOM-OCR-BINANCE-DIRECTION` (desempate Binance Venta/Compra por texto): completado 2026-12-06T03:20:00+00:00
- `CREDIFLUX-ECOM-OCR-SOURCE-P2P` (detección origen, Monto USD condicional, Tasa P2P): completado 2026-12-05T23:15:00-04:00
- `CREDIFLUX-ECOM-P2P-WAC` (revert KPI P2P a fórmula anterior): completado 2026-12-05T00:47:00-04:00

## Plan (pasos atómicos)
| # | Paso | Estado | Artefacto / resultado |
|---|------|--------|-----------------------|
| 1 | Módulo compartido de calendario de pago + tests | completado | `modules/products/payment-schedule.ts` + `.test.ts` |
| 2 | Migración y `schema.sql` (3 columnas) | completado | `supabase/migrations/20261202000100_product_payment_schedule.sql` aplicada al remoto; `supabase/schema.sql`; `shared/types/database.ts` |
| 3 | Mapeo de persistencia | completado | `server/persistence/supabase-store.ts` (`SCOPED_COLUMNS`, `mapProduct`, `productRow`) |
| 4 | API productos: validar/persistir programación | completado | `app/api/products-api/route.js` + 6 tests en `route.test.ts` |
| 5 | UI en modal Registro de Productos | completado | `app/page.jsx` (estado, reset, select dinámico, validación, payload) |
| 6 | Pruebas y verificación | completado | 51 archivos / 364 tests; `tsc --noEmit`; `next build` |
| 7 | Columna "Fecha de pago" en la tabla de productos y ajuste de anchos | completado | `app/page.jsx`: 8 columnas al 100%, `productPaymentScheduleSummary`, `colSpan={8}` |
| 8 | Tabla sin scroll horizontal (siempre visible) | completado | `app/page.jsx`: se quitó `min-w`, anchos 4/23/9/19/14/9/11/11, celdas y acciones responsivas; build OK |
| 9 | Quitar "Notas / condiciones" de Nuevo financiamiento | completado | `components/loans/LoanCreateModal.tsx`: campo eliminado, grid pasa a 2 columnas ("Base e inicial"); tests y build OK |
| 10 | Calendario de pago dinámico en Nuevo financiamiento | completado | `LoanCreateModal.tsx`: día(s) según frecuencia + herencia del producto; `app/page.jsx` valida y envía; `app/api/loans/route.js` valida y guarda en `metadata`; 51 archivos / 368 tests y build OK |
| 11 | Quitar campo "Inicio" del Calendario en Nuevo financiamiento | completado | `components/loans/LoanCreateModal.tsx`: eliminado input `create-start-date`; frecuencia a ancho completo; `startDate` sigue enviándose con valor por defecto; build OK |
| 12 | Quitar columna "Cuotas - Montos" de la tabla de productos del financiamiento | completado | `LoanCreateModal.tsx`: tabla queda en Producto + Stock; test actualizado; build OK |
| 13 | Autocompletar calendario con la fecha de pago del producto preseleccionado | completado | `LoanCreateModal.tsx`: `useEffect` sobre `selectedProductId` aplica frecuencia/días del producto al abrir (incluye solicitudes aprobadas); test agregado; build OK |
| 14 | Rediseño compacto de Nuevo financiamiento | completado | `LoanCreateModal.tsx`: 3 pasos numerados, catálogo sin caja anidada, resumen lateral sticky, ancho `max-w-4xl`, textos auxiliares reducidos; `app/page.test.ts` ajustado; 51 archivos / 369 tests y build OK |
| 15 | Cuotas con interés en DINERO dentro de Nuevo financiamiento | completado | `LoanCreateModal.tsx`: selector de cuotas visible también en efectivo (regresión del rediseño); `app/page.jsx`: guarda tasas de efectivo aunque `finalPrice` sea 0 (`finalPrice > 0 || productFormIsCash`); test agregado; 369 tests y build OK |
| 16 | Quitar aviso de efectivo en Nuevo financiamiento | completado | `LoanCreateModal.tsx`: eliminado el mensaje "Dinero en efectivo: sin inventario..."; el selector de cuotas se mantiene visible; tsc y build OK |
| 17 | Evitar monto base heredado al cambiar de producto | completado | `LoanCreateModal.tsx`: al cambiar a efectivo se limpia `principal` (`switchingProduct`); físico→físico ya recalcula; tests del modal + stateful agregados; 52 archivos / 371 tests y build OK |
| 18 | Quitar encabezado "Interés" en Condiciones de pago | completado | `LoanCreateModal.tsx`: eliminado label e icono Coins; se conservan Modalidad y Tasa; build OK |
| 19 | Quitar Modalidad, Tasa y desbloqueo de tasa en Nuevo financiamiento | completado | `LoanCreateModal.tsx`: bloque de interés eliminado (la tasa se hereda del producto/cuotas); Condiciones queda solo con Calendario; `rateLocked` eliminado; test actualizado; 371 tests y build OK |
| 20 | Ajustar Resumen financiero | completado | `LoanCreateModal.tsx`: eliminado "Monto a financiar"; "N cuota(s) pactadas" ahora muestra el monto por cuota (`perInstallment`) al lado; test actualizado; 371 tests y build OK |
| 21 | Compactación visual y tipográfica de Nuevo financiamiento | completado | `LoanCreateModal.tsx`: controles estandarizados a `h-8`/`text-[12px]`, labels `10px`, secciones `rounded-lg px-2.5 py-2`, gaps reducidos (`1.5`/`2`), tabla y resumen más densos, footer/buttons `h-8`; sin cambios de lógica; 371 tests y build OK |
| 22 | Mover Cantidad y Cuotas configuradas bajo Monto base | completado | `LoanCreateModal.tsx`: campos reubicados en sección "Cálculos y montos", debajo del grid monto base/enganche; se muestran solo con producto seleccionado; tsc + tests relacionados OK |
| 23 | Ajuste de legibilidad tipográfica en Nuevo financiamiento | completado | `LoanCreateModal.tsx`: labels 11px, controles h-9/13px, títulos 11px, tabla 11px/10px header, ayudas 11px, resumen y botones más legibles; sin cambios funcionales; tsc + tests relacionados OK |
| 24 | Acciones de solicitudes en Cobros Vencidos y Solicitudes | completado | `app/page.jsx`: botones Rechazar/Editar/Aprobar en solicitudes pendientes; Editar abre LoanCreateModal precargado (`editingLeadId`) y guarda vía `PATCH /api/lead-requests action:update`; Aprobar ahora crea financiamiento directo (PATCH approve + POST /api/loans). `LoanCreateModal.tsx`: props `title/submitLabel`. `api/lead-requests/route.js`: soporta update pendiente. Tests actualizados; 52 archivos/372 tests y build OK |
| 25 | Redondeo de totales en financiamientos de producto (%) | completado | `modules/loans/plan.ts`: interés producto+porcentaje usa `computeInstallmentSalePrice` (redondeo a $5) para totales completos. Préstamo Oswaldo Serrano/Samsung A17 ajustado en BD: total $260.00, interés $60.32, 6 cuotas (43.33x5 + 43.35), saldo $260.00; 372 tests OK |
| 26 | Cuotas en números enteros con ajuste en última cuota | completado | `modules/loans/plan.ts`: cuota regular = `ceil(remaining/unpaid)`, última = restante exacto; aplica a producto y dinero. Tests actualizados. Préstamo Oswaldo Serrano ajustado en BD: $44,$44,$44,$44,$44,$40; 372 tests OK |
| 27 | Desglose de montos por cuota en Solicitud de financiamiento | completado | `components/leads/LeadForm.tsx`: "Resumen de tu solicitud" muestra montos por cuota en lista desplegable (`<details>`), colapsada por defecto, con preview y detalle por cuota (entero, última ajustada). `modules/leads/lead-request.ts`: `installmentAmount` usa misma regla. Tests y tsc OK |
| 28 | Fix preselección de cliente al editar solicitud | completado | `shared/lib/client-preselection.js`: `resolveApprovedClient` ahora resuelve por DNI aunque `approvedClient` sea null (caso Editar solicitud). Test agregado en `client-preselection.test.ts`; page/preselection tests OK |
| 29 | Editar solicitud + Generar Contrato resuelve la solicitud | completado | `app/page.jsx`: al enviar desde modo `editingLeadId` ya no hace PATCH update-only; hace POST `/api/loans` con `leadId`, el backend marca lead aprobada y la quita de pendientes tras refresh. Botón submit: "Generar Contrato". Tests page/lead-requests OK |
| 30 | Fechas de cuotas respetan calendario de pago del producto | completado | `modules/loans/plan.ts`: `dueDateForInstallment` usa `paymentWeekday` (semanal) y `paymentDays` (quincenal/mensual, con clamp de día de mes); fallback a `addPeriods` si no hay calendario. `LoanPlanInput` acepta schedule. `app/api/loans/route.js` PATCH valida/normaliza/persiste schedule en metadata. Préstamo Oswaldo Serrano (833fc3ce) ajustado a fechas 15/30/15/30/15/28. 52 archivos/372 tests OK |
| 31 | Capital operativo: productos financiados no liberan capital al financiar; se reintegra por cobros | completado | `modules/payments/profit.ts`: `paymentRecoveredCapitalUsd` soporta producto (capital-first) y `paymentRealizedProfitUsd` calcula ganancia como excedente tras capital; dinero histórico conserva prorrateo. `modules/dashboard/metrics.ts`: desembolsos/recuperaciones incluyen producto+dinero con cap por préstamo; ganancia período consistente. `app/page.jsx`: statsNetProfit usa tracking capital por préstamo. Tests actualizados + caso ejemplo $1000/$200/4x$50. 52 archivos/373 tests OK |
| 32 | Editar producto: restaurar costo original y switch USDT | completado | `app/page.jsx`: al editar carga `metadata.purchase` (USDT) para restaurar toggle y costo original; al guardar persiste `metadata.purchase` o lo limpia. `app/api/products-api/route.js` acepta/mergea `metadata`. `server/persistence/supabase-store.ts` selecciona/mapea/persiste `products.metadata`. Nota: productos antiguos sin metadata.purchase no pueden recuperar el monto USDT original. tsc + products-api tests OK |
| 33 | E-commerce: Movimientos físicos e Historial Fisicos | completado | `app/page.jsx`: botón "Movimientos físicos" bajo KPIs de cálculos (modal con Compras fisicos/Ventas fisicas, monto USD + moneda USDT/Dólar físico/Zelle/Zinli, validación >0). Botón "Historial Fisicos" junto a "Todos los tipos"; modal con tabla de físicos emparejando compra+venta por fila cronológica y estado Par completo/Pendiente. Físicos excluidos del Registro Cronológico principal. `ecommerce-handler/route.ts`: POST soporta `physical=true`, persiste tx con `metadata.channel='physical'`. `supabase-store.ts`: ecommerce metadata mapeado/persistido. tsc + ecommerce-handler tests OK |
| 34 | KPI Cambios y aislamiento de Ganancia Neta en E-commerce | completado | `app/page.jsx`: cálculos de módulo separan físicos/no físicos; Ganancia Neta usa solo transacciones no físicas. Nuevo KPI "Cambios" (USD) = suma algebraica de movimientos físicos del período (venta +USD, compra -USD). Grid KPI ajustado a 4 columnas en xl. tsc OK |
| 35 | Historial Cambios: eliminar fila | completado | `app/page.jsx`: agregado botón eliminar por fila en Historial Cambios; elimina registros físicos de compra/venta de la fila vía DELETE `/api/ecommerce`, luego refresca datos para recalcular KPIs. tsc OK |
| 36 | Historial Cambios: filtros día/mes/año | completado | `app/page.jsx`: estado `physicalHistoryPeriod/Date` y controles de filtro en modal Historial Cambios; filtra movimientos físicos por período antes de emparejar filas. tsc OK |
| 37 | Dashboard: CAMBIOS excluidos de egresos/ingresos/ganancias netas, incluidos en Rendimiento | completado | `modules/dashboard/metrics.ts`: filtra ecom físicos aparte; egresos/ingresos/gananciaEcom usan solo ecom no físico; expone `cambiosEcomUsd/Bs` y `rendimientoUsd/Bs` (totalGanancias + cambios); ROI usa rendimiento. `app/page.jsx`: Rendimiento/Ganancias muestra `rendimientoUsd`. tsc + metrics tests OK |
| 38 | E-commerce: Banco emisor desconocido en comprobantes BDV sin nombre de banco | completado | Causa: Tesseract leyó solo `Origen: 0102****0981`; el patrón (`Venezuela`) no aparecía en el texto. `server/services/ocr.js`: `VENEZUELAN_BANK_CODES` + `detectBankByVenezuelanCode` (prioriza Origen) integrado en `matchBankWithPatterns`; 2 tests nuevos. 2 filas históricas de Supabase corregidas a `Venezuela`. ocr + ecommerce-handler tests OK (28) |
| 39 | E-commerce: fechas de registros nocturnos adelantadas un día (UTC vs local) | completado | Causa doble: defaults con `toISOString()` (UTC; en Caracas tras 20:00 ya es mañana) y el campo `date` del formulario OCR siempre vencía a la fecha del comprobante. `shared/lib/local-date.js` (`toLocalIsoDate`/`todayLocalIso`) + test; `app/page.jsx`: defaults de OCR/manual/físicos en fecha local y `dateTouched` para enviar `date` solo si el operador lo cambia. Backfill Supabase: 9 registros corregidos (fecha impresa o día local de creación). tsc + 36 tests OK |
| 40 | E-commerce: renombrar KPIs y crear Ganancia P2P + Cambios | completado | `app/page.jsx` (módulo Cálculos): "Ganancia Neta" → "Ganancia P2P", "Cambios" → "Ganancia Cambios"; nueva tarjeta "Ganancia P2P + Cambios" = `calcGananciasUSD + calcCambiosUSD`, grid xl a 5 columnas; textos auxiliares actualizados. tsc + app/page tests OK |
| 41 | E-commerce: rediseño de Registro/Historial de Cambios y KPI por ganancia neta | completado | `app/page.jsx`: formulario único (origen, monto, destino, porcentaje, ganancia total readonly y neta), guardado/limpieza, Historial con tabla detallada (fecha/hora, origen, monto, destino, %, ganancia total/neta, acciones), filtros inicio/fin y eliminar con confirmación. KPI "Ganancia Cambios" suma `metadata.profitUsd` de `channel='change'`. `ecommerce-handler/route.ts`: rama `change` valida catálogos y persiste metadata; `metrics.ts` y `builders.ts` excluyen cambios del P2P. 53 archivos/380 tests + tsc + build OK |
| 42 | Historial de Cambios: búsqueda, orden A-Z y columnas origen/destino | completado | `app/page.jsx`: columna Cuenta destino movida junto a Origen de fondos y diferenciadas con badges (emerald origen, sky destino); buscador de texto (origen, destino, fecha, monto, %, ganancia); headers ordenables con indicador A-Z/Z-A y aria-sort; padding compacto `px-3 py-2.5`; Limpiar reinicia búsqueda. tsc + 35 tests dirigidos OK |
| 43 | Productos: eliminar control de Disponibilidad y activar automáticamente | completado | `app/page.jsx`: removido bloque "Disponibilidad" del Registro de productos y estado `productFormIsActive`; payload envía `isActive: true`; `app/page.test.ts` actualizado. tsc + 24 tests `page.test.ts` OK |
| 44 | E-commerce: ganancia P2P por Costo Promedio Ponderado (WAC) | completado | Nuevo `modules/ecommerce/wac.ts` + `wac.test.ts` (pool por billetera, COGS, fee, sobregiro a margen 0, fallback histórico). `app/page.jsx`: KPI Ganancia P2P calculada con WAC sobre todo el histórico y ganancias realizadas del período; muestra WAC/saldo USDT. Formularios OCR y manual capturan `operationRate` y `feeBs`; `route.ts` persiste `metadata.{operationRate,quantityUsd,feeBs,wallet}` en POST y PATCH. `metrics.ts` usa el mismo motor. 54 archivos/387 tests + tsc + build OK. Sin commit |
| 45 | Fix WAC: usar tasa P2P promedio del sistema al momento del registro + corregir orden/edición | completado | Causa real de “no cuadra” (5 txs 2026-12-03): sin `metadata.operationRate`, el monto USD era equivalente BCV y la tasa implícita quedaba en BCV (~934.29) en vez de P2P real (~1085.9-1086.4 del `exchange_rates` al `created_at`); además el WAC ordenaba solo por fecha y podía procesar venta antes que compra el mismo día. Se implementó motor WAC con inferencia de tasa P2P histórica. Luego el usuario pidió cancelar el cambio del KPI. |
| 46 | Revert KPI Ganancia P2P a fórmula anterior (Ventas - Compras) | completado | `app/page.jsx`: KPI vuelve a `calcGananciasBs = ventas-compras` / USD igual; se quitó uso de WAC y avisos WAC del KPI. `modules/dashboard/metrics.ts`: `gananciaEcomUsd/Bs` vuelve a ventas-compras. `metrics.test.ts` restaurado. tsc + tests dirigidos OK. Sin commit. Archivos WAC/campos de tasa quedan en árbol pero no afectan el KPI. |

## Decisiones clave y contexto
- Frecuencia opcional (backward-compatible); si se elige, los días son obligatorios. Frecuencia vacía limpia la programación.
- `paymentWeekday` ISO 1–7 (Lunes=1 … Domingo=7); `paymentDays` entero(s) 1–31, 2 para quincenal.
- Al cambiar frecuencia la UI limpia weekday y días; `normalizePaymentSchedule` también descarta residuos antes de persistir.
- Día 29–31 se guarda tal cual; `clampPaymentDayToMonth`/`resolvePaymentDate` lo ajustan al último día real del mes en tiempo de cálculo.
- Ediciones que omiten los campos preservan la programación previa.

## Próximo paso inmediato (Next Action)
- Ninguno. Cambios locales listos y verificados; pendiente commit/despliegue cuando se solicite.
