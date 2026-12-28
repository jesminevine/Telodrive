// Minimal browser polyfill for Node's 'path' module, aliased in vite.config.ts.
// GramJS uses path.basename() when it receives a file path string (the browser
// uploader passes InputFileBig buffers instead, so this is only a safety net).
export const sep = '/';
export const delimiter = ':';

export function basename(p: string, ext?: string): string {
  const clean = String(p).replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  let base = idx >= 0 ? clean.slice(idx + 1) : clean;
  if (ext && base.endsWith(ext)) {
    base = base.slice(0, base.length - ext.length);
  }
  return base;
}

export function dirname(p: string): string {
  const clean = String(p).replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  if (idx < 0) return '.';
  if (idx === 0) return '/';
  return clean.slice(0, idx);
}

export function extname(p: string): string {
  const base = basename(p);
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(idx) : '';
}

export function join(...parts: string[]): string {
  return parts
    .filter((x) => x !== '')
    .join('/')
    .replace(/\/{2,}/g, '/');
}

const pathShim = { sep, delimiter, basename, dirname, extname, join };
export default pathShim;
