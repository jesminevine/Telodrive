import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import QRCode from 'qrcode';
import { Api, TelegramClient } from 'telegram';
import { computeCheck } from 'telegram/Password.js';
import { StringSession } from 'telegram/sessions/index.js';
import { CustomFile } from 'telegram/client/uploads.js';
import {
  DEFAULT_CHANNEL_BASE,
  computeNextChannelName,
  findMatchingChannels,
  hasExactChannelConflict,
  isValidPhoneNumber,
  normalizePhoneNumber,
} from '../utils/channelNaming.ts';
import type {
  TelegramAccountSummary,
  TelegramChannelCheckResult,
  TelegramChannelInfo,
} from '../types/drive.ts';

// Fix GramJS 2.26 MTProto DH bug: Authenticator.doAuthentication uses getByteArray(gab),
// which strips leading 0x00 bytes when g_a^b mod p < 2^2040 (~1/256 handshakes), causing
// a wrong auth_key SHA-1 auxHash and "SecurityError: Step 3 invalid new nonce hash".
const require = createRequire(import.meta.url);
const GRAMJS_PATCH_SYMBOL = Symbol.for('TeloDrive.gramjs.authkey_patch');

function ensureGramJsAuthPatch(): void {
  const g = globalThis as Record<symbol, boolean | undefined>;
  if (g[GRAMJS_PATCH_SYMBOL]) return;
  g[GRAMJS_PATCH_SYMBOL] = true;

  try {
    const { AuthKey } = require('telegram/crypto/AuthKey.js') as {
      AuthKey: { prototype: { setKey: (value: unknown) => Promise<void> } };
    };
    const origSetKey = AuthKey.prototype.setKey;
    AuthKey.prototype.setKey = async function patchedSetKey(value: unknown) {
      if (Buffer.isBuffer(value) && value.length > 0 && value.length < 256) {
        const padded = Buffer.alloc(256);
        value.copy(padded, 256 - value.length);
        return origSetKey.call(this, padded);
      }
      return origSetKey.call(this, value);
    };

    const authenticator = require('telegram/network/Authenticator.js') as {
      doAuthentication: (sender: unknown, log: unknown) => Promise<unknown>;
    };
    const origDoAuth = authenticator.doAuthentication;
    authenticator.doAuthentication = async function patchedDoAuthentication(sender, log) {
      const maxAttempts = 3;
      let lastErr: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          return await origDoAuth(sender, log);
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err || '');
          const isRetryableDh =
            /invalid new nonce hash|DhGenRetry|invalid.*nonce from server/i.test(msg);
          if (!isRetryableDh || attempt === maxAttempts) {
            throw err;
          }
        }
      }
      throw lastErr;
    };
  } catch {
    // Do not block startup if GramJS internal module layout changes in a future version
  }
}

ensureGramJsAuthPatch();

export interface StoredMtprotoConfig {
  apiId?: number;
  apiHash?: string;
  sessionString?: string;
  account?: TelegramAccountSummary | null;
  activeChannel?: TelegramChannelInfo | null;
  channelChoiceResolved?: boolean;
}

export interface ExistingChannelState {
  accountId?: string | null;
  activeChannel?: TelegramChannelInfo | null;
  channelChoiceResolved?: boolean;
}

async function resolveChannelCheckForAuth(
  client: TelegramClient,
  account: TelegramAccountSummary,
  baseChannelName: string,
  existing?: ExistingChannelState
): Promise<TelegramChannelCheckResult> {
  const sameOwner =
    Boolean(existing?.accountId) && String(existing?.accountId) === String(account.id);
  if (sameOwner && existing?.activeChannel?.id) {
    return {
      status: 'selected',
      activeChannel: existing.activeChannel,
      matchingChannels: [existing.activeChannel],
      suggestedNextName: baseChannelName,
    };
  }
  return evaluateChannelsAfterLogin(client, baseChannelName, true, account.id);
}

interface PendingAuthFlow {
  id: string;
  mode: 'qr' | 'phone';
  client: TelegramClient;
  apiId: number;
  apiHash: string;
  phoneNumber?: string;
  phoneCodeHash?: string;
  createdAt: number;
  expiresAt: number;
  needs2FA: boolean;
  inFlight: boolean;
}

const FLOW_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_FLOWS = 4;
const pendingFlows = new Map<string, PendingAuthFlow>();

async function destroyClientSafely(client: TelegramClient): Promise<void> {
  try {
    (client as unknown as { _destroyed?: boolean })._destroyed = true;
    await Promise.race([
      client.destroy(),
      new Promise<void>((resolve) => setTimeout(resolve, 2500).unref()),
    ]);
  } catch {
    try {
      await client.disconnect();
    } catch {
      // Ignore disconnect errors on already-closed Telegram sockets
    }
  }
}

function cleanupExpiredFlows(): void {
  const now = Date.now();
  for (const [id, flow] of pendingFlows.entries()) {
    if (now > flow.expiresAt) {
      pendingFlows.delete(id);
      void destroyClientSafely(flow.client);
    }
  }
  // Bound active temporary clients so repeated refreshes never leak sockets
  if (pendingFlows.size > MAX_PENDING_FLOWS) {
    const oldest = [...pendingFlows.values()].sort((a, b) => a.createdAt - b.createdAt);
    while (pendingFlows.size > MAX_PENDING_FLOWS && oldest.length > 0) {
      const target = oldest.shift()!;
      pendingFlows.delete(target.id);
      void destroyClientSafely(target.client);
    }
  }
}

const flowCleanupTimer = setInterval(cleanupExpiredFlows, 30_000);
flowCleanupTimer.unref?.();

function isTelegramTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\bTIMEOUT\b/i.test(msg);
}

export function maskPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `+${digits.slice(0, 2)} •••• ${digits.slice(-4)}`;
}

function summarizeUser(user: Api.User): TelegramAccountSummary & { phone?: string | null } {
  const digits = (user.phone || '').replace(/\D/g, '');
  return {
    id: String(user.id),
    firstName: user.firstName || 'Telegram',
    lastName: user.lastName || undefined,
    username: user.username || null,
    phoneMasked: maskPhone(user.phone || null),
    phone: digits || null,
  };
}

export type TelegramClientPlatform = 'web' | 'android' | 'windows';

function getClientDeviceInfo(platform?: TelegramClientPlatform): {
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
} {
  if (platform === 'android') {
    return { deviceModel: 'TeloDrive Android', systemVersion: 'Android', appVersion: '1.0.3' };
  }
  if (platform === 'windows') {
    return { deviceModel: 'TeloDrive Windows', systemVersion: 'Windows', appVersion: '1.0.3' };
  }
  return { deviceModel: 'TeloDrive Web', systemVersion: 'Web Browser', appVersion: '1.0.3' };
}

const NODE_DC_IPS: Record<number, string> = {
  1: '149.154.175.53',
  2: '149.154.167.51',
  3: '149.154.175.100',
  4: '149.154.167.91',
  5: '91.108.56.121',
};

function createNodeStringSession(sessionString: string): StringSession {
  const session = new StringSession(sessionString);
  const addr = String(session.serverAddress || '').toLowerCase();
  if (session.dcId && NODE_DC_IPS[session.dcId] && (addr.includes('web.telegram.org') || !addr)) {
    session.setDC(session.dcId, NODE_DC_IPS[session.dcId], 443);
  }
  return session;
}

function createTempClient(
  apiId: number,
  apiHash: string,
  sessionString = '',
  useWSS = true,
  platform?: TelegramClientPlatform
): TelegramClient {
  const deviceInfo = getClientDeviceInfo(platform);
  const session =
    sessionString && !useWSS
      ? createNodeStringSession(sessionString)
      : new StringSession(sessionString);
  const client = new TelegramClient(session, apiId, apiHash, {
    connectionRetries: 3,
    retryDelay: 500,
    autoReconnect: false,
    useWSS,
    timeout: 30,
    deviceModel: deviceInfo.deviceModel,
    systemVersion: deviceInfo.systemVersion,
    appVersion: deviceInfo.appVersion,
  });
  // Short-lived auth/upload/inspect clients never subscribe to real-time updates.
  // Disabling GramJS's background PingDelayDisconnect _updateLoop stops spurious
  // "Error: TIMEOUT" stderr logs and zombie reconnects during QR waits or teardown.
  (client as unknown as { _loopStarted?: boolean })._loopStarted = true;
  return client;
}

async function listUserChannels(client: TelegramClient): Promise<TelegramChannelInfo[]> {
  const dialogs = await client.getDialogs({ limit: 200 });
  const channels: TelegramChannelInfo[] = [];
  for (const dialog of dialogs) {
    const entity = dialog.entity;
    if (entity instanceof Api.Channel && !entity.megagroup) {
      channels.push({
        id: String(entity.id),
        title: entity.title || 'Untitled channel',
        isPrivate: !entity.username,
        participantCount: entity.participantsCount ?? undefined,
        accessHash: entity.accessHash ? String(entity.accessHash) : undefined,
      });
    }
  }
  return channels;
}

export const DRIVE_MANIFEST_FILENAME = 'telodrive-manifest.json';

export interface TeloDriveManifestCounts {
  totalFiles: number;
  videos: number;
  photos: number;
  audio: number;
  documents: number;
  other: number;
}

export interface TeloDriveChannelManifest {
  app: 'TeloDrive';
  schemaVersion: 1;
  driveId: string;
  accountId: string;
  channelId: string;
  channelTitle: string;
  createdAt: string;
  updatedAt: string;
  counts: TeloDriveManifestCounts;
  totalBytes: number;
}

async function findDriveManifestInChannel(
  client: TelegramClient,
  channelId: string
): Promise<{ messageId: number; manifest: TeloDriveChannelManifest } | null> {
  try {
    const peer = `-100${channelId.replace(/^-100/, '')}`;
    const messages = await client.getMessages(peer, {
      search: DRIVE_MANIFEST_FILENAME,
      limit: 10,
    });
    for (const msg of messages) {
      const media = msg?.media;
      if (!media || !(media instanceof Api.MessageMediaDocument)) continue;
      const doc = media.document;
      if (!doc || !(doc instanceof Api.Document)) continue;
      const fileNameAttr = doc.attributes?.find(
        (a): a is Api.DocumentAttributeFilename => a instanceof Api.DocumentAttributeFilename
      );
      const docName = fileNameAttr?.fileName || '';
      if (docName !== DRIVE_MANIFEST_FILENAME) continue;
      const downloaded = await client.downloadMedia(msg, {});
      if (!downloaded) continue;
      const rawText = Buffer.isBuffer(downloaded)
        ? downloaded.toString('utf8')
        : String(downloaded);
      const parsed = JSON.parse(rawText) as Partial<TeloDriveChannelManifest>;
      if (parsed && parsed.app === 'TeloDrive' && typeof parsed.driveId === 'string' && parsed.driveId) {
        return {
          messageId: msg.id,
          manifest: {
            app: 'TeloDrive',
            schemaVersion: 1,
            driveId: parsed.driveId,
            accountId: String(parsed.accountId || ''),
            channelId: String(parsed.channelId || channelId),
            channelTitle: String(parsed.channelTitle || ''),
            createdAt: parsed.createdAt || new Date().toISOString(),
            updatedAt: parsed.updatedAt || parsed.createdAt || new Date().toISOString(),
            counts: {
              totalFiles: Number(parsed.counts?.totalFiles || 0),
              videos: Number(parsed.counts?.videos || 0),
              photos: Number(parsed.counts?.photos || 0),
              audio: Number(parsed.counts?.audio || 0),
              documents: Number(parsed.counts?.documents || 0),
              other: Number(parsed.counts?.other || 0),
            },
            totalBytes: Number(parsed.totalBytes || 0),
          },
        };
      }
    }
  } catch {
    // Best-effort lookup; ignore channel search/download failures
  }
  return null;
}

async function sendInitialDriveManifest(
  client: TelegramClient,
  channel: TelegramChannelInfo,
  accountId = ''
): Promise<{ messageId: number; manifest: TeloDriveChannelManifest }> {
  const now = new Date().toISOString();
  const manifest: TeloDriveChannelManifest = {
    app: 'TeloDrive',
    schemaVersion: 1,
    driveId: `tdrv-${crypto.randomUUID()}`,
    accountId: String(accountId || ''),
    channelId: String(channel.id),
    channelTitle: channel.title,
    createdAt: now,
    updatedAt: now,
    counts: {
      totalFiles: 0,
      videos: 0,
      photos: 0,
      audio: 0,
      documents: 0,
      other: 0,
    },
    totalBytes: 0,
  };
  const buf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
  const peer = `-100${channel.id.replace(/^-100/, '')}`;
  const customFile = new CustomFile(DRIVE_MANIFEST_FILENAME, buf.length, '', buf);
  const sent = await client.sendFile(peer, {
    file: customFile,
    forceDocument: true,
    caption: `TeloDrive Channel Identity (${manifest.driveId}) — DO NOT DELETE`,
  });
  return { messageId: sent.id, manifest };
}

async function ensureDriveManifestInChannel(
  client: TelegramClient,
  channel: TelegramChannelInfo,
  accountId = ''
): Promise<{ found: boolean; messageId: number; manifest: TeloDriveChannelManifest }> {
  const existing = await findDriveManifestInChannel(client, channel.id);
  if (existing) {
    // Keep existing manifest intact — do not overwrite or create a duplicate
    return { found: true, ...existing };
  }
  const created = await sendInitialDriveManifest(client, channel, accountId);
  return { found: false, ...created };
}

export async function createPrivateChannel(
  client: TelegramClient,
  title: string
): Promise<TelegramChannelInfo> {
  const cleanTitle = title.trim() || DEFAULT_CHANNEL_BASE;
  const result = (await client.invoke(
    new Api.channels.CreateChannel({
      title: cleanTitle,
      about: 'Private TeloDrive unlimited cloud storage vault',
      broadcast: true,
      megagroup: false,
    })
  )) as Api.Updates;

  const created = result.chats?.find((c): c is Api.Channel => c instanceof Api.Channel);
  if (!created) {
    throw new Error('Telegram did not return the newly created channel.');
  }

  return {
    id: String(created.id),
    title: created.title || cleanTitle,
    isPrivate: true,
    participantCount: 1,
    accessHash: created.accessHash ? String(created.accessHash) : undefined,
  };
}

async function evaluateChannelsAfterLogin(
  client: TelegramClient,
  baseName = DEFAULT_CHANNEL_BASE,
  autoCreateIfMissing = true,
  accountId = ''
): Promise<TelegramChannelCheckResult> {
  const allChannels = await listUserChannels(client);
  const matching = findMatchingChannels(allChannels, baseName);
  const exact = hasExactChannelConflict(matching, baseName);
  const suggestedNextName = computeNextChannelName(
    matching.map((m) => m.title),
    baseName
  );

  // If any matching channel already has a TeloDrive identity manifest JSON,
  // reuse that exact channel automatically without overwriting or creating a new one!
  for (const candidate of matching) {
    const found = await findDriveManifestInChannel(client, candidate.id);
    if (found) {
      return {
        status: 'selected',
        activeChannel: candidate,
        matchingChannels: matching,
        suggestedNextName,
      };
    }
  }

  if (exact) {
    return {
      status: 'conflict',
      existingChannel: exact,
      matchingChannels: matching,
      suggestedNextName,
    };
  }

  if (autoCreateIfMissing && matching.length === 0) {
    const created = await createPrivateChannel(client, baseName);
    await sendInitialDriveManifest(client, created, accountId).catch(() => {});
    return {
      status: 'auto_created',
      activeChannel: created,
      matchingChannels: [created],
      suggestedNextName: computeNextChannelName([created.title], baseName),
    };
  }

  // Only numbered variants exist (e.g. teledrive 1) or autoCreate disabled
  if (autoCreateIfMissing) {
    const created = await createPrivateChannel(client, baseName);
    await sendInitialDriveManifest(client, created, accountId).catch(() => {});
    return {
      status: 'auto_created',
      activeChannel: created,
      matchingChannels: [...matching, created],
      suggestedNextName: computeNextChannelName(
        [...matching.map((m) => m.title), created.title],
        baseName
      ),
    };
  }

  return {
    status: 'conflict',
    existingChannel: matching[0] ?? null,
    matchingChannels: matching,
    suggestedNextName,
  };
}

export async function startQrAuthFlow(
  apiId: number,
  apiHash: string,
  platform?: TelegramClientPlatform
): Promise<{
  flowId: string;
  qrDataUrl: string;
  loginUrl: string;
  expiresAt: number;
}> {
  cleanupExpiredFlows();
  const client = createTempClient(apiId, apiHash, '', true, platform);
  try {
    await client.connect();

    const tokenResult = await client.invoke(
      new Api.auth.ExportLoginToken({
        apiId,
        apiHash,
        exceptIds: [],
      })
    );

    if (!(tokenResult instanceof Api.auth.LoginToken)) {
      await destroyClientSafely(client);
      throw new Error('Could not obtain a QR login token from Telegram.');
    }

    const tokenB64 = Buffer.from(tokenResult.token).toString('base64url');
    const loginUrl = `tg://login?token=${tokenB64}`;
    const qrDataUrl = await QRCode.toDataURL(loginUrl, {
      margin: 2,
      width: 280,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const flowId = crypto.randomUUID();
    const expiresAt = Date.now() + FLOW_TTL_MS;
    pendingFlows.set(flowId, {
      id: flowId,
      mode: 'qr',
      client,
      apiId,
      apiHash,
      createdAt: Date.now(),
      expiresAt,
      needs2FA: false,
      inFlight: false,
    });
    cleanupExpiredFlows();

    return { flowId, qrDataUrl, loginUrl, expiresAt };
  } catch (err) {
    await destroyClientSafely(client);
    if (isTelegramTimeoutError(err)) {
      throw new Error('Connection to Telegram timed out. Please try refreshing the QR code.');
    }
    throw err;
  }
}

export async function pollQrAuthFlow(
  flowId: string,
  baseChannelName = DEFAULT_CHANNEL_BASE,
  existing?: ExistingChannelState
): Promise<
  | { status: 'waiting'; qrDataUrl?: string; expiresAt: number }
  | { status: 'needs_2fa'; flowId: string }
  | {
      status: 'authorized';
      account: TelegramAccountSummary;
      sessionString: string;
      channelCheck: TelegramChannelCheckResult;
    }
> {
  cleanupExpiredFlows();
  const flow = pendingFlows.get(flowId);
  if (!flow || flow.mode !== 'qr') {
    throw new Error('QR login session expired. Generate a new QR code to try again.');
  }
  if (flow.needs2FA) {
    return { status: 'needs_2fa', flowId };
  }
  if (flow.inFlight) {
    return { status: 'waiting', expiresAt: flow.expiresAt };
  }

  flow.inFlight = true;
  try {
    let result = await flow.client.invoke(
      new Api.auth.ExportLoginToken({
        apiId: flow.apiId,
        apiHash: flow.apiHash,
        exceptIds: [],
      })
    );

    if (result instanceof Api.auth.LoginTokenMigrateTo) {
      await flow.client._switchDC(result.dcId);
      result = await flow.client.invoke(
        new Api.auth.ImportLoginToken({ token: result.token })
      );
    }

    if (result instanceof Api.auth.LoginTokenSuccess) {
      const me = (await flow.client.getMe()) as Api.User;
      const account = summarizeUser(me);
      const sessionString = String(flow.client.session.save());
      const channelCheck = await resolveChannelCheckForAuth(
        flow.client,
        account,
        baseChannelName,
        existing
      );
      pendingFlows.delete(flowId);
      await destroyClientSafely(flow.client);
      return { status: 'authorized', account, sessionString, channelCheck };
    }

    if (result instanceof Api.auth.LoginToken) {
      const tokenB64 = Buffer.from(result.token).toString('base64url');
      const loginUrl = `tg://login?token=${tokenB64}`;
      const qrDataUrl = await QRCode.toDataURL(loginUrl, {
        margin: 2,
        width: 280,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      return { status: 'waiting', qrDataUrl, expiresAt: flow.expiresAt };
    }

    return { status: 'waiting', expiresAt: flow.expiresAt };
  } catch (err) {
    const msg = (err as Error).message || '';
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      flow.needs2FA = true;
      return { status: 'needs_2fa', flowId };
    }
    if (isTelegramTimeoutError(err)) {
      // Transient Telegram ping/poll timeout — keep the QR session alive for the next poll
      return { status: 'waiting', expiresAt: flow.expiresAt };
    }
    pendingFlows.delete(flowId);
    await destroyClientSafely(flow.client);
    throw err;
  } finally {
    flow.inFlight = false;
  }
}

export async function startPhoneAuthFlow(
  apiId: number,
  apiHash: string,
  rawPhone: string,
  platform?: TelegramClientPlatform
): Promise<{ flowId: string; phoneNumber: string; expiresAt: number }> {
  cleanupExpiredFlows();
  const phoneNumber = normalizePhoneNumber(rawPhone);
  if (!isValidPhoneNumber(phoneNumber)) {
    throw new Error('Enter a valid international phone number including country code (e.g. +1 555 234 5678).');
  }

  const client = createTempClient(apiId, apiHash, '', true, platform);
  try {
    await client.connect();

    const sent = await client.invoke(
      new Api.auth.SendCode({
        phoneNumber,
        apiId,
        apiHash,
        settings: new Api.CodeSettings({}),
      })
    );

    if (!('phoneCodeHash' in sent)) {
      await destroyClientSafely(client);
      throw new Error('Could not send Telegram verification code.');
    }

    const flowId = crypto.randomUUID();
    const expiresAt = Date.now() + FLOW_TTL_MS;
    pendingFlows.set(flowId, {
      id: flowId,
      mode: 'phone',
      client,
      apiId,
      apiHash,
      phoneNumber,
      phoneCodeHash: sent.phoneCodeHash,
      createdAt: Date.now(),
      expiresAt,
      needs2FA: false,
      inFlight: false,
    });
    cleanupExpiredFlows();

    return { flowId, phoneNumber, expiresAt };
  } catch (err) {
    await destroyClientSafely(client);
    if (isTelegramTimeoutError(err)) {
      throw new Error('Connection to Telegram timed out. Please try sending the code again.');
    }
    throw err;
  }
}

export async function verifyPhoneAuthCode(
  flowId: string,
  code: string,
  baseChannelName = DEFAULT_CHANNEL_BASE,
  existing?: ExistingChannelState
): Promise<
  | { status: 'needs_2fa'; flowId: string }
  | {
      status: 'authorized';
      account: TelegramAccountSummary;
      sessionString: string;
      channelCheck: TelegramChannelCheckResult;
    }
> {
  cleanupExpiredFlows();
  const flow = pendingFlows.get(flowId);
  if (!flow || flow.mode !== 'phone' || !flow.phoneNumber || !flow.phoneCodeHash) {
    throw new Error('Verification session expired. Request a new code.');
  }

  const cleanCode = code.replace(/\D/g, '');
  if (cleanCode.length < 4) {
    throw new Error('Enter the verification code sent by Telegram.');
  }

  try {
    await flow.client.invoke(
      new Api.auth.SignIn({
        phoneNumber: flow.phoneNumber,
        phoneCodeHash: flow.phoneCodeHash,
        phoneCode: cleanCode,
      })
    );
    const me = (await flow.client.getMe()) as Api.User;
    const account = summarizeUser(me);
    const sessionString = String(flow.client.session.save());
    const channelCheck = await resolveChannelCheckForAuth(
      flow.client,
      account,
      baseChannelName,
      existing
    );
    pendingFlows.delete(flowId);
    await destroyClientSafely(flow.client);
    return { status: 'authorized', account, sessionString, channelCheck };
  } catch (err) {
    const msg = (err as Error).message || '';
    if (msg.includes('SESSION_PASSWORD_NEEDED')) {
      flow.needs2FA = true;
      return { status: 'needs_2fa', flowId };
    }
    if (msg.includes('PHONE_CODE_INVALID')) {
      throw new Error('That verification code is incorrect. Check your Telegram app and try again.');
    }
    if (msg.includes('PHONE_CODE_EXPIRED')) {
      pendingFlows.delete(flowId);
      await destroyClientSafely(flow.client);
      throw new Error('That verification code has expired. Request a new one.');
    }
    if (isTelegramTimeoutError(err)) {
      throw new Error('Connection to Telegram timed out. Please try verifying again.');
    }
    throw err;
  }
}

export async function verifyTwoFactorPassword(
  flowId: string,
  password: string,
  baseChannelName = DEFAULT_CHANNEL_BASE,
  existing?: ExistingChannelState
): Promise<{
  status: 'authorized';
  account: TelegramAccountSummary;
  sessionString: string;
  channelCheck: TelegramChannelCheckResult;
}> {
  cleanupExpiredFlows();
  const flow = pendingFlows.get(flowId);
  if (!flow) {
    throw new Error('Login session expired. Please start again.');
  }
  if (!password) {
    throw new Error('Enter your Telegram two-step verification password.');
  }

  const passwordInfo = await flow.client.invoke(new Api.account.GetPassword());
  const passwordCheck = await computeCheck(passwordInfo, password);
  try {
    await flow.client.invoke(new Api.auth.CheckPassword({ password: passwordCheck }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/PASSWORD_HASH_INVALID/i.test(msg)) {
      throw new Error(
        'Incorrect Telegram 2FA password. Enter the Two-Step Verification password set inside Telegram (Settings → Privacy and Security → Two-Step Verification).'
      );
    }
    throw err;
  }

  const me = (await flow.client.getMe()) as Api.User;
  const account = summarizeUser(me);
  const sessionString = String(flow.client.session.save());
  const channelCheck = await resolveChannelCheckForAuth(
    flow.client,
    account,
    baseChannelName,
    existing
  );
  pendingFlows.delete(flowId);
  await destroyClientSafely(flow.client);
  return { status: 'authorized', account, sessionString, channelCheck };
}

// Returns the accessHash for a channel id (needed by the browser to build an
// InputPeerChannel for direct uploads without a getDialogs round-trip).
// Scans the user's dialogs; returns null if the channel isn't found.
export async function finalizeClientSession(
  apiId: number,
  apiHash: string,
  sessionString: string,
  baseChannelName = DEFAULT_CHANNEL_BASE,
  existing?: ExistingChannelState
): Promise<{
  account: TelegramAccountSummary;
  sessionString: string;
  channelCheck: TelegramChannelCheckResult;
}> {
  const cleanSession = String(sessionString || '').trim();
  if (!cleanSession) {
    throw new Error('Missing Telegram session string.');
  }
  // Browser login sessions store *.web.telegram.org hostnames (which refuse TCP).
  // Use native TCP with Telegram's official DC IPv4 address on Node.js.
  const client = createTempClient(apiId, apiHash, cleanSession, false);
  try {
    await client.connect();
    const me = (await client.getMe()) as Api.User;
    if (!me || !me.id) {
      throw new Error('Could not verify Telegram session.');
    }
    const account = summarizeUser(me);
    const savedSession = String(client.session.save());
    const channelCheck = await resolveChannelCheckForAuth(
      client,
      account,
      baseChannelName,
      existing
    );
    return {
      account,
      sessionString: savedSession,
      channelCheck,
    };
  } finally {
    await destroyClientSafely(client);
  }
}

export async function logoutTelegramSession(cfg: StoredMtprotoConfig): Promise<boolean> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) return false;
  const client = createTempClient(cfg.apiId, cfg.apiHash, cfg.sessionString, false);
  try {
    await client.connect();
    await client.invoke(new Api.auth.LogOut());
    return true;
  } catch {
    return false;
  } finally {
    await destroyClientSafely(client);
  }
}

export async function getChannelAccessHashWithSession(
  cfg: StoredMtprotoConfig,
  channelId: string
): Promise<string | null> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) return null;
  const cleanId = String(channelId).replace(/^-100/, '');
  const client = createTempClient(cfg.apiId, cfg.apiHash, cfg.sessionString);
  try {
    await client.connect();
    const dialogs = await client.getDialogs({ limit: 200 });
    for (const dialog of dialogs) {
      const entity = dialog.entity;
      if (entity instanceof Api.Channel && String(entity.id) === cleanId) {
        return entity.accessHash ? String(entity.accessHash) : null;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    await destroyClientSafely(client);
  }
}

export async function inspectExistingChannelsWithSession(
  cfg: StoredMtprotoConfig,
  baseChannelName = DEFAULT_CHANNEL_BASE
): Promise<TelegramChannelCheckResult> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) {
    throw new Error('No linked Telegram account found.');
  }
  const client = createTempClient(cfg.apiId, cfg.apiHash, cfg.sessionString);
  try {
    await client.connect();
    return await evaluateChannelsAfterLogin(
      client,
      baseChannelName,
      false,
      cfg.account?.id || ''
    );
  } catch (err) {
    if (isTelegramTimeoutError(err)) {
      throw new Error('Connection to Telegram timed out. Please try again.');
    }
    throw err;
  } finally {
    await destroyClientSafely(client);
  }
}

export async function resolveChannelWithSession(
  cfg: StoredMtprotoConfig,
  params: {
    action: 'overwrite' | 'create_new';
    targetChannelId?: string;
    baseChannelName?: string;
  }
): Promise<TelegramChannelInfo> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) {
    throw new Error('No linked Telegram account found.');
  }
  const baseName = params.baseChannelName || DEFAULT_CHANNEL_BASE;
  const client = createTempClient(cfg.apiId, cfg.apiHash, cfg.sessionString);
  try {
    await client.connect();
    const allChannels = await listUserChannels(client);
    const matching = findMatchingChannels(allChannels, baseName);

    if (params.action === 'overwrite') {
      const target =
        matching.find((c) => c.id === params.targetChannelId) ||
        hasExactChannelConflict(matching, baseName) ||
        matching[0];
      if (!target) {
        const created = await createPrivateChannel(client, baseName);
        await sendInitialDriveManifest(client, created, cfg.account?.id || '').catch(() => {});
        return created;
      }
      await ensureDriveManifestInChannel(client, target, cfg.account?.id || '').catch(() => {});
      return target;
    }

    const nextName = computeNextChannelName(
      matching.map((m) => m.title),
      baseName
    );
    const created = await createPrivateChannel(client, nextName);
    await sendInitialDriveManifest(client, created, cfg.account?.id || '').catch(() => {});
    return created;
  } catch (err) {
    if (isTelegramTimeoutError(err)) {
      throw new Error('Connection to Telegram timed out. Please try again.');
    }
    throw err;
  } finally {
    await destroyClientSafely(client);
  }
}

// Persistent native TCP upload client pool so multi-chunk videos don't reconnect per chunk.
// We keep a few separate connections so concurrent chunk commits don't queue on one
// MTProto connection's send loop.
const UPLOAD_POOL_SIZE = 3;
const uploadClientPool = new Map<string, { clients: TelegramClient[]; lastUsed: number }>();

async function getPooledUploadClient(cfg: StoredMtprotoConfig): Promise<TelegramClient> {
  const key = `${cfg.apiId}:${cfg.account?.id || cfg.sessionString?.slice(-16) || 'default'}`;
  let entry = uploadClientPool.get(key);
  if (!entry || entry.clients.length < UPLOAD_POOL_SIZE || entry.clients.some((c) => !c.connected)) {
    if (entry) {
      uploadClientPool.delete(key);
      await Promise.all(entry.clients.map((c) => destroyClientSafely(c)));
    }
    const created: TelegramClient[] = [];
    for (let i = 0; i < UPLOAD_POOL_SIZE; i += 1) {
      try {
        const client = createTempClient(cfg.apiId!, cfg.apiHash!, cfg.sessionString!, false);
        await client.connect();
        created.push(client);
      } catch {
        // keep whatever connections succeeded
      }
    }
    if (created.length === 0) {
      throw new Error('Could not connect to Telegram for upload.');
    }
    entry = { clients: created, lastUsed: Date.now() };
    uploadClientPool.set(key, entry);
  } else {
    entry.lastUsed = Date.now();
  }
  // Pick the least busy connection (round-robin-ish using index of next request).
  const idx = poolPickCounter.get(key) ?? 0;
  poolPickCounter.set(key, (idx + 1) % entry.clients.length);
  const client = entry.clients[idx % entry.clients.length];
  if (!client.connected) {
    try {
      await client.connect();
    } catch {
      return entry.clients[0];
    }
  }
  return client;
}

const poolPickCounter = new Map<string, number>();

// Pre-warm the pooled Telegram upload client + resolve the channel peer so the
// first chunk commit starts uploading immediately instead of waiting for a
// fresh TCP connect + auth-key handshake + entity resolve (previously the
// "processing starts very late" delay after the browser finished uploading).
export async function prewarmTelegramUpload(
  cfg: StoredMtprotoConfig,
  channelId: string
): Promise<void> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) return;
  try {
    const peer = `-100${String(channelId).replace(/^-100/, '')}`;
    for (let i = 0; i < UPLOAD_POOL_SIZE; i += 1) {
      const client = await getPooledUploadClient(cfg);
      // Resolve the channel entity AND warm the exported sender that the
      // SaveBigFilePart calls actually use (it is a separate connection that
      // otherwise does its DH handshake on the first upload part).
      client.getInputEntity(peer).catch(() => undefined);
      client.getSender(client.session.dcId).catch(() => undefined);
    }
  } catch {
    // Pre-warm is best-effort; real upload will retry connect on its own.
  }
}

// --- Fast MTProto uploader (replaces GramJS sendFile/uploadFile) ---
//
// GramJS's uploadFile() has two big throughput problems:
//   1. It sends parts in *batches* of `workers` and awaits Promise.all for the
//      whole batch, so the pipe drains (RTT stall) between every batch.
//   2. It open()s + read()s + close()s the file for EVERY 256 KB part — for a
//      1.6 GB file that's ~6600 open/close syscalls.
// This version uses a single open file handle + a *sliding window* of in-flight
// SaveBigFilePart requests, keeping the connection saturated end-to-end.
const FAST_PART_BYTES = 512 * 1024; // Telegram MTProto max part size
const FAST_WINDOW = 32; // parts in flight (32 * 512KB = 16 MB in flight)

async function uploadFileFastMtproto(
  client: TelegramClient,
  filePath: string,
  fileSize: number,
  onProgress?: (bytesDone: number) => void
): Promise<{ id: ReturnType<typeof import('telegram/Helpers').returnBigInt>; parts: number }> {
  const Helpers = await import('telegram/Helpers');
  const fileId = Helpers.readBigIntFromBuffer(Helpers.generateRandomBytes(8), true, true);
  const isLarge = fileSize > 10 * 1024 * 1024;
  const partSize = FAST_PART_BYTES;
  const partCount = Math.max(1, Math.ceil(fileSize / partSize));
  const fh = await fs.promises.open(filePath, 'r');
  const uploadStartedAt = Date.now();
  let nextPart = 0;
  let doneBytes = 0;
  let lastEmit = 0;

  const uploadOne = async (partIdx: number): Promise<void> => {
    const start = partIdx * partSize;
    const len = Math.min(partSize, fileSize - start);
    const buf = Buffer.allocUnsafe(len);
    await fh.read(buf, 0, len, start);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const sender = await client.getSender(client.session.dcId);
        await sender.send(
          isLarge
            ? new Api.upload.SaveBigFilePart({
                fileId,
                filePart: partIdx,
                fileTotalParts: partCount,
                bytes: buf,
              })
            : new Api.upload.SaveFilePart({
                fileId,
                filePart: partIdx,
                bytes: buf,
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
        await new Promise((r) => setTimeout(r, waitSec > 0 ? waitSec * 1000 : 300 * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
    doneBytes += len;
    const now = Date.now();
    if (onProgress && (now - lastEmit > 150 || doneBytes >= fileSize)) {
      lastEmit = now;
      onProgress(doneBytes);
    }
  };

  try {
    const workers = Array.from({ length: Math.min(FAST_WINDOW, partCount) }, async () => {
      while (true) {
        const idx = nextPart;
        if (idx >= partCount) return;
        nextPart += 1;
        await uploadOne(idx);
      }
    });
    await Promise.all(workers);
  } finally {
    await fh.close();
  }
  console.log(
    `[fast-upload] ${partCount} parts x ${(partSize / 1024).toFixed(0)}KB (${(fileSize / 1024 / 1024).toFixed(1)}MB) done in ${((Date.now() - uploadStartedAt) / 1000).toFixed(1)}s`
  );
  return { id: fileId, parts: partCount };
}

export async function uploadChunkViaMtproto(
  cfg: StoredMtprotoConfig,
  channelId: string,
  fileName: string,
  chunkIndex: number,
  totalChunks: number,
  data: Buffer,
  encrypted = false,
  localFilePath?: string,
  fileSize?: number
): Promise<{ messageId: number }> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) {
    throw new Error('Telegram account is not linked.');
  }
  const poolKey = `${cfg.apiId}:${cfg.account?.id || cfg.sessionString?.slice(-16) || 'default'}`;
  const client = await getPooledUploadClient(cfg);
  try {
    const partName = encrypted
      ? totalChunks === 1
        ? `${fileName}.enc`
        : `${fileName}.part${String(chunkIndex).padStart(4, '0')}.enc`
      : totalChunks === 1
        ? fileName
        : `${fileName}.part${String(chunkIndex).padStart(4, '0')}`;
    const totalLength = typeof fileSize === 'number' && fileSize >= 0 ? fileSize : data.length;
    const peer = `-100${channelId.replace(/^-100/, '')}`;
    const caption = encrypted
      ? `TeloDrive encrypted chunk ${chunkIndex + 1}/${totalChunks}: ${fileName}`
      : totalChunks === 1
        ? fileName
        : `TeloDrive chunk ${chunkIndex + 1}/${totalChunks}: ${fileName}`;

    // Fast path: stream the chunk file with a sliding window of parts, then
    // send the single document message referencing the uploaded file.
    if (localFilePath) {
      const uploaded = await uploadFileFastMtproto(client, localFilePath, totalLength);
      const inputFile = new Api.InputFileBig({
        id: uploaded.id,
        parts: uploaded.parts,
        name: partName,
      });
      // Always send as a PLAIN document (never as video/audio/photo). If
      // Telegram sees a video mime + DocumentAttributeVideo it runs server-side
      // video processing on the SendMedia call, which can take minutes (this is
      // what made single-chunk videos so slow). forceFile + a generic mime type
      // + only a filename attribute guarantees it is stored as a plain file.
      const media = new Api.InputMediaUploadedDocument({
        file: inputFile,
        mimeType: 'application/octet-stream',
        attributes: [new Api.DocumentAttributeFilename({ fileName: partName })],
        forceFile: true,
      });
      const entity = await client.getInputEntity(peer);
      const request = new Api.messages.SendMedia({
        peer: entity,
        media,
        message: caption,
      });
      const tSend = Date.now();
      const result = await client.invoke(request);
      console.log(`[fast-upload] SendMedia took ${((Date.now() - tSend) / 1000).toFixed(1)}s`);
      const sent = client._getResponseMessage(request, result, entity) as { id: number };
      return { messageId: sent.id };
    }

    const customFile = new CustomFile(partName, totalLength, '', data);
    const sent = await client.sendFile(peer, {
      file: customFile,
      forceDocument: true,
      caption,
      workers: 48,
      // Override the declared file name so video/audio extensions never trigger
      // Telegram's server-side media processing on single-chunk files.
      attributes: [new Api.DocumentAttributeFilename({ fileName: partName })],
    });
    return { messageId: sent.id };
  } catch (err) {
    // Drop the broken pooled client so the next retry/chunk opens a fresh TCP
    // connection, but keep any healthy siblings in the pool.
    const entry = uploadClientPool.get(poolKey);
    if (entry) {
      const rest = entry.clients.filter((c) => c !== client && c.connected);
      if (rest.length > 0) {
        uploadClientPool.set(poolKey, { clients: rest, lastUsed: Date.now() });
      } else {
        uploadClientPool.delete(poolKey);
      }
    }
    await destroyClientSafely(client);
    if (isTelegramTimeoutError(err)) {
      throw new Error('Upload to Telegram timed out. Please retry this file.');
    }
    throw err;
  }
}

export interface RecoveredChunk {
  messageId: number;
  fileName: string;
  size: number;
  chunkIndex: number;
  totalChunks: number;
  encrypted: boolean;
}

export interface RecoveredFile {
  name: string;
  size: number;
  mimeType: string;
  chunks: Array<{ index: number; messageId: number; size: number; encrypted: boolean }>;
}

/**
 * Scans the linked Telegram channel for upload chunk messages and reconstructs
 * the drive file index. Used to recover metadata when the server index is lost
 * (e.g. Render free tier ephemeral disk reset), since the file chunks are still
 * safely stored in the Telegram channel.
 */
export async function recoverFilesFromChannel(
  cfg: StoredMtprotoConfig,
  channelId: string
): Promise<RecoveredFile[]> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) {
    throw new Error('Telegram account is not linked.');
  }
  const client = createTempClient(cfg.apiId, cfg.apiHash, cfg.sessionString);
  try {
    await client.connect();
    const peer = `-100${channelId.replace(/^-100/, '')}`;
    const recovered = new Map<string, RecoveredFile>();

    const messages = await client.getMessages(peer, { limit: 1000 });
    for (const msg of messages) {
      const media = msg?.media;
      if (!media || !(media instanceof Api.MessageMediaDocument)) continue;
      const doc = media.document;
      if (!doc || !(doc instanceof Api.Document)) continue;
      const fileNameAttr = doc.attributes?.find(
        (a): a is Api.DocumentAttributeFilename => a instanceof Api.DocumentAttributeFilename
      );
      const docName = fileNameAttr?.fileName || '';
      if (!docName || docName === DRIVE_MANIFEST_FILENAME) continue;

      // Encrypted chunks are named  name.partNNNN.enc  or  name.enc (single chunk)
      const encMatch = docName.match(/^(.*)\.part(\d+)\.enc$/);
      const plainMatch = docName.match(/^(.*)\.part(\d+)$/);
      const singleEncMatch = docName.match(/^(.*)\.enc$/);

      let baseName: string;
      let chunkIndex = 0;
      let isChunked = false;
      let encrypted = false;

      if (encMatch) {
        baseName = encMatch[1];
        chunkIndex = Number(encMatch[2]);
        isChunked = true;
        encrypted = true;
      } else if (plainMatch) {
        baseName = plainMatch[1];
        chunkIndex = Number(plainMatch[2]);
        isChunked = true;
      } else if (singleEncMatch) {
        baseName = singleEncMatch[1];
        chunkIndex = 0;
        encrypted = true;
      } else {
        // A whole file stored as a single document (not multi-chunk)
        baseName = docName;
        chunkIndex = 0;
      }

      const docSize = typeof doc.size === 'number' ? doc.size : 0;
      let fileEntry = recovered.get(baseName);
      if (!fileEntry) {
        fileEntry = {
          name: baseName,
          size: 0,
          mimeType: 'application/octet-stream',
          chunks: [],
        };
        recovered.set(baseName, fileEntry);
      }
      // Re-uploaded files leave multiple chunk sets with the same index in the
      // channel. Keep only the newest message per chunk index so recovery of
      // retried uploads still produces a contiguous chunk list.
      const existingIdx = fileEntry.chunks.findIndex((c) => c.index === chunkIndex);
      const candidate = {
        index: chunkIndex,
        messageId: msg.id,
        size: docSize,
        encrypted,
      };
      if (existingIdx >= 0) {
        if (fileEntry.chunks[existingIdx].messageId < msg.id) {
          fileEntry.chunks[existingIdx] = candidate;
        }
      } else {
        fileEntry.chunks.push(candidate);
      }
      if (isChunked) {
        // no-op, just documenting that it is chunked
      }
    }

    // Order chunks by index; drop entries whose chunk indexes are not contiguous from 0
    const results: RecoveredFile[] = [];
    for (const entry of recovered.values()) {
      entry.chunks.sort((a, b) => a.index - b.index);
      const contiguous = entry.chunks.every((c, i) => c.index === i);
      if (!contiguous || entry.chunks.length === 0) continue;
      entry.size = entry.chunks.reduce((sum, c) => sum + c.size, 0);
      results.push(entry);
    }
    return results;
  } catch (err) {
    if (isTelegramTimeoutError(err)) {
      throw new Error('Connection to Telegram timed out while scanning the channel.');
    }
    throw err;
  } finally {
    await destroyClientSafely(client);
  }
}

/**
 * Downloads a single previously uploaded chunk document from the linked Telegram
 * channel by its message id. Used to stream/download chunks that were uploaded
 * directly from the client (or recovered after a server restart) and therefore
 * have no local file on the server.
 */
export async function downloadChunkViaMtproto(
  cfg: StoredMtprotoConfig,
  channelId: string,
  messageId: number
): Promise<Buffer> {
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) {
    throw new Error('Telegram account is not linked.');
  }
  const client = await getPooledUploadClient(cfg);
  try {
    const peer = `-100${channelId.replace(/^-100/, '')}`;
    const messages = await client.getMessages(peer, { ids: [messageId] });
    const msg = messages && messages[0];
    if (!msg) {
      throw new Error(`Telegram message ${messageId} not found in channel.`);
    }
    const downloaded = await client.downloadMedia(msg, {});
    if (!downloaded) {
      throw new Error(`Could not download chunk from Telegram message ${messageId}.`);
    }
    if (typeof downloaded === 'string') return Buffer.from(downloaded);
    return Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded as unknown as Uint8Array);
  } catch (err) {
    if (isTelegramTimeoutError(err)) {
      throw new Error('Download from Telegram timed out. Please retry.');
    }
    throw err;
  }
}

/**
 * Permanently deletes chunk messages from the linked Telegram channel.
 * Used when a drive item is permanently deleted from the trash, so the file
 * data itself is removed from Telegram and cannot be recovered/resurrected.
 */
export async function deleteMessagesViaMtproto(
  cfg: StoredMtprotoConfig,
  channelId: string,
  messageIds: number[]
): Promise<void> {
  const ids = messageIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return;
  if (!cfg.apiId || !cfg.apiHash || !cfg.sessionString) {
    throw new Error('Telegram account is not linked.');
  }
  const client = await getPooledUploadClient(cfg);
  try {
    const peer = `-100${channelId.replace(/^-100/, '')}`;
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      await client.deleteMessages(peer, batch, { revoke: true });
    }
  } catch (err) {
    if (isTelegramTimeoutError(err)) {
      throw new Error('Delete from Telegram timed out. Please retry.');
    }
    throw err;
  }
}
