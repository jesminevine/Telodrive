import crypto from 'crypto';
import fs from 'fs';
import { Api, TelegramClient } from 'telegram';
import { generateRandomBytes, readBigIntFromBuffer, returnBigInt } from 'telegram/Helpers.js';
import { StringSession } from 'telegram/sessions/index.js';

const PART_SIZE = 512 * 1024; // 512 KB (Telegram MTProto maximum part size)
const LARGE_FILE_THRESHOLD = 10 * 1024 * 1024; // 10 MB
const NUM_CONNECTIONS = 8; // 8 independent native TCP MTProto sockets
const IN_FLIGHT_PER_CONNECTION = 4; // 32 total 512 KB parts continuously in flight (16 MB)

const poolCache = new Map();

function generateRandomBigInt() {
  return readBigIntFromBuffer(generateRandomBytes(8), true, true);
}

async function createTcpClient(apiId, apiHash, sessionString) {
  const client = new TelegramClient(
    new StringSession(sessionString),
    Number(apiId),
    String(apiHash),
    {
      connectionRetries: 4,
      retryDelay: 400,
      autoReconnect: false,
      useWSS: false,
      timeout: 45,
    }
  );
  client._loopStarted = true;
  await client.connect();
  return client;
}

async function getClientPool(apiId, apiHash, sessionString) {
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
  // Connect all 4 native TCP sockets in parallel
  pool = await Promise.all(
    Array.from({ length: NUM_CONNECTIONS }, () => createTcpClient(apiId, apiHash, sessionString))
  );
  poolCache.set(key, pool);
  return pool;
}

function hashFileRange(filePath, start, length) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath, {
      start,
      end: Math.max(start, start + length - 1),
    });
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest('hex').slice(0, 16)));
    rs.on('error', reject);
  });
}

function readSlice(fd, offset, length) {
  return new Promise((resolve, reject) => {
    const buf = Buffer.allocUnsafe(length);
    fs.read(fd, buf, 0, length, offset, (err, bytesRead) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(bytesRead === length ? buf : buf.subarray(0, bytesRead));
    });
  });
}

async function resolvePeer(client, channelId, accessHash) {
  if (accessHash) {
    try {
      const cleanId = String(channelId).replace(/^-100/, '');
      return new Api.InputPeerChannel({
        channelId: returnBigInt(cleanId),
        accessHash: returnBigInt(accessHash),
      });
    } catch {
      // Fall through to network lookup
    }
  }
  const peer = `-100${String(channelId).replace(/^-100/, '')}`;
  try {
    return await client.getInputEntity(peer);
  } catch {
    try {
      await client.getDialogs({ limit: 50 });
    } catch {
      // Ignore
    }
    return client.getInputEntity(peer);
  }
}

/**
 * High-speed multi-connection sliding-window MTProto uploader.
 * - Opens 4 independent native TCP sockets to Telegram
 * - Keeps 16 x 512 KB parts continuously in flight (no stop-and-wait batch barrier)
 * - Reads byte ranges directly from disk (no temp file copies)
 */
export async function directUploadChunk(opts, onProgress, shouldAbort) {
  const {
    apiId,
    apiHash,
    sessionString,
    channelId,
    channelAccessHash,
    filePath,
    fileName,
    chunkIndex,
    totalChunks,
    startByte,
    chunkSize,
  } = opts;

  const throwIfAborted = () => {
    if (typeof shouldAbort === 'function' && shouldAbort()) {
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      throw err;
    }
  };

  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Local file path not accessible for direct upload.');
  }

  const stat = fs.statSync(filePath);
  const actualStart = Math.max(0, Number(startByte) || 0);
  const actualSize = Math.max(0, Math.min(Number(chunkSize), stat.size - actualStart));
  if (actualSize <= 0) {
    throw new Error('Empty chunk size for direct upload.');
  }

  const key = `${apiId}:${sessionString.slice(-20)}`;
  const isLarge = actualSize > LARGE_FILE_THRESHOLD;
  const partCount = Math.ceil(actualSize / PART_SIZE);
  const fileId = generateRandomBigInt();
  const partName =
    totalChunks === 1
      ? fileName
      : `${fileName}.part${String(chunkIndex).padStart(4, '0')}`;
  const caption =
    totalChunks === 1
      ? fileName
      : `TeloDrive chunk ${chunkIndex + 1}/${totalChunks}: ${fileName}`;

  const sha256Promise = hashFileRange(filePath, actualStart, actualSize);
  const clients = await getClientPool(apiId, apiHash, sessionString);
  const resolvedPeer = await resolvePeer(clients[0], channelId, channelAccessHash);
  const fd = fs.openSync(filePath, 'r');

  let nextPart = 0;
  let bytesUploaded = 0;
  let lastProgressEmit = 0;

  try {
    const runWorker = async (workerIdx) => {
      const client = clients[workerIdx % clients.length];
      while (true) {
        throwIfAborted();
        const partIdx = nextPart;
        if (partIdx >= partCount) return;
        nextPart += 1;

        const offset = actualStart + partIdx * PART_SIZE;
        const length = Math.min(PART_SIZE, actualSize - partIdx * PART_SIZE);
        const bytes = await readSlice(fd, offset, length);

        let lastErr = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          throwIfAborted();
          try {
            await client.invoke(
              isLarge
                ? new Api.upload.SaveBigFilePart({
                    fileId,
                    filePart: partIdx,
                    fileTotalParts: partCount,
                    bytes,
                  })
                : new Api.upload.SaveFilePart({
                    fileId,
                    filePart: partIdx,
                    bytes,
                  })
            );
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            const waitSec = err && typeof err.seconds === 'number' ? err.seconds : 0;
            if (waitSec > 0) {
              await new Promise((r) => setTimeout(r, waitSec * 1000));
            } else {
              await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
            }
          }
        }
        if (lastErr) throw lastErr;

        bytesUploaded += length;
        const now = Date.now();
        if (typeof onProgress === 'function' && (now - lastProgressEmit > 120 || bytesUploaded >= actualSize)) {
          lastProgressEmit = now;
          onProgress(bytesUploaded);
        }
      }
    };

    const totalWorkers = Math.min(NUM_CONNECTIONS * IN_FLIGHT_PER_CONNECTION, partCount);
    await Promise.all(Array.from({ length: totalWorkers }, (_, idx) => runWorker(idx)));

    // Never send the Telegram message if the user cancelled mid-chunk.
    throwIfAborted();

    const sha256 = await sha256Promise;
    const inputFile = isLarge
      ? new Api.InputFileBig({ id: fileId, parts: partCount, name: partName })
      : new Api.InputFile({ id: fileId, parts: partCount, name: partName, md5Checksum: '' });

    // Always send as a plain document so Telegram skips slow server-side video
    // processing inside SendMedia.
    const media = new Api.InputMediaUploadedDocument({
      file: inputFile,
      mimeType: 'application/octet-stream',
      attributes: [new Api.DocumentAttributeFilename({ fileName: partName })],
      forceFile: true,
    });
    const request = new Api.messages.SendMedia({
      peer: resolvedPeer,
      media,
      message: caption,
    });
    const result = await clients[0].invoke(request);
    const sent = clients[0]._getResponseMessage(request, result, resolvedPeer);

    return {
      ok: true,
      telegramMessageId: sent.id,
      size: actualSize,
      sha256,
    };
  } catch (err) {
    // Drop pool so next retry opens fresh TCP sockets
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
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Ignore
    }
  }
}
