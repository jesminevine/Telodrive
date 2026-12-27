export interface TelegramChannelSummary {
  id: string;
  title: string;
  isPrivate: boolean;
  participantCount?: number;
}

export const DEFAULT_CHANNEL_BASE = 'teledrive';

export function normalizeChannelTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Finds existing Telegram channels that exactly match the base name
 * or its numbered variants (e.g., "teledrive", "teledrive 1", "teledrive 2").
 */
export function findMatchingChannels(
  channels: TelegramChannelSummary[],
  baseName = DEFAULT_CHANNEL_BASE
): TelegramChannelSummary[] {
  const base = normalizeChannelTitle(baseName);
  const pattern = new RegExp(`^${escapeRegExp(base)}(?:\\s+(\\d+))?$`, 'i');
  return channels.filter((ch) => pattern.test(normalizeChannelTitle(ch.title)));
}

/**
 * Returns true if a channel with the exact base title already exists (case-insensitive).
 */
export function hasExactChannelConflict(
  channels: TelegramChannelSummary[],
  baseName = DEFAULT_CHANNEL_BASE
): TelegramChannelSummary | null {
  const base = normalizeChannelTitle(baseName);
  return channels.find((ch) => normalizeChannelTitle(ch.title) === base) ?? null;
}

/**
 * Computes the next available channel name:
 * - none exist -> "teledrive"
 * - "teledrive" exists -> "teledrive 1"
 * - "teledrive", "teledrive 1" exist -> "teledrive 2"
 * - "teledrive", "teledrive 2" exist -> "teledrive 1" (fills lowest unused integer)
 */
export function computeNextChannelName(
  existingTitles: string[],
  baseName = DEFAULT_CHANNEL_BASE
): string {
  const base = normalizeChannelTitle(baseName);
  const cleanDisplayBase = baseName.trim().replace(/\s+/g, ' ') || DEFAULT_CHANNEL_BASE;
  const usedNumbers = new Set<number>();

  const pattern = new RegExp(`^${escapeRegExp(base)}(?:\\s+(\\d+))?$`, 'i');
  for (const title of existingTitles) {
    const match = normalizeChannelTitle(title).match(pattern);
    if (!match) continue;
    if (!match[1]) {
      usedNumbers.add(0);
    } else {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n >= 1) usedNumbers.add(n);
    }
  }

  if (!usedNumbers.has(0)) {
    return cleanDisplayBase;
  }

  let next = 1;
  while (usedNumbers.has(next)) {
    next += 1;
  }
  return `${cleanDisplayBase} ${next}`;
}

export function normalizePhoneNumber(raw: string): string {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : `+${digits}`;
}

export function isValidPhoneNumber(raw: string): boolean {
  const normalized = normalizePhoneNumber(raw);
  return /^\+\d{7,15}$/.test(normalized);
}

export function isValidApiCredentials(
  apiIdRaw: string | number,
  apiHashRaw: string
): { valid: boolean; apiId?: number; apiHash?: string; reason?: string } {
  const num = typeof apiIdRaw === 'number' ? apiIdRaw : Number(String(apiIdRaw).trim());
  const hash = String(apiHashRaw || '').trim();
  if (!Number.isInteger(num) || num <= 0) {
    return { valid: false, reason: 'API ID must be a positive number from my.telegram.org.' };
  }
  if (!/^[a-fA-F0-9]{16,64}$/.test(hash)) {
    return { valid: false, reason: 'API Hash must be a valid hexadecimal string from my.telegram.org.' };
  }
  return { valid: true, apiId: num, apiHash: hash };
}

export function shouldPromptChannelConflict(params: {
  existingAccountId?: string | null;
  authenticatedAccountId: string;
  existingActiveChannelId?: string | null;
  channelChoiceResolved?: boolean;
  channelCheckStatus: 'auto_created' | 'conflict' | 'selected';
}): boolean {
  if (params.channelCheckStatus !== 'conflict') return false;
  const sameOwner =
    Boolean(params.existingAccountId) &&
    String(params.existingAccountId) === String(params.authenticatedAccountId);
  if (sameOwner && (Boolean(params.existingActiveChannelId) || params.channelChoiceResolved)) {
    return false;
  }
  return true;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
