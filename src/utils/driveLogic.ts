import type {
  BreadcrumbSegment,
  DriveItem,
  DriveItemType,
  SortDirection,
  SortField,
} from '../types/drive';

/** Default chunk limits matching Telegram API constraints */
export const BOT_API_SAFE_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB (safely below 20 MB Bot API download limit)
export const PREVIEW_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB for fast web uploads & seeking
export const MTPROTO_CHUNK_BYTES = 1024 * 1024 * 1024; // 1 GB (safely below 2 GB / 4 GB MTProto limit)

// Optimized for direct browser MTProto upload: 512 KB parts with 3 concurrent WSS connections
export const BROWSER_DIRECT_PART_BYTES = 512 * 1024; // 512 KB (Telegram MTProto max part size)
export const BROWSER_DIRECT_CONNECTIONS = 3; // 3 independent WSS MTProto sockets
export const BROWSER_DIRECT_IN_FLIGHT = 4; // 12 total parts in flight

export interface PlannedChunk {
  index: number;
  startByte: number;
  endByte: number; // inclusive
  size: number;
}

export function computeChunkPlan(totalBytes: number, chunkSizeBytes: number): PlannedChunk[] {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    return [];
  }
  const safeChunkSize = Math.max(1024, Math.floor(chunkSizeBytes));
  const chunks: PlannedChunk[] = [];
  let offset = 0;
  let index = 0;
  while (offset < totalBytes) {
    const size = Math.min(safeChunkSize, totalBytes - offset);
    chunks.push({
      index,
      startByte: offset,
      endByte: offset + size - 1,
      size,
    });
    offset += size;
    index += 1;
  }
  return chunks;
}

export function resolveChunksForRange(
  chunks: PlannedChunk[],
  rangeStart: number,
  rangeEnd: number
): Array<{ chunk: PlannedChunk; sliceStart: number; sliceEnd: number }> {
  if (rangeStart < 0 || rangeEnd < rangeStart || chunks.length === 0) {
    return [];
  }
  const matches: Array<{ chunk: PlannedChunk; sliceStart: number; sliceEnd: number }> = [];
  for (const chunk of chunks) {
    if (chunk.endByte < rangeStart) continue;
    if (chunk.startByte > rangeEnd) break;
    const sliceStart = Math.max(0, rangeStart - chunk.startByte);
    const sliceEnd = Math.min(chunk.size - 1, rangeEnd - chunk.startByte);
    matches.push({ chunk, sliceStart, sliceEnd });
  }
  return matches;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const k = 1024;
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const value = bytes / Math.pow(k, i);
  const precision = i === 0 ? 0 : decimals;
  return `${value.toFixed(precision)} ${units[i]}`;
}

export function formatDuration(seconds?: number | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function classifyFileType(mimeType: string, fileName: string): DriveItemType {
  const lowerMime = (mimeType || '').toLowerCase();
  const ext = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() ?? '' : '';

  if (lowerMime.startsWith('video/') || ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v'].includes(ext)) {
    return 'video';
  }
  if (lowerMime.startsWith('audio/') || ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'aac', 'opus'].includes(ext)) {
    return 'audio';
  }
  if (
    lowerMime.startsWith('image/') ||
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'heic', 'raw', 'dng'].includes(ext)
  ) {
    return 'image';
  }
  if (
    lowerMime.includes('zip') ||
    lowerMime.includes('tar') ||
    lowerMime.includes('gzip') ||
    lowerMime.includes('7z') ||
    lowerMime.includes('rar') ||
    ['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'bz2', 'xz', 'iso'].includes(ext)
  ) {
    return 'archive';
  }
  if (
    lowerMime.includes('pdf') ||
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('markdown') ||
    lowerMime.includes('document') ||
    lowerMime.includes('sheet') ||
    ['pdf', 'txt', 'md', 'json', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'log', 'ts', 'js'].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

export function isValidItemName(name: string): { valid: boolean; reason?: string } {
  const trimmed = name.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Name cannot be empty.' };
  }
  if (trimmed.length > 180) {
    return { valid: false, reason: 'Name must be 180 characters or fewer.' };
  }
  if (trimmed === '.' || trimmed === '..') {
    return { valid: false, reason: 'Reserved folder names are not allowed.' };
  }
  if (/[\\/:*?"<>|]/.test(trimmed)) {
    return { valid: false, reason: 'Name cannot contain \\ / : * ? " < > | characters.' };
  }
  return { valid: true };
}

export function getBreadcrumbPath(
  items: DriveItem[],
  currentFolderId: string | null
): BreadcrumbSegment[] {
  const segments: BreadcrumbSegment[] = [{ id: null, name: 'My Drive' }];
  if (!currentFolderId) return segments;

  const byId = new Map(items.map((item) => [item.id, item]));
  const chain: BreadcrumbSegment[] = [];
  const visited = new Set<string>();
  let cursor: string | null = currentFolderId;

  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const folder = byId.get(cursor);
    if (!folder || folder.type !== 'folder') break;
    chain.push({ id: folder.id, name: folder.name });
    cursor = folder.parentId;
  }

  chain.reverse();
  return [...segments, ...chain];
}

export function filterAndSortItems(
  items: DriveItem[],
  options: {
    searchQuery?: string;
    typeFilter?: DriveItemType | 'all';
    sortField?: SortField;
    sortDirection?: SortDirection;
  }
): DriveItem[] {
  const query = (options.searchQuery || '').trim().toLowerCase();
  const typeFilter = options.typeFilter || 'all';
  const sortField = options.sortField || 'name';
  const sortDirection = options.sortDirection || 'asc';

  const filtered = items.filter((item) => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (query) {
      const hay = `${item.name} ${item.type} ${item.description || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const multiplier = sortDirection === 'asc' ? 1 : -1;
  return filtered.sort((a, b) => {
    // Folders always stay grouped above files like Google Drive
    if (a.type === 'folder' && b.type !== 'folder') return -1;
    if (a.type !== 'folder' && b.type === 'folder') return 1;

    switch (sortField) {
      case 'size':
        return (a.size - b.size) * multiplier;
      case 'modifiedAt':
        return (new Date(a.modifiedAt).getTime() - new Date(b.modifiedAt).getTime()) * multiplier;
      case 'type':
        return a.type.localeCompare(b.type) * multiplier || a.name.localeCompare(b.name);
      case 'name':
      default:
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * multiplier;
    }
  });
}

export function buildWindowsMountScript(options: {
  serverUrl: string;
  driveLetter: string;
  username: string;
  format: 'ps1' | 'bat';
}): string {
  const cleanUrl = options.serverUrl.replace(/\/+$/, '');
  const letter = options.driveLetter.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 1) || 'T';
  const davUrl = `${cleanUrl}/dav`;

  if (options.format === 'bat') {
    return `@echo off
title TeleDrive Windows Explorer Mount (${letter}:)
echo Mounting TeleDrive WebDAV share to ${letter}: ...
echo Endpoint: ${davUrl}
echo.
set /p TD_PASS=Enter your TeleDrive Vault Password: 
net use ${letter}: /delete >nul 2>&1
net use ${letter}: "${davUrl}" /user:${options.username} "%TD_PASS%" /persistent:yes
if %errorlevel% equ 0 (
  echo.
  echo TeleDrive mounted as ${letter}: successfully! Opening File Explorer...
  explorer ${letter}:\\
) else (
  echo.
  echo Windows native WebDAV failed. If using large files (^>4GB), use rclone:
  echo   rclone mount teledrive: ${letter}: --vfs-cache-mode full --vfs-cache-max-size 10G
)
pause
`;
  }

  return `# TeleDrive Virtual Drive Mount Script for Windows File Explorer (${letter}:)
# Uses rclone + WinFsp for unlimited file sizes and fast video streaming.
# Install dependencies once:
#   winget install WinFsp.WinFsp
#   winget install Rclone.Rclone

param(
  [string]$DriveLetter = "${letter}",
  [string]$ServerUrl = "${davUrl}",
  [string]$Username = "${options.username}"
)

Write-Host "Connecting TeleDrive as \${DriveLetter}: in Windows File Explorer..." -ForegroundColor Cyan
$securePass = Read-Host "Enter TeleDrive Vault Password" -AsSecureString
$plainPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
)

$obscured = rclone obscure $plainPass
rclone config create teledrive webdav url="$ServerUrl" vendor=other user="$Username" pass="$obscured" | Out-Null

Write-Host "Mounting \${DriveLetter}: with VFS offline cache (press Ctrl+C to unmount)..." -ForegroundColor Green
rclone mount teledrive: "\${DriveLetter}:" \`
  --vfs-cache-mode full \`
  --vfs-cache-max-age 72h \`
  --vfs-read-chunk-size 16M \`
  --vfs-read-chunk-size-limit 256M \`
  --volname "TeleDrive" \`
  --dir-cache-time 30s
`;
}

export function isTextPreviewable(mimeType: string, name: string): boolean {
  const lower = (mimeType || '').toLowerCase();
  if (lower.startsWith('text/') || lower.includes('json') || lower.includes('xml') || lower.includes('yaml')) {
    return true;
  }
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() ?? '' : '';
  return ['md', 'txt', 'json', 'csv', 'log', 'yaml', 'yml', 'ts', 'tsx', 'js', 'py', 'sh', 'ps1', 'bat', 'ini', 'toml'].includes(ext);
}
