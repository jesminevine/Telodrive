import type {
  AuthStatus,
  DriveItem,
  TelegramAccountSummary,
  TelegramChannelCheckResult,
  TelegramChannelInfo,
  TelegramPublicConfig,
} from '../types/drive';
import { addDeviceAccountId, fetchApi, getDeviceAccountIds, isDesktopApp, isNativeApp, isRememberLoginEnabled, resolveApiUrl, setRememberLoginEnabled } from '../utils/platform';

const SESSION_STORAGE_KEY = 'teledrive-session-token';

function isPageReload(): boolean {
  try {
    if (typeof window === 'undefined' || !window.performance) return false;
    const entries = window.performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (entries.length > 0) {
      return entries[0].type === 'reload';
    }
    // Legacy fallback
    return window.performance.navigation?.type === 1;
  } catch {
    return false;
  }
}

function readStoredToken(): string | null {
  try {
    if (typeof window === 'undefined') return null;

    if (isDesktopApp()) {
      const desktop = (
        window as unknown as {
          __TELODRIVE_DESKTOP__?: { getPersistedSession?: () => { token?: string | null } };
        }
      ).__TELODRIVE_DESKTOP__;
      const savedFromFile = desktop?.getPersistedSession?.()?.token || null;
      const fromStorage =
        window.localStorage.getItem(SESSION_STORAGE_KEY) ||
        window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      const token = fromStorage || savedFromFile;
      if (token && !fromStorage) {
        window.localStorage.setItem(SESSION_STORAGE_KEY, token);
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
      }
      return token;
    }

    // Mobile native app: always stay logged in across app restarts.
    // App Lock protects access with a 4-6 digit PIN instead of logging out.
    if (isNativeApp()) {
      return (
        window.localStorage.getItem(SESSION_STORAGE_KEY) ||
        window.sessionStorage.getItem(SESSION_STORAGE_KEY)
      );
    }

    // Web browser: by default keep the session across page refreshes only and
    // clear when reopened or closed. If the user enabled "Remember login" in
    // Settings, persist the token in localStorage so they stay signed in
    // across browser restarts.
    if (isRememberLoginEnabled()) {
      const persisted = window.localStorage.getItem(SESSION_STORAGE_KEY);
      if (persisted) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, persisted);
        return persisted;
      }
    }
    if (!isPageReload()) {
      // Clear any token restored by browsers (like Brave) when reopening after close
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

// Held in memory and persisted per platform rules above.
let sessionToken: string | null = readStoredToken();

export function setSessionToken(token: string | null): void {
  sessionToken = token;
  try {
    if (typeof window !== 'undefined') {
      if (isDesktopApp()) {
        const desktop = (
          window as unknown as {
            __TELODRIVE_DESKTOP__?: {
              savePersistedSession?: (patch: { token: string | null }) => Promise<unknown>;
            };
          }
        ).__TELODRIVE_DESKTOP__;
        void desktop?.savePersistedSession?.({ token: token || null });
      }
      if (token) {
        if (isNativeApp() || isDesktopApp()) {
          window.localStorage.setItem(SESSION_STORAGE_KEY, token);
          window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
        } else if (isRememberLoginEnabled()) {
          // Web with "Remember login" enabled: persist across browser restarts
          window.localStorage.setItem(SESSION_STORAGE_KEY, token);
          window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
        } else {
          window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
          window.localStorage.removeItem(SESSION_STORAGE_KEY);
        }
      } else {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors and keep token in memory
  }
}

export function getSessionToken(): string | null {
  return sessionToken;
}

/**
 * Toggles the "Remember login on this browser" preference for the web app.
 * When enabled, the current session token is moved to localStorage so the user
 * stays signed in after closing/reopening the browser. When disabled, the
 * persisted token is removed so closing the browser signs the user out.
 */
export function updateRememberLoginPreference(enabled: boolean): void {
  setRememberLoginEnabled(enabled);
  try {
    if (typeof window === 'undefined') return;
    if (isNativeApp() || isDesktopApp()) return; // already always persisted
    if (enabled) {
      if (sessionToken) {
        window.localStorage.setItem(SESSION_STORAGE_KEY, sessionToken);
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, sessionToken);
      }
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (!headers.has('X-TeloDrive-Platform')) {
    headers.set(
      'X-TeloDrive-Platform',
      isDesktopApp() ? 'windows' : isNativeApp() ? 'android' : 'web'
    );
  }
  if (init?.body && !(init.body instanceof Blob) && !(init.body instanceof ArrayBuffer) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetchApi(url, { ...init, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody.error) message = errBody.error;
    } catch {
      // Fallback to status message
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  // Guard against a static host returning index.html instead of JSON for /api
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(
      'TeloDrive server is not reachable (got a web page instead of an API response).'
    );
  }
  return (await res.json()) as T;
}

export const api = {
  getAuthStatus: () => apiFetch<AuthStatus>('/api/auth/status', { cache: 'no-store' }),

  loginVault: async (payload: {
    password: string;
    username?: string;
    cloudPassword?: string;
    telegramPassword?: string;
  }) => {
    const res = await apiFetch<{ token: string; source: 'env' | 'claimed' }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSessionToken(res.token);
    return res;
  },

  logoutVault: async () => {
    try {
      await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setSessionToken(null);
    }
  },

  changePassword: async (currentPassword: string, newPassword: string) => {
    const res = await apiFetch<{ ok: boolean; token: string; loginRequirements?: AuthStatus['loginRequirements'] }>(
      '/api/auth/change-password',
      {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }
    );
    setSessionToken(res.token);
    return res;
  },

  saveSecurityCredentials: (payload: {
    currentPassword?: string;
    accountUsername?: string;
    cloudPassword?: string;
    telegramPassword?: string;
    clearUsername?: boolean;
    clearCloudPassword?: boolean;
    clearTelegramPassword?: boolean;
  }) =>
    apiFetch<{
      ok: boolean;
      accountUsername: string | null;
      loginRequirements: AuthStatus['loginRequirements'];
    }>('/api/auth/security-credentials', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setCloudPassword: (cloudPassword: string, currentPassword?: string) =>
    apiFetch<{
      ok: boolean;
      accountUsername: string | null;
      loginRequirements: AuthStatus['loginRequirements'];
    }>('/api/auth/cloud-password', {
      method: 'POST',
      body: JSON.stringify({ cloudPassword, currentPassword }),
    }),

  setRememberCloudOnly: (enabled: boolean) =>
    apiFetch<{
      ok: boolean;
      loginRequirements: AuthStatus['loginRequirements'];
    }>('/api/auth/remember-cloud-only', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  resetAccount: async (confirmText: string) => {
    const res = await apiFetch<{ ok: boolean }>('/api/auth/reset-account', {
      method: 'POST',
      body: JSON.stringify({ confirmText }),
    });
    setSessionToken(null);
    return res;
  },

  getTelegramClientConfig: () =>
    apiFetch<{ enabled: boolean; apiId?: number; apiHash?: string }>(
      '/api/auth/telegram/client-config'
    ),

  completeClientTelegramLogin: async (sessionString: string) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 35000);
    try {
      const res = await apiFetch<{
        status: 'authorized';
        token: string;
        source: 'env' | 'claimed';
        isNewAccount?: boolean;
        needsChannelChoice?: boolean;
        channelCheck?: TelegramChannelCheckResult;
        account: TelegramAccountSummary;
        telegram: TelegramPublicConfig;
      }>('/api/auth/telegram/complete-client-login', {
        method: 'POST',
        body: JSON.stringify({ sessionString }),
        signal: controller.signal,
      });
      setSessionToken(res.token);
      addDeviceAccountId(res.account?.id);
      return res;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw new Error('Server took too long finishing sign-in. Please try again.');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  },

  startAuthTelegramQr: async () => {
    const platform: 'web' | 'android' | 'windows' = isDesktopApp()
      ? 'windows'
      : isNativeApp()
      ? 'android'
      : 'web';
    try {
      const cfg = await api.getTelegramClientConfig();
      if (cfg.enabled && cfg.apiId && cfg.apiHash) {
        const [{ startBrowserQrLogin }, QRCode] = await Promise.all([
          import('../utils/directBrowserUpload'),
          import('qrcode'),
        ]);
        const started = await startBrowserQrLogin({
          apiId: cfg.apiId,
          apiHash: cfg.apiHash,
          platform,
        });
        const qrDataUrl = await QRCode.toDataURL(started.loginUrl, {
          width: 260,
          margin: 1,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        return {
          flowId: started.flowId,
          qrDataUrl,
          loginUrl: started.loginUrl,
          expiresAt: started.expiresAt,
        };
      }
    } catch (err) {
      console.warn('Direct browser QR login failed, falling back to server login:', err);
    }
    return apiFetch<{ flowId: string; qrDataUrl: string; loginUrl: string; expiresAt: number }>(
      '/api/auth/telegram/qr/start',
      { method: 'POST' }
    );
  },

  pollAuthTelegramQr: async (flowId: string) => {
    if (flowId.startsWith('bf_')) {
      const { pollBrowserQrLogin } = await import('../utils/directBrowserUpload');
      const polled = await pollBrowserQrLogin(flowId);
      if (polled.status === 'authorized') {
        return api.completeClientTelegramLogin(polled.sessionString);
      }
      if (polled.status === 'waiting' && polled.loginUrl) {
        const QRCode = await import('qrcode');
        const qrDataUrl = await QRCode.toDataURL(polled.loginUrl, {
          width: 260,
          margin: 1,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        return { status: 'waiting' as const, qrDataUrl, expiresAt: polled.expiresAt };
      }
      return polled as
        | { status: 'waiting'; qrDataUrl?: string; expiresAt: number }
        | { status: 'needs_2fa'; flowId: string };
    }
    const res = await apiFetch<
      | { status: 'waiting'; qrDataUrl?: string; expiresAt: number }
      | { status: 'needs_2fa'; flowId: string }
      | {
          status: 'authorized';
          token: string;
          source: 'env' | 'claimed';
          isNewAccount?: boolean;
          needsChannelChoice?: boolean;
          channelCheck?: TelegramChannelCheckResult;
          account: TelegramAccountSummary;
          telegram: TelegramPublicConfig;
        }
    >(`/api/auth/telegram/qr/status/${encodeURIComponent(flowId)}`);
    if (res.status === 'authorized') {
      setSessionToken(res.token);
      addDeviceAccountId(res.account?.id);
    }
    return res;
  },

  sendAuthTelegramPhoneCode: async (phoneNumber: string) => {
    const platform: 'web' | 'android' | 'windows' = isDesktopApp()
      ? 'windows'
      : isNativeApp()
      ? 'android'
      : 'web';
    try {
      const cfg = await api.getTelegramClientConfig();
      if (cfg.enabled && cfg.apiId && cfg.apiHash) {
        const { startBrowserPhoneLogin } = await import('../utils/directBrowserUpload');
        return await startBrowserPhoneLogin({
          apiId: cfg.apiId,
          apiHash: cfg.apiHash,
          phoneNumber,
          platform,
        });
      }
    } catch (err) {
      console.warn('Direct browser phone login failed, falling back to server login:', err);
    }
    return apiFetch<{ flowId: string; phoneNumber: string; expiresAt: number }>(
      '/api/auth/telegram/phone/send-code',
      {
        method: 'POST',
        body: JSON.stringify({ phoneNumber }),
      }
    );
  },

  verifyAuthTelegramPhoneCode: async (flowId: string, code: string) => {
    if (flowId.startsWith('bf_')) {
      const { verifyBrowserPhoneCode } = await import('../utils/directBrowserUpload');
      const verified = await verifyBrowserPhoneCode({ flowId, code });
      if (verified.status === 'authorized') {
        return api.completeClientTelegramLogin(verified.sessionString);
      }
      return verified;
    }
    const res = await apiFetch<
      | { status: 'needs_2fa'; flowId: string }
      | {
          status: 'authorized';
          token: string;
          source: 'env' | 'claimed';
          isNewAccount?: boolean;
          needsChannelChoice?: boolean;
          channelCheck?: TelegramChannelCheckResult;
          account: TelegramAccountSummary;
          telegram: TelegramPublicConfig;
        }
    >('/api/auth/telegram/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ flowId, code }),
    });
    if (res.status === 'authorized') {
      setSessionToken(res.token);
      addDeviceAccountId(res.account?.id);
    }
    return res;
  },

  verifyAuthTelegram2FA: async (
    flowId: string,
    password: string,
    onStatus?: (step: string) => void
  ) => {
    if (flowId.startsWith('bf_')) {
      const { verifyBrowser2FA } = await import('../utils/directBrowserUpload');
      const verified = await verifyBrowser2FA({ flowId, password, onStatus });
      onStatus?.('Finishing sign-in (4/4)...');
      return api.completeClientTelegramLogin(verified.sessionString);
    }
    onStatus?.('Verifying with server...');
    const res = await apiFetch<{
      status: 'authorized';
      token: string;
      source: 'env' | 'claimed';
      isNewAccount?: boolean;
      needsChannelChoice?: boolean;
      channelCheck?: TelegramChannelCheckResult;
      account: TelegramAccountSummary;
      telegram: TelegramPublicConfig;
    }>('/api/auth/telegram/2fa', {
      method: 'POST',
      body: JSON.stringify({ flowId, password }),
    });
    setSessionToken(res.token);
    addDeviceAccountId(res.account?.id);
    return res;
  },

  listItems: () =>
    apiFetch<{ items: DriveItem[]; stats: AuthStatus['stats']; telegram: TelegramPublicConfig }>(
      '/api/items'
    ),

  recoverItems: () =>
    apiFetch<{
      ok: boolean;
      added: number;
      total: number;
      items: DriveItem[];
      stats: AuthStatus['stats'];
    }>('/api/items/recover', { method: 'POST' }),

  createFolder: (name: string, parentId: string | null) =>
    apiFetch<{ item: DriveItem; stats: AuthStatus['stats'] }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parentId }),
    }),

  updateItem: (
    id: string,
    patch: Partial<
      Pick<
        DriveItem,
        | 'name'
        | 'starred'
        | 'shared'
        | 'shareAccess'
        | 'shareRole'
        | 'allowDownload'
        | 'sharedWith'
        | 'trashed'
        | 'parentId'
      >
    >
  ) =>
    apiFetch<{ item: DriveItem; stats: AuthStatus['stats'] }>(`/api/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteItemPermanently: (id: string) =>
    apiFetch<{ ok: boolean; deletedIds: string[]; stats: AuthStatus['stats'] }>(
      `/api/items/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  initUpload: (payload: {
    fileName: string;
    mimeType: string;
    size: number;
    parentId: string | null;
    chunkSizeBytes?: number;
  }) =>
    apiFetch<{
      uploadId: string;
      chunkSize: number;
      totalChunks: number;
      storageBackend: DriveItem['storageBackend'];
    }>('/api/files/upload/init', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadChunk: async (
    uploadId: string,
    index: number,
    data: Blob,
    signal?: AbortSignal,
    onPartProgress?: (bytesDone: number) => void
  ) => {
    const SUB_PART_BYTES = 16 * 1024 * 1024; // 16 MB max per HTTP request (safe on Render Free tier)
    const CONCURRENCY = 4; // Upload 4 sub-parts in parallel for faster speeds

    // For large chunks (>16 MB), stream in parallel 16 MB sub-parts and commit on disk before sending to Telegram
    if (data.size > SUB_PART_BYTES) {
      const totalParts = Math.ceil(data.size / SUB_PART_BYTES);
      let chunkBytesDone = 0;

      const uploadOnePart = async (p: number) => {
        const start = p * SUB_PART_BYTES;
        const end = Math.min(data.size, start + SUB_PART_BYTES);
        const slice = data.slice(start, end);

        let lastErr: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
            if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
            const res = await fetch(
              resolveApiUrl(
                `/api/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}/part/${p}?totalParts=${totalParts}&partSize=${SUB_PART_BYTES}`
              ),
              {
                method: 'PUT',
                headers,
                body: slice,
                signal,
              }
            );
            if (!res.ok) {
              const body = (await res.json().catch(() => ({}))) as { error?: string };
              throw new Error(
                body.error || `Chunk ${index + 1} part ${p + 1}/${totalParts} failed (${res.status})`
              );
            }
            lastErr = null;
            chunkBytesDone += slice.size;
            onPartProgress?.(chunkBytesDone);
            break;
          } catch (err) {
            if (signal?.aborted) throw err;
            lastErr = err as Error;
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            }
          }
        }
        if (lastErr) throw lastErr;
      };

      let nextPart = 0;
      const workers = Array.from({ length: Math.min(CONCURRENCY, totalParts) }, async () => {
        while (nextPart < totalParts) {
          const p = nextPart;
          nextPart += 1;
          await uploadOnePart(p);
        }
      });
      await Promise.all(workers);

      const commitHeaders = new Headers({ 'Content-Type': 'application/json' });
      if (sessionToken) commitHeaders.set('Authorization', `Bearer ${sessionToken}`);
      const commitRes = await fetch(
        resolveApiUrl(`/api/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}/commit`),
        {
          method: 'POST',
          headers: commitHeaders,
          signal,
        }
      );
      if (!commitRes.ok) {
        const body = (await commitRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Chunk ${index + 1} commit failed (${commitRes.status})`);
      }
      return commitRes.json();
    }

    const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    const res = await fetch(
      resolveApiUrl(`/api/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}`),
      {
        method: 'PUT',
        headers,
        body: data,
        signal,
      }
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || `Chunk ${index + 1} failed (${res.status})`);
    }
    return res.json();
  },

  // Uploads only the chunk bytes (as 16 MB sub-parts) to the server WITHOUT
  // committing. Call commitChunk() afterwards (in ascending order) to push the
  // chunk to Telegram. This lets the browser upload chunk data in parallel
  // while still sending chunks to Telegram in order (chunk 1, 2, 3 ...).
  uploadChunkData: async (
    uploadId: string,
    index: number,
    data: Blob,
    signal?: AbortSignal,
    onPartProgress?: (bytesDone: number) => void
  ) => {
    const SUB_PART_BYTES = 8 * 1024 * 1024; // 8 MB per HTTP request (less bufferbloat on slow uplinks)
    const CONCURRENCY = 3; // 3 sub-parts in parallel per chunk
    const totalParts = Math.max(1, Math.ceil(data.size / SUB_PART_BYTES));
    let chunkBytesDone = 0;

    const uploadOnePart = async (p: number) => {
      const start = p * SUB_PART_BYTES;
      const end = Math.min(data.size, start + SUB_PART_BYTES);
      const slice = data.slice(start, end);
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
          if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
          // Give a stuck upload a hard deadline so it can be retried instead of
          // hanging forever (a stalled socket made the bar sit at 100% with no
          // progress while the server never received the part).
          const timeoutController = new AbortController();
          const timeoutId = setTimeout(() => timeoutController.abort(), 180_000);
          const partSignal = signal
            ? AbortSignal.any
              ? AbortSignal.any([signal, timeoutController.signal])
              : timeoutController.signal
            : timeoutController.signal;
          let res: Response;
          try {
            res = await fetch(
              resolveApiUrl(
                `/api/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}/part/${p}?totalParts=${totalParts}&partSize=${SUB_PART_BYTES}`
              ),
              {
                method: 'PUT',
                headers,
                body: slice,
                signal: partSignal,
              }
            );
          } finally {
            clearTimeout(timeoutId);
          }
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(
              body.error || `Chunk ${index + 1} part ${p + 1}/${totalParts} failed (${res.status})`
            );
          }
          lastErr = null;
          chunkBytesDone += slice.size;
          onPartProgress?.(chunkBytesDone);
          break;
        } catch (err) {
          if (signal?.aborted) throw err;
          lastErr = err as Error;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        }
      }
      if (lastErr) throw lastErr;
    };

    let nextPart = 0;
    const workers = Array.from({ length: Math.min(CONCURRENCY, totalParts) }, async () => {
      while (nextPart < totalParts) {
        const p = nextPart;
        nextPart += 1;
        await uploadOnePart(p);
      }
    });
    await Promise.all(workers);
  },

  commitChunk: async (uploadId: string, index: number, signal?: AbortSignal) => {
    const commitHeaders = new Headers({ 'Content-Type': 'application/json' });
    if (sessionToken) commitHeaders.set('Authorization', `Bearer ${sessionToken}`);
    const commitRes = await fetch(
      resolveApiUrl(`/api/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}/commit`),
      {
        method: 'POST',
        headers: commitHeaders,
        signal,
      }
    );
    if (!commitRes.ok) {
      const body = (await commitRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || `Chunk ${index + 1} commit failed (${commitRes.status})`);
    }
    return commitRes.json();
  },

  getDirectSession: () =>
    apiFetch<{
      enabled: boolean;
      apiId?: number;
      apiHash?: string;
      sessionString?: string;
      channelId?: string;
      channelAccessHash?: string | null;
      encryptUploads?: boolean;
    }>('/api/telegram/direct-session'),

  registerUploadedChunk: (
    uploadId: string,
    index: number,
    payload: {
      size: number;
      sha256?: string;
      telegramMessageId: number;
      encrypted?: boolean;
    }
  ) =>
    apiFetch<{ ok: boolean; index: number }>(
      `/api/files/upload/${encodeURIComponent(uploadId)}/chunk/${index}/register`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  completeUpload: (uploadId: string) =>
    apiFetch<{ item: DriveItem; stats: AuthStatus['stats'] }>(
      `/api/files/upload/${encodeURIComponent(uploadId)}/complete`,
      { method: 'POST' }
    ),

  // Cancels an in-progress upload and removes already-uploaded chunks
  // (local chunk files + Telegram messages) on the server.
  cancelUpload: (uploadId: string) =>
    apiFetch<{ ok: boolean; deletedTelegramMessages: number; deletedLocalChunks: number }>(
      `/api/files/upload/${encodeURIComponent(uploadId)}/cancel`,
      { method: 'POST' }
    ),

  getStreamToken: async (id: string) => {
    const res = await apiFetch<{ streamUrl: string; downloadUrl: string; expiresInSec: number }>(
      `/api/files/${encodeURIComponent(id)}/stream-token`,
      { method: 'POST' }
    );
    return {
      ...res,
      streamUrl: resolveApiUrl(res.streamUrl),
      downloadUrl: resolveApiUrl(res.downloadUrl),
    };
  },

  saveTelegramConfig: (payload: { chunkSizeBytes?: number; encryptUploads?: boolean }) =>
    apiFetch<TelegramPublicConfig>('/api/telegram/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveTelegramApiCredentials: (apiId: string, apiHash: string) =>
    apiFetch<TelegramPublicConfig>('/api/telegram/api-credentials', {
      method: 'POST',
      body: JSON.stringify({ apiId, apiHash }),
    }),

  startTelegramQrLogin: (creds?: { apiId?: string; apiHash?: string }) =>
    apiFetch<{
      flowId: string;
      qrDataUrl: string;
      loginUrl: string;
      expiresAt: number;
      telegram?: TelegramPublicConfig;
    }>('/api/telegram/auth/qr/start', {
      method: 'POST',
      body: JSON.stringify(creds || {}),
    }),

  pollTelegramQrStatus: async (flowId: string) => {
    const res = await apiFetch<
      | { status: 'waiting'; qrDataUrl?: string; expiresAt: number }
      | { status: 'needs_2fa'; flowId: string }
      | {
          status: 'authorized';
          token?: string;
          account: TelegramAccountSummary;
          channelCheck: TelegramChannelCheckResult;
          telegram: TelegramPublicConfig;
        }
    >(`/api/telegram/auth/qr/status/${encodeURIComponent(flowId)}`);
    if (res.status === 'authorized') {
      if (res.token) setSessionToken(res.token);
      addDeviceAccountId(res.account?.id);
    }
    return res;
  },

  sendTelegramPhoneCode: (payload: {
    phoneNumber: string;
    apiId?: string;
    apiHash?: string;
  }) =>
    apiFetch<{
      flowId: string;
      phoneNumber: string;
      expiresAt: number;
      telegram?: TelegramPublicConfig;
    }>('/api/telegram/auth/phone/send-code', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyTelegramPhoneCode: async (flowId: string, code: string) => {
    const res = await apiFetch<
      | { status: 'needs_2fa'; flowId: string }
      | {
          status: 'authorized';
          token?: string;
          account: TelegramAccountSummary;
          channelCheck: TelegramChannelCheckResult;
          telegram: TelegramPublicConfig;
        }
    >('/api/telegram/auth/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ flowId, code }),
    });
    if (res.status === 'authorized') {
      if (res.token) setSessionToken(res.token);
      addDeviceAccountId(res.account?.id);
    }
    return res;
  },

  verifyTelegram2FA: async (flowId: string, password: string) => {
    const res = await apiFetch<{
      status: 'authorized';
      token?: string;
      account: TelegramAccountSummary;
      channelCheck: TelegramChannelCheckResult;
      telegram: TelegramPublicConfig;
    }>('/api/telegram/auth/2fa', {
      method: 'POST',
      body: JSON.stringify({ flowId, password }),
    });
    if (res.token) setSessionToken(res.token);
    addDeviceAccountId(res.account?.id);
    return res;
  },

  inspectTelegramChannels: () =>
    apiFetch<TelegramChannelCheckResult>('/api/telegram/channels/inspect'),

  resolveTelegramChannel: (payload: {
    action: 'overwrite' | 'create_new';
    targetChannelId?: string;
    clearIndex?: boolean;
  }) =>
    apiFetch<{
      ok: boolean;
      activeChannel: TelegramChannelInfo;
      telegram: TelegramPublicConfig;
      items: DriveItem[];
      stats: AuthStatus['stats'];
    }>('/api/telegram/channels/resolve', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSavedAccounts: () => {
    const ids = getDeviceAccountIds();
    const qs = ids.length > 0 ? `?ids=${encodeURIComponent(ids.join(','))}` : '';
    return apiFetch<{
      activeAccountId: string | null;
      accounts: Array<{
        id: string;
        firstName: string;
        lastName?: string;
        username?: string | null;
        phoneMasked?: string | null;
        activeChannel?: TelegramChannelInfo | null;
        addedAt: string;
      }>;
    }>(`/api/auth/accounts${qs}`, { cache: 'no-store' });
  },

  switchAccount: async (accountId: string) => {
    const res = await apiFetch<{
      ok: boolean;
      token?: string;
      telegram: TelegramPublicConfig;
      stats: AuthStatus['stats'];
      activeAccountId: string | null;
      accounts: Array<{
        id: string;
        firstName: string;
        lastName?: string;
        username?: string | null;
        phoneMasked?: string | null;
        activeChannel?: TelegramChannelInfo | null;
        addedAt: string;
      }>;
    }>('/api/auth/accounts/switch', {
      method: 'POST',
      body: JSON.stringify({ accountId, allowedIds: getDeviceAccountIds() }),
    });
    if (res.token) {
      setSessionToken(res.token);
      addDeviceAccountId(accountId);
    }
    return res;
  },

  unlinkTelegramAccount: () =>
    apiFetch<{ ok: boolean; telegram: TelegramPublicConfig }>('/api/telegram/account/unlink', {
      method: 'POST',
    }),

  downloadWindowsScript: async (format: 'ps1' | 'bat', letter: string) => {
    const headers = new Headers();
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    const res = await fetch(
      resolveApiUrl(
        `/api/companions/windows-script?format=${format}&letter=${encodeURIComponent(letter)}`
      ),
      { headers }
    );
    if (!res.ok) throw new Error('Unable to generate mount script');
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mount-teledrive-${letter.toUpperCase()}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
