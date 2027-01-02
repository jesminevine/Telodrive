// Pure-JS fallback trigger for optional native addons (bufferutil, utf-8-validate).
// GramJS's desktop uploader uses native TCP sockets (useWSS: false), so these
// optional WebSocket C++ addons are never needed inside the packaged .exe.
const err = new Error('Optional native module disabled in packaged build');
err.code = 'MODULE_NOT_FOUND';
throw err;
