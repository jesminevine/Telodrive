const { app, BrowserWindow, Menu, Tray, shell, nativeImage, ipcMain } = require('electron');
const { execFile } = require('child_process');
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_NAME = 'TeloDrive';
const DIST_DIR = path.join(__dirname, '..', 'dist');
const ICON_PATH = path.join(__dirname, 'icon.png');
const FIXED_LOOPBACK_PORT = 47831;
const DEFAULT_SERVER_URL = 'https://telodrive-backend-production-57c7dd9f.up.railway.app';
// Old default backends that are no longer online. Saved settings pointing at
// them are upgraded to the current default so existing installs don't get
// stuck on a dead host.
const LEGACY_SERVER_URLS = [
  'https://telodrive-backend.onrender.com',
  'http://192.168.0.188:3000',
];
const START_HIDDEN = process.argv.includes('--hidden');

let mainWindow = null;
let tray = null;
let staticServer = null;
let rcloneProc = null;
let rcloneMountedLetter = null;
let rcloneRcPort = 5572;
let rcloneTransfersPaused = false;
const cancelledDriveNames = new Set();
let appUrl = '';
let isQuitting = false;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
};

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

function getSessionPath() {
  return path.join(app.getPath('userData'), 'desktop-session.json');
}

function loadPersistedSession() {
  try {
    const file = getSessionPath();
    if (!fs.existsSync(file)) return { token: null, accountIds: [] };
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      token: typeof raw.token === 'string' && raw.token ? raw.token : null,
      accountIds: Array.isArray(raw.accountIds) ? raw.accountIds.map(String).filter(Boolean) : [],
    };
  } catch {
    return { token: null, accountIds: [] };
  }
}

function savePersistedSession(patch) {
  const current = loadPersistedSession();
  const next = {
    token: patch && 'token' in patch ? (patch.token ? String(patch.token) : null) : current.token,
    accountIds:
      patch && Array.isArray(patch.accountIds)
        ? Array.from(new Set(patch.accountIds.map(String).filter(Boolean)))
        : current.accountIds,
  };
  try {
    const file = getSessionPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Ignore write errors
  }
  return next;
}

function normalizeServerUrl(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (!clean) return DEFAULT_SERVER_URL;
  if (LEGACY_SERVER_URLS.includes(clean)) return DEFAULT_SERVER_URL;
  return clean;
}

function loadDesktopSettings() {
  const defaults = {
    driveLetter: 'T',
    autoStart: false,
    autoMount: false,
    serverUrl: DEFAULT_SERVER_URL,
    webdavUser: 'teledrive',
    webdavPassword: '',
  };
  try {
    const file = getSettingsPath();
    if (!fs.existsSync(file)) return defaults;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      ...defaults,
      ...raw,
      driveLetter: sanitizeDriveLetter(raw.driveLetter || 'T'),
      serverUrl: normalizeServerUrl(raw.serverUrl),
    };
  } catch {
    return defaults;
  }
}

function saveDesktopSettings(patch) {
  const current = loadDesktopSettings();
  const next = {
    ...current,
    ...(patch || {}),
  };
  next.driveLetter = sanitizeDriveLetter(next.driveLetter || 'T');
  next.serverUrl = normalizeServerUrl(next.serverUrl);
  next.autoStart = Boolean(next.autoStart);
  next.autoMount = Boolean(next.autoMount);
  try {
    const file = getSettingsPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Ignore write errors
  }

  // Sync Windows startup login item
  try {
    app.setLoginItemSettings({
      openAtLogin: next.autoStart,
      path: process.execPath,
      args: ['--hidden'],
    });
  } catch {
    // Ignore on non-packaged dev runs
  }

  rebuildTrayMenu();
  return next;
}

function sanitizeDriveLetter(raw) {
  const match = String(raw || 'T').toUpperCase().match(/[D-Z]/);
  return match ? match[0] : 'T';
}

function findRcloneExecutable() {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'rclone.exe'),
    path.join(__dirname, 'bin', 'rclone.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'TeloDrive', 'rclone.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'rclone.exe'),
  ];
  // Also search WinGet Packages folder directly (works even if WinGet Links isn't on PATH)
  try {
    const wgDir = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wgDir)) {
      for (const entry of fs.readdirSync(wgDir)) {
        if (!/^Rclone\.Rclone/i.test(entry)) continue;
        const pkgDir = path.join(wgDir, entry);
        for (const sub of fs.readdirSync(pkgDir)) {
          const maybe = path.join(pkgDir, sub, 'rclone.exe');
          if (fs.existsSync(maybe)) candidates.push(maybe);
        }
      }
    }
  } catch {
    // Ignore
  }
  candidates.push('rclone');
  for (const c of candidates) {
    if (!c) continue;
    if (c === 'rclone') return 'rclone';
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // Ignore
    }
  }
  return null;
}

function isWinFspInstalled() {
  return (
    fs.existsSync('C:\\Program Files (x86)\\WinFsp\\bin\\winfsp-x64.dll') ||
    fs.existsSync('C:\\Program Files\\WinFsp\\bin\\winfsp-x64.dll')
  );
}

function checkRcloneAvailable() {
  return new Promise((resolve) => {
    const exe = findRcloneExecutable();
    if (!exe) {
      resolve(null);
      return;
    }
    execFile(exe, ['version'], { windowsHide: true, timeout: 4000 }, (err) => {
      resolve(err ? null : exe);
    });
  });
}

function getRcloneCacheDir() {
  return path.join(app.getPath('userData'), 'rclone-cache');
}

function callRcloneRc(endpoint, body = {}) {
  return new Promise((resolve, reject) => {
    if (!rcloneProc) {
      reject(new Error('Drive is not mounted via rclone.'));
      return;
    }
    const payload = JSON.stringify(body || {});
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: rcloneRcPort,
        path: `/${endpoint.replace(/^\/+/, '')}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: 2500,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(text || `rclone RC HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(text ? JSON.parse(text) : {});
          } catch {
            resolve({});
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('rclone RC timeout'));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function removeCachedFileByName(cacheDir, relName) {
  if (!relName || !fs.existsSync(cacheDir)) return;
  const target = relName.replace(/^[\\/]+/, '');
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const normFull = full.replace(/\\/g, '/').toLowerCase();
        const normTarget = target.replace(/\\/g, '/').toLowerCase();
        if (normFull.endsWith(`/${normTarget}`) || entry.name.toLowerCase() === path.basename(normTarget)) {
          try {
            fs.unlinkSync(full);
          } catch {
            // File may still be open; ignore
          }
        }
      }
    }
  };
  walk(cacheDir);
}

async function getDriveTransferQueue() {
  if (!rcloneProc) {
    return { active: false, letter: rcloneMountedLetter, paused: false, items: [] };
  }
  try {
    const [stats, queueRes] = await Promise.all([
      callRcloneRc('core/stats', {}).catch(() => ({})),
      callRcloneRc('vfs/queue', {}).catch(() => ({})),
    ]);
    const transferring = Array.isArray(stats?.transferring) ? stats.transferring : [];
    const queued = Array.isArray(queueRes?.queue) ? queueRes.queue : [];

    const byName = new Map();
    for (const q of queued) {
      const name = String(q.name || '').trim();
      if (!name || cancelledDriveNames.has(name)) continue;
      byName.set(name, {
        id: typeof q.id === 'number' ? q.id : null,
        name,
        size: Number(q.size || 0),
        bytes: 0,
        percentage: 0,
        speed: 0,
        eta: null,
        uploading: Boolean(q.uploading),
      });
    }
    for (const t of transferring) {
      const name = String(t.name || '').trim();
      if (!name || cancelledDriveNames.has(name)) continue;
      const existing = byName.get(name);
      const size = Number(t.size || existing?.size || 0);
      const bytes = Number(t.bytes || 0);
      const pct =
        typeof t.percentage === 'number'
          ? t.percentage
          : size > 0
            ? Math.min(100, Math.round((bytes / size) * 100))
            : 0;
      byName.set(name, {
        id: existing?.id ?? null,
        name,
        size,
        bytes,
        percentage: pct,
        speed: Number(t.speed || 0),
        eta: typeof t.eta === 'number' ? t.eta : null,
        uploading: true,
      });
    }

    // Clear cancelled markers for names no longer reported by rclone
    for (const cname of Array.from(cancelledDriveNames)) {
      const stillInStats = transferring.some((t) => String(t.name || '').trim() === cname);
      const stillInQueue = queued.some((q) => String(q.name || '').trim() === cname);
      if (!stillInStats && !stillInQueue) {
        cancelledDriveNames.delete(cname);
      }
    }

    return {
      active: true,
      letter: rcloneMountedLetter,
      paused: rcloneTransfersPaused,
      items: Array.from(byName.values()),
    };
  } catch {
    return { active: Boolean(rcloneProc), letter: rcloneMountedLetter, paused: rcloneTransfersPaused, items: [] };
  }
}

async function setDriveTransfersPaused(paused) {
  if (!rcloneProc) {
    return { ok: false, error: 'Drive is not mounted.' };
  }
  const nextPaused = Boolean(paused);
  try {
    await callRcloneRc('core/bwlimit', { rate: nextPaused ? '1B' : 'off' });
    rcloneTransfersPaused = nextPaused;
    return { ok: true, paused: rcloneTransfersPaused };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function cancelDriveTransfer({ id, name }) {
  if (!rcloneProc) {
    return { ok: false, error: 'Drive is not mounted.' };
  }
  const cleanName = String(name || '').trim();
  if (cleanName) cancelledDriveNames.add(cleanName);

  try {
    if (typeof id === 'number') {
      await callRcloneRc('vfs/queue-set-expiry', {
        id,
        expiry: 86400,
        relative: true,
      }).catch(() => {});
    }
    if (cleanName) {
      await callRcloneRc('vfs/forget', { file: cleanName }).catch(() => {});
      removeCachedFileByName(getRcloneCacheDir(), cleanName);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function clearDriveQueue() {
  const queue = await getDriveTransferQueue();
  for (const item of queue.items) {
    await cancelDriveTransfer({ id: item.id, name: item.name });
  }
  return { ok: true };
}

function stopRcloneMount() {
  rcloneTransfersPaused = false;
  cancelledDriveNames.clear();
  if (rcloneProc) {
    try {
      rcloneProc.kill();
    } catch {
      // Ignore
    }
    rcloneProc = null;
    rcloneMountedLetter = null;
  }
}

function checkDriveMounted(letter) {
  return new Promise((resolve) => {
    const clean = sanitizeDriveLetter(letter);
    if (rcloneProc && rcloneMountedLetter === clean) {
      resolve({ mounted: true, letter: clean, detail: `Mounted via WinFsp as TeloDrive (${clean}:)` });
      return;
    }
    if (process.platform !== 'win32') {
      resolve({ mounted: false, letter: clean, detail: 'Drive mounting is Windows-only.' });
      return;
    }
    execFile('net', ['use', `${clean}:`], { windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        const out = String(stdout || '').trim();
        resolve({ mounted: true, letter: clean, detail: out });
      } else {
        resolve({ mounted: false, letter: clean, detail: String(stderr || '').trim() });
      }
    });
  });
}

function getFreeLoopbackPort() {
  return new Promise((resolve) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 5572;
      srv.close(() => resolve(port));
    });
    srv.on('error', () => resolve(5572));
  });
}

// Pre-flight check against /dav/ BEFORE mounting so we never mount a broken
// drive letter that freezes or crashes Windows File Explorer on open.
function verifyWebDavAccess({ davUrl, user, pass }) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(`${davUrl.replace(/\/+$/, '')}/`);
    } catch {
      resolve({ ok: false, error: `Invalid server URL: ${davUrl}` });
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const auth = Buffer.from(`${user}:${pass || ''}`, 'utf8').toString('base64');
    const req = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname || '/dav/',
        method: 'PROPFIND',
        headers: {
          Authorization: `Basic ${auth}`,
          Depth: '0',
        },
        timeout: 6000,
      },
      (res) => {
        res.resume();
        const code = res.statusCode || 0;
        if (code === 207 || code === 200) {
          resolve({ ok: true });
        } else if (code === 401 || code === 403) {
          resolve({
            ok: false,
            error: 'Drive authentication failed (401). Sign in again or enter your vault password in Settings before mounting.',
          });
        } else {
          resolve({
            ok: false,
            error: `TeloDrive WebDAV server returned HTTP ${code}. Make sure the server is running.`,
          });
        }
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({
        ok: false,
        error: 'Timed out connecting to TeloDrive WebDAV server. Drive was NOT mounted to prevent File Explorer from freezing.',
      });
    });
    req.on('error', (err) => {
      resolve({
        ok: false,
        error: `Could not reach TeloDrive server (${err.message}). Drive was NOT mounted.`,
      });
    });
    req.end();
  });
}

async function mountViaRclone(rcloneExe, { letter, serverUrl, user, pass }) {
  const davUrl = `${serverUrl}/dav`;

  // Verify credentials & server reachability BEFORE creating the Windows drive letter.
  const preflight = await verifyWebDavAccess({ davUrl, user, pass });
  if (!preflight.ok) {
    return { ok: false, letter, davUrl, error: preflight.error };
  }

  // Obscure password using `rclone obscure`
  const obscuredPass = await new Promise((resolve, reject) => {
    execFile(rcloneExe, ['obscure', pass || ''], { windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout || '').trim());
    });
  });

  // Remove any old net use mapping on the same letter
  await new Promise((resolve) => {
    execFile('net', ['use', `${letter}:`, '/delete', '/yes'], { windowsHide: true }, () => resolve());
  });
  stopRcloneMount();

  rcloneRcPort = await getFreeLoopbackPort();

  const cacheDir = getRcloneCacheDir();
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
  } catch {
    // Ignore
  }

  // Tuned specifically to prevent Windows File Explorer from lagging or crashing:
  // - short timeouts + retries=1 so slow network calls fail fast instead of hanging Explorer
  // - vfs-cache-mode full + read-chunk-size so thumbnails/headers don't hammer the server
  // - dir-cache-time 2m + poll-interval 0 + attr-timeout 1m so browsing folders stays instant
  const args = [
    'mount',
    ':webdav:',
    `${letter}:`,
    '--webdav-url',
    davUrl,
    '--webdav-vendor',
    'other',
    '--webdav-user',
    user,
    '--webdav-pass',
    obscuredPass,
    '--volname',
    'TeloDrive',
    '--vfs-cache-mode',
    'full',
    '--vfs-read-chunk-size',
    '4M',
    '--vfs-read-chunk-size-limit',
    '64M',
    '--cache-dir',
    cacheDir,
    '--dir-cache-time',
    '2m',
    '--attr-timeout',
    '1m',
    '--poll-interval',
    '0',
    '--contimeout',
    '5s',
    '--timeout',
    '15s',
    '--retries',
    '1',
    '--low-level-retries',
    '1',
    '--no-checksum',
    '--no-modtime',
    '--rc',
    '--rc-addr',
    `127.0.0.1:${rcloneRcPort}`,
    '--rc-no-auth',
    '--no-console',
  ];

  const { spawn } = require('child_process');
  const child = spawn(rcloneExe, args, {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let lastStderr = '';
  child.stderr.on('data', (chunk) => {
    lastStderr = (lastStderr + String(chunk)).slice(-400);
  });
  rcloneProc = child;
  rcloneMountedLetter = letter;

  child.on('exit', () => {
    if (rcloneProc === child) {
      rcloneProc = null;
      rcloneMountedLetter = null;
      rebuildTrayMenu();
    }
  });

  // Wait briefly for the rclone RC API (non-blocking) to come up instead of blocking on fs.existsSync
  for (let i = 0; i < 15; i += 1) {
    await new Promise((r) => setTimeout(r, 300));
    if (!rcloneProc) break;
    try {
      await callRcloneRc('rc/noop', {});
      return {
        ok: true,
        letter,
        davUrl,
        message: `Mounted TeloDrive (${letter}:) under Devices and drives.`,
      };
    } catch {
      // Still starting
    }
  }

  if (rcloneProc) {
    return {
      ok: true,
      letter,
      davUrl,
      message: `Mounted TeloDrive (${letter}:) in background.`,
    };
  }
  return {
    ok: false,
    letter,
    davUrl,
    error: lastStderr.trim()
      ? `rclone mount exited: ${lastStderr.trim()}`
      : 'rclone mount exited early. Check that WinFsp is installed and the TeloDrive server is running.',
  };
}

function mountDriveLetter(opts) {
  return new Promise(async (resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, error: 'Drive mounting is only supported on Windows.' });
      return;
    }
    const settings = loadDesktopSettings();
    const letter = sanitizeDriveLetter(opts?.driveLetter || settings.driveLetter);
    const serverUrl = String(opts?.serverUrl || settings.serverUrl || DEFAULT_SERVER_URL)
      .trim()
      .replace(/\/+$/, '');
    const user = String(opts?.username || settings.webdavUser || 'teledrive').trim();
    const pass = typeof opts?.password === 'string' ? opts.password : settings.webdavPassword || '';
    const davUrl = `${serverUrl}/dav`;

    // Prefer rclone + WinFsp so it mounts under "Devices and drives" named "TeloDrive (<LETTER>:)"
    const rcloneExe = await checkRcloneAvailable();
    if (rcloneExe && isWinFspInstalled()) {
      try {
        const res = await mountViaRclone(rcloneExe, { letter, serverUrl, user, pass });
        if (res.ok) {
          saveDesktopSettings({
            driveLetter: letter,
            serverUrl,
            webdavUser: user,
            ...(typeof opts?.password === 'string' ? { webdavPassword: opts.password } : {}),
          });
        }
        resolve(res);
        return;
      } catch {
        // Fall through to net use if rclone fails
      }
    }

    const args = ['use', `${letter}:`, davUrl];
    if (pass) {
      args.push(pass, `/user:${user}`);
    }
    args.push('/persistent:yes');

    // Remove stale mapping for the same letter first (best effort)
    execFile('net', ['use', `${letter}:`, '/delete', '/yes'], { windowsHide: true }, () => {
      execFile('net', args, { windowsHide: true }, (err, stdout, stderr) => {
        if (!err) {
          saveDesktopSettings({
            driveLetter: letter,
            serverUrl,
            webdavUser: user,
            ...(typeof opts?.password === 'string' ? { webdavPassword: opts.password } : {}),
          });
          resolve({
            ok: true,
            letter,
            davUrl,
            message: `Mounted at ${letter}: (${davUrl}). For "Devices and drives" look like TeloDrive (${letter}:), install rclone (winget install Rclone.Rclone).`,
            output: String(stdout || '').trim(),
          });
          return;
        }
        const errText = String(stderr || stdout || err.message || 'Mount failed.').trim();
        let hint = '';
        if (errText.includes('67') || /network name cannot be found/i.test(errText)) {
          hint =
            ' Ensure the TeloDrive server is running and Windows WebClient service is started (services.msc → WebClient).';
        } else if (/1223|canceled/i.test(errText)) {
          hint = ' Authentication was rejected. Sign in again in TeloDrive or enter your vault password.';
        } else if (/53|logon failure|1326|5\b/i.test(errText)) {
          hint = ' Check your WebDAV/vault password in the field above.';
        }
        resolve({ ok: false, letter, davUrl, error: `${errText}${hint}` });
      });
    });
  });
}

function unmountDriveLetter(rawLetter) {
  return new Promise((resolve) => {
    const letter = sanitizeDriveLetter(rawLetter || loadDesktopSettings().driveLetter);
    if (rcloneProc && (!rcloneMountedLetter || rcloneMountedLetter === letter)) {
      stopRcloneMount();
      rebuildTrayMenu();
      resolve({ ok: true, letter, message: `Unmounted TeloDrive (${letter}:)` });
      return;
    }
    if (process.platform !== 'win32') {
      resolve({ ok: false, error: 'Drive mounting is only supported on Windows.' });
      return;
    }
    execFile('net', ['use', `${letter}:`, '/delete', '/yes'], { windowsHide: true }, (err, stdout, stderr) => {
      if (!err) {
        rebuildTrayMenu();
        resolve({ ok: true, letter, message: `Unmounted ${letter}:` });
        return;
      }
      const errText = String(stderr || stdout || err.message || 'Could not unmount drive.').trim();
      resolve({ ok: false, letter, error: errText });
    });
  });
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let decoded = '/';
      try {
        decoded = decodeURIComponent(urlPath);
      } catch {
        decoded = urlPath;
      }

      let filePath = path.join(DIST_DIR, decoded === '/' ? 'index.html' : decoded);
      if (!filePath.startsWith(DIST_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(filePath).pipe(res);
    });

    const onError = (err) => {
      if (err && err.code === 'EADDRINUSE') {
        server.removeListener('error', onError);
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          resolve({ server, url: `http://127.0.0.1:${address.port}` });
        });
        return;
      }
      reject(err);
    };

    server.on('error', onError);
    // Fixed loopback port so localStorage (saved login & accounts) persists across restarts
    server.listen(FIXED_LOOPBACK_PORT, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

function getAppIcon() {
  if (fs.existsSync(ICON_PATH)) {
    return nativeImage.createFromPath(ICON_PATH);
  }
  return undefined;
}

function showMainWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else if (appUrl) {
    createWindow();
  }
}

function createWindow() {
  const icon = getAppIcon();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    icon,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(appUrl) || url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
      return { action: 'allow' };
    }
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(appUrl) || url.startsWith('about:')) return;
    event.preventDefault();
    shell.openExternal(url).catch(() => {});
  });

  // Hide to tray instead of quitting when auto-start background mode is enabled
  mainWindow.on('close', (event) => {
    const settings = loadDesktopSettings();
    if (!isQuitting && settings.autoStart && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.loadURL(appUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function rebuildTrayMenu() {
  if (!tray) return;
  const settings = loadDesktopSettings();
  const letter = sanitizeDriveLetter(settings.driveLetter);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: `Show ${APP_NAME}`,
        click: () => showMainWindow(),
      },
      { type: 'separator' },
      {
        label: `Mount Drive (${letter}:)`,
        click: () => {
          void mountDriveLetter({ driveLetter: letter });
        },
      },
      {
        label: `Open ${letter}: in File Explorer`,
        click: () => {
          shell.openPath(`${letter}:\\`).catch(() => {});
        },
      },
      {
        label: `Unmount Drive (${letter}:)`,
        click: () => {
          void unmountDriveLetter(letter);
        },
      },
      { type: 'separator' },
      {
        label: 'Open in Browser',
        click: () => {
          if (appUrl) shell.openExternal(appUrl).catch(() => {});
        },
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
}

function createTray() {
  const icon = getAppIcon();
  if (!icon) return;
  try {
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip(APP_NAME);
    rebuildTrayMenu();
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
  } catch {
    // Tray creation is optional on restricted environments
  }
}

function downloadFileToTemp(fileUrl, destPath, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects while downloading update.'));
      return;
    }
    const client = fileUrl.startsWith('https://') ? https : http;
    const req = client.get(fileUrl, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, fileUrl).toString();
        resolve(downloadFileToTemp(nextUrl, destPath, redirects + 1));
        return;
      }
      if (!res.statusCode || res.statusCode >= 400) {
        res.resume();
        reject(new Error(`Update download failed (HTTP ${res.statusCode || 'unknown'}).`));
        return;
      }
      const out = fs.createWriteStream(destPath);
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => resolve(destPath));
      });
      out.on('error', (err) => {
        fs.unlink(destPath, () => {});
        reject(err);
      });
    });
    req.on('error', reject);
  });
}

// IPC handlers
ipcMain.on('telodrive:get-session-sync', (event) => {
  event.returnValue = loadPersistedSession();
});

ipcMain.handle('telodrive:save-session', (_event, patch) => savePersistedSession(patch));

let directUploaderModule = null;
function getDirectUploader() {
  if (!directUploaderModule) {
    directUploaderModule = require('./directUploader.bundle.cjs');
  }
  return directUploaderModule;
}

// Track active direct uploads by task id so the renderer can cancel them.
const directUploadCancels = new Map();

ipcMain.handle('telodrive:direct-upload-chunk', async (event, opts) => {
  const { directUploadChunk } = getDirectUploader();
  const taskKey = String(opts && opts.taskId ? opts.taskId : '');
  const cancelState = { cancelled: false };
  if (taskKey) directUploadCancels.set(taskKey, cancelState);
  try {
    return await directUploadChunk(
      opts,
      (bytesDone) => {
        try {
          event.sender.send('telodrive:direct-upload-progress', {
            taskId: opts.taskId,
            chunkIndex: opts.chunkIndex,
            bytesDone,
          });
        } catch {
          // Ignore if window was closed
        }
      },
      () => cancelState.cancelled
    );
  } finally {
    if (taskKey) directUploadCancels.delete(taskKey);
  }
});

ipcMain.handle('telodrive:cancel-direct-upload', (_event, taskId) => {
  const state = directUploadCancels.get(String(taskId || ''));
  if (state) state.cancelled = true;
  return { ok: true };
});

ipcMain.handle('telodrive:install-update', async (_event, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('Invalid update URL.');
  }
  const dest = path.join(os.tmpdir(), 'TeloDrive-Setup.exe');
  await downloadFileToTemp(url, dest);
  const openErr = await shell.openPath(dest);
  if (openErr) {
    throw new Error(openErr);
  }
  isQuitting = true;
  setTimeout(() => {
    app.quit();
  }, 900);
  return { ok: true, path: dest };
});

ipcMain.handle('telodrive:get-desktop-settings', async () => {
  const settings = loadDesktopSettings();
  const status = await checkDriveMounted(settings.driveLetter);
  let loginOpen = settings.autoStart;
  try {
    loginOpen = Boolean(app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin);
  } catch {
    // Ignore dev errors
  }
  return {
    driveLetter: settings.driveLetter,
    autoStart: loginOpen || settings.autoStart,
    autoMount: settings.autoMount,
    serverUrl: settings.serverUrl,
    webdavUser: settings.webdavUser,
    hasPassword: Boolean(settings.webdavPassword),
    mounted: status.mounted,
  };
});

ipcMain.handle('telodrive:save-desktop-settings', (_event, patch) => {
  const saved = saveDesktopSettings(patch);
  return {
    driveLetter: saved.driveLetter,
    autoStart: saved.autoStart,
    autoMount: saved.autoMount,
    serverUrl: saved.serverUrl,
    webdavUser: saved.webdavUser,
    hasPassword: Boolean(saved.webdavPassword),
  };
});

ipcMain.handle('telodrive:mount-drive', (_event, opts) => mountDriveLetter(opts));
ipcMain.handle('telodrive:unmount-drive', (_event, letter) => unmountDriveLetter(letter));
ipcMain.handle('telodrive:get-mount-status', (_event, letter) => checkDriveMounted(letter));
ipcMain.handle('telodrive:get-drive-queue', () => getDriveTransferQueue());
ipcMain.handle('telodrive:pause-drive-transfers', (_event, paused) => setDriveTransfersPaused(paused));
ipcMain.handle('telodrive:cancel-drive-transfer', (_event, payload) => cancelDriveTransfer(payload || {}));
ipcMain.handle('telodrive:clear-drive-queue', () => clearDriveQueue());
ipcMain.handle('telodrive:open-drive', async (_event, rawLetter) => {
  const letter = sanitizeDriveLetter(rawLetter || loadDesktopSettings().driveLetter);
  const err = await shell.openPath(`${letter}:\\`);
  return { ok: !err, error: err || null };
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopRcloneMount();
  });

  app.whenReady().then(async () => {
    if (process.env.TELODRIVE_URL) {
      appUrl = process.env.TELODRIVE_URL;
    } else {
      const started = await startStaticServer();
      staticServer = started.server;
      appUrl = started.url;
    }

    createTray();

    const settings = loadDesktopSettings();
    if (settings.autoMount) {
      void mountDriveLetter({ driveLetter: settings.driveLetter });
    }

    // When started by Windows auto-start (--hidden), stay silently in the system tray!
    if (!START_HIDDEN) {
      createWindow();
    }
  });

  app.on('window-all-closed', () => {
    const settings = loadDesktopSettings();
    if (!isQuitting && settings.autoStart && tray) {
      return;
    }
    if (staticServer) {
      staticServer.close();
      staticServer = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && appUrl) {
      createWindow();
    }
  });
}
