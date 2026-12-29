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
const NUM_CONNECTIONS = 4; // 4 independent WSS MTProto sockets (stable in browsers)
const IN_FLIGHT_PER_CONNECTION = 16; // 64 total 512 KB parts continuously in flight (32 MB)
// Note: uploads are latency-bound per part on Telegram MTProto; 128 in-flight
// parts recreates the fast throughput of the earlier multi-chunk mode while
// still uploading chunks in order (chunk 1, 2, 3 ... sequentially).

const poolCache = new Map<string, TelegramClientType[]>();

// Cache the resolved InputPeer per channel so chunks 2..N don't repeat the
// (relatively slow) getDialogs resolution over the browser WebSocket.
const peerCache = new Map<string, unknown>();

type TelegramLib = {
  Api: typeof import('telegram').Api;
  TelegramClient: typeof import('telegram').TelegramClient;
  StringSession: typeof import('telegram/sessions').StringSession;
  generateRandomBytes: typeof import('telegram/Helpers').generateRandomBytes;
  readBigIntFromBuffer: typeof import('telegram/Helpers').readBigIntFromBuffer;
  returnBigInt: typeof import('telegram/Helpers').returnBigInt;
};

let telegramLibPromise: Promise<TelegramLib> | null = null;

async function loadTelegram(): Promise<TelegramLib> {
  if (!telegramLibPromise) {
    telegramLibPromise = Promise.all([
      import('telegram'),
      import('telegram/Helpers'),
      import('telegram/sessions'),
    ]).then(([tg, helpers, sessions]) => ({
      Api: tg.Api,
      TelegramClient: tg.TelegramClient,
      StringSession: sessions.StringSession,
      generateRandomBytes: helpers.generateRandomBytes,
      readBigIntFromBuffer: helpers.readBigIntFromBuffer,
      returnBigInt: helpers.returnBigInt,
    }));
  }
  return telegramLibPromise;
}

function generateRandomBigInt(lib: TelegramLib) {
  return lib.readBigIntFromBuffer(lib.generateRandomBytes(8), true, true);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} (timed out after ${Math.round(ms / 1000)}s)`)), ms);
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
  const client = new lib.TelegramClient(
    new lib.StringSession(sessionString),
    Number(apiId),
    String(apiHash),
    {
      connectionRetries: 1,
      retryDelay: 300,
      autoReconnect: false,
      useWSS: true,
      timeout: 15,
    }
  );
  (client as unknown as { _loopStarted?: boolean })._loopStarted = true;
  await withTimeout(client.connect(), 12000, 'Direct Telegram WSS connect');
  return client;
}

async function getClientPool(
  lib: TelegramLib,
  apiId: number,
  apiHash: string,
  sessionString: string
): Promise<TelegramClientType[]> {
  const key = `${apiId}:${sessionString.slice(-20)}`;
  let pool = poolCache.get(key);
  if (pool && pool.length === NUM_CONNECTIONS && pool.every((c) => c.connected)) {
    return pool;
  }
  if (pool) {
    poolCache.delete(key);
    await Promise.all(
      pool.map(async (c) => {
        try {
          await c.disconnect();
        } catch {
          // Ignore
        }
      })
    );
  }
  // Connect sockets in parallel with a short timeout so we never hang for minutes at 0 B.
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
  pool = created;
  poolCache.set(key, pool);
  return pool;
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
    // object (not in the bare id). Fetch a *small* dialog slice — limit 100
    // downloads far too much over a browser WebSocket and can blow the
    // 20s timeout. A few dialogs is enough to find the drive channel (it's
    // usually near the top because we write into it constantly).
    try {
      await client.getDialogs({ limit: 15 });
    } catch {
      // Ignore
    }
    return client.getInputEntity(peer);
  }
}

// Resolve the channel across the pooled WSS clients. The first WSS socket after
// connect can be slow (cold MTProto session / DNS / handshake), so try each
// client in the pool before giving up instead of hard-failing on client[0].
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

  // Fast path: the server gave us the accessHash → no network round-trip.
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
  } = opts;

  const key = `${apiId}:${sessionString.slice(-20)}`;
  const arrayBuf = await blob.arrayBuffer();
  const dataBuf = Buffer.from(arrayBuf);
  const actualSize = dataBuf.length;
  const sha256Promise = computeSha256Prefix(new Uint8Array(arrayBuf));

  const lib = await loadTelegram();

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
  const resolvedPeer = await resolvePeer(lib, clients, channelId, channelAccessHash);
  let nextPart = 0;
  let bytesUploaded = 0;
  let lastProgressEmit = 0;

  try {
    const runWorker = async (workerIdx: number) => {
      const client = clients[workerIdx % clients.length];
      while (true) {
        const partIdx = nextPart;
        if (partIdx >= partCount) return;
        nextPart += 1;

        const start = partIdx * PART_SIZE;
        const end = Math.min(actualSize, start + PART_SIZE);
        const bytes = dataBuf.subarray(start, end);

        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            await client.invoke(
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
            );
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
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
          (now - lastProgressEmit > 120 || bytesUploaded >= actualSize)
        ) {
          lastProgressEmit = now;
          onProgress(bytesUploaded);
        }
      }
    };

    const totalWorkers = Math.min(clients.length * IN_FLIGHT_PER_CONNECTION, partCount);
    await Promise.all(Array.from({ length: totalWorkers }, (_, idx) => runWorker(idx)));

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
    const request = new lib.Api.messages.SendMedia({
      peer: resolvedPeer as never,
      media,
      message: caption,
    });
    const result = await clients[0].invoke(request);
    const sent = clients[0]._getResponseMessage(request, result, resolvedPeer as never) as {
      id: number;
    };

    return {
      ok: true,
      telegramMessageId: sent.id,
      size: actualSize,
      sha256,
    };
  } catch (err) {
    poolCache.delete(key);
    await Promise.all(
      clients.map(async (c) => {
        try {
          await c.disconnect();
        } catch {
          // Ignore
        }
      })
    );
    throw err;
  }
}

