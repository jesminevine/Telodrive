import { Buffer } from 'buffer';

// Ensure Buffer global is present before GramJS initializes in browser / WebView
if (typeof globalThis !== 'undefined' && !(globalThis as unknown as { Buffer?: typeof Buffer }).Buffer) {
  (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer = Buffer;
}

import { TelegramClient } from 'telegram';
import { CustomFile } from 'telegram/client/uploads';
import { StringSession } from 'telegram/sessions';

const pooledClients = new Map<string, TelegramClient>();

async function getPooledBrowserClient(
  apiId: number,
  apiHash: string,
  sessionString: string
): Promise<TelegramClient> {
  const key = `${apiId}:${sessionString.slice(-20)}`;
  const existing = pooledClients.get(key);
  if (existing && existing.connected) {
    return existing;
  }
  if (existing) {
    pooledClients.delete(key);
    try {
      await existing.disconnect();
    } catch {
      // Ignore
    }
  }
  const client = new TelegramClient(
    new StringSession(sessionString),
    Number(apiId),
    String(apiHash),
    {
      connectionRetries: 4,
      retryDelay: 500,
      autoReconnect: false,
      useWSS: true,
      timeout: 45,
    }
  );
  (client as unknown as { _loopStarted?: boolean })._loopStarted = true;
  await client.connect();
  pooledClients.set(key, client);
  return client;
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

export async function directBrowserUploadChunk(opts: {
  apiId: number;
  apiHash: string;
  sessionString: string;
  channelId: string;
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
    fileName,
    chunkIndex,
    totalChunks,
    blob,
    onProgress,
  } = opts;

  const key = `${apiId}:${sessionString.slice(-20)}`;
  const arrayBuf = await blob.arrayBuffer();
  const dataBuf = Buffer.from(arrayBuf);
  const sha256 = await computeSha256Prefix(new Uint8Array(arrayBuf));

  let client: TelegramClient | undefined;
  try {
    client = await getPooledBrowserClient(apiId, apiHash, sessionString);
    const partName =
      totalChunks === 1
        ? fileName
        : `${fileName}.part${String(chunkIndex).padStart(4, '0')}`;
    const peer = `-100${String(channelId).replace(/^-100/, '')}`;
    const caption =
      totalChunks === 1
        ? fileName
        : `TeloDrive chunk ${chunkIndex + 1}/${totalChunks}: ${fileName}`;

    const customFile = new CustomFile(partName, dataBuf.length, '', dataBuf);
    const sent = await client.sendFile(peer, {
      file: customFile,
      forceDocument: totalChunks > 1,
      caption,
      workers: 8,
      progressCallback: (fraction: number) => {
        if (typeof onProgress === 'function' && Number.isFinite(fraction)) {
          onProgress(Math.round(dataBuf.length * Math.min(1, Math.max(0, fraction))));
        }
      },
    });

    return {
      ok: true,
      telegramMessageId: sent.id,
      size: dataBuf.length,
      sha256,
    };
  } catch (err) {
    if (client) {
      pooledClients.delete(key);
      try {
        await client.disconnect();
      } catch {
        // Ignore
      }
    }
    throw err;
  }
}
