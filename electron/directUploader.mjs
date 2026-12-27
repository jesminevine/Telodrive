import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { TelegramClient } from 'telegram';
import { CustomFile } from 'telegram/client/uploads.js';
import { StringSession } from 'telegram/sessions/index.js';

const clientPool = new Map();

async function getPooledClient(apiId, apiHash, sessionString) {
  const key = `${apiId}:${sessionString.slice(-20)}`;
  const existing = clientPool.get(key);
  if (existing && existing.connected) {
    return existing;
  }
  if (existing) {
    clientPool.delete(key);
    try {
      await existing.disconnect();
    } catch {
      // Ignore
    }
  }
  const client = new TelegramClient(new StringSession(sessionString), Number(apiId), String(apiHash), {
    connectionRetries: 4,
    retryDelay: 500,
    autoReconnect: false,
    useWSS: false,
    timeout: 45,
  });
  client._loopStarted = true;
  await client.connect();
  clientPool.set(key, client);
  return client;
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

/**
 * Uploads a byte range of a local file straight from the user's PC to Telegram over native TCP
 * (16 parallel workers, 1-hop — no Render relay bottleneck).
 */
export async function directUploadChunk(opts, onProgress) {
  const {
    apiId,
    apiHash,
    sessionString,
    channelId,
    filePath,
    fileName,
    chunkIndex,
    totalChunks,
    startByte,
    chunkSize,
  } = opts;

  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Local file path not accessible for direct upload.');
  }

  const stat = fs.statSync(filePath);
  const actualStart = Math.max(0, Number(startByte) || 0);
  const actualSize = Math.max(0, Math.min(Number(chunkSize), stat.size - actualStart));
  if (actualSize <= 0) {
    throw new Error('Empty chunk size for direct upload.');
  }

  // Create a temp chunk slice file only when splitting a multi-chunk file
  let uploadFilePath = filePath;
  let tempPath = null;
  if (totalChunks > 1 || actualStart !== 0 || actualSize !== stat.size) {
    tempPath = path.join(os.tmpdir(), `telodrive-part-${chunkIndex}-${Date.now()}.tmp`);
    await new Promise((resolve, reject) => {
      const rs = fs.createReadStream(filePath, {
        start: actualStart,
        end: actualStart + actualSize - 1,
      });
      const ws = fs.createWriteStream(tempPath);
      rs.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      rs.pipe(ws);
    });
    uploadFilePath = tempPath;
  }

  const key = `${apiId}:${sessionString.slice(-20)}`;
  let client;
  try {
    const sha256 = await hashFileRange(uploadFilePath, 0, actualSize);
    client = await getPooledClient(apiId, apiHash, sessionString);
    const partName =
      totalChunks === 1
        ? fileName
        : `${fileName}.part${String(chunkIndex).padStart(4, '0')}`;
    const peer = `-100${String(channelId).replace(/^-100/, '')}`;
    const caption =
      totalChunks === 1
        ? fileName
        : `TeloDrive chunk ${chunkIndex + 1}/${totalChunks}: ${fileName}`;

    const customFile = new CustomFile(partName, actualSize, uploadFilePath);
    const sent = await client.sendFile(peer, {
      file: customFile,
      forceDocument: totalChunks > 1,
      caption,
      workers: 16,
      progressCallback: (fraction) => {
        if (typeof onProgress === 'function' && Number.isFinite(fraction)) {
          onProgress(Math.round(actualSize * Math.min(1, Math.max(0, fraction))));
        }
      },
    });

    return {
      ok: true,
      telegramMessageId: sent.id,
      size: actualSize,
      sha256,
    };
  } catch (err) {
    if (client) {
      clientPool.delete(key);
      try {
        await client.disconnect();
      } catch {
        // Ignore
      }
    }
    throw err;
  } finally {
    if (tempPath) {
      fs.unlink(tempPath, () => {});
    }
  }
}
