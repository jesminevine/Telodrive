import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const optionalFallback = path.resolve(root, 'electron/optionalFallback.cjs');

await esbuild.build({
  entryPoints: [path.resolve(root, 'electron/directUploader.mjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.resolve(root, 'electron/directUploader.bundle.cjs'),
  external: ['electron'],
  alias: {
    bufferutil: optionalFallback,
    'utf-8-validate': optionalFallback,
  },
  logLevel: 'info',
});

console.log('Built electron/directUploader.bundle.cjs');
