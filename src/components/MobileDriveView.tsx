import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Cloud,
  Download,
  File,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Grid2X2,
  HardDrive,
  HardDriveDownload,
  Home,
  Image as ImageIcon,
  Info,
  Link2,
  List,
  Lock,
  Menu,
  Moon,
  MoreVertical,
  Music,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Star,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthStatus,
  BreadcrumbSegment,
  DriveItem,
  DriveItemType,
  NavSection,
  SortDirection,
  SortField,
  TelegramChannelInfo,
  ViewMode,
} from '../types/drive';
import { formatBytes } from '../utils/driveLogic';
import { extractShareToken } from '../utils/platform';

export interface SavedAccountSummary {
  id: string;
  firstName: string;
  lastName?: string;
  username?: string | null;
  phoneMasked?: string | null;
  activeChannel?: TelegramChannelInfo | null;
  addedAt: string;
}

interface MobileDriveViewProps {
  section: NavSection;
  items: DriveItem[];
  breadcrumbs: BreadcrumbSegment[];
  searchQuery: string;
  viewMode: ViewMode;
  sortField: SortField;
  sortDirection: SortDirection;
  offlineIds: Set<string>;
  isLoading: boolean;
  darkMode: boolean;
  authStatus: AuthStatus;
  onToggleTheme: () => void;
  onSearchChange: (q: string) => void;
  onSelectSection: (section: NavSection) => void;
  onNavigateFolder: (folderId: string | null) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeSort: (field: SortField) => void;
  onOpenItem: (item: DriveItem) => void;
  onToggleStar: (item: DriveItem) => Promise<void>;
  onToggleOffline: (item: DriveItem) => Promise<void>;
  onDownload: (item: DriveItem) => Promise<void>;
  onRequestRename: (item: DriveItem) => void;
  onRequestMove: (item: DriveItem) => void;
  onRequestShare: (item: DriveItem) => void;
  onRequestDetails: (item: DriveItem) => void;
  onTrash: (item: DriveItem) => Promise<void>;
  onRestore: (item: DriveItem) => Promise<void>;
  onDeletePermanently: (item: DriveItem) => Promise<void>;
  onTriggerUpload: () => void;
  onTriggerNewFolder: () => void;
  onOpenSettings: () => void;
  onLock: () => Promise<void>;
  savedAccounts: SavedAccountSummary[];
  onRefreshAccounts: () => Promise<void>;
  onSwitchAccount: (accountId: string) => Promise<void>;
  onAddAccount: () => void;
  onOpenSharedLink: (token: string) => void;
}

function MobileFileBadge({ type }: { type: DriveItemType }) {
  if (type === 'folder') {
    return (
      <div className="w-10 h-10 flex items-center justify-center shrink-0">
        <Folder className="w-8 h-8 text-slate-500 dark:text-slate-300 fill-slate-500 dark:fill-slate-300" />
      </div>
    );
  }
  const map: Record<Exclude<DriveItemType, 'folder'>, { bg: string; icon: React.ReactNode }> = {
    video: {
      bg: 'bg-rose-500/15 dark:bg-[#2a1b1d]',
      icon: <Film className="w-5 h-5 text-rose-500" />,
    },
    audio: {
      bg: 'bg-violet-500/15 dark:bg-[#221c2e]',
      icon: <Music className="w-5 h-5 text-violet-400" />,
    },
    image: {
      bg: 'bg-emerald-500/15 dark:bg-[#162922]',
      icon: <ImageIcon className="w-5 h-5 text-emerald-400" />,
    },
    document: {
      bg: 'bg-blue-500/15 dark:bg-[#162436]',
      icon: <FileText className="w-5 h-5 text-blue-500" />,
    },
    archive: {
      bg: 'bg-amber-500/15 dark:bg-[#2b2416]',
      icon: <Archive className="w-5 h-5 text-amber-400" />,
    },
    other: {
      bg: 'bg-slate-200 dark:bg-[#1f242d]',
      icon: <File className="w-5 h-5 text-slate-500 dark:text-slate-300" />,
    },
  };
  const cfg = map[type];
  return (
    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${cfg.bg}`}>
      {cfg.icon}
    </div>
  );
}

function formatMobileDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export const MobileDriveView: React.FC<MobileDriveViewProps> = ({
  section,
  items,
  breadcrumbs,
  searchQuery,
  viewMode,
  sortField,
  sortDirection,
  offlineIds,
  isLoading,
  darkMode,
  authStatus,
  onToggleTheme,
  onSearchChange,
  onSelectSection,
  onNavigateFolder,
  onChangeViewMode,
  onChangeSort,
  onOpenItem,
  onToggleStar,
  onToggleOffline,
  onDownload,
  onRequestRename,
  onRequestMove,
  onRequestShare,
  onRequestDetails,
  onTrash,
  onRestore,
  onDeletePermanently,
  onTriggerUpload,
  onTriggerNewFolder,
  onOpenSettings,
  onLock,
  savedAccounts,
  onRefreshAccounts,
  onSwitchAccount,
  onAddAccount,
  onOpenSharedLink,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [menuItem, setMenuItem] = useState<DriveItem | null>(null);
  const [pasteLink, setPasteLink] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const isTrash = section === 'trash';

  const handleOpenPastedLink = (e: React.FormEvent) => {
    e.preventDefault();
    setPasteError(null);
    const tok = extractShareToken(pasteLink);
    if (!tok) {
      setPasteError('Paste a valid TeloDrive share link or token.');
      return;
    }
    setPasteLink('');
    onOpenSharedLink(tok);
  };

  const openAccountSwitcher = () => {
    setAccountSheetOpen(true);
    onRefreshAccounts().catch(() => undefined);
  };

  useEffect(() => {
    if (!menuItem && !fabOpen && !drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuItem(null);
        setFabOpen(false);
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuItem, fabOpen, drawerOpen]);

  const avatarInitial =
    authStatus.telegram.account?.firstName?.[0]?.toUpperCase() ||
    authStatus.accountUsername?.[0]?.toUpperCase() ||
    'T';

  const activeBottomTab =
    section === 'recent'
      ? 'recent'
      : section === 'starred'
        ? 'starred'
        : section === 'shared'
          ? 'shared'
          : 'drive';

  const currentFolderName =
    section === 'drive' && breadcrumbs.length > 1
      ? breadcrumbs[breadcrumbs.length - 1].name
      : null;

  return (
    <div className="md:hidden min-h-screen w-full max-w-[100vw] overflow-x-hidden bg-white dark:bg-[#0e1013] text-slate-900 dark:text-[#e3e3e3] flex flex-col">
      {/* Top Pill Search Bar (Google Drive M3 style) */}
      <header className="sticky top-0 z-20 bg-white dark:bg-[#0e1013] px-3 pt-2.5 pb-1.5">
        <div className="h-12 rounded-full bg-slate-100 dark:bg-[#1e2024] px-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-700 dark:text-[#e3e3e3] active:bg-slate-200 dark:active:bg-white/10 shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-500 dark:text-[#9aa0a6] absolute left-0.5 top-1/2 -translate-y-1/2 pointer-events-none hidden" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search in Drive"
              aria-label="Search in Drive"
              className="w-full bg-transparent text-[15px] text-slate-900 dark:text-[#e3e3e3] placeholder:text-slate-500 dark:placeholder:text-[#9aa0a6] focus:outline-none truncate"
            />
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Light mode' : 'Dark mode'}
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 dark:text-[#c4c7c5] active:bg-slate-200 dark:active:bg-white/10 shrink-0"
          >
            {darkMode ? <Sun className="w-4.5 h-4.5" /> : <Moon className="w-4.5 h-4.5" />}
          </button>

          <button
            type="button"
            onClick={openAccountSwitcher}
            aria-label="Switch account"
            className="w-8 h-8 rounded-full bg-sky-600 text-white text-xs font-semibold flex items-center justify-center shrink-0 mr-1"
          >
            {avatarInitial}
          </button>
        </div>
      </header>

      {/* Sub-tabs bar (Google Drive style: My Drive | Offline, or Suggested | Recent) */}
      {(section === 'drive' || section === 'offline' || section === 'recent') && (
        <div className="grid grid-cols-2 border-b border-slate-200 dark:border-[#2a2d32] bg-white dark:bg-[#0e1013] sticky top-[64px] z-10">
          {section === 'recent' ? (
            <>
              <button
                type="button"
                onClick={() => onSelectSection('recent')}
                className="relative py-3 text-sm font-medium text-[#1a73e8] dark:text-[#8ab4f8]"
              >
                Suggested
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-20 h-[3px] rounded-t-full bg-[#1a73e8] dark:bg-[#8ab4f8]" />
              </button>
              <button
                type="button"
                onClick={() => onSelectSection('drive')}
                className="relative py-3 text-sm font-medium text-slate-500 dark:text-[#9aa0a6]"
              >
                My Drive
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSelectSection('drive')}
                className={`relative py-3 text-sm font-medium ${
                  section === 'drive'
                    ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                    : 'text-slate-500 dark:text-[#9aa0a6]'
                }`}
              >
                My Drive
                {section === 'drive' && (
                  <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-20 h-[3px] rounded-t-full bg-[#1a73e8] dark:bg-[#8ab4f8]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onSelectSection('offline')}
                className={`relative py-3 text-sm font-medium ${
                  section === 'offline'
                    ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                    : 'text-slate-500 dark:text-[#9aa0a6]'
                }`}
              >
                Offline
                {section === 'offline' && (
                  <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-16 h-[3px] rounded-t-full bg-[#1a73e8] dark:bg-[#8ab4f8]" />
                )}
              </button>
            </>
          )}
        </div>
      )}

      {/* Non-tab section header (Starred / Shared / Trash) */}
      {(section === 'starred' || section === 'shared' || section === 'trash') && (
        <div className="px-4 pt-3 pb-2 border-b border-slate-200 dark:border-[#2a2d32] space-y-2.5">
          <h1 className="text-base font-semibold capitalize">{section}</h1>
          {section === 'shared' && (
            <form onSubmit={handleOpenPastedLink} className="space-y-1.5 pb-1">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={pasteLink}
                    onChange={(e) => {
                      setPasteLink(e.target.value);
                      if (pasteError) setPasteError(null);
                    }}
                    placeholder="Paste shared link to open…"
                    aria-label="Paste shared link"
                    className="w-full rounded-full border border-slate-300 dark:border-[#3a3d42] bg-slate-100 dark:bg-[#1e2024] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-[#e3e3e3] placeholder:text-slate-500 dark:placeholder:text-[#9aa0a6] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/40"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full bg-[#0b57d0] active:bg-[#0842a0] text-white text-xs font-semibold shrink-0"
                >
                  Open
                </button>
              </div>
              {pasteError && (
                <p className="text-[11px] font-medium text-rose-500 px-2">{pasteError}</p>
              )}
            </form>
          )}
        </div>
      )}

      {/* Breadcrumb back button when inside a folder */}
      {currentFolderName && (
        <div className="px-3 pt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const parent = breadcrumbs[breadcrumbs.length - 2];
              onNavigateFolder(parent ? parent.id : null);
            }}
            className="text-xs font-medium text-[#1a73e8] dark:text-[#8ab4f8] px-2 py-1 rounded-full bg-sky-50 dark:bg-[#1a2942]"
          >
            ← Back
          </button>
          <span className="text-sm font-medium truncate">{currentFolderName}</span>
        </div>
      )}

      {/* Sort + List/Grid Toggle Row (exact Google Drive style) */}
      <div className="px-4 py-3 flex items-center justify-between gap-2">
        {section === 'recent' ? (
          <span className="text-[15px] font-medium text-slate-800 dark:text-[#e3e3e3]">Files</span>
        ) : (
          <button
            type="button"
            onClick={() => onChangeSort(sortField === 'name' ? 'name' : 'name')}
            className="inline-flex items-center gap-2 text-[15px] font-medium text-slate-800 dark:text-[#e3e3e3]"
          >
            <span>{sortField === 'modifiedAt' ? 'Modified' : sortField === 'size' ? 'Size' : 'Name'}</span>
            <span className="w-7 h-7 rounded-full bg-[#1a73e8] dark:bg-[#0b57d0] text-white flex items-center justify-center">
              {sortDirection === 'asc' ? (
                <ArrowUp className="w-4 h-4" />
              ) : (
                <ArrowDown className="w-4 h-4" />
              )}
            </span>
          </button>
        )}

        {/* Pill List / Grid toggle */}
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeViewMode('list')}
            aria-label="List view"
            className={`w-12 h-8 rounded-full flex items-center justify-center transition-colors ${
              viewMode === 'list'
                ? 'bg-[#c2e7ff] dark:bg-[#7fcfff] text-[#001d35]'
                : 'bg-slate-200/80 dark:bg-[#0b3c5d]/70 text-slate-700 dark:text-[#c2e7ff]'
            }`}
          >
            <List className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('grid')}
            aria-label="Grid view"
            className={`w-12 h-8 rounded-full flex items-center justify-center transition-colors ${
              viewMode === 'grid'
                ? 'bg-[#c2e7ff] dark:bg-[#7fcfff] text-[#001d35]'
                : 'bg-slate-200/80 dark:bg-[#0b3c5d]/70 text-slate-700 dark:text-[#c2e7ff]'
            }`}
          >
            <Grid2X2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 px-2 pb-28 w-full max-w-full overflow-x-hidden">
        {isLoading ? (
          <div className="space-y-3 px-2 pt-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-[#1a1c20] animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="py-20 px-6 text-center space-y-2">
            <Folder className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {section === 'trash'
                ? 'Trash is empty'
                : section === 'offline'
                  ? 'No offline files yet'
                  : section === 'starred'
                    ? 'No starred files'
                    : section === 'shared'
                      ? 'No shared links'
                      : 'No files yet'}
            </p>
            <p className="text-xs text-slate-500 dark:text-[#9aa0a6]">
              Tap the + button below to upload files or create a folder.
            </p>
          </div>
        ) : viewMode === 'list' ? (
          <div className="space-y-0.5">
            {items.map((item) => {
              const isOffline = offlineIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3.5 px-2.5 py-2.5 rounded-xl active:bg-slate-100 dark:active:bg-[#1e2024]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenItem(item)}
                    className="flex items-center gap-3.5 flex-1 min-w-0 text-left"
                  >
                    <MobileFileBadge type={item.type} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-normal text-slate-900 dark:text-[#e3e3e3] truncate leading-snug">
                        {item.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-[#9aa0a6] truncate mt-0.5 flex items-center gap-1.5">
                        {item.shared && <Users className="w-3 h-3 shrink-0" />}
                        <span>
                          {section === 'recent' ? 'You modified • ' : 'Modified '}
                          {formatMobileDate(item.modifiedAt)}
                          {isOffline ? ' • Offline' : ''}
                        </span>
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMenuItem(item)}
                    aria-label={`More actions for ${item.name}`}
                    className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 dark:text-[#c4c7c5] active:bg-slate-200 dark:active:bg-white/10 shrink-0"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          /* Clean 2-column Grid View */
          <div className="grid grid-cols-2 gap-3 px-2">
            {items.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl bg-slate-100/90 dark:bg-[#181a1e] border border-slate-200/70 dark:border-[#2a2d32] overflow-hidden flex flex-col"
              >
                <div className="flex items-center justify-between gap-1 px-2.5 pt-2 pb-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenItem(item)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    <span className="text-xs font-medium text-slate-900 dark:text-[#e3e3e3] truncate">
                      {item.name}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuItem(item)}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 dark:text-[#c4c7c5] shrink-0"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenItem(item)}
                  className="aspect-[4/3] w-full flex items-center justify-center bg-white/60 dark:bg-[#111317] overflow-hidden"
                >
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      alt={item.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <MobileFileBadge type={item.type} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Google Drive Blue Rounded-Square '+' FAB */}
      <button
        type="button"
        onClick={() => setFabOpen(true)}
        aria-label="Create or upload"
        className="fixed right-4 bottom-20 z-30 w-14 h-14 rounded-2xl bg-[#0b57d0] hover:bg-[#0842a0] active:scale-95 text-white shadow-xl flex items-center justify-center transition-transform"
      >
        <Plus className="w-7 h-7" />
      </button>

      {/* Google Drive Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-[#16181c] border-t border-slate-200 dark:border-[#2a2d32] h-16 px-2"
      >
        <div className="grid grid-cols-4 h-full">
          {(
            [
              { id: 'recent', label: 'Home', icon: Home },
              { id: 'starred', label: 'Starred', icon: Star },
              { id: 'shared', label: 'Shared', icon: Users },
              { id: 'drive', label: 'Files', icon: Folder },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeBottomTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  onSelectSection(id);
                  if (id !== 'drive') onNavigateFolder(null);
                }}
                className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium"
              >
                <span
                  className={`px-4 py-1 rounded-full transition-colors ${
                    active
                      ? 'bg-[#c2e7ff] dark:bg-[#004a77] text-[#001d35] dark:text-[#c2e7ff]'
                      : 'text-slate-600 dark:text-[#c4c7c5]'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </span>
                <span
                  className={
                    active
                      ? 'text-slate-900 dark:text-[#c2e7ff] font-semibold'
                      : 'text-slate-600 dark:text-[#c4c7c5]'
                  }
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Google Drive Slide-out Navigation Drawer */}
      {drawerOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setDrawerOpen(false)}
            />
            <aside className="relative z-10 w-[80vw] max-w-[300px] h-full bg-white dark:bg-[#1e2024] text-slate-900 dark:text-[#e3e3e3] flex flex-col shadow-2xl">
              <div className="px-5 py-4 flex items-center justify-between border-b border-slate-200 dark:border-[#2e3136]">
                <span className="font-display text-xl font-medium tracking-tight">TeloDrive</span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="p-1.5 rounded-full text-slate-500 dark:text-[#c4c7c5]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
                {[
                  { label: 'My Drive', icon: HardDrive, action: () => onSelectSection('drive') },
                  { label: 'Recent', icon: Clock, action: () => onSelectSection('recent') },
                  { label: 'Offline', icon: HardDriveDownload, action: () => onSelectSection('offline') },
                  { label: 'Trash', icon: Trash2, action: () => onSelectSection('trash') },
                ].map(({ label, icon: Icon, action }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      action();
                    }}
                    className="w-full px-4 py-3 rounded-full flex items-center gap-4 text-[15px] text-left hover:bg-slate-100 dark:hover:bg-white/10"
                  >
                    <Icon className="w-5 h-5 text-slate-600 dark:text-[#c4c7c5]" />
                    <span>{label}</span>
                  </button>
                ))}

                <div className="my-2 border-t border-slate-200 dark:border-[#2e3136]" />

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    openAccountSwitcher();
                  }}
                  className="w-full px-4 py-3 rounded-full flex items-center gap-4 text-[15px] text-left hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <Users className="w-5 h-5 text-slate-600 dark:text-[#c4c7c5]" />
                  <span>Switch account</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full px-4 py-3 rounded-full flex items-center gap-4 text-[15px] text-left hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <Settings className="w-5 h-5 text-slate-600 dark:text-[#c4c7c5]" />
                  <span>Settings</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onLock();
                  }}
                  className="w-full px-4 py-3 rounded-full flex items-center gap-4 text-[15px] text-left hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <Lock className="w-5 h-5 text-slate-600 dark:text-[#c4c7c5]" />
                  <span>Log out</span>
                </button>
              </div>

              <div className="px-5 py-4 border-t border-slate-200 dark:border-[#2e3136] space-y-2.5">
                <div className="flex items-center gap-3 text-sm font-medium">
                  <Cloud className="w-5 h-5 text-slate-600 dark:text-[#c4c7c5]" />
                  <span>Storage</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#3a3d42] overflow-hidden">
                  <div className="h-full w-1/4 rounded-full bg-[#8ab4f8]" />
                </div>
                <p className="text-xs text-slate-500 dark:text-[#9aa0a6]">
                  {formatBytes(authStatus.stats.totalBytes)} used · Unlimited Telegram
                </p>
              </div>
            </aside>
          </div>,
          document.body
        )}

      {/* Create New Bottom Sheet */}
      {accountSheetOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end">
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setAccountSheetOpen(false)}
            />
            <div className="relative z-10 w-full rounded-t-3xl bg-white dark:bg-[#1e2024] text-slate-900 dark:text-[#e3e3e3] px-4 pt-4 pb-8 shadow-2xl max-h-[82vh] overflow-y-auto">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mb-4" />
              <div className="flex items-center justify-between px-2 mb-3">
                <p className="text-base font-semibold">Telegram accounts</p>
                <button
                  type="button"
                  onClick={() => setAccountSheetOpen(false)}
                  className="p-1.5 rounded-full text-slate-500 dark:text-[#c4c7c5]"
                  aria-label="Close account switcher"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-1.5">
                {savedAccounts.length === 0 && authStatus.telegram.account && (
                  <div className="flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-sky-500/10 dark:bg-[#2a3b4e]/60">
                    <div className="w-10 h-10 rounded-full bg-sky-600 text-white text-sm font-semibold flex items-center justify-center shrink-0">
                      {avatarInitial}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">
                        {[
                          authStatus.telegram.account.firstName,
                          authStatus.telegram.account.lastName,
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-[#9aa0a6] truncate">
                        {authStatus.telegram.account.phoneMasked ||
                          authStatus.telegram.activeChannel?.title ||
                          'Active'}
                      </p>
                    </div>
                    <Check className="w-4.5 h-4.5 text-sky-500 shrink-0" />
                  </div>
                )}

                {savedAccounts.map((acc) => {
                  const isActive =
                    String(acc.id) === String(authStatus.telegram.account?.id || '');
                  const fullName =
                    [acc.firstName, acc.lastName].filter(Boolean).join(' ') || 'Telegram User';
                  const initial = fullName[0]?.toUpperCase() || 'T';
                  const busy = switchingId === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      disabled={isActive || Boolean(switchingId)}
                      onClick={async () => {
                        setSwitchingId(acc.id);
                        try {
                          await onSwitchAccount(acc.id);
                          setAccountSheetOpen(false);
                        } finally {
                          setSwitchingId(null);
                        }
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors ${
                        isActive
                          ? 'bg-sky-500/10 dark:bg-[#2a3b4e]/60'
                          : 'hover:bg-slate-100 dark:hover:bg-white/5 active:bg-slate-200 dark:active:bg-white/10'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-full bg-sky-600 text-white text-sm font-semibold flex items-center justify-center shrink-0">
                        {initial}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold truncate">{fullName}</p>
                        <p className="text-xs text-slate-500 dark:text-[#9aa0a6] truncate">
                          {acc.phoneMasked ||
                            (acc.username ? `@${acc.username}` : acc.activeChannel?.title || '')}
                        </p>
                      </div>
                      {busy ? (
                        <span className="text-xs text-sky-500 font-medium shrink-0">
                          Switching…
                        </span>
                      ) : isActive ? (
                        <Check className="w-4.5 h-4.5 text-sky-500 shrink-0" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 pt-3 border-t border-slate-200 dark:border-[#2e3136] space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    onAddAccount();
                  }}
                  className="w-full px-3 py-3 rounded-2xl flex items-center gap-3 text-sm font-medium hover:bg-slate-100 dark:hover:bg-white/10 text-left"
                >
                  <UserPlus className="w-5 h-5 text-sky-600 dark:text-[#8ab4f8]" />
                  <span>Add another Telegram account</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full px-3 py-3 rounded-2xl flex items-center gap-3 text-sm font-medium hover:bg-slate-100 dark:hover:bg-white/10 text-left"
                >
                  <Settings className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                  <span>Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    onLock();
                  }}
                  className="w-full px-3 py-3 rounded-2xl flex items-center gap-3 text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-left"
                >
                  <Lock className="w-5 h-5" />
                  <span>Log out</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Create New Bottom Sheet */}
      {fabOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end">
            <div className="fixed inset-0 bg-black/50" onClick={() => setFabOpen(false)} />
            <div className="relative z-10 w-full rounded-t-3xl bg-white dark:bg-[#1e2024] text-slate-900 dark:text-[#e3e3e3] px-5 pt-4 pb-8 shadow-2xl">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mb-4" />
              <p className="text-sm font-semibold text-center mb-5">Create new</p>
              <div className="grid grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setFabOpen(false);
                    onTriggerNewFolder();
                  }}
                  className="flex flex-col items-center gap-2 py-4 rounded-2xl bg-slate-100 dark:bg-[#2a2d32] active:scale-95 transition-transform"
                >
                  <FolderPlus className="w-6 h-6 text-[#8ab4f8]" />
                  <span className="text-xs font-medium">Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFabOpen(false);
                    onTriggerUpload();
                  }}
                  className="flex flex-col items-center gap-2 py-4 rounded-2xl bg-slate-100 dark:bg-[#2a2d32] active:scale-95 transition-transform"
                >
                  <Upload className="w-6 h-6 text-[#8ab4f8]" />
                  <span className="text-xs font-medium">Upload</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* File 3-Dot Action Bottom Sheet */}
      {menuItem &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end">
            <div className="fixed inset-0 bg-black/50" onClick={() => setMenuItem(null)} />
            <div className="relative z-10 w-full rounded-t-3xl bg-white dark:bg-[#1e2024] text-slate-900 dark:text-[#e3e3e3] px-2 pt-4 pb-6 shadow-2xl max-h-[80vh] overflow-y-auto">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto mb-3" />
              <div className="flex items-center gap-3 px-4 pb-3 border-b border-slate-200 dark:border-[#2e3136]">
                <MobileFileBadge type={menuItem.type} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold truncate">{menuItem.name}</p>
                  <p className="text-xs text-slate-500 dark:text-[#9aa0a6]">
                    {menuItem.type === 'folder' ? 'Folder' : formatBytes(menuItem.size)}
                  </p>
                </div>
              </div>

              <div className="py-1 text-sm">
                {!isTrash ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onOpenItem(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                    >
                      <Play className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                      <span>{menuItem.type === 'folder' ? 'Open folder' : 'Open / Preview'}</span>
                    </button>
                    {menuItem.type !== 'folder' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const it = menuItem;
                            setMenuItem(null);
                            onDownload(it);
                          }}
                          className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                        >
                          <Download className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const it = menuItem;
                            setMenuItem(null);
                            onToggleOffline(it);
                          }}
                          className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                        >
                          <HardDriveDownload className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                          <span>
                            {offlineIds.has(menuItem.id)
                              ? 'Remove offline copy'
                              : 'Make available offline'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const it = menuItem;
                            setMenuItem(null);
                            onRequestShare(it);
                          }}
                          className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                        >
                          <Share2 className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                          <span>Share</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onToggleStar(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                    >
                      <Star
                        className={`w-5 h-5 ${
                          menuItem.starred
                            ? 'text-amber-400 fill-amber-400'
                            : 'text-slate-500 dark:text-[#c4c7c5]'
                        }`}
                      />
                      <span>{menuItem.starred ? 'Remove from Starred' : 'Add to Starred'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onRequestRename(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                    >
                      <Pencil className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onRequestMove(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                    >
                      <FolderInput className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                      <span>Move</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onRequestDetails(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                    >
                      <Info className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                      <span>Details</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onTrash(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left text-rose-500 active:bg-rose-500/10"
                    >
                      <Trash2 className="w-5 h-5" />
                      <span>Remove</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onRestore(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left active:bg-slate-100 dark:active:bg-white/10"
                    >
                      <RotateCcw className="w-5 h-5 text-slate-500 dark:text-[#c4c7c5]" />
                      <span>Restore</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const it = menuItem;
                        setMenuItem(null);
                        onDeletePermanently(it);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-4 text-left text-rose-500 active:bg-rose-500/10"
                    >
                      <Trash2 className="w-5 h-5" />
                      <span>Delete forever</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
