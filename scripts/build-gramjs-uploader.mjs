// Builds the browser GramJS uploader bundle with esbuild.
// Output: public/gramjs-uploader.js (served at /gramjs-uploader.js, exposed as
// window.TeloGramUploader). Run automatically by `npm run build` (and on Vercel).
//
// esbuild is used instead of Vite/Rollup because GramJS is CommonJS with
// circular dependencies; Vite's ESM conversion breaks those cycles
// ("Class extends value undefined is not a constructor or null").
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const stub = path.resolve(root, 'src/utils/nodeStub.cjs');

const alias = {
  // Browser-safe polyfills for Node built-ins used by GramJS.
  // NOTE: `crypto` must point at our shim (not node_modules/telegram/crypto/crypto.js
  // directly) because GramJS's CryptoFile.js does `require("crypto")` and expects
  // randomBytes/createHash to be present. Pointing at the raw GramJS crypto
  // module leaves that require() wiring to the Node stub, which throws
  // "Node built-in \"randomBytes\" is not available in the browser" and forces
  // uploads onto the slower server relay.
  crypto: path.resolve(root, 'src/utils/browserCryptoShim.ts'),
  util: path.resolve(root, 'src/utils/utilPolyfill.ts'),
  os: path.resolve(root, 'src/utils/osPolyfill.ts'),
  path: path.resolve(root, 'src/utils/pathPolyfill.ts'),
  fs: path.resolve(root, 'src/utils/fsPolyfill.ts'),
  events: path.resolve(root, 'src/utils/eventsPolyfill.ts'),
  websocket: path.resolve(root, 'src/utils/websocketShim.ts'),
};

// Node-only modules that may be referenced (never used on the browser path)
const stubModules = [
  'net',
  'tls',
  'stream',
  'tty',
  'http',
  'https',
  'http2',
  'url',
  'zlib',
  'assert',
  'string_decoder',
  'events',
  'dns',
  'child_process',
  'worker_threads',
  'querystring',
  'dgram',
  'readline',
  'repl',
  'vm',
  'module',
  'perf_hooks',
  'timers',
  'v8',
  'constants',
  'graceful-fs',
];
for (const mod of stubModules) {
  if (!alias[mod]) alias[mod] = stub;
}

await esbuild.build({
  entryPoints: [path.resolve(root, 'src/utils/gramjsUploaderEntry.ts')],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'TeloGramUploader',
  target: ['es2020'],
  minify: true,
  sourcemap: false,
  outfile: path.resolve(root, 'public/gramjs-uploader.js'),
  define: {
    global: 'globalThis',
    'process.env.NODE_ENV': '"production"',
  },
  alias,
  logLevel: 'info',
});

console.log('Built public/gramjs-uploader.js');
