// Stub for Node built-ins (crypto, net, stream, etc.) that GramJS / its deps
// reference only on Node-only code paths. In the browser bundle (esbuild),
// these modules resolve to this stub; touching them only throws if the
// Node-only path is actually executed (which our browser upload never uses).
const unavailable = (name) => () => {
  throw new Error('Node built-in "' + name + '" is not available in the browser');
};

let stub;
stub = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === '__esModule') return true;
      if (prop === 'default') return stub;
      if (prop === 'then') return undefined; // avoid thenable confusion
      return unavailable(String(prop));
    },
    has() {
      return true;
    },
  }
);

module.exports = stub;
