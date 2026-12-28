// Minimal browser polyfill for Node's 'util' module, aliased in vite.config.ts.
// GramJS (telegram) reads `util.inspect.custom` for custom inspect symbols at
// module init — without this, the browser throws
// "Cannot read properties of undefined (reading 'custom')".
const inspectCustom: symbol = Symbol.for('nodejs.util.inspect.custom');

type InspectFn = ((value: unknown, options?: unknown) => string) & {
  custom: symbol;
};

const inspect = ((value: unknown) => {
  try {
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}) as InspectFn;

inspect.custom = inspectCustom;

export { inspect };
export default { inspect };
