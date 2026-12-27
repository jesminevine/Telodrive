import React from 'react';
import { HardDriveDownload, Trash2, X } from 'lucide-react';
import type { DriveItem } from '../types/drive';
import { formatBytes, formatDuration } from '../utils/driveLogic';

interface DetailsDrawerProps {
  item: DriveItem | null;
  folderPath: string;
  isOfflineCached: boolean;
  onClose: () => void;
  onToggleOffline: (item: DriveItem) => Promise<void>;
}

export const DetailsDrawer: React.FC<DetailsDrawerProps> = ({
  item,
  folderPath,
  isOfflineCached,
  onClose,
  onToggleOffline,
}) => {
  if (!item) return null;

  return (
    <aside
      aria-label="File details and chunk manifest"
      className="fixed inset-y-0 right-0 z-40 w-full max-w-sm border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shadow-xl"
    >
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            {item.name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
            {item.type} details
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details panel"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {item.thumbnailUrl && (
          <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 aspect-video">
            <img
              src={item.thumbnailUrl}
              alt={item.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        )}

        <dl className="grid grid-cols-2 gap-y-3 gap-x-4 text-xs">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Location</dt>
            <dd className="text-slate-900 dark:text-slate-100 font-medium mt-0.5 truncate">
              {folderPath}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Size</dt>
            <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
              {item.type === 'folder' ? '—' : formatBytes(item.size)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Modified</dt>
            <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
              {new Date(item.modifiedAt).toLocaleDateString()}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Storage</dt>
            <dd className="text-slate-900 dark:text-slate-100 font-medium mt-0.5">
              {item.storageBackend === 'telegram_mtproto' ? 'Telegram channel' : 'Vault storage'}
            </dd>
          </div>
          {item.durationSec ? (
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Duration</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {formatDuration(item.durationSec)}
              </dd>
            </div>
          ) : null}
          {item.resolution ? (
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Format</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {item.resolution}
              </dd>
            </div>
          ) : null}
        </dl>

        {item.type !== 'folder' && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Offline access
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {isOfflineCached ? 'Saved in IndexedDB' : 'Online only'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onToggleOffline(item)}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
            >
              {isOfflineCached ? (
                <>
                  <Trash2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>Remove offline copy</span>
                </>
              ) : (
                <>
                  <HardDriveDownload className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Save for offline</span>
                </>
              )}
            </button>
          </div>
        )}

        {item.type !== 'folder' && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                Chunk manifest
              </h3>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {item.chunks.length} {item.chunks.length === 1 ? 'part' : 'parts'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Files are split into independent chunks so Telegram’s single-file ceiling never limits
              upload size and video players can seek by byte range.
            </p>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-left text-[11px] font-mono">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-2.5 font-medium">#</th>
                    <th className="py-2 px-2.5 font-medium">Size</th>
                    <th className="py-2 px-2.5 font-medium">Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300 tabular-nums">
                  {item.chunks.map((chunk) => (
                    <tr key={chunk.index}>
                      <td className="py-1.5 px-2.5">{chunk.index + 1}</td>
                      <td className="py-1.5 px-2.5">{formatBytes(chunk.size)}</td>
                      <td className="py-1.5 px-2.5 truncate max-w-[140px]">
                        {chunk.telegramMessageId
                          ? `TG #${chunk.telegramMessageId}`
                          : 'Local chunk'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
