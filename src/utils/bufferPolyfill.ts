import { Buffer } from 'buffer';

// Sets the browser global Buffer polyfill. Must be imported BEFORE 'telegram'
// (GramJS) because ES module imports are evaluated in declaration order and
// GramJS references the global Buffer during module initialization, which
// throws "Buffer is not defined" in the browser otherwise.
const g = globalThis as unknown as { Buffer?: typeof Buffer };
if (typeof globalThis !== 'undefined' && !g.Buffer) {
  g.Buffer = Buffer;
}

export {};
