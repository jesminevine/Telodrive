import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Download,
  File,
  FileText,
  Film,
  Folder,
  FolderInput,
  HardDriveDownload,
  Image as ImageIcon,
  Info,
  Link2,
  MoreVertical,
  Music,
  Pencil,
  Play,
  RotateCcw,
  Share2,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  BreadcrumbSegment,
  DriveItem,
  DriveItemType,
  NavSection,
  SortDirection,
  SortField,
  ViewMode,
} from '../types/drive';
import { formatBytes, formatDuration } from '../utils/driveLogic';
import { extractShareToken } from '../utils/platform';

interface FileBrowserProps {
  section: NavSection;
  items: DriveItem[];
  breadcrumbs: BreadcrumbSegment[];
  viewMode: ViewMode;
  sortField: SortField;
  sortDirection: SortDirection;
  typeFilter: DriveItemType | 'all';
  offlineIds: Set<string>;
  selectedIds: Set<string>;
  isLoading: boolean;
  onNavigateFolder: (folderId: string | null) => void;
  onOpenItem: (item: DriveItem) => void;
  onChangeSort: (field: SortField) => void;
  onChangeTypeFilter: (filter: DriveItemType | 'all') => void;
  onToggleSelect: (id: string) => void;
  onClearSelection: () => void;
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
  onBulkTrash: () => Promise<void>;
  onBulkStar: () => Promise<void>;
  onTriggerUpload: () => void;
  onTriggerNewFolder: () => void;
  onOpenSharedLink?: (token: string) => void;
}

const TYPE_FILTERS: Array<{ value: DriveItemType | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'folder', label: 'Folders' },
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
  { value: 'image', label: 'Images' },
  { value: 'document', label: 'Docs' },
];

const SECTION_TITLES: Record<NavSection, string> = {
  drive: 'My Drive',
  recent: 'Recent',
  starred: 'Starred',
  offline: 'Offline cache',
  shared: 'Shared links',
  trash: 'Trash',
  apps: 'Apps & Mounts',
};

function FileIcon({ type, className = 'w-4.5 h-4.5' }: { type: DriveItemType; className?: string }) {
  switch (type) {
    case 'folder':
      return <Folder className={`${className} text-sky-600 dark:text-sky-400 fill-sky-100 dark:fill-sky-950/60`} />;
    case 'video':
      return <Film className={`${className} text-rose-600 dark:text-rose-400`} />;
    case 'audio':
      return <Music className={`${className} text-violet-600 dark:text-violet-400`} />;
    case 'image':
      return <ImageIcon className={`${className} text-emerald-600 dark:text-emerald-400`} />;
    case 'document':
      return <FileText className={`${className} text-amber-600 dark:text-amber-400`} />;
    case 'archive':
      return <Archive className={`${className} text-slate-600 dark:text-slate-400`} />;
    default:
      return <File className={`${className} text-slate-500 dark:text-slate-400`} />;
  }
}

export const FileBrowser: React.FC<FileBrowserProps> = ({
  section,
  items,
  breadcrumbs,
  viewMode,
  sortField,
  sortDirection,
  typeFilter,
  offlineIds,
  selectedIds,
  isLoading,
  onNavigateFolder,
  onOpenItem,
  onChangeSort,
  onChangeTypeFilter,
  onToggleSelect,
  onClearSelection,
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
  onBulkTrash,
  onBulkStar,
  onTriggerUpload,
  onTriggerNewFolder,
  onOpenSharedLink,
}) => {
  const [openMenu, setOpenMenu] = useState<{
    id: string;
    top: number;
    left: number;
    flipUp: boolean;
  } | null>(null);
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
    onOpenSharedLink?.(tok);
  };

  const closeMenu = () => setOpenMenu(null);

  const toggleMenu = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
    e.stopPropagation();
    if (openMenu?.id === id) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 192; // w-48
    const estimatedHeight = isTrash ? 96 : 360;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top = flipUp ? rect.top - 6 : rect.bottom + 6;
    setOpenMenu({ id, top, left, flipUp });
  };

  useEffect(() => {
    if (!openMenu) return;
    const handleDismiss = () => setOpenMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 inline ml-1" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 inline ml-1" />
    );
  };

  const renderActionMenu = (item: DriveItem) => {
    if (!openMenu || openMenu.id !== item.id) return null;
    const isOffline = offlineIds.has(item.id);

    return createPortal(
      <>
        <div className="fixed inset-0 z-40" onClick={closeMenu} />
        <div
          role="menu"
          style={{
            top: openMenu.top,
            left: openMenu.left,
            transform: openMenu.flipUp ? 'translateY(-100%)' : undefined,
          }}
          className="fixed z-50 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 text-xs"
        >
          {!isTrash ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onOpenItem(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{item.type === 'folder' ? 'Open folder' : 'Preview & stream'}</span>
              </button>
              {item.type !== 'folder' && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      onDownload(item);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      onToggleOffline(item);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <HardDriveDownload className="w-3.5 h-3.5" />
                    <span>{isOffline ? 'Remove offline' : 'Save for offline'}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onToggleStar(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Star className={`w-3.5 h-3.5 ${item.starred ? 'text-amber-500 fill-amber-500' : ''}`} />
                <span>{item.starred ? 'Remove star' : 'Add to starred'}</span>
              </button>
              {item.type !== 'folder' && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    onRequestShare(item);
                  }}
                  className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share link</span>
                </button>
              )}
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onRequestRename(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Rename</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onRequestMove(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FolderInput className="w-3.5 h-3.5" />
                <span>Move to folder</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onRequestDetails(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Info className="w-3.5 h-3.5" />
                <span>Details & chunks</span>
              </button>
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onTrash(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Move to trash</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onRestore(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onDeletePermanently(item);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete permanently</span>
              </button>
            </>
          )}
        </div>
      </>,
      document.body
    );
  };

  return (
    <div className="px-3 sm:px-7 py-4 sm:py-5 space-y-4 sm:space-y-5 w-full max-w-full overflow-x-hidden">
      {/* Breadcrumb + Type Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <nav aria-label="Breadcrumb" className="flex items-center flex-wrap gap-1 min-w-0">
          {section === 'drive' ? (
            breadcrumbs.map((seg, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={seg.id ?? 'root'}>
                  {idx > 0 && (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateFolder(seg.id)}
                    className={`font-display text-lg sm:text-xl tracking-tight rounded-md px-1.5 py-0.5 transition-colors truncate max-w-[220px] ${
                      isLast
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    {seg.name}
                  </button>
                </React.Fragment>
              );
            })
          ) : (
            <h1 className="font-display text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-white px-1">
              {SECTION_TITLES[section]}
            </h1>
          )}
        </nav>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-x-auto max-w-full">
          {TYPE_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => onChangeTypeFilter(f.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                typeFilter === f.value
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Open Shared Link bar (Shared tab) */}
      {section === 'shared' && onOpenSharedLink && (
        <form
          onSubmit={handleOpenPastedLink}
          className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-[#1e2024] p-3.5 space-y-2"
        >
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pasteLink}
                onChange={(e) => {
                  setPasteLink(e.target.value);
                  if (pasteError) setPasteError(null);
                }}
                placeholder="Paste a shared link or token to open…"
                aria-label="Paste shared link"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131518] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-[#e3e3e3] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/40"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#0b57d0] hover:bg-[#1a73e8] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Open link
            </button>
          </div>
          {pasteError && <p className="text-[11px] font-medium text-rose-500">{pasteError}</p>}
        </form>
      )}

      {/* Multi-select Bulk Toolbar */}
      {selectedIds.size > 0 && !isTrash && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/80 dark:bg-sky-950/50 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-sky-900 dark:text-sky-200 tabular-nums">
              {selectedIds.size} selected
            </span>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-sky-700 dark:text-sky-300 hover:underline"
            >
              Clear
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBulkStar}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
            >
              <Star className="w-3.5 h-3.5" />
              <span>Star</span>
            </button>
            <button
              type="button"
              onClick={onBulkTrash}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Move to trash</span>
            </button>
          </div>
        </div>
      )}

      {/* Loading skeleton */}
      {isLoading ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="h-12 px-4 flex items-center gap-4 animate-pulse">
              <div className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-3.5 w-48 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="ml-auto h-3 w-16 rounded bg-slate-200 dark:bg-slate-800" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        /* Empty state */
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 py-16 px-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Folder className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {section === 'offline'
                ? 'No offline files saved yet'
                : section === 'trash'
                  ? 'Trash is empty'
                  : section === 'starred'
                    ? 'No starred items'
                    : section === 'shared'
                      ? 'No active share links'
                      : 'This folder is empty'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
              {section === 'offline'
                ? 'Open a file menu and choose “Save for offline” to store a copy in IndexedDB for instant offline access.'
                : section === 'drive'
                  ? 'Drag and drop files of any size anywhere here, or upload directly using the button below.'
                  : 'Items matching this view will appear here automatically.'}
            </p>
          </div>
          {section === 'drive' && (
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onTriggerUpload}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload files</span>
              </button>
              <button
                type="button"
                onClick={onTriggerNewFolder}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
              >
                <Folder className="w-3.5 h-3.5" />
                <span>New folder</span>
              </button>
            </div>
          )}
        </div>
      ) : viewMode === 'list' ? (
        /* Google Drive Material 3 Borderless Table View */
        <div className="overflow-hidden min-h-[240px]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/10 text-xs font-medium text-slate-600 dark:text-[#c4c7c5]">
                  <th className="w-10 py-3 pl-4 pr-2">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => onChangeSort('name')}
                      className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      Name{renderSortIcon('name')}
                    </button>
                  </th>
                  <th className="py-3 px-3 hidden sm:table-cell">
                    <button
                      type="button"
                      onClick={() => onChangeSort('modifiedAt')}
                      className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      Modified{renderSortIcon('modifiedAt')}
                    </button>
                  </th>
                  <th className="py-3 px-3 hidden md:table-cell text-right">
                    <button
                      type="button"
                      onClick={() => onChangeSort('size')}
                      className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      Size{renderSortIcon('size')}
                    </button>
                  </th>
                  <th className="py-3 px-3 hidden lg:table-cell">Chunks</th>
                  <th className="py-3 pr-4 pl-2 text-right w-24">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-white/10 text-sm">
                {items.map((item) => {
                  const selected = selectedIds.has(item.id);
                  const isOffline = offlineIds.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      className={`group transition-colors ${
                        selected
                          ? 'bg-[#c2e7ff]/60 dark:bg-[#004a77]'
                          : 'hover:bg-slate-100/80 dark:hover:bg-white/5'
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2 align-middle">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => onToggleSelect(item.id)}
                          aria-label={`Select ${item.name}`}
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-sky-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2 align-middle max-w-[260px] sm:max-w-md">
                        <button
                          type="button"
                          onClick={() => onOpenItem(item)}
                          className="w-full text-left flex items-center gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 rounded"
                        >
                          <FileIcon type={item.type} className="w-5 h-5 shrink-0" />
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 align-middle hidden sm:table-cell font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {new Date(item.modifiedAt).toLocaleDateString()}
                      </td>
                      <td className="py-2.5 px-3 align-middle hidden md:table-cell font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums text-right whitespace-nowrap">
                        {item.type === 'folder' ? '—' : formatBytes(item.size)}
                      </td>
                      <td className="py-2.5 px-3 align-middle hidden lg:table-cell text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {item.type === 'folder' ? (
                          'Folder'
                        ) : (
                          <span>
                            {item.chunks.length} {item.chunks.length === 1 ? 'part' : 'parts'}
                            {isOffline ? ' · Offline' : ''}
                            {item.shared ? ' · Shared' : ''}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 pl-2 align-middle text-right">
                        <div className="relative inline-flex items-center justify-end gap-0.5">
                          {!isTrash && (
                            <button
                              type="button"
                              onClick={() => onToggleStar(item)}
                              aria-label={item.starred ? `Unstar ${item.name}` : `Star ${item.name}`}
                              className={`p-1.5 rounded-lg transition-colors ${
                                item.starred
                                  ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                                  : 'text-slate-400 opacity-70 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                              }`}
                            >
                              <Star className={`w-4 h-4 ${item.starred ? 'fill-amber-500' : ''}`} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => toggleMenu(e, item.id)}
                            aria-label={`More actions for ${item.name}`}
                            aria-expanded={openMenu?.id === item.id}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                          {renderActionMenu(item)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Google Drive-style Grid View: Compact Folders row + Files thumbnail grid */
        <div className="space-y-6">
          {items.some((i) => i.type === 'folder') && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400 px-0.5">
                Folders
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {items
                  .filter((i) => i.type === 'folder')
                  .map((item) => {
                    const selected = selectedIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className={`group relative rounded-xl border transition-colors bg-white dark:bg-slate-900 px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                          selected
                            ? 'border-sky-500 ring-1 ring-sky-500/30'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenItem(item)}
                          aria-label={`Open folder ${item.name}`}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 rounded"
                        >
                          <FileIcon type="folder" className="w-5 h-5 shrink-0" />
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </span>
                        </button>
                        <div className="relative shrink-0">
                          <button
                            type="button"
                            onClick={(e) => toggleMenu(e, item.id)}
                            aria-label={`More actions for ${item.name}`}
                            aria-expanded={openMenu?.id === item.id}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                          {renderActionMenu(item)}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>
          )}

          {items.some((i) => i.type !== 'folder') && (
            <section className="space-y-2.5">
              {items.some((i) => i.type === 'folder') && (
                <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400 px-0.5">
                  Files
                </h2>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {items
                  .filter((i) => i.type !== 'folder')
                  .map((item) => {
                    const isOffline = offlineIds.has(item.id);
                    const selected = selectedIds.has(item.id);

                    return (
                      <div
                        key={item.id}
                        className={`group relative rounded-xl border transition-colors bg-white dark:bg-slate-900 flex flex-col ${
                          selected
                            ? 'border-sky-500 ring-1 ring-sky-500/30'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenItem(item)}
                          aria-label={`Open ${item.name}`}
                          className="w-full aspect-[16/10] bg-slate-100 dark:bg-slate-950 rounded-t-[11px] overflow-hidden relative flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                        >
                          {item.thumbnailUrl ? (
                            <>
                              <img
                                src={item.thumbnailUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                              />
                              {item.type === 'video' && (
                                <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent flex items-end justify-between p-3 text-white">
                                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                    <Play className="w-3.5 h-3.5 fill-white" />
                                    <span>Play</span>
                                  </span>
                                  {item.durationSec ? (
                                    <span className="font-mono text-xs tabular-nums">
                                      {formatDuration(item.durationSec)}
                                    </span>
                                  ) : null}
                                </div>
                              )}
                            </>
                          ) : (
                            <FileIcon type={item.type} className="w-10 h-10" />
                          )}
                        </button>

                        <div className="p-3.5 flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenItem(item)}
                            className="min-w-0 text-left flex-1"
                          >
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                              {formatBytes(item.size)} · {item.chunks.length}{' '}
                              {item.chunks.length === 1 ? 'part' : 'parts'}
                              {isOffline ? ' · Offline' : ''}
                            </p>
                          </button>

                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={(e) => toggleMenu(e, item.id)}
                              aria-label={`More actions for ${item.name}`}
                              aria-expanded={openMenu?.id === item.id}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            {renderActionMenu(item)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
