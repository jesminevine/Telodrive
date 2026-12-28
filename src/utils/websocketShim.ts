// Browser shim for the `websocket` npm package (aliased in
// scripts/build-gramjs-uploader.mjs). GramJS only uses `w3cwebsocket` from it,
// which in the browser is just the native WebSocket. The real package drags in
// Node-only server code (net/http/crypto/...), so we replace it with this.
export function w3cwebsocket(url: string, protocols?: string | string[]): WebSocket {
  return protocols ? new WebSocket(url, protocols) : new WebSocket(url);
}

export default { w3cwebsocket };
