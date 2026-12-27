import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  File,
  FileText,
  Film,
  Image as ImageIcon,
  Lock,
  Music,
  Pencil,
  X,
} from 'lucide-react';
import { formatBytes } from '../utils/driveLogic';
import { getSessionToken } from '../services/api';
import { resolveApiUrl } from '../utils/platform';
import { TeloCrateLogo } from './TeloCrateLogo';

interface SharedFileInfo {
  id: string;
  name: string;
  type: string;
  mimeType: string;
  size: number;
  modifiedAt: string;
  shareAccess: 'anyone' | 'restricted';
  shareRole: 'viewer' | 'commenter' | 'editor';
  allowDownload?: boolean;
}

interface SharedFileViewerProps {
  token: string;
  onGoHome: () => void;
}

export const SharedFileViewer: React.FC<SharedFileViewerProps> = ({ token, onGoHome }) => {
  const [info, setInfo] = useState<SharedFileInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const sessionTok = getSessionToken();
  const baseStreamUrl = resolveApiUrl(`/api/share/${encodeURIComponent(token)}`);
  const rawStreamUrl = sessionTok
    ? `${baseStreamUrl}?st=${encodeURIComponent(sessionTok)}`
    : baseStreamUrl;
  const downloadUrl = sessionTok
    ? `${baseStreamUrl}?download=1&st=${encodeURIComponent(sessionTok)}`
    : `${baseStreamUrl}?download=1`;

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      setRequiresAuth(false);
      try {
        const headers: Record<string, string> = {};
        if (sessionTok) headers.Authorization = `Bearer ${sessionTok}`;
        const res = await fetch(resolveApiUrl(`/api/share/${encodeURIComponent(token)}/info`), {
          cache: 'no-store',
          headers,
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            requiresAuth?: boolean;
          };
          if (active && (res.status === 401 || body.requiresAuth)) {
            setRequiresAuth(true);
          }
          throw new Error(body.error || 'This shared link is unavailable or restricted.');
        }
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error(
            'This share link is pointing to the app window instead of the server. Open it on http://192.168.0.188:3000 or copy a fresh link.'
          );
        }
        const data = (await res.json()) as SharedFileInfo;
        if (active) {
          setInfo(data);
          setDraftName(data.name);
        }
      } catch (err) {
        if (active) setError((err as Error).message || 'Could not open shared file.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [token, sessionTok]);

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!info || !draftName.trim()) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionTok) headers.Authorization = `Bearer ${sessionTok}`;
      const res = await fetch(resolveApiUrl(`/api/share/${encodeURIComponent(token)}`), {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: draftName.trim() }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Could not rename file.');
      }
      const updated = (await res.json()) as SharedFileInfo;
      setInfo(updated);
      setDraftName(updated.name);
      setEditing(false);
      setSaveMessage('Filename updated.');
      setTimeout(() => setSaveMessage(null), 2200);
    } catch (err) {
      setSaveMessage((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const renderIcon = () => {
    switch (info?.type) {
      case 'image':
        return <ImageIcon className="w-5 h-5 text-emerald-500" />;
      case 'video':
        return <Film className="w-5 h-5 text-rose-500" />;
      case 'audio':
        return <Music className="w-5 h-5 text-violet-400" />;
      case 'document':
        return <FileText className="w-5 h-5 text-sky-500" />;
      default:
        return <File className="w-5 h-5 text-slate-400" />;
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#131314] text-[#e3e3e3] flex flex-col">
      {/* Top Bar */}
      <header className="h-16 px-4 sm:px-6 border-b border-white/10 bg-[#1b1b1b] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2 shrink-0 hover:opacity-90"
          >
            <TeloCrateLogo size="sm" />
            <span className="font-display text-base font-semibold text-white hidden sm:inline">
              TeloDrive
            </span>
          </button>

          {info && (
            <div className="flex items-center gap-2 min-w-0 pl-2 border-l border-white/10">
              {renderIcon()}
              {editing ? (
                <form onSubmit={handleRename} className="flex items-center gap-1.5 min-w-0">
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    autoFocus
                    className="w-44 sm:w-64 rounded-lg border border-white/20 bg-[#131314] px-2.5 py-1 text-sm text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    aria-label="Save name"
                    className="p-1.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setDraftName(info.name);
                    }}
                    aria-label="Cancel rename"
                    className="p-1.5 rounded-full hover:bg-white/10 text-slate-300"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <>
                  <span className="text-sm font-medium text-white truncate">{info.name}</span>
                  {info.shareRole === 'editor' && (
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      aria-label="Rename shared file"
                      className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {info && (
            <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium capitalize bg-white/10 text-[#c4c7c5]">
              {info.shareRole}
            </span>
          )}
          {info && info.allowDownload !== false ? (
            <a
              href={downloadUrl}
              download={info.name}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0b57d0] hover:bg-[#1a73e8] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </a>
          ) : info ? (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-[11px] font-medium text-[#9aa0a6] whitespace-nowrap">
              <Lock className="w-3 h-3" />
              <span>No download</span>
            </span>
          ) : null}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-8">
        {loading ? (
          <div className="text-center space-y-3">
            <div className="w-8 h-8 border-2 border-white/20 border-t-sky-400 rounded-full animate-spin mx-auto" />
            <p className="text-xs text-[#9aa0a6]">Opening shared file…</p>
          </div>
        ) : error || !info ? (
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1e2024] p-7 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center mx-auto text-[#9aa0a6]">
              <Lock className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-lg font-semibold text-white">
                {requiresAuth ? 'Sign in required' : 'Access unavailable'}
              </h1>
              <p className="text-xs text-[#9aa0a6] leading-relaxed">
                {error || 'This link is restricted or has been disabled by the owner.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onGoHome}
              className="px-5 py-2 rounded-full bg-[#0b57d0] hover:bg-[#1a73e8] text-white text-xs font-semibold"
            >
              {requiresAuth ? 'Sign in to TeloDrive' : 'Go to TeloDrive'}
            </button>
          </div>
        ) : (
          <div className="w-full max-w-4xl flex flex-col items-center gap-4">
            {saveMessage && (
              <p className="text-xs font-medium text-sky-400">{saveMessage}</p>
            )}

            {info.type === 'image' ? (
              <img
                src={rawStreamUrl}
                alt={info.name}
                onContextMenu={(e) => {
                  if (info.allowDownload === false) e.preventDefault();
                }}
                draggable={info.allowDownload !== false}
                className="max-h-[72vh] w-auto rounded-2xl object-contain bg-black/40 border border-white/10 shadow-2xl"
              />
            ) : info.type === 'video' ? (
              <video
                src={rawStreamUrl}
                controls
                controlsList={info.allowDownload === false ? 'nodownload' : undefined}
                onContextMenu={(e) => {
                  if (info.allowDownload === false) e.preventDefault();
                }}
                playsInline
                preload="metadata"
                className="w-full max-h-[72vh] rounded-2xl bg-black border border-white/10 shadow-2xl"
              />
            ) : info.type === 'audio' ? (
              <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1e2024] p-8 space-y-4 text-center">
                <Music className="w-12 h-12 text-violet-400 mx-auto" />
                <p className="text-sm font-medium text-white truncate">{info.name}</p>
                <audio
                  src={rawStreamUrl}
                  controls
                  controlsList={info.allowDownload === false ? 'nodownload' : undefined}
                  className="w-full"
                />
              </div>
            ) : (
              <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1e2024] p-8 space-y-4 text-center">
                {renderIcon()}
                <p className="text-sm font-medium text-white truncate">{info.name}</p>
                <p className="text-xs text-[#9aa0a6]">
                  {formatBytes(info.size)} · {info.mimeType || 'File'}
                </p>
                {info.allowDownload !== false ? (
                  <a
                    href={downloadUrl}
                    download={info.name}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0b57d0] hover:bg-[#1a73e8] text-white text-xs font-semibold"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download file</span>
                  </a>
                ) : (
                  <p className="text-xs text-[#9aa0a6]">
                    The owner has disabled downloads for this file.
                  </p>
                )}
              </div>
            )}

            <p className="text-xs text-[#9aa0a6] tabular-nums">
              {formatBytes(info.size)} · Shared as{' '}
              <span className="capitalize text-[#e3e3e3]">{info.shareRole}</span> · Modified{' '}
              {new Date(info.modifiedAt).toLocaleDateString()}
            </p>
          </div>
        )}
      </main>
    </div>
  );
};
