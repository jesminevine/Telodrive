// Buffer polyfill MUST be installed on globalThis BEFORE GramJS ('telegram')
// is evaluated. GramJS references the global Buffer during module init, which
// throws "Buffer is not defined" in the browser if polyfilled too late.
// Static `import ... from 'telegram'` would run before this module body, so
// GramJS is loaded lazily via loadTelegram() AFTER the polyfill below.
import { Buffer } from 'buffer';
import type { TelegramClient as TelegramClientType } from 'telegram';

const g = globalThis as unknown as { Buffer?: typeof Buffer };
if (typeof globalThis !== 'undefined' && !g.Buffer) {
  g.Buffer = Buffer;
}

const PART_SIZE = 512 * 1024; // 512 KB (Telegram MTProto maximum part size)
const LARGE_FILE_THRESHOLD = 10 * 1024 * 1024; // 10 MB
const NUM_CONNECTIONS = 8; // 8 independent WSS MTProto sockets for higher parallel throughput
// Keep 4 x 512 KB parts in flight per socket (32 total = 16 MB).
// More sockets with smaller per-socket queues bypasses Telegram's per-connection
// pacing without saturating a single WebSocket send buffer.
const IN_FLIGHT_PER_CONNECTION = 4;

const poolCache = new Map<string, TelegramClientType[]>();
const poolConnecting = new Map<string, Promise<TelegramClientType[]>>();

// Cache the resolved InputPeer per channel so chunks 2..N don't repeat the
// (relatively slow) getDialogs resolution over the browser WebSocket.
const peerCache = new Map<string, unknown>();

const WEB_DC_HOSTS: Record<number, string> = {
  1: 'pluto.web.telegram.org',
  2: 'venus.web.telegram.org',
  3: 'aurora.web.telegram.org',
  4: 'vesta.web.telegram.org',
  5: 'flora.web.telegram.org',
};

function resolveWebDcHost(dcId: number | undefined, fallbackIp: string): string {
  if (dcId && WEB_DC_HOSTS[dcId]) {
    return WEB_DC_HOSTS[dcId];
  }
  return fallbackIp;
}

const closeError = new Error('WebSocket was closed');

/**
 * Drop-in replacement for GramJS's PromisedWebSockets that eliminates two
 * major browser performance bugs in node_modules/telegram/extensions/PromisedWebSockets.js:
 * 1. GramJS uses a single module-level Mutex shared across ALL WebSocket connections.
 * 2. GramJS leaves binaryType as 'blob' and runs `await new Response(msg.data).arrayBuffer()`
 *    for every incoming frame.
 *
 * Here, each socket instance is completely independent, requests 'arraybuffer'
 * directly, and uses a zero-concat FIFO chunk queue.
 */
class FastPromisedWebSockets {
  private client: WebSocket | undefined = undefined;
  private chunks: Uint8Array[] = [];
  private totalBytes = 0;
  private closed = true;
  private canRead: Promise<boolean> = Promise.resolve(false);
  private resolveRead: ((ok: boolean) => void) | null = null;
  private website = '';

  private resetWaiter() {
    this.canRead = new Promise<boolean>((resolve) => {
      this.resolveRead = resolve;
    });
  }

  private wake(ok: boolean) {
    if (this.resolveRead) {
      const fn = this.resolveRead;
      this.resolveRead = null;
      fn(ok);
    }
  }

  private pushBytes(bytes: Uint8Array) {
    if (bytes.byteLength === 0) return;
    this.chunks.push(bytes);
    this.totalBytes += bytes.byteLength;
    this.wake(true);
  }

  private consume(maxBytes: number): Buffer {
    const take = Math.min(maxBytes, this.totalBytes);
    const out = Buffer.allocUnsafe(take);
    let written = 0;
    while (written < take && this.chunks.length > 0) {
      const head = this.chunks[0];
      const need = take - written;
      if (head.byteLength <= need) {
        out.set(head, written);
        written += head.byteLength;
        this.chunks.shift();
      } else {
        out.set(head.subarray(0, need), written);
        this.chunks[0] = head.subarray(need);
        written += need;
      }
    }
    this.totalBytes -= take;
    if (this.totalBytes === 0) {
      this.resetWaiter();
    }
    return out;
  }

  async readExactly(number: number): Promise<Buffer> {
    if (number === 0) return Buffer.alloc(0);
    const out = Buffer.allocUnsafe(number);
    let offset = 0;
    while (offset < number) {
      const part = await this.read(number - offset);
      if (part.length === 0) {
        throw closeError;
      }
      part.copy(out, offset);
      offset += part.length;
    }
    return out;
  }

  async read(number: number): Promise<Buffer> {
    if (this.closed && this.totalBytes === 0) {
      throw closeError;
    }
    if (this.totalBytes === 0) {
      const ok = await this.canRead;
      if (!ok && this.totalBytes === 0) {
        throw closeError;
      }
    }
    return this.consume(number);
  }

  async readAll(): Promise<Buffer> {
    if (this.closed && this.totalBytes === 0) {
      throw closeError;
    }
    if (this.totalBytes === 0) {
      const ok = await this.canRead;
      if (!ok && this.totalBytes === 0) {
        throw closeError;
      }
    }
    return this.consume(this.totalBytes);
  }

  getWebSocketLink(ip: string, port: number, testServers = false): string {
    // Raw IPv4 addresses fail TLS certificate validation on Telegram's *.web.telegram.org cert.
    // Safety net: keep already-resolved hostnames intact.
    if (port === 443) {
      return `wss://${ip}:${port}/apiws${testServers ? '_test' : ''}`;
    }
    return `ws://${ip}:${port}/apiws${testServers ? '_test' : ''}`;
  }

  async connect(port: number, ip: string, testServers = false): Promise<this> {
    this.chunks = [];
    this.totalBytes = 0;
    this.closed = false;
    this.resetWaiter();
    this.website = this.getWebSocketLink(ip, port, testServers);
    const ws = new WebSocket(this.website, 'binary');
    ws.binaryType = 'arraybuffer';
    this.client = ws;

    return new Promise<this>((resolve, reject) => {
      let settled = false;
      ws.onopen = () => {
        settled = true;
        this.attachReceiver(ws);
        resolve(this);
      };
      ws.onerror = (error) => {
        this.closed = true;
        this.wake(false);
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      ws.onclose = () => {
        this.closed = true;
        this.wake(false);
        if (!settled) {
          settled = true;
          reject(closeError);
        }
      };
    });
  }

  private attachReceiver(ws: WebSocket) {
    ws.onmessage = (message: MessageEvent) => {
      const data = message.data;
      if (data instanceof ArrayBuffer) {
        this.pushBytes(new Uint8Array(data));
      } else if (ArrayBuffer.isView(data)) {
        this.pushBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      } else if (data && typeof data.arrayBuffer === 'function') {
        void data.arrayBuffer().then((buf: ArrayBuffer) => {
          this.pushBytes(new Uint8Array(buf));
        });
      }
    };
  }

  write(data: Uint8Array) {
    if (this.closed) {
      throw closeError;
    }
    if (this.client && this.client.readyState === WebSocket.OPEN) {
      this.client.send(data as unknown as BufferSource);
    } else {
      throw closeError;
    }
  }

  async close() {
    this.closed = true;
    this.wake(false);
    if (this.client) {
      try {
        this.client.close();
      } catch {
        // Ignore
      }
    }
  }

  toString() {
    return 'FastPromisedWebSockets';
  }
}

type TelegramLib = {
  Api: typeof import('telegram').Api;
  TelegramClient: typeof import('telegram').TelegramClient;
  StringSession: typeof import('telegram/sessions').StringSession;
  generateRandomBytes: typeof import('telegram/Helpers').generateRandomBytes;
  readBigIntFromBuffer: typeof import('telegram/Helpers').readBigIntFromBuffer;
  returnBigInt: typeof import('telegram/Helpers').returnBigInt;
  computeCheck: typeof import('telegram/Password').computeCheck;
};

let telegramLibPromise: Promise<TelegramLib> | null = null;

async function loadTelegram(): Promise<TelegramLib> {
  if (!telegramLibPromise) {
    telegramLibPromise = Promise.all([
      import('telegram'),
      import('telegram/Helpers'),
      import('telegram/sessions'),
      import('telegram/Password'),
    ]).then(([tg, helpers, sessions, passwordMod]) => ({
      Api: tg.Api,
      TelegramClient: tg.TelegramClient,
      StringSession: sessions.StringSession,
      generateRandomBytes: helpers.generateRandomBytes,
      readBigIntFromBuffer: helpers.readBigIntFromBuffer,
      returnBigInt: helpers.returnBigInt,
      computeCheck: passwordMod.computeCheck,
    }));
  }
  return telegramLibPromise;
}

function generateRandomBigInt(lib: TelegramLib) {
  return lib.readBigIntFromBuffer(lib.generateRandomBytes(8), true, true);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} (timed out after ${Math.round(ms / 1000)}s)`)),
      ms
    );
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function createWssClient(
  lib: TelegramLib,
  apiId: number,
  apiHash: string,
  sessionString: string
): Promise<TelegramClientType> {
  const session = new lib.StringSession(sessionString);
  // Node.js backends save the DC's raw IPv4 address (e.g. 91.108.56.121) into
  // StringSession, which fails TLS validation in browsers on wss://<ip>:443/apiws
  // because Telegram's certificate only covers *.web.telegram.org.
  // Rewrite the session's serverAddress to the official web DC hostname while
  // preserving the authKey and dcId.
  const webHost = resolveWebDcHost(session.dcId, session.serverAddress);
  if (webHost !== session.serverAddress || session.port !== 443) {
    session.setDC(session.dcId, webHost, 443);
  }
  const client = new lib.TelegramClient(
    session,
    Number(apiId),
    String(apiHash),
    {
      connectionRetries: 2,
      retryDelay: 300,
      autoReconnect: false,
      useWSS: true,
      timeout: 30,
      networkSocket: FastPromisedWebSockets as never,
    }
  );
  (client as unknown as { _loopStarted?: boolean })._loopStarted = true;
  if (typeof (client as unknown as { setLogLevel?: (l: string) => void }).setLogLevel === 'function') {
    (client as unknown as { setLogLevel: (l: string) => void }).setLogLevel('error');
  }
  await withTimeout(client.connect(), 15000, 'Direct Telegram WSS connect');
  return client;
}

async function getClientPool(
  lib: TelegramLib,
  apiId: number,
  apiHash: string,
  sessionString: string
): Promise<TelegramClientType[]> {
  const key = `${apiId}:${sessionString.slice(-20)}`;
  const existing = poolCache.get(key);
  if (existing) {
    const alive = existing.filter((c) => c.connected);
    if (alive.length > 0) {
      if (alive.length !== existing.length) {
        poolCache.set(key, alive);
      }
      return alive;
    }
    poolCache.delete(key);
  }

  // Single-flight: when 50+ files start uploading together, wait for the same
  // 8-socket pool instead of opening 50 x 8 = 400 WebSockets.
  const inflight = poolConnecting.get(key);
  if (inflight) return inflight;

  const connectPromise = (async () => {
    const results = await Promise.allSettled(
      Array.from({ length: NUM_CONNECTIONS }, () =>
        createWssClient(lib, apiId, apiHash, sessionString)
      )
    );
    const created: TelegramClientType[] = [];
    let firstErr: unknown = null;
    for (const r of results) {
      if (r.status === 'fulfilled') {
        created.push(r.value);
      } else if (!firstErr) {
        firstErr = r.reason;
      }
    }
    if (created.length === 0) {
      throw firstErr || new Error('Could not connect to Telegram over WSS');
    }
    poolCache.set(key, created);
    return created;
  })().finally(() => {
    poolConnecting.delete(key);
  });

  poolConnecting.set(key, connectPromise);
  return connectPromise;
}

async function computeSha256Prefix(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 16);
    }
  } catch {
    // Fallback below if subtle crypto is unavailable (e.g. plain HTTP)
  }
  return '';
}

// Build the peer synchronously when the server passed the channel accessHash.
// This avoids any dialogs RPC — the only network work left is the upload itself.
function buildInputPeerChannel(
  lib: TelegramLib,
  channelId: string,
  accessHash: string
) {
  const cleanId = String(channelId).replace(/^-100/, '');
  return new lib.Api.InputPeerChannel({
    channelId: lib.returnBigInt(cleanId),
    accessHash: lib.returnBigInt(accessHash),
  });
}

async function resolvePeerOnce(client: TelegramClientType, channelId: string) {
  const peer = `-100${String(channelId).replace(/^-100/, '')}`;
  try {
    return await client.getInputEntity(peer);
  } catch {
    // Private channels need the access hash, which is only on the channel
    // object (not in the bare id). Fetch a small dialog slice first.
    try {
      await client.getDialogs({ limit: 30 });
    } catch {
      // Ignore
    }
    return client.getInputEntity(peer);
  }
}

async function resolvePeer(
  lib: TelegramLib,
  clients: TelegramClientType[],
  channelId: string,
  accessHash?: string,
  timeoutMs = 20000
): Promise<Awaited<ReturnType<TelegramClientType['getInputEntity']>>> {
  const cached = peerCache.get(channelId) as
    | Awaited<ReturnType<TelegramClientType['getInputEntity']>>
    | undefined;
  if (cached) return cached;

  // Fast path: the server gave us the accessHash -> no network round-trip.
  if (accessHash) {
    try {
      const peer = buildInputPeerChannel(lib, channelId, accessHash);
      peerCache.set(channelId, peer);
      return peer as unknown as Awaited<ReturnType<TelegramClientType['getInputEntity']>>;
    } catch {
      // Fall through to the network resolution path
    }
  }

  let lastErr: unknown = null;
  for (let i = 0; i < clients.length; i += 1) {
    try {
      const peer = await withTimeout(
        resolvePeerOnce(clients[i], channelId),
        timeoutMs,
        'Resolving Telegram channel'
      );
      peerCache.set(channelId, peer);
      return peer;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not resolve Telegram channel');
}

export async function directBrowserUploadChunk(opts: {
  apiId: number;
  apiHash: string;
  sessionString: string;
  channelId: string;
  channelAccessHash?: string;
  fileName: string;
  chunkIndex: number;
  totalChunks: number;
  blob: Blob;
  onProgress?: (bytesDone: number) => void;
  signal?: AbortSignal;
}): Promise<{ ok: true; telegramMessageId: number; size: number; sha256: string }> {
  const {
    apiId,
    apiHash,
    sessionString,
    channelId,
    channelAccessHash,
    fileName,
    chunkIndex,
    totalChunks,
    blob,
    onProgress,
    signal,
  } = opts;

  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
  };

  const key = `${apiId}:${sessionString.slice(-20)}`;
  const arrayBuf = await blob.arrayBuffer();
  const actualSize = arrayBuf.byteLength;
  const sha256Promise = computeSha256Prefix(new Uint8Array(arrayBuf));

  const lib = await loadTelegram();
  // Always wrap using globalThis.Buffer (the exact constructor GramJS's Buffer.isBuffer checks).
  // Calling polyfill `Buffer.from(...).subarray(...)` can fail GramJS's `CastError: expected buffer`
  // when two Buffer constructors exist in the same runtime.
  const GlobalBuffer = (globalThis as unknown as { Buffer: typeof Buffer }).Buffer || Buffer;
  const dataBuf = GlobalBuffer.from(arrayBuf);

  const isLarge = actualSize > LARGE_FILE_THRESHOLD;
  const partCount = Math.ceil(actualSize / PART_SIZE);
  const fileId = generateRandomBigInt(lib);
  const partName =
    totalChunks === 1
      ? fileName
      : `${fileName}.part${String(chunkIndex).padStart(4, '0')}`;
  const caption =
    totalChunks === 1
      ? fileName
      : `TeloDrive chunk ${chunkIndex + 1}/${totalChunks}: ${fileName}`;

  const clients = await getClientPool(lib, apiId, apiHash, sessionString);
  let resolvedPeer = await resolvePeer(lib, clients, channelId, channelAccessHash);
  let nextPart = 0;
  let bytesUploaded = 0;
  let lastProgressEmit = 0;

  try {
    const runWorker = async (workerIdx: number) => {
      let clientIdx = workerIdx % clients.length;
      while (true) {
        throwIfAborted();
        const partIdx = nextPart;
        if (partIdx >= partCount) return;
        nextPart += 1;

        const start = partIdx * PART_SIZE;
        const end = Math.min(actualSize, start + PART_SIZE);
        // Zero-copy Buffer view matching GramJS's Buffer constructor
        const bytes = GlobalBuffer.from(dataBuf.buffer, dataBuf.byteOffset + start, end - start);

        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          throwIfAborted();
          const client = clients[clientIdx % clients.length];
          try {
            await withTimeout(
              client.invoke(
                isLarge
                  ? new lib.Api.upload.SaveBigFilePart({
                      fileId,
                      filePart: partIdx,
                      fileTotalParts: partCount,
                      bytes,
                    })
                  : new lib.Api.upload.SaveFilePart({
                      fileId,
                      filePart: partIdx,
                      bytes,
                    })
              ),
              30000,
              `SaveFilePart ${partIdx}`
            );
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            // Rotate to another socket on retry in case one WSS connection stalled.
            clientIdx += 1;
            const waitSec =
              err && typeof (err as { seconds?: number }).seconds === 'number'
                ? (err as { seconds: number }).seconds
                : 0;
            if (waitSec > 0) {
              await new Promise((r) => setTimeout(r, waitSec * 1000));
            } else {
              await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
            }
          }
        }
        if (lastErr) throw lastErr;

        bytesUploaded += end - start;
        const now = Date.now();
        if (
          typeof onProgress === 'function' &&
          (now - lastProgressEmit > 100 || bytesUploaded >= actualSize)
        ) {
          lastProgressEmit = now;
          onProgress(bytesUploaded);
        }
      }
    };

    const totalWorkers = Math.min(clients.length * IN_FLIGHT_PER_CONNECTION, partCount);
    await Promise.all(Array.from({ length: totalWorkers }, (_, idx) => runWorker(idx)));

    // If the user cancelled while the last parts were completing, never send
    // the Telegram message for this chunk.
    throwIfAborted();

    const sha256 = await sha256Promise;
    const inputFile = isLarge
      ? new lib.Api.InputFileBig({ id: fileId, parts: partCount, name: partName })
      : new lib.Api.InputFile({ id: fileId, parts: partCount, name: partName, md5Checksum: '' });

    // Always send the chunk as a PLAIN document. If Telegram sees a video mime +
    // DocumentAttributeVideo it runs server-side video processing inside the
    // SendMedia call, which can take minutes for single-chunk video files.
    const media = new lib.Api.InputMediaUploadedDocument({
      file: inputFile,
      mimeType: 'application/octet-stream',
      attributes: [new lib.Api.DocumentAttributeFilename({ fileName: partName })],
      forceFile: true,
    });

    let sent: { id: number } | null = null;
    let sendErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const client = clients[attempt % clients.length];
      try {
        const request = new lib.Api.messages.SendMedia({
          peer: resolvedPeer as never,
          media,
          message: caption,
        });
        const result = await withTimeout(client.invoke(request), 30000, 'SendMedia');
        sent = client._getResponseMessage(request, result, resolvedPeer as never) as {
          id: number;
        };
        sendErr = null;
        break;
      } catch (err) {
        sendErr = err;
        const errMsg = String((err as Error)?.message || err);
        if (/CHANNEL_INVALID|PEER_ID_INVALID/i.test(errMsg)) {
          peerCache.delete(channelId);
          resolvedPeer = await resolvePeer(lib, clients, channelId, undefined);
        }
      }
    }
    if (sendErr || !sent) throw sendErr || new Error('SendMedia returned no message');

    return {
      ok: true,
      telegramMessageId: sent.id,
      size: actualSize,
      sha256,
    };
  } catch (err) {
    // Only drop dead sockets — NEVER tear down the shared pool while other
    // images in a bulk upload are still actively transferring on those sockets.
    const alive = clients.filter((c) => c.connected);
    if (alive.length === 0) {
      poolCache.delete(key);
    } else if (alive.length < clients.length) {
      poolCache.set(key, alive);
    }
    throw err;
  }
}

// --- Direct Browser Telegram Auth (QR / Phone / 2FA) ---
// Runs the MTProto login handshake directly from the user's browser/device over
// WSS so Telegram sees the user's real IP & country (e.g. Bangladesh instead of
// the Railway server's Singapore IP) and labels the session properly
// (TeloDrive Web / TeloDrive Android / TeloDrive Windows).

export type BrowserAuthPlatform = 'web' | 'android' | 'windows';

function getBrowserDeviceInfo(platform?: BrowserAuthPlatform) {
  if (platform === 'android') {
    return { deviceModel: 'TeloDrive Android', systemVersion: 'Android', appVersion: '1.0.4' };
  }
  if (platform === 'windows') {
    return { deviceModel: 'TeloDrive Windows', systemVersion: 'Windows', appVersion: '1.0.4' };
  }
  return { deviceModel: 'TeloDrive Web', systemVersion: 'Web Browser', appVersion: '1.0.4' };
}

type BrowserPendingFlow = {
  id: string;
  mode: 'qr' | 'phone';
  client: TelegramClientType;
  apiId: number;
  apiHash: string;
  phoneNumber?: string;
  phoneCodeHash?: string;
  expiresAt: number;
  needs2FA?: boolean;
  inFlight?: boolean;
};

const browserAuthFlows = new Map<string, BrowserPendingFlow>();

function cleanupBrowserAuthFlows() {
  const now = Date.now();
  for (const [id, flow] of browserAuthFlows.entries()) {
    if (flow.expiresAt < now) {
      browserAuthFlows.delete(id);
      void flow.client.disconnect().catch(() => {});
    }
  }
}

function makeBrowserFlowId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return 'bf_' + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function createBrowserAuthClient(
  lib: TelegramLib,
  apiId: number,
  apiHash: string,
  platform?: BrowserAuthPlatform
): Promise<TelegramClientType> {
  const deviceInfo = getBrowserDeviceInfo(platform);
  const client = new lib.TelegramClient(
    new lib.StringSession(''),
    Number(apiId),
    String(apiHash),
    {
      connectionRetries: 2,
      retryDelay: 300,
      autoReconnect: false,
      useWSS: true,
      timeout: 30,
      networkSocket: FastPromisedWebSockets as never,
      deviceModel: deviceInfo.deviceModel,
      systemVersion: deviceInfo.systemVersion,
      appVersion: deviceInfo.appVersion,
    }
  );
  (client as unknown as { _loopStarted?: boolean })._loopStarted = true;
  if (typeof (client as unknown as { setLogLevel?: (l: string) => void }).setLogLevel === 'function') {
    (client as unknown as { setLogLevel: (l: string) => void }).setLogLevel('error');
  }
  await withTimeout(client.connect(), 15000, 'Direct Telegram WSS auth connect');
  return client;
}

export async function startBrowserQrLogin(opts: {
  apiId: number;
  apiHash: string;
  platform?: BrowserAuthPlatform;
}): Promise<{ flowId: string; loginUrl: string; expiresAt: number }> {
  cleanupBrowserAuthFlows();
  const lib = await loadTelegram();
  const client = await createBrowserAuthClient(lib, opts.apiId, opts.apiHash, opts.platform);
  try {
    const tokenResult = await withTimeout(
      client.invoke(
        new lib.Api.auth.ExportLoginToken({
          apiId: Number(opts.apiId),
          apiHash: String(opts.apiHash),
          exceptIds: [],
        })
      ),
      15000,
      'ExportLoginToken'
    );
    if (!(tokenResult instanceof lib.Api.auth.LoginToken)) {
      throw new Error('Unexpected Telegram QR response.');
    }
    const loginUrl = `tg://login?token=${toBase64Url(tokenResult.token)}`;
    const flowId = makeBrowserFlowId();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    browserAuthFlows.set(flowId, {
      id: flowId,
      mode: 'qr',
      client,
      apiId: Number(opts.apiId),
      apiHash: String(opts.apiHash),
      expiresAt,
    });
    return { flowId, loginUrl, expiresAt };
  } catch (err) {
    await client.disconnect().catch(() => {});
    throw err;
  }
}

export async function pollBrowserQrLogin(flowId: string): Promise<
  | { status: 'waiting'; loginUrl?: string; expiresAt: number }
  | { status: 'needs_2fa'; flowId: string }
  | { status: 'authorized'; sessionString: string }
> {
  cleanupBrowserAuthFlows();
  const flow = browserAuthFlows.get(flowId);
  if (!flow || flow.mode !== 'qr') {
    throw new Error('QR login session expired. Generate a new QR code to try again.');
  }
  if (flow.needs2FA) {
    return { status: 'needs_2fa', flowId };
  }
  if (flow.inFlight) {
    return { status: 'waiting', expiresAt: flow.expiresAt };
  }

  const lib = await loadTelegram();
  flow.inFlight = true;
  try {
    let result = await flow.client.invoke(
      new lib.Api.auth.ExportLoginToken({
        apiId: flow.apiId,
        apiHash: flow.apiHash,
        exceptIds: [],
      })
    );

    if (result instanceof lib.Api.auth.LoginTokenMigrateTo) {
      // Ensure we switch DC using Telegram's Web hostname so WSS TLS passes.
      const dcHost = resolveWebDcHost(result.dcId, '');
      if (dcHost) {
        await (flow.client as unknown as { _switchDC: (dcId: number) => Promise<void> })._switchDC(
          result.dcId
        );
      }
      result = await flow.client.invoke(
        new lib.Api.auth.ImportLoginToken({ token: result.token })
      );
    }

    if (result instanceof lib.Api.auth.LoginTokenSuccess) {
      const sessionString = String(flow.client.session.save());
      browserAuthFlows.delete(flowId);
      await flow.client.disconnect().catch(() => {});
      return { status: 'authorized', sessionString };
    }

    if (result instanceof lib.Api.auth.LoginToken) {
      return {
        status: 'waiting',
        loginUrl: `tg://login?token=${toBase64Url(result.token)}`,
        expiresAt: flow.expiresAt,
      };
    }

    return { status: 'waiting', expiresAt: flow.expiresAt };
  } catch (err) {
    const msg = String((err as { errorMessage?: string; message?: string })?.errorMessage || (err as Error)?.message || '');
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      flow.needs2FA = true;
      return { status: 'needs_2fa', flowId };
    }
    throw err;
  } finally {
    flow.inFlight = false;
  }
}

export async function startBrowserPhoneLogin(opts: {
  apiId: number;
  apiHash: string;
  phoneNumber: string;
  platform?: BrowserAuthPlatform;
}): Promise<{ flowId: string; phoneNumber: string; expiresAt: number }> {
  cleanupBrowserAuthFlows();
  const lib = await loadTelegram();
  const cleanPhone = opts.phoneNumber.replace(/[^\d+]/g, '').trim();
  const client = await createBrowserAuthClient(lib, opts.apiId, opts.apiHash, opts.platform);
  try {
    const sent = await withTimeout(
      client.invoke(
        new lib.Api.auth.SendCode({
          phoneNumber: cleanPhone,
          apiId: Number(opts.apiId),
          apiHash: String(opts.apiHash),
          settings: new lib.Api.CodeSettings({}),
        })
      ),
      15000,
      'SendCode'
    );
    const phoneCodeHash = (sent as { phoneCodeHash?: string }).phoneCodeHash || '';
    if (!phoneCodeHash) {
      throw new Error('Telegram did not return a verification hash.');
    }
    const flowId = makeBrowserFlowId();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    browserAuthFlows.set(flowId, {
      id: flowId,
      mode: 'phone',
      client,
      apiId: Number(opts.apiId),
      apiHash: String(opts.apiHash),
      phoneNumber: cleanPhone,
      phoneCodeHash,
      expiresAt,
    });
    return { flowId, phoneNumber: cleanPhone, expiresAt };
  } catch (err) {
    await client.disconnect().catch(() => {});
    throw err;
  }
}

export async function verifyBrowserPhoneCode(opts: {
  flowId: string;
  code: string;
}): Promise<{ status: 'authorized'; sessionString: string } | { status: 'needs_2fa'; flowId: string }> {
  cleanupBrowserAuthFlows();
  const flow = browserAuthFlows.get(opts.flowId);
  if (!flow || flow.mode !== 'phone' || !flow.phoneNumber || !flow.phoneCodeHash) {
    throw new Error('Verification session expired. Request a new code to try again.');
  }
  const lib = await loadTelegram();
  try {
    await flow.client.invoke(
      new lib.Api.auth.SignIn({
        phoneNumber: flow.phoneNumber,
        phoneCodeHash: flow.phoneCodeHash,
        phoneCode: opts.code.trim(),
      })
    );
    const sessionString = String(flow.client.session.save());
    browserAuthFlows.delete(opts.flowId);
    await flow.client.disconnect().catch(() => {});
    return { status: 'authorized', sessionString };
  } catch (err) {
    const msg = String((err as { errorMessage?: string; message?: string })?.errorMessage || (err as Error)?.message || '');
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      flow.needs2FA = true;
      return { status: 'needs_2fa', flowId: opts.flowId };
    }
    throw err;
  }
}

export async function verifyBrowser2FA(opts: {
  flowId: string;
  password: string;
  onStatus?: (step: string) => void;
}): Promise<{ status: 'authorized'; sessionString: string }> {
  cleanupBrowserAuthFlows();
  const flow = browserAuthFlows.get(opts.flowId);
  if (!flow) {
    throw new Error('Login session expired. Start sign-in again.');
  }
  if (!opts.password) {
    throw new Error('Enter your Telegram two-step verification password.');
  }

  opts.onStatus?.('Loading Telegram (1/4)...');
  console.info('[TeloDrive 2FA] Loading Telegram library...');
  const lib = await loadTelegram();
  const GlobalBuffer = (globalThis as unknown as { Buffer: typeof Buffer }).Buffer || Buffer;

  opts.onStatus?.('Getting 2FA info (1/4)...');
  console.info('[TeloDrive 2FA] Requesting password parameters...');
  const passwordInfo = await withTimeout(
    flow.client.invoke(new lib.Api.account.GetPassword()),
    15000,
    'Getting Telegram 2FA parameters'
  );

  opts.onStatus?.('Computing key (2/4)...');
  console.info('[TeloDrive 2FA] Computing SRP check...');
  const rawCheck = await withTimeout(
    lib.computeCheck(passwordInfo, opts.password),
    15000,
    'Computing Telegram 2FA password check'
  );

  // Normalize SRP buffers with globalThis.Buffer so GramJS's Buffer.isBuffer() passes.
  const passwordCheck = new lib.Api.InputCheckPasswordSRP({
    srpId: rawCheck.srpId,
    A: GlobalBuffer.from(rawCheck.A),
    M1: GlobalBuffer.from(rawCheck.M1),
  });

  opts.onStatus?.('Verifying with Telegram (3/4)...');
  console.info('[TeloDrive 2FA] Verifying password with Telegram...');
  try {
    await withTimeout(
      flow.client.invoke(new lib.Api.auth.CheckPassword({ password: passwordCheck })),
      15000,
      'Verifying Telegram 2FA password'
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    console.warn('[TeloDrive 2FA] CheckPassword error:', msg);
    if (/PASSWORD_HASH_INVALID/i.test(msg)) {
      throw new Error(
        'Incorrect Telegram 2FA password. Enter the Two-Step Verification password set inside Telegram (Settings → Privacy and Security → Two-Step Verification).'
      );
    }
    throw err;
  }

  opts.onStatus?.('Finishing sign-in (4/4)...');
  console.info('[TeloDrive 2FA] Authorized, saving session...');
  const sessionString = String(flow.client.session.save());
  browserAuthFlows.delete(opts.flowId);
  await flow.client.disconnect().catch(() => {});
  return { status: 'authorized', sessionString };
}

export function isBrowserAuthFlow(flowId: string): boolean {
  return flowId.startsWith('bf_') && browserAuthFlows.has(flowId);
}
