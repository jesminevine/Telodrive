export interface LoginRequirements {
  requiresUsername: boolean;
  requiresCloudPassword: boolean;
  requiresTelegramPassword: boolean;
  telegramLoginAvailable: boolean;
  telegramLinked?: boolean;
  hasLocalPassword?: boolean;
  rememberCloudOnly?: boolean;
  rememberPromptAnswered?: boolean;
}

export interface MultiFactorLoginPayload {
  username?: string;
  password: string;
  cloudPassword?: string;
  telegramPassword?: string;
}

export function normalizeAccountUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function isValidAccountUsername(raw: string): { valid: boolean; normalized?: string; reason?: string } {
  const cleaned = normalizeAccountUsername(raw);
  if (!cleaned) {
    return { valid: false, reason: 'Username cannot be empty.' };
  }
  if (!/^[a-z0-9._-]{3,32}$/.test(cleaned)) {
    return {
      valid: false,
      reason: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
    };
  }
  return { valid: true, normalized: cleaned };
}

export function validateMultiFactorLoginInput(
  payload: MultiFactorLoginPayload,
  requirements: LoginRequirements
): { valid: boolean; reason?: string } {
  if (requirements.rememberCloudOnly) {
    if (!payload.cloudPassword) {
      return { valid: false, reason: 'Enter your cloud password.' };
    }
    return { valid: true };
  }
  if (requirements.requiresUsername && !normalizeAccountUsername(payload.username || '')) {
    return { valid: false, reason: 'Enter your account username.' };
  }
  if (!payload.password) {
    return { valid: false, reason: 'Enter your account password.' };
  }
  if (requirements.requiresCloudPassword && !payload.cloudPassword) {
    return { valid: false, reason: 'Enter your cloud password.' };
  }
  if (requirements.requiresTelegramPassword && !payload.telegramPassword) {
    return { valid: false, reason: 'Enter your Telegram password.' };
  }
  return { valid: true };
}
