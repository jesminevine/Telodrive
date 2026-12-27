import type { DriveItem, OfflineEntry } from '../types/drive';

const DB_NAME = 'teledrive-offline-v1';
const DB_VERSION = 1;
const STORE_NAME = 'files';

interface StoredOfflineRecord extends OfflineEntry {
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'itemId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open offline cache.'));
  });
}

export async function saveFileOffline(item: DriveItem, blob: Blob): Promise<OfflineEntry> {
  const db = await openDb();
  const entry: StoredOfflineRecord = {
    itemId: item.id,
    name: item.name,
    mimeType: item.mimeType,
    type: item.type,
    size: blob.size || item.size,
    cachedAt: new Date().toISOString(),
    thumbnailUrl: item.thumbnailUrl || null,
    durationSec: item.durationSec || null,
    blob,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save file offline.'));
  });
  db.close();
  const { blob: _ignored, ...meta } = entry;
  return meta;
}

export async function getOfflineBlob(itemId: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredOfflineRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(itemId);
      req.onsuccess = () => resolve(req.result as StoredOfflineRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record?.blob ?? null;
  } catch {
    return null;
  }
}

export async function listOfflineEntries(): Promise<OfflineEntry[]> {
  try {
    const db = await openDb();
    const records = await new Promise<StoredOfflineRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredOfflineRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return records.map(({ blob: _ignored, ...meta }) => meta);
  } catch {
    return [];
  }
}

export async function removeOfflineEntry(itemId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(itemId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to remove offline copy.'));
  });
  db.close();
}

export async function clearAllOfflineEntries(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to clear offline cache.'));
  });
  db.close();
}
