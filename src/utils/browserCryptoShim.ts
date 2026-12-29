// Browser-safe `crypto` module shim for the GramJS browser uploader bundle.
//
// Why this file exists:
// `node_modules/telegram/crypto/crypto.js` is GramJS's browser crypto
// implementation (uses webcrypto `crypto.getRandomValues` and
// `crypto.subtle`). esbuild replaces `require("crypto")` with a reference to
// THIS module when `crypto` is aliased in scripts/build-gramjs-uploader.mjs.
//
// The problem: GramJS ALSO has `node_modules/telegram/CryptoFile.js` which does
// `require("crypto")` and exports `crypto.randomBytes(...)` / `createHash(...)`.
// Before this shim, esbuild aliased `crypto` to the real Node module name, so
// CryptoFile.js (and Helpers.js `generateRandomBytes`) ended up calling the
// Node-only stub (`nodeStub.cjs`) which throws:
//   "Node built-in "randomBytes" is not available in the browser"
// That error made direct browser uploads fall back to the server relay.
//
// This shim simply re-exports everything from GramJS's browser-safe crypto
// implementation, so BOTH `import ... from 'crypto'` (in the bundle) and
// `require('crypto')` (inside CryptoFile.js / Helpers.js) resolve to it.
import * as gramjsBrowserCrypto from 'telegram/crypto/crypto.js';

export default gramjsBrowserCrypto;
export const randomBytes = gramjsBrowserCrypto.randomBytes;
export const createHash = gramjsBrowserCrypto.createHash;
export const createCipheriv = gramjsBrowserCrypto.createCipheriv;
export const createDecipheriv = gramjsBrowserCrypto.createDecipheriv;
export const pbkdf2Sync = gramjsBrowserCrypto.pbkdf2Sync;
export const Hash = gramjsBrowserCrypto.Hash;
export const CTR = gramjsBrowserCrypto.CTR;
export const Counter = gramjsBrowserCrypto.Counter;
