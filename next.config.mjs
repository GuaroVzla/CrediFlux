const OCR_TRACE_GLOBS = [
  // Modelos empaquetados: se sirven desde /tessdata y se leen como archivos locales.
  './public/tessdata/*.traineddata',
  // Worker OCR ubicado en la capa server después de la refactorización.
  './server/services/ocr/**/*',
  './node_modules/tesseract.js/**/*',
  './node_modules/tesseract.js-core/**/*',
  // Dependencias transitivas que el worker carga con require() en runtime.
  './node_modules/bmp-js/**/*',
  './node_modules/idb-keyval/**/*',
  './node_modules/node-fetch/**/*',
  './node_modules/wasm-feature-detect/**/*',
  './node_modules/is-url/**/*',
  './node_modules/regenerator-runtime/**/*',
  './node_modules/zlibjs/**/*'
];

// Aplica tanto a las rutas públicas como a los handlers internos detrás de los rewrites.
const OCR_ROUTE_GLOBS = ['/api/settings*', '/api/ecommerce*'];
const OCR_INCLUDES = Object.fromEntries(
  OCR_ROUTE_GLOBS.map((route) => [route, OCR_TRACE_GLOBS])
);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // distDir: '.next-run',

  // Oculta la firma del framework en las respuestas HTTP.
  poweredByHeader: false,

  // Cabeceras de endurecimiento básico. No se incluye CSP aquí porque la app
  // usa estilos inline, workers de OCR y orígenes de Supabase/BCV; una política
  // mal calibrada rompería el runtime y debe probarse aparte antes de activarse.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
        ],
      },
    ];
  },

  // Redirección de rutas de acceso al dashboard / pantalla de login en la raíz
  async redirects() {
    return [
      {
        source: '/login',
        destination: '/',
        permanent: false,
      },
      // Enlaces cortos para compartir por WhatsApp/redes. La query `?ref=...`
      // se conserva automáticamente en la redirección.
      {
        source: '/solicitud',
        destination: '/solicitar',
        permanent: false,
      },
    ];
  },

  // Los handlers de /api/ecommerce y /api/settings viven en carpetas "-handler"
  // porque el antivirus bloquea permanentemente los archivos
  // app/api/ecommerce/route.js y app/api/settings/route.js.
  // Estas reglas mantienen las URLs públicas originales para el frontend.
  async rewrites() {
    return [
      { source: '/api/ecommerce', destination: '/api/ecommerce-handler' },
      { source: '/api/settings', destination: '/api/settings-handler' },
      { source: '/api/products', destination: '/api/products-api' }
    ];
  },

  // Tesseract.js usa workers/wasm y rutas de archivos en runtime Node; se excluye del bundling
  // para que resuelva correctamente worker/core/lang desde node_modules en server/API routes.
  serverExternalPackages: ['tesseract.js', 'tesseract.js-core'],

  // Vercel elimina archivos no rastreados del bundle serverless. Forzamos la inclusión
  // del worker, el core embebido (.wasm.js) y los .traineddata de public/tessdata.
  outputFileTracingIncludes: OCR_INCLUDES,

  // Excluir binarios/motores de otros dialectos SQL, DLL de Windows, .wasm crudos no usados
  // por tesseract-worker.cjs y herramientas de testing para reducir drásticamente el
  // almacenamiento de funciones serverless en Vercel.
  outputFileTracingExcludes: {
    '*': [
      './node_modules/@prisma/client/runtime/query_engine_bg.cockroachdb.*',
      './node_modules/@prisma/client/runtime/query_engine_bg.mysql.*',
      './node_modules/@prisma/client/runtime/query_engine_bg.sqlserver.*',
      './node_modules/@prisma/client/runtime/query_engine_bg.sqlite.*',
      './node_modules/@prisma/client/runtime/query_compiler_bg.cockroachdb.*',
      './node_modules/@prisma/client/runtime/query_compiler_bg.mysql.*',
      './node_modules/@prisma/client/runtime/query_compiler_bg.sqlserver.*',
      './node_modules/@prisma/client/runtime/query_compiler_bg.sqlite.*',
      './node_modules/.prisma/client/query_engine-windows.dll.node',
      './node_modules/tesseract.js-core/*.wasm',
      './node_modules/@playwright/**',
      './node_modules/playwright/**',
      './node_modules/playwright-core/**',
      './node_modules/vitest/**',
      './node_modules/jsdom/**',
      './node_modules/typescript/**',
      './node_modules/@testing-library/**',
    ],
  },
};

export default nextConfig;
