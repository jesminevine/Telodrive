import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  BOT_API_SAFE_CHUNK_BYTES,
  PREVIEW_CHUNK_BYTES,
  buildWindowsMountScript,
  classifyFileType,
  computeChunkPlan,
  isValidItemName,
  resolveChunksForRange,
} from './src/utils/driveLogic.ts';
import {
  DEFAULT_CHANNEL_BASE,
  isValidApiCredentials,
  shouldPromptChannelConflict,
} from './src/utils/channelNaming.ts';
import { isValidAccountUsername, normalizeAccountUsername } from './src/utils/authLogic.ts';
import {
  deleteMessagesViaMtproto,
  downloadChunkViaMtproto,
  getChannelAccessHashWithSession,
  prewarmTelegramUpload,
  inspectExistingChannelsWithSession,
  pollQrAuthFlow,
  recoverFilesFromChannel,
  finalizeClientSession,
  logoutTelegramSession,
  resolveChannelWithSession,
  startPhoneAuthFlow,
  startQrAuthFlow,
  type TelegramClientPlatform,
  uploadChunkViaMtproto,
  verifyPhoneAuthCode,
  verifyTwoFactorPassword,
  type StoredMtprotoConfig,
} from './src/server/telegramMtproto.ts';
import type { DriveItem, FileChunk, StorageBackend, TelegramPublicConfig } from './src/types/drive.ts';

dotenv.config();

// GramJS's internal update ping loop can emit a rejected TIMEOUT promise
// when closing short-lived auth sockets. Prevent it from crashing Node.
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason || '');
  const stack = reason instanceof Error ? reason.stack || '' : '';
  if (/\bTIMEOUT\b/i.test(msg) && (!stack || stack.includes('telegram/client/updates'))) {
    return;
  }
  console.error('Unhandled promise rejection:', reason);
});

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, '.data');
const CHUNKS_DIR = path.resolve(DATA_DIR, 'chunks');
const META_PATH = path.resolve(DATA_DIR, 'metadata.json');
const VAULT_PATH = path.resolve(DATA_DIR, 'vault.json');
const TG_PATH = path.resolve(DATA_DIR, 'telegram.json');
const UPLOADS_PATH = path.resolve(DATA_DIR, 'uploads.json');

const SESSION_SECRET_PATH = path.resolve(DATA_DIR, 'session-secret');

function loadOrCreateSessionSecret(): string {
  const fromEnv = (process.env.SESSION_SECRET || '').trim();
  if (fromEnv) return fromEnv;
  try {
    if (fs.existsSync(SESSION_SECRET_PATH)) {
      const saved = fs.readFileSync(SESSION_SECRET_PATH, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_PATH, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // Stay signed in until user clicks Log out
const STREAM_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const WEBDAV_USER = 'teledrive';

interface VaultRecord {
  salt: string;
  hash: string;
  updatedAt: string;
  sessionEpoch: number;
  hasLocalPassword?: boolean;
  accountUsername?: string | null;
  cloudPasswordSalt?: string | null;
  cloudPasswordHash?: string | null;
  telegramPasswordSalt?: string | null;
  telegramPasswordHash?: string | null;
  rememberCloudOnly?: boolean;
  rememberPromptAnswered?: boolean;
}

const LOGIN_RATE_LIMIT = new Map<string, { count: number; resetAt: number }>();
const LOGIN_MAX_FAILURES = 15;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function checkAuthRateLimit(req: Request): boolean {
  const key = req.ip || 'local';
  const now = Date.now();
  const entry = LOGIN_RATE_LIMIT.get(key);
  if (!entry || now > entry.resetAt) return true;
  return entry.count < LOGIN_MAX_FAILURES;
}

function recordAuthFailure(req: Request): void {
  const key = req.ip || 'local';
  const now = Date.now();
  const entry = LOGIN_RATE_LIMIT.get(key);
  if (!entry || now > entry.resetAt) {
    LOGIN_RATE_LIMIT.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearAuthFailures(req: Request): void {
  LOGIN_RATE_LIMIT.delete(req.ip || 'local');
}

function isRememberCloudOnlyActive(vault?: VaultRecord | null): boolean {
  const v = vault !== undefined ? vault : readJson<VaultRecord | null>(VAULT_PATH, null);
  return Boolean(v?.rememberCloudOnly && v?.cloudPasswordHash && v?.cloudPasswordSalt);
}

function getLoginRequirements() {
  const vault = readJson<VaultRecord | null>(VAULT_PATH, null);
  const apiSource = getApiCredentialSource();
  const tgDisk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const hasLinkedOwner = Boolean(tgDisk.mtproto?.account?.id);
  const envPass = (process.env.TELEDRIVE_VAULT_PASSWORD || '').trim().length > 0;
  const hasCloud = Boolean(vault?.cloudPasswordHash && vault?.cloudPasswordSalt);
  return {
    requiresUsername: Boolean(vault?.accountUsername),
    requiresCloudPassword: hasCloud,
    requiresTelegramPassword: Boolean(vault?.telegramPasswordHash && vault?.telegramPasswordSalt),
    telegramLoginAvailable: apiSource !== 'none',
    telegramLinked: hasLinkedOwner,
    hasLocalPassword: envPass || Boolean(vault && vault.hasLocalPassword !== false),
    rememberCloudOnly: Boolean(vault?.rememberCloudOnly && hasCloud),
    rememberPromptAnswered: Boolean(vault?.rememberPromptAnswered),
  };
}

const DEFAULT_CHUNK_BYTES = 128 * 1024 * 1024; // 128 MB default per chunk
const MAX_MTPROTO_CHUNK_BYTES = 330 * 1024 * 1024; // 330 MB max per chunk

interface SavedTelegramAccount {
  account: NonNullable<StoredMtprotoConfig['account']>;
  sessionString: string;
  activeChannel?: StoredMtprotoConfig['activeChannel'];
  channelChoiceResolved?: boolean;
  addedAt: string;
}

interface StoredTelegramConfig {
  chunkSizeBytes?: number;
  encryptUploads?: boolean;
  primaryAccountId?: string | null;
  savedAccounts?: Record<string, SavedTelegramAccount>;
  mtproto?: StoredMtprotoConfig;
}

interface ActiveUpload {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  parentId: string | null;
  chunkSize: number;
  totalChunks: number;
  chunks: Record<string, FileChunk>;
  createdAt: string;
  storageBackend: StorageBackend;
}

function ensureDirs(): void {
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  ensureDirs();
  const tmp = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function safeChunkPath(localFile: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(localFile)) {
    throw new Error('Invalid chunk filename');
  }
  const resolved = path.resolve(CHUNKS_DIR, localFile);
  if (!resolved.startsWith(CHUNKS_DIR + path.sep)) {
    throw new Error('Chunk path traversal blocked');
  }
  return resolved;
}

function hashPassword(password: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPasswordHash(password: string, salt: string, expectedHex: string): boolean {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function verifyPlainSecret(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function getVaultRecord(): VaultRecord | null {
  const envPass = (process.env.TELEDRIVE_VAULT_PASSWORD || '').trim();
  const disk = readJson<VaultRecord | null>(VAULT_PATH, null);
  if (envPass) {
    return disk;
  }
  return disk && disk.salt && disk.hash ? disk : null;
}

function getPasswordSource(): 'env' | 'claimed' | 'none' {
  if ((process.env.TELEDRIVE_VAULT_PASSWORD || '').trim().length > 0) return 'env';
  const disk = getVaultRecord();
  if (disk && disk.hash && disk.salt) return 'claimed';
  return 'none';
}

function getSessionEpoch(): number {
  const disk = readJson<VaultRecord | null>(VAULT_PATH, null);
  return disk?.sessionEpoch ?? 1;
}

function verifyVaultPassword(password: string): boolean {
  if (typeof password !== 'string' || password.length === 0) return false;
  const envPass = (process.env.TELEDRIVE_VAULT_PASSWORD || '').trim();
  if (envPass) {
    return verifyPlainSecret(password, envPass);
  }
  const disk = getVaultRecord();
  if (!disk || disk.hasLocalPassword === false) return false;
  return verifyPasswordHash(password, disk.salt, disk.hash);
}

function signToken(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySignedToken(token: string): Record<string, unknown> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

const requestAccountStore = new AsyncLocalStorage<{ accountId?: string }>();

function getRequestAccountId(): string | undefined {
  return requestAccountStore.getStore()?.accountId;
}

function getSessionAccountIdFromToken(token: string | null): string | undefined {
  if (!token) return undefined;
  const payload = verifySignedToken(token);
  if (!payload || payload.kind !== 'session') return undefined;
  return typeof payload.accountId === 'string' && payload.accountId.trim()
    ? payload.accountId.trim()
    : undefined;
}

function issueSessionToken(accountId?: string | null): string {
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const resolvedAccountId =
    accountId || (disk.mtproto?.account?.id ? String(disk.mtproto.account.id) : undefined);
  return signToken({
    sub: 'vault-owner',
    kind: 'session',
    accountId: resolvedAccountId,
    epoch: getSessionEpoch(),
    jti: crypto.randomUUID(),
    exp: Date.now() + SESSION_TTL_MS,
  });
}

function isValidSessionToken(token: string): boolean {
  const payload = verifySignedToken(token);
  if (!payload || payload.kind !== 'session') return false;
  return payload.epoch === getSessionEpoch();
}

function issueStreamToken(itemId: string): string {
  const accountId = getRequestAccountId();
  return signToken({
    kind: 'stream',
    itemId,
    accountId,
    epoch: getSessionEpoch(),
    exp: Date.now() + STREAM_TOKEN_TTL_MS,
  });
}

function findSharedItemAcrossAccounts(token: string): {
  item: DriveItem;
  items: DriveItem[];
  metaPath: string;
  ownerAccountId: string | undefined;
} | null {
  if (!token) return null;
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const candidates: Array<{ filePath: string; ownerAccountId: string | undefined }> = [];
  if (fs.existsSync(META_PATH)) {
    candidates.push({
      filePath: META_PATH,
      ownerAccountId: disk.primaryAccountId || disk.mtproto?.account?.id,
    });
  }
  try {
    const entries = fs.readdirSync(DATA_DIR);
    for (const name of entries) {
      if (name.startsWith('metadata-') && name.endsWith('.json')) {
        const ownerId = name.slice('metadata-'.length, -'.json'.length);
        candidates.push({
          filePath: path.resolve(DATA_DIR, name),
          ownerAccountId: ownerId || undefined,
        });
      }
    }
  } catch {
    // Ignore directory read failures
  }
  for (const { filePath, ownerAccountId } of candidates) {
    const items = readJson<DriveItem[]>(filePath, []);
    const item = items.find(
      (i) =>
        !i.trashed &&
        i.shareToken === token &&
        i.type !== 'folder' &&
        (i.shared || (i.sharedWith && i.sharedWith.length > 0))
    );
    if (item) {
      return { item, items, metaPath: filePath, ownerAccountId };
    }
  }
  return null;
}

function getAccountPhoneDigits(accountId?: string): string {
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const id = accountId ? String(accountId) : '';
  const fromSaved = id ? disk.savedAccounts?.[id]?.account : undefined;
  const fromActive =
    disk.mtproto?.account && (!id || String(disk.mtproto.account.id) === id)
      ? disk.mtproto.account
      : undefined;
  const acct = (fromSaved || fromActive) as (typeof fromActive & { phone?: string | null }) | undefined;
  const raw = acct?.phone || '';
  return raw.replace(/\D/g, '');
}

function phoneDigitsMatch(a: string, b: string): boolean {
  const da = a.replace(/\D/g, '');
  const db = b.replace(/\D/g, '');
  if (da.length < 6 || db.length < 6) return false;
  if (da === db) return true;
  if (da.length >= 10 && db.length >= 10 && da.slice(-10) === db.slice(-10)) return true;
  return false;
}

function evaluateShareAccess(
  req: Request,
  found: NonNullable<ReturnType<typeof findSharedItemAcrossAccounts>>
):
  | { ok: true; role: 'viewer' | 'commenter' | 'editor' }
  | { ok: false; status: number; error: string; requiresAuth?: boolean } {
  const { item, ownerAccountId } = found;
  const access = item.shareAccess || (item.shared ? 'anyone' : 'restricted');
  if (access === 'anyone') {
    return { ok: true, role: item.shareRole || 'viewer' };
  }

  // Restricted mode: only the owner or explicitly added phone numbers (signed in) can open the link.
  const bearer = extractBearer(req);
  const queryTok = typeof req.query.st === 'string' ? req.query.st : null;
  const sessionTok = bearer || queryTok;
  if (!sessionTok || !isValidSessionToken(sessionTok)) {
    return {
      ok: false,
      status: 401,
      error: 'This link is restricted. Sign in with an invited Telegram account to open it.',
      requiresAuth: true,
    };
  }

  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const viewerAccountId =
    getSessionAccountIdFromToken(sessionTok) ||
    disk.primaryAccountId ||
    disk.mtproto?.account?.id;

  if (ownerAccountId && viewerAccountId && String(ownerAccountId) === String(viewerAccountId)) {
    return { ok: true, role: 'editor' };
  }

  const viewerPhone = getAccountPhoneDigits(viewerAccountId);
  const invited = (item.sharedWith || []).find((p) =>
    viewerPhone ? phoneDigitsMatch(viewerPhone, p.identifier) : false
  );
  if (invited) {
    return { ok: true, role: invited.role };
  }

  return {
    ok: false,
    status: 403,
    error: 'You do not have access to this restricted link.',
  };
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token || !isValidSessionToken(token)) {
    res.status(401).json({ error: 'Vault is locked. Please enter your password.' });
    return;
  }
  const accountId = getSessionAccountIdFromToken(token);
  requestAccountStore.run({ accountId }, () => next());
}

function getRawTelegramConfig(overrideAccountId?: string): StoredTelegramConfig {
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const envApiId = Number((process.env.TELEGRAM_API_ID || '').trim());
  const envApiHash = (process.env.TELEGRAM_API_HASH || '').trim();
  const reqAccountId = overrideAccountId || getRequestAccountId();
  const savedForReq = reqAccountId ? disk.savedAccounts?.[String(reqAccountId)] : undefined;
  const mt = savedForReq
    ? {
        apiId: disk.mtproto?.apiId,
        apiHash: disk.mtproto?.apiHash,
        sessionString: savedForReq.sessionString,
        account: savedForReq.account,
        activeChannel: savedForReq.activeChannel || null,
        channelChoiceResolved: Boolean(
          savedForReq.channelChoiceResolved || savedForReq.activeChannel?.id
        ),
      }
    : disk.mtproto || {};
  return {
    // Clamp stored value: older installs may have 512 MB saved, which is over
    // the MTProto-safe limit and makes the relay pipeline chunk-unfriendly.
    chunkSizeBytes: disk.chunkSizeBytes
      ? Math.min(MAX_MTPROTO_CHUNK_BYTES, Math.max(256 * 1024, Math.floor(disk.chunkSizeBytes)))
      : DEFAULT_CHUNK_BYTES,
    encryptUploads: Boolean(disk.encryptUploads),
    primaryAccountId: disk.primaryAccountId,
    savedAccounts: disk.savedAccounts,
    mtproto: {
      apiId: Number.isInteger(envApiId) && envApiId > 0 ? envApiId : mt.apiId,
      apiHash: envApiHash || mt.apiHash,
      sessionString: mt.sessionString,
      account: mt.account || null,
      activeChannel: mt.activeChannel || null,
      channelChoiceResolved: Boolean(mt.channelChoiceResolved || mt.activeChannel?.id),
    },
  };
}

function getExistingChannelState() {
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  return {
    accountId: disk.mtproto?.account?.id || null,
    activeChannel: disk.mtproto?.activeChannel || null,
    channelChoiceResolved: Boolean(
      disk.mtproto?.channelChoiceResolved || disk.mtproto?.activeChannel?.id
    ),
  };
}

function getApiCredentialSource(): 'env' | 'saved' | 'none' {
  const envApiId = Number((process.env.TELEGRAM_API_ID || '').trim());
  const envApiHash = (process.env.TELEGRAM_API_HASH || '').trim();
  if (Number.isInteger(envApiId) && envApiId > 0 && envApiHash) return 'env';
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  if (disk.mtproto?.apiId && disk.mtproto?.apiHash) return 'saved';
  return 'none';
}

function getPublicTelegramConfig(): TelegramPublicConfig {
  const cfg = getRawTelegramConfig();
  const mtConnected = Boolean(cfg.mtproto?.sessionString && cfg.mtproto?.account);
  const apiSource = getApiCredentialSource();
  const apiIdStr = cfg.mtproto?.apiId ? String(cfg.mtproto.apiId) : '';
  return {
    connected: mtConnected,
    chatId: mtConnected ? cfg.mtproto?.activeChannel?.id || null : null,
    chunkSizeBytes: cfg.chunkSizeBytes || DEFAULT_CHUNK_BYTES,
    encryptUploads: Boolean(cfg.encryptUploads),
    chatTitle: mtConnected ? cfg.mtproto?.activeChannel?.title || null : null,
    storageMode: mtConnected ? 'telegram_mtproto' : 'local_vault',
    hasApiCredentials: apiSource !== 'none',
    apiCredentialsSource: apiSource,
    apiIdMasked: apiIdStr ? `•••${apiIdStr.slice(-3)}` : null,
    account: mtConnected && cfg.mtproto?.account
      ? {
          id: cfg.mtproto.account.id,
          firstName: cfg.mtproto.account.firstName,
          lastName: cfg.mtproto.account.lastName,
          username: cfg.mtproto.account.username || null,
          phoneMasked: cfg.mtproto.account.phoneMasked || null,
        }
      : null,
    activeChannel: mtConnected ? cfg.mtproto?.activeChannel || null : null,
  };
}

function getActiveMetaPath(overrideAccountId?: string): string {
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const activeId = overrideAccountId || getRequestAccountId() || disk.mtproto?.account?.id;
  const primaryId = disk.primaryAccountId;
  if (!activeId || !primaryId || String(activeId) === String(primaryId)) {
    return META_PATH;
  }
  const safeId = String(activeId).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.resolve(DATA_DIR, `metadata-${safeId}.json`);
}

function persistAuthorizedTelegramAccount(
  disk: StoredTelegramConfig,
  account: NonNullable<StoredMtprotoConfig['account']>,
  sessionString: string,
  activeChannel: StoredMtprotoConfig['activeChannel'],
  channelChoiceResolved: boolean
): void {
  const saved: Record<string, SavedTelegramAccount> = { ...(disk.savedAccounts || {}) };
  // Preserve previously active account before switching to the new one
  const prev = disk.mtproto;
  if (prev?.account?.id && prev.sessionString) {
    saved[String(prev.account.id)] = {
      account: prev.account,
      sessionString: prev.sessionString,
      activeChannel: prev.activeChannel || null,
      channelChoiceResolved: Boolean(prev.channelChoiceResolved || prev.activeChannel?.id),
      addedAt: saved[String(prev.account.id)]?.addedAt || new Date().toISOString(),
    };
  }
  const nextId = String(account.id);
  const existingForNext = saved[nextId];
  saved[nextId] = {
    account,
    sessionString,
    activeChannel: activeChannel || existingForNext?.activeChannel || null,
    channelChoiceResolved: Boolean(
      channelChoiceResolved || activeChannel?.id || existingForNext?.channelChoiceResolved
    ),
    addedAt: existingForNext?.addedAt || new Date().toISOString(),
  };
  const primaryAccountId =
    disk.primaryAccountId || (prev?.account?.id ? String(prev.account.id) : nextId);

  writeJsonAtomic(TG_PATH, {
    ...disk,
    primaryAccountId,
    savedAccounts: saved,
    mtproto: {
      ...(prev || {}),
      sessionString,
      account,
      activeChannel: saved[nextId].activeChannel,
      channelChoiceResolved: saved[nextId].channelChoiceResolved,
    },
  });
  fs.chmodSync(TG_PATH, 0o600);
}

function listSavedAccountSummaries(allowedIds?: string[]) {
  const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
  const saved: Record<string, SavedTelegramAccount> = { ...(disk.savedAccounts || {}) };
  const active = disk.mtproto;
  if (active?.account?.id && active.sessionString) {
    const id = String(active.account.id);
    if (!saved[id]) {
      saved[id] = {
        account: active.account,
        sessionString: active.sessionString,
        activeChannel: active.activeChannel || null,
        channelChoiceResolved: Boolean(active.channelChoiceResolved || active.activeChannel?.id),
        addedAt: new Date().toISOString(),
      };
    }
  }
  const currentSessionId =
    getRequestAccountId() || (active?.account?.id ? String(active.account.id) : null);
  const allowedSet = new Set<string>(
    (allowedIds || []).map((id) => String(id).trim()).filter(Boolean)
  );
  if (currentSessionId) {
    allowedSet.add(currentSessionId);
  }
  return {
    activeAccountId: currentSessionId,
    accounts: Object.values(saved)
      .filter((entry) => allowedSet.has(String(entry.account.id)))
      .map((entry) => ({
        id: String(entry.account.id),
        firstName: entry.account.firstName,
        lastName: entry.account.lastName,
        username: entry.account.username || null,
        phoneMasked: entry.account.phoneMasked || null,
        activeChannel: entry.activeChannel || null,
        addedAt: entry.addedAt,
      })),
  };
}

function loadItems(): DriveItem[] {
  return readJson<DriveItem[]>(getActiveMetaPath(), []);
}

function saveItems(items: DriveItem[]): void {
  writeJsonAtomic(getActiveMetaPath(), items);
}

function loadUploads(): Record<string, ActiveUpload> {
  return readJson<Record<string, ActiveUpload>>(UPLOADS_PATH, {});
}

function saveUploads(uploads: Record<string, ActiveUpload>): void {
  writeJsonAtomic(UPLOADS_PATH, uploads);
}

function chunkBufferToDisk(fileId: string, buffer: Buffer, chunkSize: number): FileChunk[] {
  const plan = computeChunkPlan(buffer.length, chunkSize);
  return plan.map((p) => {
    const localFile = `${fileId}_${p.index}.chunk`;
    const slice = buffer.subarray(p.startByte, p.endByte + 1);
    fs.writeFileSync(safeChunkPath(localFile), slice);
    return {
      index: p.index,
      startByte: p.startByte,
      endByte: p.endByte,
      size: p.size,
      backend: 'local_vault' as const,
      localFile,
      sha256: crypto.createHash('sha256').update(slice).digest('hex').slice(0, 16),
    };
  });
}

function seedDemoVaultIfNeeded(): void {
  ensureDirs();
  if (fs.existsSync(META_PATH)) return;
  saveItems([]);
}

function getChunkEncryptionKey(): Buffer {
  const vault = readJson<VaultRecord | null>(VAULT_PATH, null);
  const seed = vault?.hash || vault?.salt || SESSION_SECRET;
  return crypto.createHash('sha256').update(`telodrive-chunk-key:${seed}`).digest();
}

function encryptChunkBuffer(plain: Buffer): Buffer {
  const key = getChunkEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

function decryptChunkBuffer(payload: Buffer): Buffer {
  const key = getChunkEncryptionKey();
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const data = payload.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

// Deduplicate concurrent Telegram chunk downloads so overlapping HTTP Range
// requests from the browser video player never download the same chunk twice.
const inFlightChunkDownloads = new Map<string, Promise<string>>();

async function resolveCachedChunkFile(chunk: FileChunk): Promise<string | null> {
  if (chunk.localFile) {
    const filePath = safeChunkPath(chunk.localFile);
    if (fs.existsSync(filePath)) return filePath;
  }
  if (chunk.telegramMessageId) {
    const cachePath = safeChunkPath(`tg_${chunk.telegramMessageId}.chunk`);
    if (fs.existsSync(cachePath)) return cachePath;
    const tg = getRawTelegramConfig();
    const mt = tg.mtproto;
    if (mt?.sessionString && mt?.activeChannel?.id) {
      const dlKey = `${mt.activeChannel.id}:${chunk.telegramMessageId}`;
      let pending = inFlightChunkDownloads.get(dlKey);
      if (!pending) {
        pending = (async () => {
          const raw = await downloadChunkViaMtproto(
            mt,
            mt.activeChannel!.id,
            chunk.telegramMessageId!
          );
          try {
            ensureDirs();
            await fs.promises.writeFile(cachePath, raw);
          } catch {
            // Best-effort cache
          }
          return cachePath;
        })().finally(() => {
          inFlightChunkDownloads.delete(dlKey);
        });
        inFlightChunkDownloads.set(dlKey, pending);
      }
      return pending;
    }
  }
  return null;
}

function pipeFileSlice(
  filePath: string,
  start: number,
  end: number,
  res: Response
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, {
      start,
      end,
      highWaterMark: 256 * 1024,
    });
    const onClose = () => stream.destroy();
    res.once('close', onClose);
    stream.on('error', (err) => {
      res.removeListener('close', onClose);
      reject(err);
    });
    stream.on('end', () => {
      res.removeListener('close', onClose);
      resolve();
    });
    stream.pipe(res, { end: false });
  });
}

async function readChunkBytes(chunk: FileChunk): Promise<Buffer> {
  const filePath = await resolveCachedChunkFile(chunk);
  if (filePath && fs.existsSync(filePath)) {
    const raw = await fs.promises.readFile(filePath);
    return chunk.encrypted ? decryptChunkBuffer(raw) : raw;
  }
  throw new Error(`Missing storage data for chunk ${chunk.index}`);
}

async function streamItemWithRange(item: DriveItem, req: Request, res: Response, asDownload = false): Promise<void> {
  const totalSize = item.size;
  const safeName = item.name.replace(/[\r\n"]/g, '_');
  const encodedName = encodeURIComponent(item.name);

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', item.mimeType || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-TeleDrive-Chunks', String(item.chunks.length));
  res.setHeader(
    'Content-Disposition',
    `${asDownload ? 'attachment' : 'inline'}; filename="${safeName}"; filename*=UTF-8''${encodedName}`
  );

  if (totalSize === 0) {
    res.setHeader('Content-Length', '0');
    res.status(200).end();
    return;
  }

  let rangeStart = 0;
  let rangeEnd = totalSize - 1;
  let isPartial = false;

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
    const match = rangeHeader.replace(/bytes=/i, '').split(',')[0].trim().match(/^(\d*)-(\d*)$/);
    if (match) {
      const startStr = match[1];
      const endStr = match[2];
      if (startStr === '' && endStr !== '') {
        const suffixLen = Number(endStr);
        rangeStart = Math.max(0, totalSize - suffixLen);
        rangeEnd = totalSize - 1;
      } else {
        rangeStart = startStr ? Number(startStr) : 0;
        rangeEnd = endStr ? Math.min(totalSize - 1, Number(endStr)) : totalSize - 1;
      }
      if (rangeStart >= totalSize || rangeStart > rangeEnd || Number.isNaN(rangeStart) || Number.isNaN(rangeEnd)) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.status(416).end();
        return;
      }
      isPartial = true;
    }
  }

  const contentLength = rangeEnd - rangeStart + 1;
  res.setHeader('Content-Length', String(contentLength));
  if (isPartial) {
    res.setHeader('Content-Range', `bytes ${rangeStart}-${rangeEnd}/${totalSize}`);
    res.status(206);
  } else {
    res.status(200);
  }

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const planned = item.chunks.map((c) => ({
    index: c.index,
    startByte: c.startByte,
    endByte: c.endByte,
    size: c.size,
  }));
  const slices = resolveChunksForRange(planned, rangeStart, rangeEnd);

  try {
    for (const entry of slices) {
      if (res.writableEnded || res.destroyed) break;
      const chunkMeta = item.chunks.find((c) => c.index === entry.chunk.index);
      if (!chunkMeta) throw new Error(`Chunk ${entry.chunk.index} missing`);

      if (!chunkMeta.encrypted) {
        const cachedFile = await resolveCachedChunkFile(chunkMeta);
        if (cachedFile && fs.existsSync(cachedFile)) {
          await pipeFileSlice(cachedFile, entry.sliceStart, entry.sliceEnd, res);
          continue;
        }
      }

      const fullChunk = await readChunkBytes(chunkMeta);
      const portion = fullChunk.subarray(entry.sliceStart, entry.sliceEnd + 1);
      if (!res.writableEnded) {
        const ok = res.write(portion);
        if (!ok) {
          await new Promise<void>((resolve) => res.once('drain', resolve));
        }
      }
    }
    if (!res.writableEnded) res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: (err as Error).message });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function computeStats(items: DriveItem[]) {
  const active = items.filter((i) => !i.trashed);
  const files = active.filter((i) => i.type !== 'folder');
  const folders = active.filter((i) => i.type === 'folder');
  let totalChunks = 0;
  let telegramChunks = 0;
  let localChunks = 0;
  let totalBytes = 0;
  for (const file of files) {
    totalBytes += file.size;
    totalChunks += file.chunks.length;
    for (const c of file.chunks) {
      if (c.backend === 'telegram_mtproto') telegramChunks += 1;
      else localChunks += 1;
    }
  }
  return {
    totalFiles: files.length,
    totalFolders: folders.length,
    totalBytes,
    totalChunks,
    telegramChunks,
    localChunks,
    trashedCount: items.filter((i) => i.trashed).length,
  };
}

function resolveDavItem(items: DriveItem[], davRelPath: string): DriveItem | null | 'root' {
  const cleaned = decodeURIComponent(davRelPath).replace(/^\/+|\/+$/g, '');
  if (!cleaned) return 'root';
  const parts = cleaned.split('/').filter(Boolean);
  let parentId: string | null = null;
  let current: DriveItem | null = null;

  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i];
    const match = items.find((item) => !item.trashed && item.parentId === parentId && item.name === seg);
    if (!match) return null;
    current = match;
    if (i < parts.length - 1) {
      if (match.type !== 'folder') return null;
      parentId = match.id;
    }
  }
  return current;
}

function deleteItemChunks(item: DriveItem): void {
  for (const chunk of item.chunks) {
    if (chunk.localFile) {
      try {
        const p = safeChunkPath(chunk.localFile);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}

async function startServer(): Promise<void> {
  seedDemoVaultIfNeeded();

  const app = express();
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-TeloDrive-Platform');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  // --- Auth Routes ---
  app.get('/api/auth/status', (req, res) => {
    const token = extractBearer(req);
    const authenticated = Boolean(token && isValidSessionToken(token));
    const accountId = authenticated ? getSessionAccountIdFromToken(token) : undefined;
    const respond = () => {
      const source = getPasswordSource();
      const items = authenticated ? loadItems() : [];
      const vault = readJson<VaultRecord | null>(VAULT_PATH, null);
      const fullTg = getPublicTelegramConfig();
      // Do not leak linked Telegram identity/channel info before authentication
      const telegram: TelegramPublicConfig = authenticated
        ? fullTg
        : {
            connected: false,
            chatId: null,
            chunkSizeBytes: fullTg.chunkSizeBytes,
            chatTitle: null,
            storageMode: 'local_vault',
            hasApiCredentials: fullTg.hasApiCredentials,
            apiCredentialsSource: fullTg.apiCredentialsSource,
            apiIdMasked: null,
            account: null,
            activeChannel: null,
          };
      res.json({
        configured: source !== 'none',
        source,
        authenticated,
        accountUsername: authenticated ? vault?.accountUsername || null : null,
        loginRequirements: getLoginRequirements(),
        telegram,
        webdav: {
          enabled: true,
          mountPath: '/dav',
          username: WEBDAV_USER,
        },
        stats: authenticated ? computeStats(items) : computeStats([]),
      });
    };
    if (authenticated) {
      requestAccountStore.run({ accountId }, respond);
    } else {
      respond();
    }
  });

  app.post('/api/auth/setup', (req, res) => {
    const tgDisk = readJson<StoredTelegramConfig>(TG_PATH, {});
    if (!tgDisk.mtproto?.account?.id) {
      res.status(403).json({
        error: 'Sign in with Telegram QR or Phone first so your account has Telegram storage linked.',
      });
      return;
    }
    if (getPasswordSource() !== 'none') {
      res.status(409).json({ error: 'Vault password is already configured. Please unlock instead.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const { salt, hash } = hashPassword(password);
    writeJsonAtomic(VAULT_PATH, {
      salt,
      hash,
      hasLocalPassword: true,
      updatedAt: new Date().toISOString(),
      sessionEpoch: 1,
    } satisfies VaultRecord);
    const token = issueSessionToken();
    res.status(201).json({ token, source: 'claimed' });
  });

  app.post('/api/auth/login', (req, res) => {
    if (getPasswordSource() === 'none') {
      res.status(409).json({ error: 'No vault password configured yet. Please complete first-run setup.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const usernameInput = typeof req.body?.username === 'string' ? req.body.username : '';
    const cloudPassword = typeof req.body?.cloudPassword === 'string' ? req.body.cloudPassword : '';
    const telegramPassword =
      typeof req.body?.telegramPassword === 'string' ? req.body.telegramPassword : '';

    const vault = readJson<VaultRecord | null>(VAULT_PATH, null);
    let ok = false;

    if (isRememberCloudOnlyActive(vault) && vault?.cloudPasswordSalt && vault?.cloudPasswordHash) {
      ok =
        cloudPassword.length > 0 &&
        verifyPasswordHash(cloudPassword, vault.cloudPasswordSalt, vault.cloudPasswordHash);
    } else {
      ok = verifyVaultPassword(password);

      if (ok && vault?.accountUsername) {
        ok = verifyPlainSecret(
          normalizeAccountUsername(usernameInput),
          normalizeAccountUsername(vault.accountUsername)
        );
      }
      if (ok && vault?.cloudPasswordHash && vault?.cloudPasswordSalt) {
        ok =
          cloudPassword.length > 0 &&
          verifyPasswordHash(cloudPassword, vault.cloudPasswordSalt, vault.cloudPasswordHash);
      }
      if (ok && vault?.telegramPasswordHash && vault?.telegramPasswordSalt) {
        ok =
          telegramPassword.length > 0 &&
          verifyPasswordHash(
            telegramPassword,
            vault.telegramPasswordSalt,
            vault.telegramPasswordHash
          );
      }
    }

    if (!ok) {
      recordAuthFailure(req);
      res.status(401).json({
        error: isRememberCloudOnlyActive(vault)
          ? 'Incorrect cloud password.'
          : 'Incorrect login credentials.',
      });
      return;
    }

    clearAuthFailures(req);
    const token = issueSessionToken();
    res.json({ token, source: getPasswordSource() });
  });

  function getRequestPlatform(req: Request): TelegramClientPlatform {
    const raw = String(req.headers['x-telodrive-platform'] || '').trim().toLowerCase();
    if (raw === 'android' || raw === 'windows' || raw === 'web') return raw;
    return 'web';
  }

  app.post('/api/auth/logout', requireAuth, async (_req, res) => {
    const accountId = getRequestAccountId();
    const tg = getRawTelegramConfig(accountId || undefined);
    let telegramTerminated = false;

    if (tg.mtproto?.sessionString && tg.mtproto.apiId && tg.mtproto.apiHash) {
      telegramTerminated = await logoutTelegramSession(tg.mtproto);
      // Remove the terminated sessionString from disk so stale dead sessions aren't reused.
      try {
        const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
        const saved = { ...(disk.savedAccounts || {}) };
        if (accountId && saved[accountId]) {
          delete saved[accountId];
        }
        const activeId = disk.mtproto?.account?.id ? String(disk.mtproto.account.id) : '';
        const shouldClearActive =
          Boolean(disk.mtproto?.sessionString) &&
          disk.mtproto?.sessionString === tg.mtproto.sessionString &&
          (!accountId || !activeId || activeId === accountId);
        writeJsonAtomic(TG_PATH, {
          ...disk,
          savedAccounts: saved,
          mtproto: shouldClearActive
            ? { ...disk.mtproto, sessionString: undefined }
            : disk.mtproto,
        });
      } catch {
        // Best-effort cleanup
      }
    }

    res.json({ ok: true, telegramTerminated });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    if (getPasswordSource() === 'env') {
      res.status(400).json({
        error: 'Password is managed by the TELEDRIVE_VAULT_PASSWORD environment variable.',
      });
      return;
    }
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const existing = readJson<VaultRecord | null>(VAULT_PATH, null);
    const requiresCurrent = !existing || existing.hasLocalPassword !== false;
    if (requiresCurrent && !verifyVaultPassword(currentPassword)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }
    const { salt, hash } = hashPassword(newPassword);
    const nextEpoch = (existing?.sessionEpoch ?? 1) + 1;
    writeJsonAtomic(VAULT_PATH, {
      ...(existing || {}),
      salt,
      hash,
      hasLocalPassword: true,
      updatedAt: new Date().toISOString(),
      sessionEpoch: nextEpoch,
    } satisfies VaultRecord);
    const token = issueSessionToken();
    res.json({ ok: true, token, loginRequirements: getLoginRequirements() });
  });

  app.post('/api/auth/security-credentials', requireAuth, (req, res) => {
    const existing = readJson<VaultRecord | null>(VAULT_PATH, null);
    if (getPasswordSource() === 'env' || !existing) {
      res.status(400).json({
        error: 'Configure a local vault password before adding extra login credentials.',
      });
      return;
    }
    if (existing.hasLocalPassword === false) {
      res.status(400).json({
        error: 'Set your vault password above first before adding no-phone login credentials.',
      });
      return;
    }
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    if (!verifyVaultPassword(currentPassword)) {
      res.status(401).json({ error: 'Current vault password is incorrect.' });
      return;
    }

    const next: VaultRecord = { ...existing, updatedAt: new Date().toISOString() };

    if (req.body?.clearUsername === true) {
      next.accountUsername = null;
    } else if (typeof req.body?.accountUsername === 'string' && req.body.accountUsername.trim()) {
      const check = isValidAccountUsername(req.body.accountUsername);
      if (!check.valid || !check.normalized) {
        res.status(400).json({ error: check.reason || 'Invalid username.' });
        return;
      }
      next.accountUsername = check.normalized;
    }

    if (req.body?.clearCloudPassword === true) {
      if (existing.rememberCloudOnly) {
        res.status(400).json({
          error: 'Disable Cloud password only mode before clearing your cloud password.',
        });
        return;
      }
      next.cloudPasswordSalt = null;
      next.cloudPasswordHash = null;
    } else if (typeof req.body?.cloudPassword === 'string' && req.body.cloudPassword.length > 0) {
      if (req.body.cloudPassword.length < 4) {
        res.status(400).json({ error: 'Cloud password must be at least 4 characters.' });
        return;
      }
      const hashed = hashPassword(req.body.cloudPassword);
      next.cloudPasswordSalt = hashed.salt;
      next.cloudPasswordHash = hashed.hash;
    }

    if (req.body?.clearTelegramPassword === true) {
      next.telegramPasswordSalt = null;
      next.telegramPasswordHash = null;
    } else if (
      typeof req.body?.telegramPassword === 'string' &&
      req.body.telegramPassword.length > 0
    ) {
      if (req.body.telegramPassword.length < 4) {
        res.status(400).json({ error: 'Telegram password must be at least 4 characters.' });
        return;
      }
      const hashed = hashPassword(req.body.telegramPassword);
      next.telegramPasswordSalt = hashed.salt;
      next.telegramPasswordHash = hashed.hash;
    }

    writeJsonAtomic(VAULT_PATH, next);
    res.json({
      ok: true,
      accountUsername: next.accountUsername || null,
      loginRequirements: getLoginRequirements(),
    });
  });

  app.post('/api/auth/cloud-password', requireAuth, (req, res) => {
    const existing = readJson<VaultRecord | null>(VAULT_PATH, null);
    if (getPasswordSource() === 'env' || !existing) {
      res.status(400).json({
        error: 'Cloud password is only configurable for local TeloDrive accounts.',
      });
      return;
    }

    const alreadyHasCloud = Boolean(existing.cloudPasswordHash && existing.cloudPasswordSalt);
    if (alreadyHasCloud) {
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      if (!verifyVaultPassword(currentPassword)) {
        res.status(401).json({ error: 'Current vault password is incorrect.' });
        return;
      }
    }

    const cloudPassword =
      typeof req.body?.cloudPassword === 'string' ? req.body.cloudPassword : '';
    if (cloudPassword.length < 6) {
      res.status(400).json({ error: 'Cloud password must be at least 6 characters.' });
      return;
    }

    const hashed = hashPassword(cloudPassword);
    writeJsonAtomic(VAULT_PATH, {
      ...existing,
      cloudPasswordSalt: hashed.salt,
      cloudPasswordHash: hashed.hash,
      updatedAt: new Date().toISOString(),
    } satisfies VaultRecord);

    res.json({
      ok: true,
      accountUsername: existing.accountUsername || null,
      loginRequirements: getLoginRequirements(),
    });
  });

  app.post('/api/auth/remember-cloud-only', requireAuth, (req, res) => {
    const existing = readJson<VaultRecord | null>(VAULT_PATH, null);
    if (getPasswordSource() === 'env' || !existing) {
      res.status(400).json({
        error: 'Remember cloud password mode is only available for local TeloDrive accounts.',
      });
      return;
    }
    const enabled = req.body?.enabled === true;
    const hasCloud = Boolean(existing.cloudPasswordHash && existing.cloudPasswordSalt);
    if (enabled && !hasCloud) {
      res.status(400).json({
        error: 'Set your cloud password first before enabling cloud-password-only login.',
      });
      return;
    }

    writeJsonAtomic(VAULT_PATH, {
      ...existing,
      rememberCloudOnly: enabled,
      rememberPromptAnswered: true,
      updatedAt: new Date().toISOString(),
    } satisfies VaultRecord);

    res.json({
      ok: true,
      loginRequirements: getLoginRequirements(),
    });
  });

  app.post('/api/auth/reset-account', requireAuth, (req, res) => {
    const confirmText = typeof req.body?.confirmText === 'string' ? req.body.confirmText.trim() : '';
    if (confirmText !== 'DELETE') {
      res.status(400).json({ error: 'Type DELETE to confirm resetting all drives and deleting the account.' });
      return;
    }

    // Wipe all drive metadata and stored local chunks
    const existingItems = loadItems();
    for (const item of existingItems) {
      deleteItemChunks(item);
    }
    try {
      if (fs.existsSync(CHUNKS_DIR)) {
        for (const entry of fs.readdirSync(CHUNKS_DIR)) {
          fs.rmSync(path.join(CHUNKS_DIR, entry), { recursive: true, force: true });
        }
      }
    } catch {
      // Best-effort cleanup
    }
    saveItems([]);
    saveUploads({});

    // Delete account / passwords / sessions
    try {
      if (fs.existsSync(VAULT_PATH)) fs.unlinkSync(VAULT_PATH);
    } catch {
      // Ignore missing file
    }

    // Unlink any Telegram session, account, and selected channel (keep server API credentials if configured)
    if (fs.existsSync(TG_PATH)) {
      const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
      if (disk.mtproto?.apiId && disk.mtproto?.apiHash) {
        writeJsonAtomic(TG_PATH, {
          chunkSizeBytes: disk.chunkSizeBytes,
          mtproto: {
            apiId: disk.mtproto.apiId,
            apiHash: disk.mtproto.apiHash,
            account: null,
            activeChannel: null,
            channelChoiceResolved: false,
          },
        });
      } else {
        try {
          fs.unlinkSync(TG_PATH);
        } catch {
          // Ignore
        }
      }
    }

    LOGIN_RATE_LIMIT.clear();
    res.json({ ok: true });
  });

  // --- Public Telegram QR / Phone Login (Direct login OR auto-create account on first scan) ---
  function completePublicTelegramLogin(
    req: Request,
    res: Response,
    result: {
      account: NonNullable<StoredMtprotoConfig['account']>;
      sessionString: string;
      channelCheck: {
        status: 'auto_created' | 'conflict' | 'selected';
        activeChannel?: StoredMtprotoConfig['activeChannel'];
        existingChannel?: StoredMtprotoConfig['activeChannel'];
        matchingChannels: Array<NonNullable<StoredMtprotoConfig['activeChannel']>>;
        suggestedNextName: string;
      };
    }
  ): void {
    const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
    const linkedOwnerId = disk.mtproto?.account?.id;
    const nextId = String(result.account.id);
    const savedForNext = disk.savedAccounts?.[nextId];
    const isDifferentAccount = Boolean(linkedOwnerId && nextId !== String(linkedOwnerId));
    let isNewAccount = !linkedOwnerId || (!savedForNext && isDifferentAccount);

    const prevActiveForThisUser = isDifferentAccount
      ? savedForNext?.activeChannel || null
      : disk.mtproto?.activeChannel || savedForNext?.activeChannel || null;

    const nextActiveChannel =
      result.channelCheck.status === 'auto_created' || result.channelCheck.status === 'selected'
        ? result.channelCheck.activeChannel || prevActiveForThisUser
        : prevActiveForThisUser;

    const needsChannelChoice = isDifferentAccount
      ? result.channelCheck.status === 'conflict' && !nextActiveChannel?.id
      : shouldPromptChannelConflict({
          existingAccountId: linkedOwnerId || null,
          authenticatedAccountId: result.account.id,
          existingActiveChannelId: prevActiveForThisUser?.id || null,
          channelChoiceResolved: Boolean(
            isDifferentAccount
              ? savedForNext?.channelChoiceResolved
              : disk.mtproto?.channelChoiceResolved
          ),
          channelCheckStatus: result.channelCheck.status,
        });

    const channelChoiceResolved =
      !needsChannelChoice || Boolean(nextActiveChannel?.id);

    persistAuthorizedTelegramAccount(
      disk,
      result.account,
      result.sessionString,
      nextActiveChannel,
      channelChoiceResolved
    );

    // If no vault exists yet, automatically create the TeleDrive account on first QR/Phone login!
    if (getPasswordSource() === 'none') {
      const randomSecret = crypto.randomBytes(32).toString('hex');
      const { salt, hash } = hashPassword(randomSecret);
      const tgUsernameCheck = result.account.username
        ? isValidAccountUsername(result.account.username)
        : null;
      writeJsonAtomic(VAULT_PATH, {
        salt,
        hash,
        hasLocalPassword: false,
        accountUsername: tgUsernameCheck?.valid ? tgUsernameCheck.normalized || null : null,
        updatedAt: new Date().toISOString(),
        sessionEpoch: 1,
      } satisfies VaultRecord);
      isNewAccount = true;
    }

    clearAuthFailures(req);
    const token = issueSessionToken(String(result.account.id));
    requestAccountStore.run({ accountId: String(result.account.id) }, () => {
      res.json({
        status: 'authorized',
        token,
        source: getPasswordSource(),
        isNewAccount,
        needsChannelChoice,
        channelCheck: result.channelCheck,
        account: result.account,
        telegram: getPublicTelegramConfig(),
      });
    });
  }

  // Returns public Telegram client apiId/apiHash so the browser/app can perform
  // QR/phone login directly from the user's own IP (so Telegram shows the user's
  // real country/city instead of the backend server's region like Singapore).
  app.get('/api/auth/telegram/client-config', (_req, res) => {
    const cfg = getRawTelegramConfig();
    if (!cfg.mtproto?.apiId || !cfg.mtproto?.apiHash) {
      res.json({ enabled: false });
      return;
    }
    res.json({
      enabled: true,
      apiId: cfg.mtproto.apiId,
      apiHash: cfg.mtproto.apiHash,
    });
  });

  // Finalizes a Telegram session that was created directly in the user's browser/app.
  app.post('/api/auth/telegram/complete-client-login', async (req, res) => {
    if (isRememberCloudOnlyActive()) {
      res.status(403).json({
        error: 'Cloud password only mode is enabled. Sign in with your cloud password.',
      });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
      return;
    }
    const cfg = getRawTelegramConfig();
    if (!cfg.mtproto?.apiId || !cfg.mtproto?.apiHash) {
      res.status(400).json({ error: 'Telegram API credentials are not configured on this server.' });
      return;
    }
    const sessionString = typeof req.body?.sessionString === 'string' ? req.body.sessionString.trim() : '';
    if (!sessionString) {
      res.status(400).json({ error: 'Missing Telegram session string.' });
      return;
    }
    try {
      const result = await finalizeClientSession(
        cfg.mtproto.apiId,
        cfg.mtproto.apiHash,
        sessionString,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      completePublicTelegramLogin(req, res, result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'Could not verify Telegram session.' });
    }
  });

  app.post('/api/auth/telegram/qr/start', async (req, res) => {
    if (isRememberCloudOnlyActive()) {
      res.status(403).json({
        error: 'Cloud password only mode is enabled. Sign in with your cloud password.',
      });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
      return;
    }
    const cfg = getRawTelegramConfig();
    if (!cfg.mtproto?.apiId || !cfg.mtproto?.apiHash) {
      res.status(400).json({ error: 'Telegram API credentials are not configured on this server.' });
      return;
    }
    try {
      const started = await startQrAuthFlow(cfg.mtproto.apiId, cfg.mtproto.apiHash, getRequestPlatform(req));
      res.json(started);
    } catch (err) {
      res.status(502).json({ error: `Could not start QR login: ${(err as Error).message}` });
    }
  });

  app.get('/api/auth/telegram/qr/status/:flowId', async (req, res) => {
    if (isRememberCloudOnlyActive()) {
      res.status(403).json({
        error: 'Cloud password only mode is enabled. Sign in with your cloud password.',
      });
      return;
    }
    try {
      const result = await pollQrAuthFlow(
        req.params.flowId,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      if (result.status === 'authorized') {
        completePublicTelegramLogin(req, res, result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/telegram/phone/send-code', async (req, res) => {
    if (isRememberCloudOnlyActive()) {
      res.status(403).json({
        error: 'Cloud password only mode is enabled. Sign in with your cloud password.',
      });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
      return;
    }
    const cfg = getRawTelegramConfig();
    if (!cfg.mtproto?.apiId || !cfg.mtproto?.apiHash) {
      res.status(400).json({ error: 'Telegram API credentials are not configured on this server.' });
      return;
    }
    const phone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
    try {
      const started = await startPhoneAuthFlow(cfg.mtproto.apiId, cfg.mtproto.apiHash, phone, getRequestPlatform(req));
      res.json(started);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/telegram/phone/verify', async (req, res) => {
    if (isRememberCloudOnlyActive()) {
      res.status(403).json({
        error: 'Cloud password only mode is enabled. Sign in with your cloud password.',
      });
      return;
    }
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!flowId) {
      res.status(400).json({ error: 'Missing login session.' });
      return;
    }
    try {
      const result = await verifyPhoneAuthCode(
        flowId,
        code,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      if (result.status === 'authorized') {
        completePublicTelegramLogin(req, res, result);
        return;
      }
      res.json(result);
    } catch (err) {
      recordAuthFailure(req);
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/telegram/2fa', async (req, res) => {
    if (isRememberCloudOnlyActive()) {
      res.status(403).json({
        error: 'Cloud password only mode is enabled. Sign in with your cloud password.',
      });
      return;
    }
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!flowId) {
      res.status(400).json({ error: 'Missing login session.' });
      return;
    }
    try {
      const result = await verifyTwoFactorPassword(
        flowId,
        password,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      completePublicTelegramLogin(req, res, result);
    } catch (err) {
      recordAuthFailure(req);
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Telegram Storage Configuration (Personal Account / Chunk Size) ---
  app.get('/api/telegram/config', requireAuth, (_req, res) => {
    res.json(getPublicTelegramConfig());
  });

  app.post('/api/telegram/config', requireAuth, (req, res) => {
    const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
    const chunkSizeBytes =
      typeof req.body?.chunkSizeBytes === 'number' && Number.isFinite(req.body.chunkSizeBytes)
        ? Math.min(MAX_MTPROTO_CHUNK_BYTES, Math.max(256 * 1024, Math.floor(req.body.chunkSizeBytes)))
        : disk.chunkSizeBytes || DEFAULT_CHUNK_BYTES;
    const encryptUploads =
      typeof req.body?.encryptUploads === 'boolean'
        ? req.body.encryptUploads
        : Boolean(disk.encryptUploads);

    const next: StoredTelegramConfig = {
      ...disk,
      chunkSizeBytes,
      encryptUploads,
    };

    writeJsonAtomic(TG_PATH, next);
    res.json(getPublicTelegramConfig());
  });

  // --- Telegram Account Linking (MTProto QR / Phone / 2FA & Channel Conflict Flow) ---
  app.post('/api/telegram/api-credentials', requireAuth, (req, res) => {
    const check = isValidApiCredentials(req.body?.apiId, req.body?.apiHash);
    if (!check.valid || !check.apiId || !check.apiHash) {
      res.status(400).json({ error: check.reason || 'Invalid API credentials.' });
      return;
    }
    const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
    writeJsonAtomic(TG_PATH, {
      ...disk,
      mtproto: {
        ...(disk.mtproto || {}),
        apiId: check.apiId,
        apiHash: check.apiHash,
      },
    });
    res.json(getPublicTelegramConfig());
  });

  app.post('/api/telegram/auth/qr/start', requireAuth, async (req, res) => {
    const cfg = getRawTelegramConfig();
    let apiId = cfg.mtproto?.apiId;
    let apiHash = cfg.mtproto?.apiHash;

    if (req.body?.apiId && req.body?.apiHash) {
      const check = isValidApiCredentials(req.body.apiId, req.body.apiHash);
      if (!check.valid || !check.apiId || !check.apiHash) {
        res.status(400).json({ error: check.reason });
        return;
      }
      apiId = check.apiId;
      apiHash = check.apiHash;
      const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
      writeJsonAtomic(TG_PATH, {
        ...disk,
        mtproto: { ...(disk.mtproto || {}), apiId, apiHash },
      });
    }

    if (!apiId || !apiHash) {
      res.status(400).json({
        error: 'Enter your Telegram API ID and API Hash from my.telegram.org first.',
      });
      return;
    }

    try {
      const started = await startQrAuthFlow(apiId, apiHash, getRequestPlatform(req));
      res.json({ ...started, telegram: getPublicTelegramConfig() });
    } catch (err) {
      res.status(502).json({ error: `Could not start QR login: ${(err as Error).message}` });
    }
  });

  app.get('/api/telegram/auth/qr/status/:flowId', requireAuth, async (req, res) => {
    try {
      const result = await pollQrAuthFlow(
        req.params.flowId,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      if (result.status === 'authorized') {
        const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
        const nextActive =
          result.channelCheck.status === 'auto_created' ||
          result.channelCheck.status === 'selected'
            ? result.channelCheck.activeChannel || disk.mtproto?.activeChannel || null
            : disk.mtproto?.activeChannel || null;
        persistAuthorizedTelegramAccount(
          disk,
          result.account,
          result.sessionString,
          nextActive,
          Boolean(nextActive?.id)
        );
        const nextAccountId = String(result.account.id);
        const token = issueSessionToken(nextAccountId);
        requestAccountStore.run({ accountId: nextAccountId }, () => {
          res.json({
            status: 'authorized',
            token,
            account: result.account,
            channelCheck: result.channelCheck,
            telegram: getPublicTelegramConfig(),
          });
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/telegram/auth/phone/send-code', requireAuth, async (req, res) => {
    const cfg = getRawTelegramConfig();
    let apiId = cfg.mtproto?.apiId;
    let apiHash = cfg.mtproto?.apiHash;

    if (req.body?.apiId && req.body?.apiHash) {
      const check = isValidApiCredentials(req.body.apiId, req.body.apiHash);
      if (!check.valid || !check.apiId || !check.apiHash) {
        res.status(400).json({ error: check.reason });
        return;
      }
      apiId = check.apiId;
      apiHash = check.apiHash;
      const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
      writeJsonAtomic(TG_PATH, {
        ...disk,
        mtproto: { ...(disk.mtproto || {}), apiId, apiHash },
      });
    }

    if (!apiId || !apiHash) {
      res.status(400).json({
        error: 'Enter your Telegram API ID and API Hash from my.telegram.org first.',
      });
      return;
    }

    const phone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
    try {
      const started = await startPhoneAuthFlow(apiId, apiHash, phone, getRequestPlatform(req));
      res.json({ ...started, telegram: getPublicTelegramConfig() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/telegram/auth/phone/verify', requireAuth, async (req, res) => {
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!flowId) {
      res.status(400).json({ error: 'Missing login session.' });
      return;
    }
    try {
      const result = await verifyPhoneAuthCode(
        flowId,
        code,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      if (result.status === 'authorized') {
        const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
        const nextActive =
          result.channelCheck.status === 'auto_created' ||
          result.channelCheck.status === 'selected'
            ? result.channelCheck.activeChannel || disk.mtproto?.activeChannel || null
            : disk.mtproto?.activeChannel || null;
        persistAuthorizedTelegramAccount(
          disk,
          result.account,
          result.sessionString,
          nextActive,
          Boolean(nextActive?.id)
        );
        const nextAccountId = String(result.account.id);
        const token = issueSessionToken(nextAccountId);
        requestAccountStore.run({ accountId: nextAccountId }, () => {
          res.json({
            status: 'authorized',
            token,
            account: result.account,
            channelCheck: result.channelCheck,
            telegram: getPublicTelegramConfig(),
          });
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/telegram/auth/2fa', requireAuth, async (req, res) => {
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!flowId) {
      res.status(400).json({ error: 'Missing login session.' });
      return;
    }
    try {
      const result = await verifyTwoFactorPassword(
        flowId,
        password,
        DEFAULT_CHANNEL_BASE,
        getExistingChannelState()
      );
      const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
      const nextActive =
        result.channelCheck.status === 'auto_created' || result.channelCheck.status === 'selected'
          ? result.channelCheck.activeChannel || disk.mtproto?.activeChannel || null
          : disk.mtproto?.activeChannel || null;
      persistAuthorizedTelegramAccount(
        disk,
        result.account,
        result.sessionString,
        nextActive,
        Boolean(nextActive?.id)
      );
      const nextAccountId = String(result.account.id);
      const token = issueSessionToken(nextAccountId);
      requestAccountStore.run({ accountId: nextAccountId }, () => {
        res.json({
          status: 'authorized',
          token,
          account: result.account,
          channelCheck: result.channelCheck,
          telegram: getPublicTelegramConfig(),
        });
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/telegram/channels/inspect', requireAuth, async (_req, res) => {
    try {
      const cfg = getRawTelegramConfig();
      const result = await inspectExistingChannelsWithSession(cfg.mtproto || {}, DEFAULT_CHANNEL_BASE);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/telegram/channels/resolve', requireAuth, async (req, res) => {
    const action = req.body?.action === 'overwrite' ? 'overwrite' : 'create_new';
    const targetChannelId =
      typeof req.body?.targetChannelId === 'string' ? req.body.targetChannelId : undefined;
    const clearIndex = req.body?.clearIndex === true;

    try {
      const cfg = getRawTelegramConfig();
      const chosen = await resolveChannelWithSession(cfg.mtproto || {}, {
        action,
        targetChannelId,
        baseChannelName: DEFAULT_CHANNEL_BASE,
      });

      const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
      const reqAccountId = getRequestAccountId();
      const updatedSaved = { ...(disk.savedAccounts || {}) };
      if (reqAccountId && updatedSaved[reqAccountId]) {
        updatedSaved[reqAccountId] = {
          ...updatedSaved[reqAccountId],
          activeChannel: chosen,
          channelChoiceResolved: true,
        };
      }
      const isPrimaryActive =
        !reqAccountId ||
        (disk.mtproto?.account?.id && String(disk.mtproto.account.id) === String(reqAccountId));
      writeJsonAtomic(TG_PATH, {
        ...disk,
        savedAccounts: updatedSaved,
        mtproto: isPrimaryActive
          ? {
              ...(disk.mtproto || {}),
              activeChannel: chosen,
              channelChoiceResolved: true,
            }
          : disk.mtproto,
      });
      fs.chmodSync(TG_PATH, 0o600);

      // Optionally reset the drive file index when user explicitly chooses to overwrite existing teledrive
      if (action === 'overwrite' && clearIndex) {
        const existingItems = loadItems();
        for (const item of existingItems) {
          deleteItemChunks(item);
        }
        saveItems([]);
      }

      res.json({
        ok: true,
        activeChannel: chosen,
        telegram: getPublicTelegramConfig(),
        items: loadItems(),
        stats: computeStats(loadItems()),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Multi-Account Switcher (strictly isolated to accounts signed in on THIS device) ---
  app.get('/api/auth/accounts', requireAuth, (req, res) => {
    const rawIds = typeof req.query.ids === 'string' ? req.query.ids : '';
    const allowedIds = rawIds ? rawIds.split(',').map((s) => s.trim()).filter(Boolean) : [];
    res.json(listSavedAccountSummaries(allowedIds));
  });

  app.post('/api/auth/accounts/switch', requireAuth, (req, res) => {
    const targetId = typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : '';
    const allowedIds: string[] = Array.isArray(req.body?.allowedIds)
      ? req.body.allowedIds.map((x: unknown) => String(x).trim()).filter(Boolean)
      : [];
    const currentId = getRequestAccountId();
    if (currentId && !allowedIds.includes(currentId)) {
      allowedIds.push(currentId);
    }
    if (!targetId) {
      res.status(400).json({ error: 'Missing accountId.' });
      return;
    }
    if (!allowedIds.includes(targetId)) {
      res.status(403).json({ error: 'This account is not signed in on this device.' });
      return;
    }
    const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
    const saved: Record<string, SavedTelegramAccount> = { ...(disk.savedAccounts || {}) };
    if (disk.mtproto?.account?.id && disk.mtproto.sessionString) {
      const prevId = String(disk.mtproto.account.id);
      if (!saved[prevId]) {
        saved[prevId] = {
          account: disk.mtproto.account,
          sessionString: disk.mtproto.sessionString,
          activeChannel: disk.mtproto.activeChannel || null,
          channelChoiceResolved: Boolean(disk.mtproto.channelChoiceResolved || disk.mtproto.activeChannel?.id),
          addedAt: new Date().toISOString(),
        };
      }
    }
    const target = saved[targetId];
    if (!target || !target.sessionString) {
      res.status(404).json({ error: 'Saved account not found. Please add it again.' });
      return;
    }
    // Issue a new session token bound ONLY to this device's selected account.
    // Other phones/browsers keep their own session tokens and stay on their own accounts!
    const nextToken = issueSessionToken(targetId);
    requestAccountStore.run({ accountId: targetId }, () => {
      res.json({
        ok: true,
        token: nextToken,
        telegram: getPublicTelegramConfig(),
        stats: computeStats(loadItems()),
        ...listSavedAccountSummaries(allowedIds),
      });
    });
  });

  app.post('/api/telegram/account/unlink', requireAuth, (_req, res) => {
    const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
    writeJsonAtomic(TG_PATH, {
      ...disk,
      mtproto: {
        apiId: disk.mtproto?.apiId,
        apiHash: disk.mtproto?.apiHash,
        sessionString: undefined,
        account: null,
        activeChannel: null,
      },
    });
    res.json({ ok: true, telegram: getPublicTelegramConfig() });
  });

  // --- Drive Items API ---
  app.get('/api/items', requireAuth, (_req, res) => {
    const items = loadItems();
    res.json({
      items,
      stats: computeStats(items),
      telegram: getPublicTelegramConfig(),
    });
  });

  // Rebuilds the drive index from the linked Telegram channel. Files uploaded
  // before a server restart/redeploy stay in Telegram but can vanish from the
  // drive list when the local metadata file is lost (ephemeral disk).
  app.post('/api/items/recover', requireAuth, async (_req, res) => {
    const tg = getRawTelegramConfig();
    const mt = tg.mtproto;
    if (!mt?.sessionString || !mt?.activeChannel?.id) {
      res.status(400).json({ error: 'No linked Telegram channel to recover from.' });
      return;
    }
    try {
      const recovered = await recoverFilesFromChannel(mt, mt.activeChannel.id);
      const items = loadItems();
      const existingNames = new Set(
        items.filter((i) => i.type !== 'folder').map((i) => i.name)
      );
      let added = 0;
      const now = new Date().toISOString();
      for (const file of recovered) {
        if (existingNames.has(file.name)) continue;
        const chunks: FileChunk[] = file.chunks.map((c, i) => ({
          index: i,
          startByte: file.chunks.slice(0, i).reduce((sum, x) => sum + x.size, 0),
          endByte:
            file.chunks.slice(0, i + 1).reduce((sum, x) => sum + x.size, 0) - 1,
          size: c.size,
          backend: 'telegram_mtproto' as const,
          telegramMessageId: c.messageId,
          encrypted: c.encrypted,
        }));
        items.push({
          id: `fil-${crypto.randomUUID().slice(0, 8)}`,
          name: file.name,
          type: classifyFileType(file.mimeType, file.name),
          mimeType: file.mimeType,
          size: file.size,
          parentId: null,
          starred: false,
          trashed: false,
          shared: false,
          createdAt: now,
          modifiedAt: now,
          storageBackend: 'telegram_mtproto',
          chunkSize: chunks[0]?.size || tg.chunkSizeBytes || DEFAULT_CHUNK_BYTES,
          chunks,
        });
        existingNames.add(file.name);
        added += 1;
      }
      if (added > 0) saveItems(items);
      res.json({
        ok: true,
        added,
        total: recovered.length,
        items,
        stats: computeStats(items),
      });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  });

  app.post('/api/folders', requireAuth, (req, res) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    const check = isValidItemName(rawName);
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId : null;
    const items = loadItems();
    if (parentId && !items.some((i) => i.id === parentId && i.type === 'folder' && !i.trashed)) {
      res.status(400).json({ error: 'Parent folder not found.' });
      return;
    }
    const now = new Date().toISOString();
    const folder: DriveItem = {
      id: `fld-${crypto.randomUUID().slice(0, 8)}`,
      name: rawName.trim(),
      type: 'folder',
      mimeType: 'inode/directory',
      size: 0,
      parentId,
      starred: false,
      trashed: false,
      shared: false,
      createdAt: now,
      modifiedAt: now,
      storageBackend: 'local_vault',
      chunkSize: PREVIEW_CHUNK_BYTES,
      chunks: [],
    };
    items.push(folder);
    saveItems(items);
    res.status(201).json({ item: folder, stats: computeStats(items) });
  });

  app.patch('/api/items/:id', requireAuth, (req, res) => {
    const items = loadItems();
    const item = items.find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Item not found.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      const check = isValidItemName(req.body.name);
      if (!check.valid) {
        res.status(400).json({ error: check.reason });
        return;
      }
      item.name = req.body.name.trim();
      if (item.type !== 'folder') {
        item.type = classifyFileType(item.mimeType, item.name);
      }
    }
    if (typeof req.body?.starred === 'boolean') {
      item.starred = req.body.starred;
    }
    if (Array.isArray(req.body?.sharedWith)) {
      const cleaned: Array<{
        identifier: string;
        role: 'viewer' | 'commenter' | 'editor';
        addedAt: string;
      }> = [];
      const seen = new Set<string>();
      for (const entry of req.body.sharedWith) {
        if (!entry || typeof entry !== 'object') continue;
        const rawId = typeof entry.identifier === 'string' ? entry.identifier.trim() : '';
        if (!rawId) continue;
        const key = rawId.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const role: 'viewer' | 'commenter' | 'editor' =
          entry.role === 'editor' || entry.role === 'commenter' ? entry.role : 'viewer';
        cleaned.push({
          identifier: rawId,
          role,
          addedAt:
            typeof entry.addedAt === 'string' && entry.addedAt
              ? entry.addedAt
              : new Date().toISOString(),
        });
      }
      item.sharedWith = cleaned;
    }
    if (req.body?.shareAccess === 'restricted' || req.body?.shareAccess === 'anyone') {
      item.shareAccess = req.body.shareAccess;
      const isAnyone = req.body.shareAccess === 'anyone';
      const hasPeople = Boolean(item.sharedWith && item.sharedWith.length > 0);
      item.shared = isAnyone || hasPeople;
      item.shareToken =
        isAnyone || hasPeople ? item.shareToken || crypto.randomBytes(8).toString('hex') : null;
      if (!isAnyone) {
        item.shareRole = item.shareRole || 'viewer';
      }
    } else if (typeof req.body?.shared === 'boolean') {
      const hasPeople = Boolean(item.sharedWith && item.sharedWith.length > 0);
      item.shareAccess = req.body.shared ? 'anyone' : 'restricted';
      item.shared = req.body.shared || hasPeople;
      item.shareToken =
        req.body.shared || hasPeople
          ? item.shareToken || crypto.randomBytes(8).toString('hex')
          : null;
    } else if (item.sharedWith && item.sharedWith.length > 0) {
      item.shared = true;
      if (!item.shareToken) {
        item.shareToken = crypto.randomBytes(8).toString('hex');
      }
    }
    if (
      req.body?.shareRole === 'viewer' ||
      req.body?.shareRole === 'commenter' ||
      req.body?.shareRole === 'editor'
    ) {
      item.shareRole = req.body.shareRole;
    }
    if (typeof req.body?.allowDownload === 'boolean') {
      item.allowDownload = req.body.allowDownload;
    }
    if (typeof req.body?.trashed === 'boolean') {
      item.trashed = req.body.trashed;
      item.trashedAt = req.body.trashed ? new Date().toISOString() : null;
    }
    if (req.body?.parentId !== undefined) {
      const targetParent = typeof req.body.parentId === 'string' ? req.body.parentId : null;
      if (targetParent === item.id) {
        res.status(400).json({ error: 'A folder cannot be moved into itself.' });
        return;
      }
      // Prevent cycles
      if (targetParent && item.type === 'folder') {
        let cursor: string | null = targetParent;
        const visited = new Set<string>();
        while (cursor && !visited.has(cursor)) {
          visited.add(cursor);
          if (cursor === item.id) {
            res.status(400).json({ error: 'Cannot move a folder inside its own subfolder.' });
            return;
          }
          const parent = items.find((x) => x.id === cursor);
          cursor = parent?.parentId ?? null;
        }
      }
      item.parentId = targetParent;
    }
    item.modifiedAt = new Date().toISOString();
    saveItems(items);
    res.json({ item, stats: computeStats(items) });
  });

  app.delete('/api/items/:id', requireAuth, async (req, res) => {
    const items = loadItems();
    const target = items.find((i) => i.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Item not found.' });
      return;
    }
    // Collect recursive descendants if deleting a folder
    const toDelete = new Set<string>([target.id]);
    if (target.type === 'folder') {
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const candidate of items) {
          if (candidate.parentId && toDelete.has(candidate.parentId) && !toDelete.has(candidate.id)) {
            toDelete.add(candidate.id);
            expanded = true;
          }
        }
      }
    }

    // Collect Telegram message ids of the chunks being permanently deleted
    const telegramMessageIds: number[] = [];
    for (const item of items) {
      if (!toDelete.has(item.id)) continue;
      for (const chunk of item.chunks) {
        if (chunk.telegramMessageId) telegramMessageIds.push(chunk.telegramMessageId);
      }
    }

    // Delete chunk messages from the linked Telegram channel so the data is
    // truly gone and the auto-recovery cannot resurrect the deleted files.
    if (telegramMessageIds.length > 0) {
      const tg = getRawTelegramConfig();
      const mt = tg.mtproto;
      if (mt?.sessionString && mt?.activeChannel?.id) {
        try {
          await deleteMessagesViaMtproto(mt, mt.activeChannel.id, telegramMessageIds);
        } catch (err) {
          res.status(502).json({
            error: `Could not delete file chunks from Telegram: ${(err as Error).message}`,
          });
          return;
        }
      }
      // Remove locally cached copies of Telegram chunks
      for (const msgId of telegramMessageIds) {
        try {
          const cachePath = safeChunkPath(`tg_${msgId}.chunk`);
          if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath);
        } catch {
          // Ignore cache cleanup failures
        }
      }
    }

    for (const item of items) {
      if (toDelete.has(item.id)) {
        deleteItemChunks(item);
      }
    }
    const remaining = items.filter((i) => !toDelete.has(i.id));
    saveItems(remaining);
    res.json({ ok: true, deletedIds: Array.from(toDelete), stats: computeStats(remaining) });
  });

  // --- Unlimited Chunked Upload API ---
  app.post('/api/files/upload/init', requireAuth, (req, res) => {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
    const check = isValidItemName(fileName);
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }
    const size = Number(req.body?.size);
    if (!Number.isFinite(size) || size < 0) {
      res.status(400).json({ error: 'Invalid file size.' });
      return;
    }
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType
        ? req.body.mimeType
        : 'application/octet-stream';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId : null;
    const tg = getRawTelegramConfig();
    const requestedChunkSize = Number(req.body?.chunkSizeBytes);
    const chunkSize =
      Number.isFinite(requestedChunkSize) && requestedChunkSize >= 256 * 1024
        ? Math.min(MAX_MTPROTO_CHUNK_BYTES, Math.floor(requestedChunkSize))
        : tg.chunkSizeBytes || DEFAULT_CHUNK_BYTES;

    const totalChunks = size === 0 ? 0 : Math.ceil(size / chunkSize);
    const uploadId = `upl-${crypto.randomUUID()}`;
    const uploads = loadUploads();
    const storageBackend: StorageBackend =
      tg.mtproto?.sessionString && tg.mtproto?.activeChannel?.id
        ? 'telegram_mtproto'
        : 'local_vault';
    uploads[uploadId] = {
      id: uploadId,
      fileName: fileName.trim(),
      mimeType,
      size,
      parentId,
      chunkSize,
      totalChunks,
      chunks: {},
      createdAt: new Date().toISOString(),
      storageBackend,
    };
    saveUploads(uploads);
    res.status(201).json({
      uploadId,
      chunkSize,
      totalChunks,
      storageBackend: uploads[uploadId].storageBackend,
    });
    // Kick off the Telegram connection + channel resolve in the background so
    // the first chunk commit starts immediately once data is on the server.
    if (tg.mtproto?.sessionString && tg.mtproto?.activeChannel?.id) {
      void prewarmTelegramUpload(tg.mtproto, tg.mtproto.activeChannel.id);
    }
  });

  app.put(
    '/api/files/upload/:uploadId/chunk/:index',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '350mb' }),
    async (req, res) => {
      const uploads = loadUploads();
      const upload = uploads[req.params.uploadId];
      if (!upload) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }
      const index = Number(req.params.index);
      if (!Number.isInteger(index) || index < 0 || index >= upload.totalChunks) {
        res.status(400).json({ error: 'Invalid chunk index.' });
        return;
      }
      const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const startByte = index * upload.chunkSize;
      const endByte = startByte + rawBuffer.length - 1;
      const localFile = `${upload.id}_${index}.chunk`;

      const tg = getRawTelegramConfig();
      const shouldEncrypt = Boolean(tg.encryptUploads);
      const payloadBuffer = shouldEncrypt ? encryptChunkBuffer(rawBuffer) : rawBuffer;

      fs.writeFileSync(safeChunkPath(localFile), payloadBuffer);

      const chunkMeta: FileChunk = {
        index,
        startByte,
        endByte,
        size: rawBuffer.length,
        backend: 'local_vault',
        localFile,
        sha256: crypto.createHash('sha256').update(rawBuffer).digest('hex').slice(0, 16),
        encrypted: shouldEncrypt,
      };

      // Push directly to linked private Telegram channel if connected
      if (tg.mtproto?.sessionString && tg.mtproto?.activeChannel?.id) {
        try {
          const mtResult = await uploadChunkViaMtproto(
            tg.mtproto,
            tg.mtproto.activeChannel.id,
            upload.fileName,
            index,
            upload.totalChunks,
            payloadBuffer,
            shouldEncrypt,
            safeChunkPath(localFile)
          );
          chunkMeta.backend = 'telegram_mtproto';
          chunkMeta.telegramMessageId = mtResult.messageId;
        } catch (err) {
          res.status(502).json({
            error: `Telegram channel upload failed on chunk ${index + 1}: ${(err as Error).message}`,
          });
          return;
        }
      }

      // Re-load uploads fresh before saving: the snapshot loaded before the long
      // Telegram upload await may be stale and would wipe out chunks/sessions
      // saved by concurrent requests (read-modify-write race).
      const freshUploads = loadUploads();
      const freshUpload = freshUploads[upload.id];
      if (!freshUpload) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }
      freshUpload.chunks[String(index)] = chunkMeta;
      saveUploads(freshUploads);
      res.json({ ok: true, index, chunk: chunkMeta });
    }
  );

  // Streaming sub-part upload (<=16 MB per HTTP request) so 128-330 MB chunks never spike Render RAM
  app.put(
    '/api/files/upload/:uploadId/chunk/:index/part/:partIndex',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '24mb' }),
    (req, res) => {
      const uploads = loadUploads();
      const upload = uploads[req.params.uploadId];
      if (!upload) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }
      const index = Number(req.params.index);
      const partIndex = Number(req.params.partIndex);
      if (!Number.isInteger(index) || index < 0 || index >= upload.totalChunks) {
        res.status(400).json({ error: 'Invalid chunk index.' });
        return;
      }
      if (!Number.isInteger(partIndex) || partIndex < 0) {
        res.status(400).json({ error: 'Invalid part index.' });
        return;
      }
      const partBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const localFile = `${upload.id}_${index}.chunk`;
      const targetPath = safeChunkPath(localFile);
      const partSizeParam = Number(req.query.partSize);
      const offset =
        Number.isFinite(partSizeParam) && partSizeParam > 0
          ? partIndex * Math.floor(partSizeParam)
          : partIndex * (16 * 1024 * 1024);
      // Atomically ensure the chunk file exists without truncating concurrent parts
      try {
        const initFd = fs.openSync(targetPath, 'wx');
        fs.closeSync(initFd);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
      const fd = fs.openSync(targetPath, 'r+');
      try {
        fs.writeSync(fd, partBuf, 0, partBuf.length, offset);
      } finally {
        fs.closeSync(fd);
      }
      const totalParts = Number(req.query.totalParts);
      if (Number.isFinite(totalParts) && partIndex === totalParts - 1) {
        const elapsed = (Date.now() - Date.parse(upload.createdAt)) / 1000;
        console.log(
          `[upload] chunk ${index + 1}/${upload.totalChunks} data complete on server after ${elapsed.toFixed(1)}s`
        );
      }
      res.json({ ok: true, index, partIndex, receivedBytes: partBuf.length });
    }
  );

  app.post('/api/files/upload/:uploadId/chunk/:index/commit', requireAuth, async (req, res) => {
    const commitStartedAt = Date.now();
    const uploads = loadUploads();
    const upload = uploads[req.params.uploadId];
    if (!upload) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= upload.totalChunks) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }
    const localFile = `${upload.id}_${index}.chunk`;
    const targetPath = safeChunkPath(localFile);
    if (!fs.existsSync(targetPath)) {
      res.status(400).json({ error: `Chunk ${index + 1} data not found on server.` });
      return;
    }

    const stat = fs.statSync(targetPath);
    const rawSize = stat.size;
    const startByte = index * upload.chunkSize;
    const endByte = startByte + rawSize - 1;

    const tg = getRawTelegramConfig();
    const shouldEncrypt = Boolean(tg.encryptUploads);
    let uploadPath = targetPath;
    let uploadSize = rawSize;

    if (shouldEncrypt) {
      // Only buffer into memory when AES-256 encryption is explicitly enabled
      const rawBuf = fs.readFileSync(targetPath);
      const encBuf = encryptChunkBuffer(rawBuf);
      fs.writeFileSync(targetPath, encBuf);
      uploadSize = encBuf.length;
    }

    // Start computing the SHA-256 checksum in parallel with the Telegram
    // upload (it's only a display/verify field). Previously this blocked the
    // commit for a full disk read of the chunk before the upload even started.
    // Started AFTER the encryption rewrite above so it hashes final bytes.
    const sha256Promise = new Promise<string>((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const rs = fs.createReadStream(targetPath);
      rs.on('data', (d) => hash.update(d));
      rs.on('end', () => resolve(hash.digest('hex').slice(0, 16)));
      rs.on('error', reject);
    });
    // Avoid unhandled rejection if the upload path throws first.
    sha256Promise.catch(() => undefined);

    // Build chunk meta now; sha256 is awaited after the Telegram upload so the
    // checksum and upload run concurrently.
    const chunkMeta: FileChunk = {
      index,
      startByte,
      endByte,
      size: rawSize,
      backend: 'local_vault',
      localFile,
      sha256: '',
      encrypted: shouldEncrypt,
    };

    if (tg.mtproto?.sessionString && tg.mtproto?.activeChannel?.id) {
      try {
        const tTg = Date.now();
        const mtResult = await uploadChunkViaMtproto(
          tg.mtproto,
          tg.mtproto.activeChannel.id,
          upload.fileName,
          index,
          upload.totalChunks,
          Buffer.alloc(0),
          shouldEncrypt,
          uploadPath,
          uploadSize
        );
        chunkMeta.backend = 'telegram_mtproto';
        chunkMeta.telegramMessageId = mtResult.messageId;
        const tgMs = Date.now() - tTg;
        const totalMs = Date.now() - commitStartedAt;
        const mbps = uploadSize > 0 ? (uploadSize / 1024 / 1024) / (tgMs / 1000) : 0;
        console.log(
          `[commit] chunk ${index + 1}/${upload.totalChunks} size=${(uploadSize / 1024 / 1024).toFixed(1)}MB telegram=${(tgMs / 1000).toFixed(1)}s (${mbps.toFixed(2)} MB/s) total=${(totalMs / 1000).toFixed(1)}s`
        );
      } catch (err) {
        const errMsg = String((err as Error)?.message || err || '');
        const sessionDead =
          /AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_PERM_EMPTY|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/i.test(
            errMsg
          );
        if (sessionDead) {
          // The Telegram login was revoked/expired (e.g. logged out in the
          // Telegram app). Don't fail the upload — keep the chunk in local
          // storage and drop the dead session so the app shows Telegram as
          // disconnected and future uploads go straight to the local vault.
          console.warn(
            `[commit] Telegram session is invalid (${errMsg}); storing chunk ${index + 1} in local vault instead.`
          );
          try {
            const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
            if (disk.mtproto?.sessionString) {
              delete disk.mtproto.sessionString;
              writeJsonAtomic(TG_PATH, disk);
            }
          } catch {
            // Best-effort cleanup; the upload still succeeds locally.
          }
          // chunkMeta.backend remains 'local_vault' (data file is on disk).
        } else {
          res.status(502).json({
            error: `Telegram channel upload failed on chunk ${index + 1}: ${(err as Error).message}`,
          });
          return;
        }
      }
    }

    try {
      chunkMeta.sha256 = await sha256Promise;
    } catch {
      chunkMeta.sha256 = '';
    }

    // Re-load uploads fresh before saving: the snapshot loaded before the long
    // Telegram upload await may be stale and would wipe out chunks/sessions
    // saved by concurrent requests (read-modify-write race).
    const freshUploads = loadUploads();
    const freshUpload = freshUploads[upload.id];
    if (!freshUpload) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    freshUpload.chunks[String(index)] = chunkMeta;
    saveUploads(freshUploads);
    res.json({ ok: true, index, chunk: chunkMeta });
  });

  // Returns the authenticated user's own MTProto session so desktop/native clients
  // can upload files straight to Telegram (1-hop, full speed) without relaying bytes through Render.
  // API credentials stay on the server (never committed to GitHub or hardcoded in client builds).
  app.get('/api/telegram/direct-session', requireAuth, async (_req, res) => {
    const tg = getRawTelegramConfig();
    const mt = tg.mtproto;
    if (
      !mt ||
      !mt.apiId ||
      !mt.apiHash ||
      !mt.sessionString ||
      !mt.activeChannel?.id
    ) {
      res.json({ enabled: false });
      return;
    }
    let accessHash = mt.activeChannel.accessHash || null;
    if (!accessHash) {
      // Backfill: older installs saved activeChannel without its accessHash.
      // Without it the browser has to fall back to a slow getDialogs resolve.
      accessHash = await getChannelAccessHashWithSession(mt, mt.activeChannel.id);
      if (accessHash) {
        try {
          const disk = readJson<StoredTelegramConfig>(TG_PATH, {});
          if (disk.mtproto?.activeChannel && String(disk.mtproto.activeChannel.id) === String(mt.activeChannel.id)) {
            disk.mtproto.activeChannel = { ...disk.mtproto.activeChannel, accessHash };
            writeJsonAtomic(TG_PATH, disk);
          }
        } catch {
          // Backfill persistence is best-effort
        }
      }
    }
    res.json({
      enabled: true,
      apiId: mt.apiId,
      apiHash: mt.apiHash,
      sessionString: mt.sessionString,
      channelId: mt.activeChannel.id,
      channelAccessHash: accessHash,
      encryptUploads: Boolean(tg.encryptUploads),
    });
  });

  // Registers a chunk already uploaded directly from the client to Telegram.
  app.post('/api/files/upload/:uploadId/chunk/:index/register', requireAuth, (req, res) => {
    const uploads = loadUploads();
    const upload = uploads[req.params.uploadId];
    if (!upload) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= upload.totalChunks) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }
    const size = Number(req.body?.size);
    const messageId = Number(req.body?.telegramMessageId);
    const sha256 = typeof req.body?.sha256 === 'string' ? req.body.sha256.slice(0, 64) : '';
    const encrypted = Boolean(req.body?.encrypted);
    if (!Number.isFinite(size) || size < 0 || !Number.isInteger(messageId) || messageId <= 0) {
      res.status(400).json({ error: 'Valid size and telegramMessageId are required.' });
      return;
    }
    const startByte = index * upload.chunkSize;
    const endByte = Math.max(startByte, startByte + Math.floor(size) - 1);
    const chunkMeta: FileChunk = {
      index,
      startByte,
      endByte,
      size: Math.floor(size),
      backend: 'telegram_mtproto',
      telegramMessageId: messageId,
      sha256: sha256 || undefined,
      encrypted,
    };
    upload.chunks[String(index)] = chunkMeta;
    saveUploads(uploads);
    res.json({ ok: true, index, chunk: chunkMeta });
  });

  app.post('/api/files/upload/:uploadId/complete', requireAuth, (req, res) => {
    const uploads = loadUploads();
    const upload = uploads[req.params.uploadId];
    if (!upload) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    const orderedChunks: FileChunk[] = [];
    for (let i = 0; i < upload.totalChunks; i += 1) {
      const ch = upload.chunks[String(i)];
      if (!ch) {
        res.status(400).json({ error: `Missing chunk ${i + 1} of ${upload.totalChunks}.` });
        return;
      }
      orderedChunks.push(ch);
    }

    const now = new Date().toISOString();
    const newItem: DriveItem = {
      id: `fil-${crypto.randomUUID().slice(0, 8)}`,
      name: upload.fileName,
      type: classifyFileType(upload.mimeType, upload.fileName),
      mimeType: upload.mimeType,
      size: upload.size,
      parentId: upload.parentId,
      starred: false,
      trashed: false,
      shared: false,
      createdAt: now,
      modifiedAt: now,
      storageBackend: upload.storageBackend,
      chunkSize: upload.chunkSize,
      chunks: orderedChunks,
      checksum: orderedChunks.map((c) => c.sha256 || '').join('').slice(0, 16) || undefined,
    };

    const items = loadItems();
    items.push(newItem);
    saveItems(items);
    delete uploads[upload.id];
    saveUploads(uploads);

    res.status(201).json({ item: newItem, stats: computeStats(items) });
  });

  // Cancels an in-progress upload and deletes everything already sent for it:
  // partial/committed local chunk files and Telegram messages.
  app.post('/api/files/upload/:uploadId/cancel', requireAuth, async (req, res) => {
    const uploadId = req.params.uploadId;
    const uploads = loadUploads();
    const upload = uploads[uploadId];

    const telegramMessageIds: number[] = [];
    if (upload) {
      for (const chunk of Object.values(upload.chunks)) {
        if (chunk.telegramMessageId) telegramMessageIds.push(chunk.telegramMessageId);
      }
    }

    // Delete chunk messages already stored in the linked Telegram channel.
    if (telegramMessageIds.length > 0) {
      const tg = getRawTelegramConfig();
      const mt = tg.mtproto;
      if (mt?.sessionString && mt?.activeChannel?.id) {
        try {
          await deleteMessagesViaMtproto(mt, mt.activeChannel.id, telegramMessageIds);
        } catch (err) {
          console.warn(
            `[cancel] Could not delete Telegram messages for ${uploadId}: ${(err as Error).message}`
          );
        }
      }
      // Remove locally cached copies of Telegram chunks
      for (const msgId of telegramMessageIds) {
        try {
          const cachePath = safeChunkPath(`tg_${msgId}.chunk`);
          if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath);
        } catch {
          // Ignore cache cleanup failures
        }
      }
    }

    // Delete local chunk files (partial parts or committed chunks) for this upload.
    let removedFiles = 0;
    try {
      if (fs.existsSync(CHUNKS_DIR)) {
        for (const entry of fs.readdirSync(CHUNKS_DIR)) {
          if (entry.startsWith(`${uploadId}_`)) {
            try {
              fs.rmSync(path.join(CHUNKS_DIR, entry), { force: true });
              removedFiles += 1;
            } catch {
              // Ignore individual file errors
            }
          }
        }
      }
    } catch {
      // Ignore directory errors
    }

    if (upload) {
      delete uploads[uploadId];
      saveUploads(uploads);
    }

    res.json({
      ok: true,
      deletedTelegramMessages: telegramMessageIds.length,
      deletedLocalChunks: removedFiles,
    });
  });

  // --- Signed Stream Tokens & HTTP Range Streaming ---
  app.post('/api/files/:id/stream-token', requireAuth, (req, res) => {
    const items = loadItems();
    const item = items.find((i) => i.id === req.params.id && i.type !== 'folder');
    if (!item) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const st = issueStreamToken(item.id);
    res.json({
      streamUrl: `/api/stream/${encodeURIComponent(item.id)}?st=${encodeURIComponent(st)}`,
      downloadUrl: `/api/stream/${encodeURIComponent(item.id)}?st=${encodeURIComponent(st)}&download=1`,
      expiresInSec: Math.floor(STREAM_TOKEN_TTL_MS / 1000),
    });
  });

  app.get('/api/stream/:id', async (req, res) => {
    const st = typeof req.query.st === 'string' ? req.query.st : '';
    const bearer = extractBearer(req);
    let authorized = false;
    let streamAccountId: string | undefined;

    if (bearer && isValidSessionToken(bearer)) {
      authorized = true;
      streamAccountId = getSessionAccountIdFromToken(bearer);
    } else if (st) {
      const payload = verifySignedToken(st);
      if (
        payload &&
        payload.kind === 'stream' &&
        payload.itemId === req.params.id &&
        payload.epoch === getSessionEpoch()
      ) {
        authorized = true;
        if (typeof payload.accountId === 'string' && payload.accountId.trim()) {
          streamAccountId = payload.accountId.trim();
        }
      }
    }

    if (!authorized) {
      res.status(401).json({ error: 'Stream token expired or unauthorized.' });
      return;
    }

    const items = readJson<DriveItem[]>(getActiveMetaPath(streamAccountId), []);
    const item = items.find((i) => i.id === req.params.id && i.type !== 'folder');
    if (!item) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const asDownload = req.query.download === '1';
    await streamItemWithRange(item, req, res, asDownload);
  });

  // Share link routes:
  // - "anyone": accessible to everyone with the link without signing in
  // - "restricted": only owner or explicitly invited phone numbers (signed in)
  app.get('/api/share/:token/info', (req, res) => {
    const found = findSharedItemAcrossAccounts(req.params.token);
    if (!found) {
      res.status(404).json({ error: 'Shared link not found, restricted, or disabled.' });
      return;
    }
    const access = evaluateShareAccess(req, found);
    if (access.ok === false) {
      res.status(access.status).json({
        error: access.error,
        requiresAuth: Boolean(access.requiresAuth),
      });
      return;
    }
    const { item } = found;
    res.json({
      id: item.id,
      name: item.name,
      type: item.type,
      mimeType: item.mimeType,
      size: item.size,
      modifiedAt: item.modifiedAt,
      shareAccess: item.shareAccess || 'anyone',
      shareRole: access.role,
      allowDownload: item.allowDownload !== false,
    });
  });

  app.patch('/api/share/:token', (req, res) => {
    const found = findSharedItemAcrossAccounts(req.params.token);
    if (!found) {
      res.status(404).json({ error: 'Shared link not found, restricted, or disabled.' });
      return;
    }
    const access = evaluateShareAccess(req, found);
    if (access.ok === false) {
      res.status(access.status).json({
        error: access.error,
        requiresAuth: Boolean(access.requiresAuth),
      });
      return;
    }
    const { item, items, metaPath } = found;
    if (access.role !== 'editor') {
      res.status(403).json({ error: 'This link does not have Editor permission.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      const check = isValidItemName(req.body.name);
      if (!check.valid) {
        res.status(400).json({ error: check.reason });
        return;
      }
      item.name = req.body.name.trim();
      item.type = classifyFileType(item.mimeType, item.name);
      item.modifiedAt = new Date().toISOString();
      writeJsonAtomic(metaPath, items);
    }
    res.json({
      id: item.id,
      name: item.name,
      type: item.type,
      mimeType: item.mimeType,
      size: item.size,
      modifiedAt: item.modifiedAt,
      shareAccess: item.shareAccess || 'anyone',
      shareRole: access.role,
      allowDownload: item.allowDownload !== false,
    });
  });

  app.get('/api/share/:token', async (req, res) => {
    const found = findSharedItemAcrossAccounts(req.params.token);
    if (!found) {
      res.status(404).json({ error: 'Shared link not found, restricted, or disabled.' });
      return;
    }
    const access = evaluateShareAccess(req, found);
    if (access.ok === false) {
      res.status(access.status).json({
        error: access.error,
        requiresAuth: Boolean(access.requiresAuth),
      });
      return;
    }
    const wantsDownload = req.query.download === '1';
    if (wantsDownload && found.item.allowDownload === false) {
      res.status(403).json({ error: 'Downloads are disabled for this shared file.' });
      return;
    }
    await requestAccountStore.run({ accountId: found.ownerAccountId }, () =>
      streamItemWithRange(found.item, req, res, wantsDownload)
    );
  });

  // Downloadable Windows Explorer virtual drive scripts
  app.get('/api/companions/windows-script', requireAuth, (req, res) => {
    const format = req.query.format === 'bat' ? 'bat' : 'ps1';
    const letter = typeof req.query.letter === 'string' ? req.query.letter : 'T';
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || `localhost:${PORT}`;
    const serverUrl = `${proto}://${host}`;
    const script = buildWindowsMountScript({
      serverUrl,
      driveLetter: letter,
      username: WEBDAV_USER,
      format,
    });
    const fileName = format === 'bat' ? `mount-teledrive-${letter.toUpperCase()}.bat` : `mount-teledrive-${letter.toUpperCase()}.ps1`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(script);
  });

  // --- Live WebDAV Endpoint for Windows File Explorer (net use / rclone mount) ---
  app.all('/dav*', async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.setHeader('DAV', '1, 2');
      res.setHeader('Allow', 'OPTIONS, PROPFIND, GET, HEAD');
      res.setHeader('MS-Author-Via', 'DAV');
      res.status(200).end();
      return;
    }

    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Basic ')) {
      res.setHeader('WWW-Authenticate', 'Basic realm="TeloDrive Virtual Drive"');
      res.status(401).send('Authentication required');
      return;
    }
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    const user = sep >= 0 ? decoded.slice(0, sep) : '';
    const pass = sep >= 0 ? decoded.slice(sep + 1) : '';
    const tokenValid = Boolean(pass && isValidSessionToken(pass));
    const passwordValid = Boolean(pass && verifyVaultPassword(pass));
    if (user !== WEBDAV_USER || (!tokenValid && !passwordValid)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="TeloDrive Virtual Drive"');
      res.status(401).send('Invalid credentials');
      return;
    }

    const davAccountId = tokenValid ? getSessionAccountIdFromToken(pass) : undefined;
    const runDav = async () => {
      const items = loadItems();
    const relPath = req.path.replace(/^\/dav\/?/, '');
    const target = resolveDavItem(items, relPath);
    if (!target) {
      res.status(404).send('Not found');
      return;
    }

    if (req.method === 'PROPFIND') {
      const depth = req.headers.depth || '1';
      const baseHref = `/dav/${relPath ? relPath.replace(/^\/+|\/+$/g, '') : ''}`.replace(/\/+/g, '/');

      const entries: Array<{ href: string; isDir: boolean; item: DriveItem | null }> = [];
      if (target === 'root') {
        entries.push({ href: '/dav/', isDir: true, item: null });
        if (depth !== '0') {
          for (const child of items.filter((i) => !i.trashed && i.parentId === null)) {
            const href = `/dav/${encodeURIComponent(child.name)}${child.type === 'folder' ? '/' : ''}`;
            entries.push({ href, isDir: child.type === 'folder', item: child });
          }
        }
      } else if (target.type === 'folder') {
        const dirHref = baseHref.endsWith('/') ? baseHref : `${baseHref}/`;
        entries.push({ href: dirHref, isDir: true, item: target });
        if (depth !== '0') {
          for (const child of items.filter((i) => !i.trashed && i.parentId === target.id)) {
            const href = `${dirHref}${encodeURIComponent(child.name)}${child.type === 'folder' ? '/' : ''}`;
            entries.push({ href, isDir: child.type === 'folder', item: child });
          }
        }
      } else {
        entries.push({ href: baseHref, isDir: false, item: target });
      }

      const xmlBodies = entries
        .map((e) => {
          const modified = e.item ? new Date(e.item.modifiedAt).toUTCString() : new Date().toUTCString();
          const name = e.item ? e.item.name : 'TeloDrive';
          return `<D:response>
  <D:href>${escapeXml(e.href)}</D:href>
  <D:propstat>
    <D:prop>
      <D:displayname>${escapeXml(name)}</D:displayname>
      <D:getlastmodified>${escapeXml(modified)}</D:getlastmodified>
      ${
        e.isDir
          ? '<D:resourcetype><D:collection/></D:resourcetype>'
          : `<D:resourcetype/><D:getcontentlength>${e.item?.size ?? 0}</D:getcontentlength><D:getcontenttype>${escapeXml(e.item?.mimeType || 'application/octet-stream')}</D:getcontenttype>`
      }
    </D:prop>
    <D:status>HTTP/1.1 200 OK</D:status>
  </D:propstat>
</D:response>`;
        })
        .join('\n');

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.status(207).send(`<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">\n${xmlBodies}\n</D:multistatus>`);
      return;
    }

    if (req.method === 'HEAD' && (target === 'root' || target.type === 'folder')) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.status(200).end();
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && target !== 'root' && target.type !== 'folder') {
      await streamItemWithRange(target, req, res, false);
      return;
    }

    res.status(405).send('Method not allowed');
    };

    if (davAccountId) {
      await requestAccountStore.run({ accountId: davAccountId }, runDav);
    } else {
      await runDav();
    }
  });

  // --- Direct Android APK download & in-app update endpoints ---
  const ANDROID_APK_PATH = path.resolve(ROOT_DIR, 'downloads', 'TeloDrive.apk');
  const ANDROID_VERSION_PATH = path.resolve(ROOT_DIR, 'downloads', 'version.json');
  const GITHUB_RELEASE_BASE = 'https://github.com/jesminevine/Telodrive/releases/latest/download';
  // Name of the Android release asset uploaded to GitHub releases.
  const ANDROID_RELEASE_ASSET = 'app-release.apk';

  app.get('/api/app/update', (_req, res) => {
    const versionInfo = readJson<{
      versionName?: string;
      versionCode?: number;
      releaseNotes?: string;
      apkUrl?: string;
      sizeBytes?: number;
    }>(ANDROID_VERSION_PATH, {
      versionName: '1.0.1',
      versionCode: 15,
      releaseNotes: 'Latest TeloDrive Android build.',
    });
    const exists = fs.existsSync(ANDROID_APK_PATH);
    const stat = exists ? fs.statSync(ANDROID_APK_PATH) : null;
    const remoteUrl = versionInfo.apkUrl || `${GITHUB_RELEASE_BASE}/${ANDROID_RELEASE_ASSET}`;
    res.json({
      latestVersion: versionInfo.versionName || '1.0.1',
      latestVersionCode: Number(versionInfo.versionCode) || 15,
      releaseNotes: versionInfo.releaseNotes || 'Latest TeloDrive Android build.',
      apkAvailable: true,
      sizeBytes: stat ? stat.size : Number(versionInfo.sizeBytes || 0),
      updatedAt: stat ? stat.mtime.toISOString() : null,
      downloadUrl: remoteUrl,
    });
  });

  app.get('/api/downloads/android/status', (_req, res) => {
    // Always point downloads at the GitHub release assets so the button
    // automatically serves the newest published version.
    const versionInfo = readJson<{ apkUrl?: string; sizeBytes?: number }>(
      ANDROID_VERSION_PATH,
      {}
    );
    res.json({
      available: true,
      fileName: ANDROID_RELEASE_ASSET,
      sizeBytes: Number(versionInfo.sizeBytes || 0),
      updatedAt: null,
      downloadUrl: versionInfo.apkUrl || `${GITHUB_RELEASE_BASE}/${ANDROID_RELEASE_ASSET}`,
    });
  });

  app.get('/api/downloads/android/TeloDrive.apk', (_req, res) => {
    // Always redirect to the GitHub release asset (newest published version).
    const versionInfo = readJson<{ apkUrl?: string }>(ANDROID_VERSION_PATH, {});
    res.redirect(302, versionInfo.apkUrl || `${GITHUB_RELEASE_BASE}/${ANDROID_RELEASE_ASSET}`);
  });

  // --- Direct Windows installer (.exe) download & in-app update endpoints ---
  const WINDOWS_EXE_PATH = path.resolve(ROOT_DIR, 'downloads', 'TeloDrive-Setup.exe');
  const WINDOWS_VERSION_PATH = path.resolve(ROOT_DIR, 'downloads', 'version-win.json');

  app.get('/api/app/update/windows', (_req, res) => {
    const meta = readJson<{
      version?: string;
      versionCode?: number;
      releaseNotes?: string;
      exeUrl?: string;
      sizeBytes?: number;
    }>(WINDOWS_VERSION_PATH, {
      version: '1.0.1',
      versionCode: 15,
      releaseNotes: 'Latest TeloDrive Windows release.',
    });
    const exists = fs.existsSync(WINDOWS_EXE_PATH);
    const stat = exists ? fs.statSync(WINDOWS_EXE_PATH) : null;
    const remoteUrl = meta.exeUrl || `${GITHUB_RELEASE_BASE}/TeloDrive-Setup.exe`;
    res.json({
      latestVersion: meta.version || '1.0.1',
      latestVersionCode: Number(meta.versionCode || 15),
      releaseNotes: meta.releaseNotes || '',
      exeAvailable: true,
      sizeBytes: stat ? stat.size : Number(meta.sizeBytes || 0),
      updatedAt: stat ? stat.mtime.toISOString() : null,
      downloadUrl: remoteUrl,
    });
  });

  app.get('/api/downloads/windows/status', (_req, res) => {
    // Always point downloads at the GitHub release assets so the button
    // automatically serves the newest published version.
    const meta = readJson<{ exeUrl?: string; sizeBytes?: number }>(WINDOWS_VERSION_PATH, {});
    res.json({
      available: true,
      fileName: 'TeloDrive-Setup.exe',
      sizeBytes: Number(meta.sizeBytes || 0),
      updatedAt: null,
      downloadUrl: meta.exeUrl || `${GITHUB_RELEASE_BASE}/TeloDrive-Setup.exe`,
    });
  });

  app.get('/api/downloads/windows/TeloDrive-Setup.exe', (_req, res) => {
    // Always redirect to the GitHub release asset (newest published version).
    const meta = readJson<{ exeUrl?: string }>(WINDOWS_VERSION_PATH, {});
    res.redirect(302, meta.exeUrl || `${GITHUB_RELEASE_BASE}/TeloDrive-Setup.exe`);
  });

  // Ensure unused Readable import isn't flagged; keep ready for future streaming adapters
  void Readable;

  // --- Vite dev middleware or production static build ---
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(ROOT_DIR, 'dist'));
  if (isProd) {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TeloDrive server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TeloDrive server:', err);
  process.exit(1);
});
