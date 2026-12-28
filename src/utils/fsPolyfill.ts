// Minimal browser stub for Node's 'fs' module, aliased in vite.config.ts.
// GramJS only touches fs when a local file path string is passed to sendFile;
// the browser uploader passes InputFileBig buffers directly, so fs is never
// actually used. Exports exist only so module init doesn't crash.
const unavailable = (): never => {
  throw new Error('fs is not available in the browser');
};

export const promises = {
  lstat: unavailable,
  stat: unavailable,
  open: unavailable,
  readFile: unavailable,
  writeFile: unavailable,
};

export const existsSync = (_p: string): boolean => false;
export const readFileSync = unavailable;
export const writeFileSync = unavailable;
export const statSync = unavailable;
export const unlinkSync = unavailable;
export const mkdirSync = unavailable;

const fsShim = {
  promises,
  existsSync,
  readFileSync,
  writeFileSync,
  statSync,
  unlinkSync,
  mkdirSync,
};

export default fsShim;
