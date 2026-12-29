export type DriveItemType = 'folder' | 'video' | 'audio' | 'image' | 'document' | 'archive' | 'other';

export type StorageBackend = 'local_vault' | 'telegram_mtproto';

export type NavSection =
  | 'drive'
  | 'recent'
  | 'starred'
  | 'offline'
  | 'shared'
  | 'trash'
  | 'apps';

export type SortField = 'name' | 'modifiedAt' | 'size' | 'type';
export type SortDirection = 'asc' | 'desc';
export type ViewMode = 'list' | 'grid';

export interface FileChunk {
  index: number;
  startByte: number;
  endByte: number;
  size: number;
  backend: StorageBackend;
  telegramFileId?: string;
  telegramMessageId?: number;
  localFile?: string;
  sha256?: string;
  encrypted?: boolean;
}

export type ShareAccess = 'restricted' | 'anyone';
export type ShareRole = 'viewer' | 'commenter' | 'editor';

export interface ShareRecipient {
  identifier: string; // phone number or @username
  role: ShareRole;
  addedAt: string;
}

export interface DriveItem {
  id: string;
  name: string;
  type: DriveItemType;
  mimeType: string;
  size: number;
  parentId: string | null;
  starred: boolean;
  trashed: boolean;
  trashedAt?: string | null;
  shared: boolean;
  shareToken?: string | null;
  shareAccess?: ShareAccess;
  shareRole?: ShareRole;
  allowDownload?: boolean;
  sharedWith?: ShareRecipient[];
  createdAt: string;
  modifiedAt: string;
  thumbnailUrl?: string | null;
  durationSec?: number | null;
  resolution?: string | null;
  storageBackend: StorageBackend;
  chunkSize: number;
  chunks: FileChunk[];
  checksum?: string;
  description?: string;
}

export interface AuthStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  authenticated: boolean;
  accountUsername?: string | null;
  loginRequirements: {
    requiresUsername: boolean;
    requiresCloudPassword: boolean;
    requiresTelegramPassword: boolean;
    telegramLoginAvailable: boolean;
    telegramLinked?: boolean;
    hasLocalPassword?: boolean;
    rememberCloudOnly?: boolean;
    rememberPromptAnswered?: boolean;
  };
  telegram: TelegramPublicConfig;
  webdav: {
    enabled: boolean;
    mountPath: string;
    username: string;
  };
  stats: {
    totalFiles: number;
    totalFolders: number;
    totalBytes: number;
    totalChunks: number;
    telegramChunks: number;
    localChunks: number;
    trashedCount: number;
  };
}

export interface TelegramChannelInfo {
  id: string;
  title: string;
  isPrivate: boolean;
  participantCount?: number;
  // Needed by browser clients to build an InputPeerChannel without a dialogs
  // round-trip (private channels can't be resolved by bare id).
  accessHash?: string;
}

export interface TelegramChannelCheckResult {
  status: 'auto_created' | 'conflict' | 'selected';
  activeChannel?: TelegramChannelInfo | null;
  existingChannel?: TelegramChannelInfo | null;
  matchingChannels: TelegramChannelInfo[];
  suggestedNextName: string;
}

export interface TelegramAccountSummary {
  id: string;
  firstName: string;
  lastName?: string;
  username?: string | null;
  phoneMasked?: string | null;
}

export interface TelegramPublicConfig {
  connected: boolean;
  chatId: string | null;
  chunkSizeBytes: number;
  encryptUploads?: boolean;
  chatTitle?: string | null;
  storageMode: 'telegram_mtproto' | 'local_vault';
  hasApiCredentials: boolean;
  apiCredentialsSource: 'env' | 'saved' | 'none';
  apiIdMasked?: string | null;
  account?: TelegramAccountSummary | null;
  activeChannel?: TelegramChannelInfo | null;
}

export interface UploadTask {
  id: string;
  fileName: string;
  size: number;
  mimeType: string;
  parentId: string | null;
  progress: number;
  currentChunk: number;
  totalChunks: number;
  uploadedBytes: number;
  speedBytesPerSec: number;
  status: 'queued' | 'uploading' | 'completed' | 'error' | 'cancelled';
  transport?: 'direct' | 'relay';
  /** Current phase of the relay pipeline */
  phase?: 'uploading' | 'saving';
  /** Estimated seconds remaining (null when unknown) */
  etaSeconds?: number | null;
  error?: string;
  fileId?: string;
}

export interface OfflineEntry {
  itemId: string;
  name: string;
  mimeType: string;
  type: DriveItemType;
  size: number;
  cachedAt: string;
  thumbnailUrl?: string | null;
  durationSec?: number | null;
}

export interface BreadcrumbSegment {
  id: string | null;
  name: string;
}
