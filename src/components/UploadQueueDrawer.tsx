import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, FileUp, X, AlertCircle } from 'lucide-react';
import type { UploadTask } from '../types/drive';
import { formatBytes, formatDuration } from '../utils/driveLogic';

interface UploadQueueDrawerProps {
  tasks: UploadTask[];
  onCancel: (id: string) => void;
  onDismissCompleted: () => void;
}

export const UploadQueueDrawer: React.FC<UploadQueueDrawerProps> = ({
  tasks,
  onCancel,
  onDismissCompleted,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (tasks.length === 0) return null;

  const activeCount = tasks.filter((t) => t.status === 'uploading' || t.status === 'queued').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;

  return (
    <aside
      aria-label="Upload progress"
      className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
        <div className="min-w-0 flex items-center gap-2">
          <FileUp className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {activeCount > 0
              ? `Uploading ${activeCount} ${activeCount === 1 ? 'file' : 'files'}`
              : `${completedCount} upload${completedCount === 1 ? '' : 's'} finished`}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand uploads' : 'Collapse uploads'}
            className="p-1 rounded text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {activeCount === 0 && (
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
        <ul className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
