const APP_LOCK_KEY = 'telocrate-mobile-app-lock';
const APP_LOCK_PIN_KEY = 'telocrate-mobile-app-pin';
const DEVICE_ACCOUNTS_KEY = 'telocrate-device-account-ids';
const SERVER_URL_KEY = 'telocrate-server-url';
const REMEMBER_LOGIN_KEY = 'telodrive-remember-login';
export const DEFAULT_LAN_SERVER_URL = 'https://telodrive-backend-production-57c7dd9f.up.railway.app';
// GitHub release downloads. `releases/latest/download/...` always resolves to
// the newest published release, so website download links update automatically
// whenever a new release is created.
export const LATEST_RELEASE_BASE = 'https://github.com/jesminevine/Telodrive/releases/latest/download';
export const ANDROID_APK_DOWNLOAD_URL = `${LATEST_RELEASE_BASE}/app-release.apk`;
export const WINDOWS_INSTALLER_DOWNLOAD_URL = `${LATEST_RELEASE_BASE}/TeloDrive-Setup.exe`;
export const APP_VERSION = '1.0.3';
export const APP_VERSION_CODE = 33;

export function isRememberLoginEnabled(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(REMEMBER_LOGIN_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setRememberLoginEnabled(enabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(REMEMBER_LOGIN_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  if (typeof w.Capacitor?.isNativePlatform === 'function') {
    return w.Capacitor.isNativePlatform();
  }
  const proto = window.location?.protocol || '';
  return proto === 'capacitor:' || proto === 'ionic:';
}

export function isDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    __TELODRIVE_DESKTOP__?: { isDesktop?: boolean };
  };
  return Boolean(w.__TELODRIVE_DESKTOP__?.isDesktop);
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(max-width: 767px)').matches ?? false;
}

export function isAppLockEnabled(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(APP_LOCK_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAppLockEnabled(enabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(APP_LOCK_KEY, enabled ? 'true' : 'false');
    if (!enabled) {
      window.localStorage.removeItem(APP_LOCK_PIN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function hashPin(pin: string): string {
  // Deterministic salted hash that works in both HTTP and HTTPS WebViews
  const input = `telodrive-pin-v1:${pin}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function isValidAppPin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

export function hasAppLockPin(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return Boolean(window.localStorage.getItem(APP_LOCK_PIN_KEY));
  } catch {
    return false;
  }
}

export function setAppLockPin(pin: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(APP_LOCK_PIN_KEY, hashPin(pin));
    window.localStorage.setItem(APP_LOCK_KEY, 'true');
  } catch {
    // Ignore storage errors
  }
}

export function verifyAppLockPin(pin: string): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const saved = window.localStorage.getItem(APP_LOCK_PIN_KEY);
    if (!saved) return false;
    return saved === hashPin(pin);
  } catch {
    return false;
  }
}

// Old default backends that are no longer online. A saved server address that
// matches one of these is silently upgraded to the current default backend so
// existing installs don't stay stuck on a dead host.
const LEGACY_SERVER_URLS = ['https://telodrive-backend.onrender.com'];

export function getConfiguredServerUrl(): string {
  try {
    if (typeof window === 'undefined') return '';
    const saved = (window.localStorage.getItem(SERVER_URL_KEY) || '').trim().replace(/\/+$/, '');
    if (saved) {
      if (LEGACY_SERVER_URLS.includes(saved)) {
        window.localStorage.setItem(SERVER_URL_KEY, DEFAULT_LAN_SERVER_URL);
        return DEFAULT_LAN_SERVER_URL;
      }
      return saved;
    }
    return isNativeApp() || isDesktopApp() ? DEFAULT_LAN_SERVER_URL : '';
  } catch {
    return isNativeApp() || isDesktopApp() ? DEFAULT_LAN_SERVER_URL : '';
  }
}

export function setConfiguredServerUrl(url: string): void {
  try {
    if (typeof window === 'undefined') return;
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) {
      window.localStorage.setItem(SERVER_URL_KEY, clean);
    } else {
      window.localStorage.removeItem(SERVER_URL_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getDeviceAccountIds(): string[] {
  try {
    if (typeof window === 'undefined') return [];
    let fromStorage: string[] = [];
    const raw = window.localStorage.getItem(DEVICE_ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        fromStorage = parsed.map((x) => String(x)).filter(Boolean);
      }
    }
    if (isDesktopApp()) {
      const desktop = (
        window as unknown as {
          __TELODRIVE_DESKTOP__?: { getPersistedSession?: () => { accountIds?: string[] } };
        }
      ).__TELODRIVE_DESKTOP__;
      const fromFile = desktop?.getPersistedSession?.()?.accountIds || [];
      const merged = Array.from(new Set([...fromFile, ...fromStorage].filter(Boolean)));
      if (merged.length > fromStorage.length) {
        window.localStorage.setItem(DEVICE_ACCOUNTS_KEY, JSON.stringify(merged));
      }
      return merged;
    }
    return fromStorage;
  } catch {
    return [];
  }
}

export function addDeviceAccountId(id: string | number | null | undefined): void {
  if (!id) return;
  try {
    if (typeof window === 'undefined') return;
    const str = String(id).trim();
    if (!str) return;
    const current = getDeviceAccountIds();
    const next = current.includes(str) ? current : [...current, str];
    if (!current.includes(str)) {
      window.localStorage.setItem(DEVICE_ACCOUNTS_KEY, JSON.stringify(next));
    }
    if (isDesktopApp()) {
      const desktop = (
        window as unknown as {
          __TELODRIVE_DESKTOP__?: {
            savePersistedSession?: (patch: { accountIds: string[] }) => Promise<unknown>;
          };
        }
      ).__TELODRIVE_DESKTOP__;
      void desktop?.savePersistedSession?.({ accountIds: next });
    }
  } catch {
    // Ignore storage errors
  }
}

export function getEnvApiBaseUrl(): string {
  try {
    const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL;
    const clean = (raw || '').trim().replace(/\/+$/, '');
    // Ignore the suspended Render backend if it is still set in Vercel env vars
    if (/telodrive-backend\.onrender\.com/i.test(clean)) {
      return '';
    }
    return clean;
  } catch {
    return '';
  }
}

export function extractShareToken(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  try {
    const parsed = new URL(input);
    const param = parsed.searchParams.get('share');
    if (param && param.trim()) return param.trim();
    const match = parsed.pathname.match(/\/api\/share\/([^/?#]+)/);
    if (match && match[1]) return decodeURIComponent(match[1]);
  } catch {
    // Not a full URL — try query/path patterns or raw token
    const qMatch = input.match(/[?&]share=([^&#\s]+)/);
    if (qMatch && qMatch[1]) return decodeURIComponent(qMatch[1]);
    const pMatch = input.match(/\/api\/share\/([^/?#\s]+)/);
    if (pMatch && pMatch[1]) return decodeURIComponent(pMatch[1]);
  }
  if (/^[a-zA-Z0-9_-]{6,64}$/.test(input)) return input;
  return null;
}

export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  if (isNativeApp()) {
    const base = getConfiguredServerUrl();
    return base ? `${base}${path}` : path;
  }
  // Web browser: on localhost/127.0.0.1 always talk to the local API server first
  // so a previously saved Railway URL in localStorage never hijacks local testing.
  try {
    if (typeof window !== 'undefined') {
      const host = window.location?.hostname || '';
      const isLocalHost = host === 'localhost' || host === '127.0.0.1';
      if (isLocalHost) {
        return path;
      }
    }
  } catch {
    // fall through
  }
  const configured = getConfiguredServerUrl();
  if (configured) return `${configured}${path}`;
  const envBase = getEnvApiBaseUrl();
  if (envBase) return `${envBase}${path}`;
  if (isDesktopApp()) {
    return `${DEFAULT_LAN_SERVER_URL}${path}`;
  }
  // Web browser: if the page is served by the API server itself (same origin,
  // e.g. `node server.ts` on :3000) keep relative URLs. If it is served from a
  // static host (Vercel/GitHub Pages) where /api would 404/return index.html,
  // route to the default backend.
  try {
    if (typeof window !== 'undefined') {
      const host = window.location?.hostname || '';
      const isLocalHost = host === 'localhost' || host === '127.0.0.1' || /^\d+\.\d+\.\d+\.\d+$/.test(host);
      if (!isLocalHost) {
        // static web host (e.g. vercel.app) — talk to the backend directly
        return `${DEFAULT_LAN_SERVER_URL}${path}`;
      }
    }
  } catch {
    // fall through to relative
  }
  return path;
}

function isAbsoluteUrl(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(target);
}

/**
 * Fetch an API path with a safe fallback. When the page is served on localhost
 * by something other than the TeloDrive server (e.g. `vite preview`, Live
 * Server, or a plain static file server) a relative /api request answers with
 * index.html instead of JSON. In that case retry against the default backend
 * so the app still connects instead of showing "Cannot reach TeloDrive server".
 */
export async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  const primary = resolveApiUrl(path);
  if (isAbsoluteUrl(primary)) {
    return fetch(primary, init);
  }
  try {
    const res = await fetch(primary, init);
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) return res;
    // Static host answered with a web page, not the API — try the default backend.
  } catch {
    // Same-origin API unreachable — try the default backend.
  }
  const fallback = await fetch(`${DEFAULT_LAN_SERVER_URL}${path}`, init);
  try {
    const host = typeof window !== 'undefined' ? window.location?.hostname || '' : '';
    const isLocalHost = host === 'localhost' || host === '127.0.0.1';
    if (!isLocalHost && (fallback.headers.get('content-type') || '').includes('application/json')) {
      // Remember the working backend on non-local hosts; never pin localhost to Railway.
      setConfiguredServerUrl(DEFAULT_LAN_SERVER_URL);
    }
  } catch {
    // Ignore header/storage errors
  }
  return fallback;
}
