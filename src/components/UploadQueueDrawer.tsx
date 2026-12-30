import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileUp,
  HardDrive,
  Pause,
  Play,
  X,
  AlertCircle,
} from 'lucide-react';
import type { UploadTask } from '../types/drive';
import { formatBytes, formatDuration } from '../utils/driveLogic';

export interface DriveTransferItem {
  id: number | null;
  name: string;
  size: number;
  bytes: number;
  percentage: number;
  speed: number;
  eta: number | null;
  uploading: boolean;
}

export interface DriveTransferState {
  active: boolean;
  letter: string | null;
  paused: boolean;
  items: DriveTransferItem[];
}

interface UploadQueueDrawerProps {
  tasks: UploadTask[];
  onCancel: (id: string) => void;
  onDismissCompleted: () => void;
  driveTransfers?: DriveTransferState;
  onPauseDriveTransfers?: (paused: boolean) => void;
  onCancelDriveTransfer?: (item: { id: number | null; name: string }) => void;
  onClearDriveQueue?: () => void;
}

export const UploadQueueDrawer: React.FC<UploadQueueDrawerProps> = ({
  tasks,
  onCancel,
  onDismissCompleted,
  driveTransfers,
  onPauseDriveTransfers,
  onCancelDriveTransfer,
  onClearDriveQueue,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  const driveItems = driveTransfers?.items ?? [];
  if (tasks.length === 0 && driveItems.length === 0) return null;

  const activeCount = tasks.filter((t) => t.status === 'uploading' || t.status === 'queued').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const totalActive = activeCount + driveItems.length;
  const drivePaused = Boolean(driveTransfers?.paused);

  return (
    <aside
      aria-label="Upload progress"
      className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
        <div className="min-w-0 flex items-center gap-2">
          {activeCount > 0 || driveItems.length === 0 ? (
            <FileUp className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          ) : (
            <HardDrive className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          )}
          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {totalActive > 0
              ? `Uploading ${totalActive} ${totalActive === 1 ? 'file' : 'files'}${
                  driveItems.length > 0 && drivePaused ? ' · Paused' : ''
                }`
              : `${completedCount} upload${completedCount === 1 ? '' : 's'} finished`}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {driveItems.length > 0 && onPauseDriveTransfers && (
            <button
              type="button"
              onClick={() => onPauseDriveTransfers(!drivePaused)}
              aria-label={drivePaused ? 'Resume drive uploads' : 'Pause drive uploads'}
              title={drivePaused ? 'Resume drive uploads' : 'Pause drive uploads'}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              {drivePaused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-amber-500" />
                  <span>Pause</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand uploads' : 'Collapse uploads'}
            className="p-1 rounded text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {totalActive === 0 && (
            <button
              type="button"
              onClick={onDismissCompleted}
              aria-label="Close upload panel"
              className="p-1 rounded text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {driveItems.length > 0 && (
            <li className="px-4 py-1.5 bg-slate-50/70 dark:bg-slate-950/40 flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Mounted drive {driveTransfers?.letter ? `${driveTransfers.letter}:` : ''}
                {drivePaused ? ' (Paused)' : ''}
              </span>
              {driveItems.length > 1 && onClearDriveQueue && (
                <button
                  type="button"
                  onClick={onClearDriveQueue}
                  className="text-[10px] font-medium text-rose-500 hover:underline"
                >
                  Cancel all
                </button>
              )}
            </li>
          )}

          {driveItems.map((item) => (
            <li key={`drive-${item.id ?? item.name}`} className="px-4 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                  {item.name}
                </p>
                {onCancelDriveTransfer && (
                  <button
                    type="button"
                    onClick={() => onCancelDriveTransfer({ id: item.id, name: item.name })}
                    aria-label={`Cancel drive upload ${item.name}`}
                    className="text-xs text-slate-400 hover:text-rose-500 shrink-0"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-150 ${
                    drivePaused ? 'bg-amber-500' : 'bg-sky-600 dark:bg-sky-500'
                  }`}
                  style={{ width: `${Math.max(4, Math.min(100, item.percentage))}%` }}
                />
              </div>

              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {drivePaused ? 'Paused' : item.uploading ? 'Syncing to drive' : 'Queued'}
                {item.size > 0 ? ` · ${formatBytes(item.bytes)} / ${formatBytes(item.size)}` : ''}
                {!drivePaused && item.speed > 0 ? ` · ${formatBytes(item.speed)}/s` : ''}
                {!drivePaused && typeof item.eta === 'number' && item.eta >= 0
                  ? ` · ETA ${formatDuration(item.eta)}`
                  : ''}
              </p>
            </li>
          ))}

          {tasks.map((task) => (
            <li key={task.id} className="px-4 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                  {task.fileName}
                </p>
                {task.status === 'uploading' || task.status === 'queued' ? (
                  <button
                    type="button"
                    onClick={() => onCancel(task.id)}
                    aria-label={`Cancel upload ${task.fileName}`}
                    className="text-xs text-slate-400 hover:text-rose-500 shrink-0"
                  >
                    Cancel
                  </button>
                ) : task.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
              </div>

              {(task.status === 'uploading' || task.status === 'queued') && (
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-sky-600 dark:bg-sky-500 transition-[width] duration-150"
                    style={{ width: `${Math.max(4, Math.min(100, task.progress))}%` }}
                  />
                </div>
              )}

              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {task.status === 'error'
                  ? task.error || 'Upload failed'
                  : task.status === 'cancelled'
                    ? 'Cancelled'
                    : task.status === 'completed'
                      ? `${formatBytes(task.size)} · ${task.totalChunks} ${task.totalChunks === 1 ? 'chunk' : 'chunks'}${task.transport ? ` · ${task.transport === 'direct' ? 'Direct' : 'Relay'}` : ''}`
                      : `${task.phase === 'saving' ? 'Saving to Telegram' : 'Uploading'} · Chunk ${Math.min(task.currentChunk, task.totalChunks)}/${task.totalChunks} · ${formatBytes(task.uploadedBytes)} / ${formatBytes(task.size)}${task.speedBytesPerSec > 0 ? ` · ${formatBytes(task.speedBytesPerSec)}/s` : ''}${typeof task.etaSeconds === 'number' && task.etaSeconds >= 0 ? ` · ETA ${formatDuration(task.etaSeconds)}` : ''}${task.transport ? ` · ${task.transport === 'direct' ? 'Direct' : 'Relay'}` : ''}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
};
