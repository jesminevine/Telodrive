import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  FolderPlus,
  Grid2X2,
  HardDrive,
  HardDriveDownload,
  Laptop,
  List,
  Lock,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Share2,
  Star,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AuthStatus,
  DriveItem,
  DriveItemType,
  NavSection,
  OfflineEntry,
  ShareAccess,
  ShareRecipient,
  ShareRole,
  SortDirection,
  SortField,
  TelegramPublicConfig,
  UploadTask,
  ViewMode,
} from './types/drive';
import { api, setSessionToken } from './services/api';
import { hasAppLockPin, isAppLockEnabled, isDesktopApp, isNativeApp } from './utils/platform';
import { AppPinLockScreen } from './components/AppPinLockScreen';
import { SharedFileViewer } from './components/SharedFileViewer';
import {
  filterAndSortItems,
  formatBytes,
  getBreadcrumbPath,
} from './utils/driveLogic';
import {
  clearAllOfflineEntries,
  listOfflineEntries,
  removeOfflineEntry,
  saveFileOffline,
} from './utils/offlineCache';
import { VaultLockScreen } from './components/VaultLockScreen';
import { FileBrowser } from './components/FileBrowser';
import { MobileDriveView, type SavedAccountSummary } from './components/MobileDriveView';
import { MediaPlayerModal } from './components/MediaPlayerModal';
import { AppsAndMountsView } from './components/AppsAndMountsView';
import { DetailsDrawer } from './components/DetailsDrawer';
import { SettingsModal } from './components/SettingsModal';
import { LinkTelegramModal } from './components/LinkTelegramModal';
import { MandatorySecuritySetupModal } from './components/MandatorySecuritySetupModal';
import { MoveModal, NameModal, ShareModal } from './components/DriveModals';
import {
  UploadQueueDrawer,
  type DriveTransferState,
} from './components/UploadQueueDrawer';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { TeloCrateLogo } from './components/TeloCrateLogo';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('teledrive-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // Ignore storage failures
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('teledrive-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage failures
    }
  }, [darkMode]);

  const [booting, setBooting] = useState(true);
  const [sharedToken, setSharedToken] = useState<string | null>(() => {
    try {
      if (typeof window === 'undefined') return null;
      return new URLSearchParams(window.location.search).get('share');
    } catch {
      return null;
    }
  });
  const [pinLocked, setPinLocked] = useState<boolean>(
    () => isNativeApp() && isAppLockEnabled() && hasAppLockPin()
  );
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [items, setItems] = useState<DriveItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  // Navigation & view state
  const [section, setSection] = useState<NavSection>('drive');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<DriveItemType | 'all'>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);

  // Selection, modals, drawers
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewItem, setPreviewItem] = useState<DriveItem | null>(null);
  const [detailsItem, setDetailsItem] = useState<DriveItem | null>(null);
  const [renameItem, setRenameItem] = useState<DriveItem | null>(null);
  const [moveItem, setMoveItem] = useState<DriveItem | null>(null);
  const [driveTransfers, setDriveTransfers] = useState<DriveTransferState>({
    active: false,
    letter: null,
    paused: false,
    items: [],
  });

  useEffect(() => {
    if (!isDesktopApp()) return;
    const desktop = (
      window as unknown as {
        __TELODRIVE_DESKTOP__?: {
          getDriveQueue?: () => Promise<DriveTransferState>;
        };
      }
    ).__TELODRIVE_DESKTOP__;
    if (!desktop?.getDriveQueue) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await desktop.getDriveQueue!();
        if (!cancelled && res) setDriveTransfers(res);
      } catch {
        // Ignore transient IPC errors
      }
    };
    void poll();
    const timer = window.setInterval(poll, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
  const [shareItem, setShareItem] = useState<DriveItem | null>(null);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [linkTelegramState, setLinkTelegramState] = useState<{
    open: boolean;
    step: 'auth' | 'channels';
  }>({ open: false, step: 'auth' });
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountSummary[]>([]);

  const refreshSavedAccounts = useCallback(async () => {
    try {
      const res = await api.getSavedAccounts();
      setSavedAccounts(res.accounts);
    } catch {
      // Ignore if offline or not authenticated
    }
  }, []);

  // Offline cache
  const [offlineEntries, setOfflineEntries] = useState<OfflineEntry[]>([]);

  // Uploads & drag-drop
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadControllersRef = useRef<Map<string, AbortController>>(new Map());
  // Maps upload task id -> server uploadId so a cancelled upload can clean up
  // the chunks already stored on the server.
  const uploadIdsRef = useRef<Map<string, string>>(new Map());
  // Count of browser downloads started but not yet assumed finished (used to
  // warn before closing the tab mid-download).
  const [activeDownloads, setActiveDownloads] = useState(0);

  // Warn before closing/reloading the tab while an upload or download is in progress.
  useEffect(() => {
    const hasActiveUploads = uploadTasks.some(
      (t) => t.status === 'uploading' || t.status === 'queued'
    );
    if (!hasActiveUploads && activeDownloads === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Required for Chrome/Edge to show the confirmation dialog
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [uploadTasks, activeDownloads]);

  // Toast notifications
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);
  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3200);
  }, []);

  const refreshOfflineEntries = useCallback(async () => {
    const entries = await listOfflineEntries();
    setOfflineEntries(entries);
  }, []);

  const loadDrive = useCallback(async () => {
    setLoadingItems(true);
    try {
      let data = await api.listItems();
      // If the drive index is empty but Telegram is linked, files may still be
      // in the channel (e.g. after a server restart wiped ephemeral metadata).
      // Rebuild the drive list from Telegram automatically.
      if (data.items.length === 0 && data.telegram.connected) {
        try {
          const recovered = await api.recoverItems();
          if (recovered.added > 0) {
            data = { items: recovered.items, stats: recovered.stats, telegram: data.telegram };
            notify(`Restored ${recovered.added} file(s) from Telegram.`);
          }
        } catch (recoverErr) {
          // Recovery is best-effort; log and show the empty drive
          console.warn('Drive recovery from Telegram failed:', recoverErr);
        }
      }
      setItems(data.items);
      setAuthStatus((prev) =>
        prev
          ? { ...prev, authenticated: true, stats: data.stats, telegram: data.telegram }
          : prev
      );
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) {
        setSessionToken(null);
        setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      } else {
        notify(e.message || 'Could not load drive files.', 'error');
      }
    } finally {
      setLoadingItems(false);
    }
  }, [notify]);

  const handleSwitchAccount = useCallback(
    async (accountId: string) => {
      try {
        const res = await api.switchAccount(accountId);
        setSavedAccounts(res.accounts);
        setAuthStatus((prev) =>
          prev ? { ...prev, telegram: res.telegram, stats: res.stats } : prev
        );
        setCurrentFolderId(null);
        setSelectedIds(new Set());
        await loadDrive();
        const label = res.telegram.account?.firstName || 'Telegram account';
        notify(`Switched to ${label}.`);
      } catch (err) {
        notify((err as Error).message || 'Could not switch account.', 'error');
      }
    },
    [loadDrive, notify]
  );

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const status = await api.getAuthStatus();
        if (active) setAuthStatus(status);
        if (status.authenticated) {
          await loadDrive();
        }
        await refreshOfflineEntries();
      } catch {
        if (active) notify('Unable to connect to TeloDrive server.', 'error');
      } finally {
        if (active) setBooting(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [loadDrive, notify, refreshOfflineEntries]);

  const handleLogin = async (payload: {
    password: string;
    username?: string;
    cloudPassword?: string;
    telegramPassword?: string;
  }) => {
    await api.loginVault(payload);
    const status = await api.getAuthStatus();
    setAuthStatus(status);
    await loadDrive();
  };

  const handleTelegramAuthorized = async (info?: {
    isNewAccount?: boolean;
    needsChannelChoice?: boolean;
  }) => {
    const status = await api.getAuthStatus();
    setAuthStatus(status);
    await loadDrive();
    if (info?.needsChannelChoice) {
      setLinkTelegramState({ open: true, step: 'channels' });
      notify('An existing teledrive channel was found. Choose overwrite or create a new one.');
    } else if (info?.isNewAccount) {
      notify('Account created! Your private teledrive channel is ready.');
    }
  };

  const handleLockVault = async () => {
    await api.logoutVault();
    setItems([]);
    setSelectedIds(new Set());
    setPreviewItem(null);
    setDetailsItem(null);
    const status = await api.getAuthStatus();
    setAuthStatus(status);
  };

  const offlineIds = useMemo(() => new Set(offlineEntries.map((e) => e.itemId)), [offlineEntries]);
  const offlineBytes = useMemo(
    () => offlineEntries.reduce((sum, entry) => sum + entry.size, 0),
    [offlineEntries]
  );

  // Compute visible items based on active nav section, folder, search, filter, and sort
  const visibleItems = useMemo(() => {
    let scoped: DriveItem[];
    if (section === 'trash') {
      scoped = items.filter((i) => i.trashed);
    } else if (section === 'starred') {
      scoped = items.filter((i) => !i.trashed && i.starred);
    } else if (section === 'shared') {
      scoped = items.filter((i) => !i.trashed && i.shared);
    } else if (section === 'offline') {
      scoped = items.filter((i) => !i.trashed && offlineIds.has(i.id));
    } else if (section === 'recent') {
      scoped = items
        .filter((i) => !i.trashed && i.type !== 'folder')
        .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime())
        .slice(0, 25);
    } else {
      // 'drive' — if searching, search across all folders like Google Drive
      if (searchQuery.trim() || typeFilter !== 'all') {
        scoped = items.filter((i) => !i.trashed);
      } else {
        scoped = items.filter((i) => !i.trashed && i.parentId === currentFolderId);
      }
    }

    return filterAndSortItems(scoped, {
      searchQuery,
      typeFilter,
      sortField: section === 'recent' && sortField === 'name' ? 'modifiedAt' : sortField,
      sortDirection: section === 'recent' && sortField === 'name' ? 'desc' : sortDirection,
    });
  }, [items, section, currentFolderId, offlineIds, searchQuery, typeFilter, sortField, sortDirection]);

  const breadcrumbs = useMemo(
    () => getBreadcrumbPath(items, currentFolderId),
    [items, currentFolderId]
  );

  const folders = useMemo(() => items.filter((i) => i.type === 'folder' && !i.trashed), [items]);

  const activeFolderLabel = useMemo(() => {
    if (!currentFolderId) return 'My Drive';
    return breadcrumbs.map((b) => b.name).join(' / ');
  }, [breadcrumbs, currentFolderId]);

  // --- File Operations ---
  const handleCreateFolder = async (name: string) => {
    const res = await api.createFolder(name, currentFolderId);
    setItems((prev) => [...prev, res.item]);
    setAuthStatus((prev) => (prev ? { ...prev, stats: res.stats } : prev));
    notify(`Created folder "${res.item.name}".`);
  };

  const handleOpenItem = (item: DriveItem) => {
    if (item.type === 'folder') {
      setSection('drive');
      setCurrentFolderId(item.id);
      setSearchQuery('');
      setSelectedIds(new Set());
    } else {
      setPreviewItem(item);
    }
  };

  const handleToggleStar = async (item: DriveItem) => {
    const res = await api.updateItem(item.id, { starred: !item.starred });
    setItems((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
    setDetailsItem((cur) => (cur?.id === item.id ? res.item : cur));
  };

  const handleRename = async (name: string) => {
    if (!renameItem) return;
    const res = await api.updateItem(renameItem.id, { name });
    setItems((prev) => prev.map((x) => (x.id === renameItem.id ? res.item : x)));
    setDetailsItem((cur) => (cur?.id === renameItem.id ? res.item : cur));
    notify(`Renamed to "${res.item.name}".`);
  };

  const handleMove = async (targetParentId: string | null) => {
    if (!moveItem) return;
    const res = await api.updateItem(moveItem.id, { parentId: targetParentId });
    setItems((prev) => prev.map((x) => (x.id === moveItem.id ? res.item : x)));
    notify(`Moved "${res.item.name}".`);
  };

  const handleUpdateShare = async (patch: {
    shared: boolean;
    shareAccess: ShareAccess;
    shareRole: ShareRole;
    allowDownload?: boolean;
    sharedWith?: ShareRecipient[];
  }) => {
    if (!shareItem) return;
    const res = await api.updateItem(shareItem.id, patch);
    setItems((prev) => prev.map((x) => (x.id === shareItem.id ? res.item : x)));
    setShareItem(res.item);
    if (patch.allowDownload !== undefined && patch.allowDownload !== (shareItem.allowDownload !== false)) {
      notify(patch.allowDownload ? 'Downloads allowed for viewers.' : 'Downloads disabled for viewers.');
    } else if (patch.sharedWith && patch.sharedWith.length !== (shareItem.sharedWith?.length || 0)) {
      notify('People with access updated.');
    } else if (patch.shareAccess === 'restricted') {
      notify('Access set to Restricted.');
    } else {
      notify(`Anyone with the link can access as ${patch.shareRole}.`);
    }
  };

  const handleTrash = async (item: DriveItem) => {
    const res = await api.updateItem(item.id, { trashed: true });
    setItems((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
    setAuthStatus((prev) => (prev ? { ...prev, stats: res.stats } : prev));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    notify(`Moved "${item.name}" to trash.`);
  };

  const handleRestore = async (item: DriveItem) => {
    const res = await api.updateItem(item.id, { trashed: false });
    setItems((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
    setAuthStatus((prev) => (prev ? { ...prev, stats: res.stats } : prev));
    notify(`Restored "${item.name}".`);
  };

  const handleDeletePermanently = async (item: DriveItem) => {
    try {
    const res = await api.deleteItemPermanently(item.id);
    const removed = new Set(res.deletedIds);
    setItems((prev) => prev.filter((x) => !removed.has(x.id)));
    setAuthStatus((prev) => (prev ? { ...prev, stats: res.stats } : prev));
    if (offlineIds.has(item.id)) {
      await removeOfflineEntry(item.id).catch(() => undefined);
      await refreshOfflineEntries();
    }
    notify(`Deleted "${item.name}" permanently.`);
    } catch (err) {
      notify((err as Error).message || 'Could not delete item permanently.', 'error');
    }

  };

  const handleBulkTrash = async () => {
    const ids = Array.from(selectedIds);
    for (const id of ids) {
      const target = items.find((i) => i.id === id);
      if (target) await handleTrash(target);
    }
    setSelectedIds(new Set());
  };

  const handleBulkStar = async () => {
    const ids = Array.from(selectedIds);
    for (const id of ids) {
      const res = await api.updateItem(id, { starred: true });
      setItems((prev) => prev.map((x) => (x.id === id ? res.item : x)));
    }
    setSelectedIds(new Set());
    notify(`Starred ${ids.length} items.`);
  };

  const handleDownload = async (item: DriveItem) => {
    try {
      const { downloadUrl } = await api.getStreamToken(item.id);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // The browser takes over the download; estimate the finish time from the
      // file size so we can warn before closing the tab while it's in progress.
      setActiveDownloads((n) => n + 1);
      const estimatedMs = Math.min(
        30 * 60 * 1000,
        Math.max(3000, (item.size / (1024 * 1024)) * 400)
      );
      window.setTimeout(() => {
        setActiveDownloads((n) => Math.max(0, n - 1));
      }, estimatedMs);
      notify(`Downloading "${item.name}"...`);
    } catch (err) {
      notify((err as Error).message || 'Download failed.', 'error');
    }
  };

  const handleToggleOffline = async (item: DriveItem) => {
    try {
      if (offlineIds.has(item.id)) {
        await removeOfflineEntry(item.id);
        await refreshOfflineEntries();
        notify(`Removed "${item.name}" from offline cache.`);
      } else {
        notify(`Caching "${item.name}" for offline use...`);
        const { streamUrl } = await api.getStreamToken(item.id);
        const res = await fetch(streamUrl);
        if (!res.ok) throw new Error('Could not fetch file for offline storage.');
        const blob = await res.blob();
        await saveFileOffline(item, blob);
        await refreshOfflineEntries();
        notify(`Saved "${item.name}" for offline access.`);
      }
    } catch (err) {
      notify((err as Error).message || 'Offline cache operation failed.', 'error');
    }
  };

  // --- Unlimited Chunked File Uploader ---
  // crypto.randomUUID is only available in secure contexts (HTTPS or localhost).
  // When the app is opened from a LAN IP (e.g. http://192.168.x.x:3000) it is
  // undefined and calling it would throw before the upload task could start.
  const makeUploadTaskId = () => {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `task-${crypto.randomUUID().slice(0, 8)}`;
      }
    } catch {
      // Fall through to the non-crypto fallback
    }
    return `task-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  };

  const uploadSingleFile = async (file: File, targetParentId: string | null) => {
    const taskId = makeUploadTaskId();
    const controller = new AbortController();
    uploadControllersRef.current.set(taskId, controller);

    const initialTask: UploadTask = {
      id: taskId,
      fileName: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
      parentId: targetParentId,
      progress: 0,
      currentChunk: 0,
      totalChunks: 1,
      uploadedBytes: 0,
      speedBytesPerSec: 0,
      status: 'uploading',
      phase: 'uploading',
      etaSeconds: null,
    };
    setUploadTasks((prev) => [initialTask, ...prev]);

    const ensureNotAborted = () => {
      if (controller.signal.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }
    };

    try {
      const init = await api.initUpload({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        parentId: targetParentId,
      });

      setUploadTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, totalChunks: Math.max(1, init.totalChunks) } : t
        )
      );
      uploadIdsRef.current.set(taskId, init.uploadId);

      const startedAt = Date.now();
      const bytesByChunk = new Map<number, number>();
      let completedChunks = 0;

      // Progress model for the relay pipeline:
      //   phase 1 "uploading" = bytes sent to the server (fast)  -> first 35%
      //   phase 2 "saving"    = chunks committed to Telegram     -> last 65%
      // Previously the bar hit ~99% after the fast upload phase and then sat
      // full while the slow Telegram commits ran in the background.
      const UPLOAD_PHASE_PCT = 35;
      let phase: 'uploading' | 'saving' = 'uploading';
      let lastEmitAt = 0;

      const emitProgress = (currentChunk: number, capAt99 = true) => {
        let totalDone = 0;
        bytesByChunk.forEach((v) => {
          totalDone += v;
        });
        const now = Date.now();
        const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);

        const totalChunks = Math.max(1, init.totalChunks);
        const uploadFraction = file.size > 0 ? Math.min(1, totalDone / file.size) : 1;
        const saveFraction = completedChunks / totalChunks;
        const rawPct =
          phase === 'uploading'
            ? uploadFraction * UPLOAD_PHASE_PCT
            : UPLOAD_PHASE_PCT + saveFraction * (100 - UPLOAD_PHASE_PCT);
        const progress = capAt99 ? Math.min(99, Math.round(rawPct)) : Math.min(100, Math.round(rawPct));

        // Overall-throughput based ETA. While in the upload phase, the estimate
        // is rough; once saving to Telegram it becomes much more reliable.
        const doneBytes = Math.max(0, Math.min(file.size, totalDone));
        let etaSeconds: number | null = null;
        if (file.size > 0 && progress > 0 && progress < 100) {
          const bytesPerSec = doneBytes / elapsedSec;
          if (bytesPerSec > 0) {
            etaSeconds = Math.round((file.size - doneBytes) / bytesPerSec);
          }
        }

        setUploadTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  currentChunk,
                  uploadedBytes: totalDone,
                  progress,
                  speedBytesPerSec: totalDone / elapsedSec,
                  phase,
                  etaSeconds,
                }
              : t
          )
        );
      };

      // Throttle high-frequency progress emits (sub-part callbacks fire a lot).
      const emitProgressThrottled = (currentChunk: number, capAt99 = true) => {
        const now = Date.now();
        if (now - lastEmitAt < 120) return;
        lastEmitAt = now;
        emitProgress(currentChunk, capAt99);
      };

      // On Windows desktop app, upload directly from PC to Telegram over native TCP (1-hop, full speed)
      // when encryption is OFF, bypassing the Render relay bottleneck.
      const desktopBridge = isDesktopApp()
        ? (
            window as unknown as {
              __TELODRIVE_DESKTOP__?: {
                getPathForFile?: (file: File) => string;
                directUploadChunk?: (opts: {
                  taskId: string;
                  apiId: number;
                  apiHash: string;
                  sessionString: string;
                  channelId: string;
                  channelAccessHash?: string | null;
                  filePath: string;
                  fileName: string;
                  chunkIndex: number;
                  totalChunks: number;
                  startByte: number;
                  chunkSize: number;
                }) => Promise<{ ok: boolean; telegramMessageId: number; size: number; sha256: string }>;
                onDirectUploadProgress?: (
                  cb: (payload: { taskId: string; chunkIndex: number; bytesDone: number }) => void
                ) => () => void;
                cancelDirectUpload?: (taskId: string) => Promise<unknown>;
              };
            }
          ).__TELODRIVE_DESKTOP__
        : undefined;

      const localFilePath = desktopBridge?.getPathForFile?.(file) || '';
      let directSession: {
        enabled: boolean;
        apiId?: number;
        apiHash?: string;
        sessionString?: string;
        channelId?: string;
        channelAccessHash?: string | null;
        encryptUploads?: boolean;
      } | null = null;
      if (init.storageBackend === 'telegram_mtproto') {
        for (let dsAttempt = 0; dsAttempt < 3; dsAttempt += 1) {
          try {
            const ds = await api.getDirectSession();
            if (ds.enabled && !ds.encryptUploads && ds.apiId && ds.apiHash && ds.sessionString && ds.channelId) {
              directSession = ds;
              break;
            }
            if (ds.encryptUploads) break;
          } catch {
            if (dsAttempt < 2) {
              await new Promise((r) => setTimeout(r, 400 * (dsAttempt + 1)));
            }
          }
        }
      }

      // Direct desktop: local file path + native TCP.
      // Direct browser: bytes go browser -> Telegram over WebSocket, so nothing
      // (and no bandwidth quota) passes through the TeloDrive server. Falls back
      // to the server relay on any failure.
      const useDirectDesktop = Boolean(directSession && desktopBridge?.directUploadChunk && localFilePath);
      const useDirectBrowser = Boolean(!useDirectDesktop && directSession);
      const setTransport = (transport: 'direct' | 'relay') => {
        setUploadTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, transport } : t))
        );
      };
      setTransport(useDirectDesktop || useDirectBrowser ? 'direct' : 'relay');
      const unsubscribeDirect =
        useDirectDesktop && desktopBridge?.onDirectUploadProgress
          ? desktopBridge.onDirectUploadProgress((payload) => {
              if (payload.taskId !== taskId) return;
              bytesByChunk.set(payload.chunkIndex, payload.bytesDone);
              emitProgress(Math.min(init.totalChunks, completedChunks + 1), true);
            })
          : null;

      try {
        // Relay pipeline: upload chunk data to the server in parallel, and
        // commit chunks to Telegram as soon as the previous chunk's commit
        // finishes. Data upload and Telegram commit overlap, so the network is
        // never idle during the (slower) Telegram upload phase.
        const runRelayPipeline = async (startChunk: number) => {
          if (startChunk >= init.totalChunks) return;
          const DATA_CONCURRENCY = 2;

          // Track which chunks are fully uploaded to the server.
          const uploadedChunks = new Set<number>();
          let pipelineError: unknown = null;
          const waiters = new Map<number, Array<() => void>>();
          const markUploaded = (c: number) => {
            uploadedChunks.add(c);
            const list = waiters.get(c);
            if (list) {
              waiters.delete(c);
              for (const fn of list) fn();
            }
          };
          const waitForUploaded = (c: number) =>
            new Promise<void>((resolve, reject) => {
              if (uploadedChunks.has(c)) {
                resolve();
                return;
              }
              if (pipelineError) {
                reject(pipelineError);
                return;
              }
              const list = waiters.get(c) || [];
              list.push(() => {
                if (pipelineError) reject(pipelineError);
                else resolve();
              });
              waiters.set(c, list);
            });

          let nextDataChunk = startChunk;
          const dataWorkers = Array.from(
            { length: Math.min(DATA_CONCURRENCY, init.totalChunks - startChunk) },
            async () => {
              while (nextDataChunk < init.totalChunks) {
                if (controller.signal.aborted) {
                  throw new DOMException('Cancelled', 'AbortError');
                }
                const c = nextDataChunk;
                nextDataChunk += 1;
                const cStart = c * init.chunkSize;
                const cEnd = Math.min(file.size, cStart + init.chunkSize);
                const cSlice = file.slice(cStart, cEnd);
                await api.uploadChunkData(
                  init.uploadId,
                  c,
                  cSlice,
                  controller.signal,
                  (bytesDone) => {
                    bytesByChunk.set(c, Math.min(cSlice.size, bytesDone));
                    emitProgressThrottled(Math.min(init.totalChunks, completedChunks + 1), true);
                  }
                );
                bytesByChunk.set(c, cSlice.size);
                emitProgress(Math.min(init.totalChunks, completedChunks + 1), true);
                markUploaded(c);
              }
            }
          );

          // Commit chunks as soon as they are uploaded (pipelined). The server
          // now streams parts with a sliding window, so 3 concurrent commits
          // keeps the Telegram link saturated; final file order is still
          // chunk-index based (see /complete).
          const COMMIT_CONCURRENCY = 3;
          let nextCommitChunk = startChunk;
          const commitWorkers = Array.from(
            { length: Math.min(COMMIT_CONCURRENCY, init.totalChunks - startChunk) },
            async () => {
              while (nextCommitChunk < init.totalChunks) {
                if (controller.signal.aborted) {
                  throw new DOMException('Cancelled', 'AbortError');
                }
                const c = nextCommitChunk;
                nextCommitChunk += 1;
                await waitForUploaded(c);
                // Once the first chunk is being committed to Telegram, switch
                // the progress model to the (slower) save phase.
                if (phase === 'uploading') {
                  phase = 'saving';
                }
                await api.commitChunk(init.uploadId, c, controller.signal);
                completedChunks += 1;
                emitProgress(
                  Math.min(init.totalChunks, completedChunks),
                  completedChunks < init.totalChunks
                );
              }
            }
          );
          const commitLoop = Promise.all(commitWorkers);

          try {
            await Promise.all([...dataWorkers, commitLoop]);
          } catch (err) {
            // Make sure a failed data worker doesn't leave the commit loop
            // waiting forever on a chunk that will never arrive.
            pipelineError = err;
            for (const list of waiters.values()) {
              for (const fn of list) fn();
            }
            throw err;
          }
        };

        if (useDirectDesktop && directSession && desktopBridge?.directUploadChunk) {
          // Direct desktop: upload directly to Telegram over native TCP, in order
          for (let i = 0; i < init.totalChunks; i += 1) {
            if (controller.signal.aborted) {
              throw new DOMException('Cancelled', 'AbortError');
            }
            const start = i * init.chunkSize;
            const end = Math.min(file.size, start + init.chunkSize);
            const blobSlice = file.slice(start, end);
            setUploadTasks((prev) =>
              prev.map((t) =>
                t.id === taskId
                  ? { ...t, currentChunk: Math.min(init.totalChunks, completedChunks + 1) }
                  : t
              )
            );
            const directRes = await desktopBridge.directUploadChunk({
              taskId,
              apiId: directSession.apiId!,
              apiHash: directSession.apiHash!,
              sessionString: directSession.sessionString!,
              channelId: directSession.channelId!,
              channelAccessHash: directSession.channelAccessHash || undefined,
              filePath: localFilePath,
              fileName: file.name,
              chunkIndex: i,
              totalChunks: init.totalChunks,
              startByte: start,
              chunkSize: blobSlice.size,
            });
            ensureNotAborted();
            await api.registerUploadedChunk(init.uploadId, i, {
              size: directRes.size,
              sha256: directRes.sha256,
              telegramMessageId: directRes.telegramMessageId,
              encrypted: false,
            });
            ensureNotAborted();
            bytesByChunk.set(i, blobSlice.size);
            completedChunks += 1;
            emitProgress(
              Math.min(init.totalChunks, completedChunks),
              completedChunks < init.totalChunks
            );
          }
        } else {
          // Direct-only mode: every file uploads straight to Telegram over WSS
          // (no bytes through the server relay). Retry transient errors up to 4
          // times with backoff instead of silently dropping to Relay.
          const directAvailable = useDirectBrowser && directSession;

          if (directAvailable && directSession) {
            for (let i = 0; i < init.totalChunks; i += 1) {
              if (controller.signal.aborted) {
                throw new DOMException('Cancelled', 'AbortError');
              }
              const start = i * init.chunkSize;
              const end = Math.min(file.size, start + init.chunkSize);
              const blobSlice = file.slice(start, end);
              setUploadTasks((prev) =>
                prev.map((t) =>
                  t.id === taskId
                    ? { ...t, currentChunk: Math.min(init.totalChunks, completedChunks + 1) }
                    : t
                )
              );
              let directRes: { ok: true; telegramMessageId: number; size: number; sha256: string } | null = null;
              let directErr: unknown = null;
              const { directBrowserUploadChunk } = await import('./utils/directBrowserUpload');
              for (let attempt = 0; attempt < 4; attempt += 1) {
                if (controller.signal.aborted) {
                  throw new DOMException('Cancelled', 'AbortError');
                }
                try {
                  directRes = await directBrowserUploadChunk({
                    apiId: directSession.apiId!,
                    apiHash: directSession.apiHash!,
                    sessionString: directSession.sessionString!,
                    channelId: directSession.channelId!,
                    channelAccessHash: directSession.channelAccessHash || undefined,
                    fileName: file.name,
                    chunkIndex: i,
                    totalChunks: init.totalChunks,
                    blob: blobSlice,
                    signal: controller.signal,
                    onProgress: (chunkBytesDone) => {
                      bytesByChunk.set(i, Math.min(blobSlice.size, chunkBytesDone));
                      emitProgressThrottled(Math.min(init.totalChunks, completedChunks + 1), true);
                    },
                  });
                  directErr = null;
                  break;
                } catch (attemptErr) {
                  directErr = attemptErr;
                  if ((attemptErr as Error)?.name === 'AbortError') throw attemptErr;
                  const waitSec =
                    attemptErr && typeof (attemptErr as { seconds?: number }).seconds === 'number'
                      ? (attemptErr as { seconds: number }).seconds
                      : 0;
                  if (attempt < 3) {
                    await new Promise((r) =>
                      setTimeout(r, waitSec > 0 ? waitSec * 1000 : 800 * (attempt + 1))
                    );
                  }
                }
              }
              if (directErr || !directRes) {
                throw directErr || new Error('Direct Telegram upload failed after retries.');
              }

              // Register the already-uploaded Telegram chunk separately with retries
              // so a transient metadata POST hiccup never loses the chunk.
              let regErr: unknown = null;
              for (let regAttempt = 0; regAttempt < 3; regAttempt += 1) {
                try {
                  await api.registerUploadedChunk(init.uploadId, i, {
                    size: directRes.size,
                    sha256: directRes.sha256,
                    telegramMessageId: directRes.telegramMessageId,
                    encrypted: false,
                  });
                  regErr = null;
                  break;
                } catch (err) {
                  regErr = err;
                  await new Promise((r) => setTimeout(r, 500 * (regAttempt + 1)));
                }
              }
              if (regErr) throw regErr;
              ensureNotAborted();

              bytesByChunk.set(i, blobSlice.size);
              completedChunks += 1;
              emitProgress(
                Math.min(init.totalChunks, completedChunks),
                completedChunks < init.totalChunks
              );
            }
          } else {
            // Relay is only used when encryption is enabled or no Telegram MTProto session exists.
            await runRelayPipeline(0);
          }
        }
        ensureNotAborted();
        // All chunks are on Telegram now. Mark the bar as "finishing" while the
        // final metadata write happens.
        setUploadTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? { ...t, progress: 99, phase: 'saving', etaSeconds: 0 } : t
          )
        );
      } finally {
        unsubscribeDirect?.();
      }

      // Cancelled after the last chunk must never complete the upload.
      ensureNotAborted();

      const completed = await api.completeUpload(init.uploadId);
      setItems((prev) => [...prev, completed.item]);
      setAuthStatus((prev) => (prev ? { ...prev, stats: completed.stats } : prev));
      setUploadTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? { ...t, status: 'completed', progress: 100, uploadedBytes: file.size, fileId: completed.item.id }
            : t
        )
      );
      notify(`Uploaded "${file.name}".`);
    } catch (err) {
      const isAbort = (err as Error).name === 'AbortError' || controller.signal.aborted;
      setUploadTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: isAbort ? 'cancelled' : 'error',
                error: isAbort ? 'Cancelled' : (err as Error).message,
              }
            : t
        )
      );
      if (!isAbort) notify((err as Error).message || `Upload failed for ${file.name}.`, 'error');
    } finally {
      uploadControllersRef.current.delete(taskId);
      uploadIdsRef.current.delete(taskId);
    }
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const parentTarget = section === 'drive' ? currentFolderId : null;
    // Limit concurrent file uploads (3 at a time) so uploading 50+ images
    // keeps all transfers 100% Direct over the shared 8-socket pool cleanly.
    const MAX_CONCURRENT_FILES = 3;
    let nextIdx = 0;
    const runWorker = async () => {
      while (nextIdx < files.length) {
        const idx = nextIdx;
        nextIdx += 1;
        await uploadSingleFile(files[idx], parentTarget);
      }
    };
    const workerCount = Math.min(MAX_CONCURRENT_FILES, files.length);
    for (let w = 0; w < workerCount; w += 1) {
      void runWorker();
    }
  };

  const handleChangeSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection(field === 'modifiedAt' || field === 'size' ? 'desc' : 'asc');
    }
  };

  const handleTelegramUpdated = (tg: TelegramPublicConfig) => {
    setAuthStatus((prev) => (prev ? { ...prev, telegram: tg } : prev));
  };

  if (sharedToken) {
    return (
      <SharedFileViewer
        token={sharedToken}
        onGoHome={() => {
          setSharedToken(null);
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', window.location.pathname);
          }
        }}
      />
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
          <div className="w-5 h-5 border-2 border-slate-300 dark:border-slate-700 border-t-sky-600 dark:border-t-sky-400 rounded-full animate-spin" />
          <span className="text-sm font-medium">Loading TeloDrive...</span>
        </div>
      </div>
    );
  }

  if (!authStatus || !authStatus.authenticated) {
    return (
      <VaultLockScreen
        configured={authStatus?.configured ?? false}
        source={authStatus?.source ?? 'none'}
        serverUnreachable={!authStatus}
        loginRequirements={
          authStatus?.loginRequirements ?? {
            requiresUsername: false,
            requiresCloudPassword: false,
            requiresTelegramPassword: false,
            telegramLoginAvailable: false,
          }
        }
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onLogin={handleLogin}
        onTelegramAuthorized={handleTelegramAuthorized}
      />
    );
  }

  if (pinLocked && isNativeApp() && isAppLockEnabled() && hasAppLockPin()) {
    return (
      <AppPinLockScreen
        onUnlock={() => setPinLocked(false)}
        onLogout={async () => {
          setPinLocked(false);
          await handleLockVault();
        }}
      />
    );
  }

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'drive', label: 'My Drive', icon: <HardDrive className="w-4 h-4" /> },
    { id: 'recent', label: 'Recent', icon: <Clock className="w-4 h-4" /> },
    { id: 'starred', label: 'Starred', icon: <Star className="w-4 h-4" /> },
    {
      id: 'offline',
      label: 'Offline',
      icon: <HardDriveDownload className="w-4 h-4" />,
      count: offlineEntries.length || undefined,
    },
    { id: 'shared', label: 'Shared links', icon: <Share2 className="w-4 h-4" /> },
    {
      id: 'trash',
      label: 'Trash',
      icon: <Trash2 className="w-4 h-4" />,
      count: authStatus.stats.trashedCount || undefined,
    },
  ];

  const handleSelectNav = (target: NavSection) => {
    setSection(target);
    setSelectedIds(new Set());
    setSidebarOpen(false);
    if (target === 'drive') {
      setSearchQuery('');
    }
  };

  return (
    <div
      className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#f8fafd] dark:bg-[#1b1b1b] text-slate-900 dark:text-[#e3e3e3] flex transition-colors duration-200"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFiles(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingFiles(false);
        handleFilesSelected(e.dataTransfer.files);
      }}
    >
      {/* Hidden file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Exact Google Drive-style Mobile Interface (< md) */}
      <MobileDriveView
        section={section}
        items={visibleItems}
        breadcrumbs={breadcrumbs}
        searchQuery={searchQuery}
        viewMode={viewMode}
        sortField={sortField}
        sortDirection={sortDirection}
        offlineIds={offlineIds}
        isLoading={loadingItems}
        darkMode={darkMode}
        authStatus={authStatus}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (section === 'apps') setSection('drive');
        }}
        onSelectSection={handleSelectNav}
        onNavigateFolder={(id) => {
          setCurrentFolderId(id);
          setSelectedIds(new Set());
        }}
        onChangeViewMode={setViewMode}
        onChangeSort={handleChangeSort}
        onOpenItem={handleOpenItem}
        onToggleStar={handleToggleStar}
        onToggleOffline={handleToggleOffline}
        onDownload={handleDownload}
        onRequestRename={(item) => setRenameItem(item)}
        onRequestMove={(item) => setMoveItem(item)}
        onRequestShare={(item) => setShareItem(item)}
        onRequestDetails={(item) => setDetailsItem(item)}
        onTrash={handleTrash}
        onRestore={handleRestore}
        onDeletePermanently={handleDeletePermanently}
        onTriggerUpload={() => fileInputRef.current?.click()}
        onTriggerNewFolder={() => setShowNewFolder(true)}
        onOpenSettings={() => setShowSettings(true)}
        onLock={handleLockVault}
        savedAccounts={savedAccounts}
        onRefreshAccounts={refreshSavedAccounts}
        onSwitchAccount={handleSwitchAccount}
        onAddAccount={() => setLinkTelegramState({ open: true, step: 'auth' })}
        onOpenSharedLink={(tok) => setSharedToken(tok)}
      />

      {/* Mobile sidebar backdrop (Desktop/Tablet only) */}
      {sidebarOpen && (
        <div
          className="hidden md:block fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Desktop/Tablet only - Google Drive M3 style) */}
      <aside
        aria-label="Drive navigation"
        className={`hidden md:flex fixed lg:sticky top-0 left-0 z-40 h-screen w-64 shrink-0 bg-[#f8fafd] dark:bg-[#1b1b1b] flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand */}
        <div className="px-5 h-16 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSection('drive');
              setCurrentFolderId(null);
              setSearchQuery('');
            }}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <TeloCrateLogo size="sm" />
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              TeloDrive
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* + New Button (Google Drive M3 rounded-2xl) */}
        <div className="px-3.5 pb-4 relative">
          <button
            type="button"
            onClick={() => setNewMenuOpen((o) => !o)}
            aria-expanded={newMenuOpen}
            className="inline-flex items-center gap-3 px-5 py-3.5 rounded-2xl bg-white hover:bg-[#edf2fc] dark:bg-[#37393b] dark:hover:bg-[#444746] text-slate-800 dark:text-[#e3e3e3] text-sm font-medium transition-colors shadow-md"
          >
            <Plus className="w-5 h-5" />
            <span>New</span>
          </button>

          {newMenuOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setNewMenuOpen(false)} />
              <div
                role="menu"
                className="absolute left-4 right-4 top-13 z-30 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1.5 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setShowNewFolder(true);
                  }}
                  className="w-full px-4 py-2.5 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  <FolderPlus className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>New folder</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNewMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full px-4 py-2.5 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>File upload</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 space-y-0.5 overflow-y-auto">
          {navItems.map((nav) => {
            const active = section === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => handleSelectNav(nav.id)}
                className={`w-full flex items-center justify-between gap-2 px-4 py-2 rounded-full text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#c2e7ff] dark:bg-[#004a77] text-[#001d35] dark:text-[#c2e7ff] font-medium'
                    : 'text-slate-700 dark:text-[#e3e3e3] hover:bg-slate-200/70 dark:hover:bg-white/10 font-normal'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  {nav.icon}
                  <span className="truncate">{nav.label}</span>
                </span>
                {nav.count ? (
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {nav.count}
                  </span>
                ) : null}
              </button>
            );
          })}

          {!isNativeApp() && !isDesktopApp() && (
            <>
              <div className="my-3 mx-3 border-t border-slate-200/80 dark:border-white/10" />

              <button
                type="button"
                onClick={() => handleSelectNav('apps')}
                className={`w-full flex items-center gap-3 px-4 py-2 rounded-full text-sm transition-colors whitespace-nowrap ${
                  section === 'apps'
                    ? 'bg-[#c2e7ff] dark:bg-[#004a77] text-[#001d35] dark:text-[#c2e7ff] font-medium'
                    : 'text-slate-700 dark:text-[#e3e3e3] hover:bg-slate-200/70 dark:hover:bg-white/10 font-normal'
                }`}
              >
                <Laptop className="w-4 h-4 shrink-0" />
                <span className="truncate">Apps & Mounts</span>
              </button>
            </>
          )}
        </nav>

        {/* Storage summary footer */}
        <div className="px-4 py-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
            <span className="font-medium text-slate-800 dark:text-slate-200">Storage</span>
            <span className="font-mono tabular-nums">Unlimited</span>
          </div>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed tabular-nums">
            {formatBytes(authStatus.stats.totalBytes)} across {authStatus.stats.totalFiles} files
            {' · '}
            {authStatus.stats.totalChunks} chunks
          </p>
          {authStatus.telegram.storageMode === 'telegram_mtproto' &&
          authStatus.telegram.activeChannel ? (
            <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
              <span className="truncate font-mono" title={authStatus.telegram.activeChannel.title}>
                #{authStatus.telegram.activeChannel.title}
              </span>
              <button
                type="button"
                onClick={() => setLinkTelegramState({ open: true, step: 'channels' })}
                className="text-sky-700 dark:text-sky-400 hover:underline font-medium shrink-0"
              >
                Switch
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setLinkTelegramState({ open: true, step: 'auth' })}
              className="w-full text-left text-sky-700 dark:text-sky-400 hover:underline font-medium"
            >
              Link Telegram account →
            </button>
          )}
          {offlineBytes > 0 && (
            <p className="text-sky-700 dark:text-sky-400 font-mono tabular-nums">
              {formatBytes(offlineBytes)} cached offline
            </p>
          )}
        </div>
      </aside>

      {/* Main Column (Desktop/Tablet only) */}
      <div className="hidden md:flex flex-1 min-w-0 flex-col">
        {/* Top Bar (Google Drive M3 pill search) */}
        <header className="sticky top-0 z-20 h-16 bg-[#f8fafd] dark:bg-[#1b1b1b] px-3 sm:px-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-2xl">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-full text-slate-600 dark:text-[#c4c7c5] hover:bg-slate-200/70 dark:hover:bg-white/10 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4.5 h-4.5 text-slate-500 dark:text-[#c4c7c5] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (section === 'apps') setSection('drive');
                }}
                placeholder="Search in Drive"
                aria-label="Search files and folders"
                className="w-full h-11 rounded-full bg-[#e9eef6] dark:bg-[#282a2c] pl-11 pr-4 text-sm text-slate-900 dark:text-[#e3e3e3] placeholder:text-slate-600 dark:placeholder:text-[#c4c7c5] focus:outline-none focus:bg-white dark:focus:bg-[#303134] focus:shadow-md transition-all"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton />

            {section !== 'apps' && (
              <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                  className={`p-1.5 rounded-md transition-colors ${
                    viewMode === 'list'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                  className={`p-1.5 rounded-md transition-colors ${
                    viewMode === 'grid'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Grid2X2 className="w-4 h-4" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {darkMode ? <Sun className="w-4.5 h-4.5" /> : <Moon className="w-4.5 h-4.5" />}
            </button>

            <button
              type="button"
              onClick={() => setShowSettings(true)}
              aria-label="Open settings"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Settings className="w-4.5 h-4.5" />
            </button>

            <button
              type="button"
              onClick={handleLockVault}
              aria-label="Log out"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 ml-1"
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Log out</span>
            </button>
          </div>
        </header>

        {/* Active View inside Google Drive rounded panel */}
        <main className="flex-1 min-w-0 mr-0 lg:mr-4 mb-4 rounded-2xl bg-white dark:bg-[#131314] border border-slate-200/70 dark:border-transparent overflow-x-hidden">
          {section === 'apps' ? (
            <AppsAndMountsView webdav={authStatus.webdav} onNotify={notify} />
          ) : (
            <FileBrowser
              section={section}
              items={visibleItems}
              breadcrumbs={breadcrumbs}
              viewMode={viewMode}
              sortField={sortField}
              sortDirection={sortDirection}
              typeFilter={typeFilter}
              offlineIds={offlineIds}
              selectedIds={selectedIds}
              isLoading={loadingItems}
              onNavigateFolder={(id) => {
                setCurrentFolderId(id);
                setSelectedIds(new Set());
              }}
              onOpenItem={handleOpenItem}
              onChangeSort={handleChangeSort}
              onChangeTypeFilter={setTypeFilter}
              onToggleSelect={(id) =>
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onClearSelection={() => setSelectedIds(new Set())}
              onToggleStar={handleToggleStar}
              onToggleOffline={handleToggleOffline}
              onDownload={handleDownload}
              onRequestRename={(item) => setRenameItem(item)}
              onRequestMove={(item) => setMoveItem(item)}
              onRequestShare={(item) => setShareItem(item)}
              onRequestDetails={(item) => setDetailsItem(item)}
              onTrash={handleTrash}
              onRestore={handleRestore}
              onDeletePermanently={handleDeletePermanently}
              onBulkTrash={handleBulkTrash}
              onBulkStar={handleBulkStar}
              onTriggerUpload={() => fileInputRef.current?.click()}
              onTriggerNewFolder={() => setShowNewFolder(true)}
              onOpenSharedLink={(tok) => setSharedToken(tok)}
            />
          )}
        </main>
      </div>

      {/* Drag & drop overlay */}
      {draggingFiles && (
        <div className="fixed inset-0 z-50 bg-sky-600/15 dark:bg-sky-500/15 backdrop-blur-[2px] border-2 border-dashed border-sky-500 m-3 rounded-2xl flex items-center justify-center pointer-events-none">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-8 py-6 text-center shadow-xl">
            <Upload className="w-8 h-8 text-sky-600 dark:text-sky-400 mx-auto mb-2" />
            <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Drop files to upload to {activeFolderLabel}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Large files split automatically into chunks with no size limit.
            </p>
          </div>
        </div>
      )}

      {/* Preview / Built-in Media Player */}
      {previewItem && (() => {
        const photoList = visibleItems.filter((i) => i.type === 'image' && !i.trashed);
        const photoIdx =
          previewItem.type === 'image' ? photoList.findIndex((i) => i.id === previewItem.id) : -1;
        return (
          <MediaPlayerModal
            item={previewItem}
            isOfflineCached={offlineIds.has(previewItem.id)}
            onClose={() => setPreviewItem(null)}
            onToggleOffline={handleToggleOffline}
            onDownload={handleDownload}
            onShare={(it) => setShareItem(it)}
            onMove={(it) => setMoveItem(it)}
            onPrev={photoIdx > 0 ? () => setPreviewItem(photoList[photoIdx - 1]) : undefined}
            onNext={
              photoIdx >= 0 && photoIdx < photoList.length - 1
                ? () => setPreviewItem(photoList[photoIdx + 1])
                : undefined
            }
          />
        );
      })()}

      {/* Details & Chunk Manifest Drawer */}
      <DetailsDrawer
        item={detailsItem}
        folderPath={
          detailsItem
            ? getBreadcrumbPath(items, detailsItem.parentId)
                .map((b) => b.name)
                .join(' / ')
            : 'My Drive'
        }
        isOfflineCached={detailsItem ? offlineIds.has(detailsItem.id) : false}
        onClose={() => setDetailsItem(null)}
        onToggleOffline={handleToggleOffline}
      />

      {/* Modals */}
      {showNewFolder && (
        <NameModal
          title="New folder"
          confirmLabel="Create"
          placeholder="Untitled folder"
          onConfirm={handleCreateFolder}
          onClose={() => setShowNewFolder(false)}
        />
      )}

      {renameItem && (
        <NameModal
          title="Rename item"
          initialValue={renameItem.name}
          confirmLabel="Rename"
          onConfirm={handleRename}
          onClose={() => setRenameItem(null)}
        />
      )}

      {moveItem && (
        <MoveModal
          item={moveItem}
          folders={folders}
          onMove={handleMove}
          onClose={() => setMoveItem(null)}
        />
      )}

      {shareItem && (
        <ShareModal
          item={shareItem}
          onUpdateShare={handleUpdateShare}
          onClose={() => setShareItem(null)}
        />
      )}

      {showSettings && (
        <SettingsModal
          authStatus={authStatus}
          offlineCount={offlineEntries.length}
          offlineBytes={offlineBytes}
          onClose={() => setShowSettings(false)}
          onTelegramUpdated={handleTelegramUpdated}
          onOpenLinkTelegram={(step) => {
            setShowSettings(false);
            setLinkTelegramState({ open: true, step });
          }}
          onSecurityUpdated={(patch) => {
            setAuthStatus((prev) =>
              prev
                ? {
                    ...prev,
                    accountUsername: patch.accountUsername,
                    loginRequirements: patch.loginRequirements,
                  }
                : prev
            );
          }}
          onClearOfflineCache={async () => {
            await clearAllOfflineEntries();
            await refreshOfflineEntries();
          }}
          onResetAccount={async () => {
            await clearAllOfflineEntries();
            await refreshOfflineEntries();
            setShowSettings(false);
            setItems([]);
            setSelectedIds(new Set());
            setCurrentFolderId(null);
            setPreviewItem(null);
            setDetailsItem(null);
            const status = await api.getAuthStatus();
            setAuthStatus(status);
            notify('Account deleted and all drives reset.');
          }}
          onNotify={notify}
        />
      )}

      {linkTelegramState.open && (
        <LinkTelegramModal
          telegram={authStatus.telegram}
          initialStep={linkTelegramState.step}
          onClose={() => setLinkTelegramState((prev) => ({ ...prev, open: false }))}
          onUpdated={({ telegram: updatedTg, items: updatedItems, stats: updatedStats, accountChanged }) => {
            setAuthStatus((prev) =>
              prev
                ? {
                    ...prev,
                    telegram: updatedTg,
                    stats: updatedStats ?? prev.stats,
                  }
                : prev
            );
            if (updatedItems) {
              setItems(updatedItems);
            }
            if (accountChanged) {
              setCurrentFolderId(null);
              setSelectedIds(new Set());
              if (!updatedItems) {
                void loadDrive();
              }
              void refreshSavedAccounts();
            }
          }}
          onNotify={notify}
        />
      )}

      {/* Mandatory no-phone security setup removed */}

      {/* Upload Queue Drawer */}
      <UploadQueueDrawer
        tasks={uploadTasks}
        driveTransfers={driveTransfers}
        onPauseDriveTransfers={async (paused) => {
          const desktop = (
            window as unknown as {
              __TELODRIVE_DESKTOP__?: {
                pauseDriveTransfers?: (p: boolean) => Promise<{ ok: boolean; paused?: boolean }>;
              };
            }
          ).__TELODRIVE_DESKTOP__;
          const res = await desktop?.pauseDriveTransfers?.(paused);
          if (res?.ok) {
            setDriveTransfers((prev) => ({ ...prev, paused: Boolean(res.paused) }));
            notify(res.paused ? 'Mounted drive uploads paused.' : 'Mounted drive uploads resumed.');
          }
        }}
        onCancelDriveTransfer={async (item) => {
          const desktop = (
            window as unknown as {
              __TELODRIVE_DESKTOP__?: {
                cancelDriveTransfer?: (payload: { id: number | null; name: string }) => Promise<{ ok: boolean }>;
              };
            }
          ).__TELODRIVE_DESKTOP__;
          setDriveTransfers((prev) => ({
            ...prev,
            items: prev.items.filter((i) => i.name !== item.name),
          }));
          await desktop?.cancelDriveTransfer?.(item);
          notify(`Cancelled drive upload "${item.name}".`);
        }}
        onClearDriveQueue={async () => {
          const desktop = (
            window as unknown as {
              __TELODRIVE_DESKTOP__?: { clearDriveQueue?: () => Promise<{ ok: boolean }> };
            }
          ).__TELODRIVE_DESKTOP__;
          setDriveTransfers((prev) => ({ ...prev, items: [] }));
          await desktop?.clearDriveQueue?.();
          notify('Cancelled all pending drive uploads.');
        }}
        onCancel={(id) => {
          uploadControllersRef.current.get(id)?.abort();
          // Delete the chunks already uploaded for this file on the server
          // (local chunk files + Telegram messages).
          const uploadId = uploadIdsRef.current.get(id);
          if (uploadId) {
            uploadIdsRef.current.delete(id);
            void api.cancelUpload(uploadId).catch(() => undefined);
          }
          // Let the Electron main process stop an in-flight direct chunk too.
          try {
            const desktop = (
              window as unknown as {
                __TELODRIVE_DESKTOP__?: { cancelDirectUpload?: (taskId: string) => Promise<unknown> };
              }
            ).__TELODRIVE_DESKTOP__;
            void desktop?.cancelDirectUpload?.(id);
          } catch {
            // Ignore bridge errors on web
          }
          // Show the cancel immediately instead of waiting for the network call
          // to unwind.
          setUploadTasks((prev) =>
            prev.map((t) =>
              t.id === id && (t.status === 'uploading' || t.status === 'queued')
                ? { ...t, status: 'cancelled', error: 'Cancelled', etaSeconds: null }
                : t
            )
          );
        }}
        onDismissCompleted={() =>
          setUploadTasks((prev) =>
            prev.filter((t) => t.status === 'uploading' || t.status === 'queued')
          )
        }
      />

      {/* Offline Connectivity Banner */}
      <OfflineIndicator />

      {/* Transient Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg text-xs font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'bg-rose-600 text-white'
              : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
