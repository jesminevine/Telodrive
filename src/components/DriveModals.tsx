import React, { useState } from 'react';
import { Check, Copy, Folder, Globe, Link2, Lock, UserPlus, X } from 'lucide-react';
import type { DriveItem, ShareAccess, ShareRecipient, ShareRole } from '../types/drive';
import { isValidItemName } from '../utils/driveLogic';
import { getConfiguredServerUrl, getEnvApiBaseUrl, isDesktopApp, isNativeApp } from '../utils/platform';

interface NameModalProps {
  title: string;
  initialValue?: string;
  confirmLabel: string;
  placeholder?: string;
  onConfirm: (name: string) => Promise<void>;
  onClose: () => void;
}

export const NameModal: React.FC<NameModalProps> = ({
  title,
  initialValue = '',
  confirmLabel,
  placeholder,
  onConfirm,
  onClose,
}) => {
  const [name, setName] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = isValidItemName(name);
    if (!check.valid) {
      setError(check.reason || 'Invalid name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(name.trim());
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="modal-item-name" className="sr-only">
              Name
            </label>
            <input
              id="modal-item-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={placeholder}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            />
          </div>
          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-60"
            >
              {busy ? 'Saving...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface MoveModalProps {
  item: DriveItem;
  folders: DriveItem[];
  onMove: (targetParentId: string | null) => Promise<void>;
  onClose: () => void;
}

export const MoveModal: React.FC<MoveModalProps> = ({ item, folders, onMove, onClose }) => {
  const [selected, setSelected] = useState<string | null>(item.parentId);
  const [busy, setBusy] = useState(false);

  const available = folders.filter((f) => f.id !== item.id && !f.trashed);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Move ${item.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate pr-4">
            Move “{item.name}”
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close move modal"
            className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
          <li>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-xs text-left transition-colors ${
                selected === null
                  ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-medium'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Folder className="w-4 h-4 shrink-0" />
              <span>My Drive (root)</span>
            </button>
          </li>
          {available.map((folder) => (
            <li key={folder.id}>
              <button
                type="button"
                onClick={() => setSelected(folder.id)}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-xs text-left transition-colors ${
                  selected === folder.id
                    ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-medium'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Folder className="w-4 h-4 shrink-0" />
                <span className="truncate">{folder.name}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onMove(selected);
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-60"
          >
            Move here
          </button>
        </div>
      </div>
    </div>
  );
};

interface ShareModalProps {
  item: DriveItem;
  onUpdateShare: (patch: {
    shared: boolean;
    shareAccess: ShareAccess;
    shareRole: ShareRole;
    allowDownload?: boolean;
    sharedWith?: ShareRecipient[];
  }) => Promise<void>;
  onClose: () => void;
}

const ROLE_DESCRIPTIONS: Record<ShareRole, string> = {
  viewer: 'Anyone on the internet with the link can view & download',
  commenter: 'Anyone on the internet with the link can view & comment',
  editor: 'Anyone on the internet with the link can view, download & edit',
};

export const ShareModal: React.FC<ShareModalProps> = ({ item, onUpdateShare, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [personInput, setPersonInput] = useState('');
  const [personRole, setPersonRole] = useState<ShareRole>('viewer');
  const [personError, setPersonError] = useState<string | null>(null);

  const access: ShareAccess = item.shareAccess || (item.shared ? 'anyone' : 'restricted');
  const role: ShareRole = item.shareRole || 'viewer';
  const allowDownload: boolean = item.allowDownload !== false;
  const people: ShareRecipient[] = item.sharedWith || [];

  const shareOrigin = isNativeApp() || isDesktopApp()
    ? getConfiguredServerUrl() || window.location.origin
    : getEnvApiBaseUrl()
      ? window.location.origin
      : window.location.origin;
  const shareUrl =
    (item.shared || people.length > 0) && item.shareToken
      ? `${shareOrigin}/?share=${encodeURIComponent(item.shareToken)}`
      : '';

  const applyChange = async (
    nextAccess: ShareAccess,
    nextRole: ShareRole,
    nextPeople: ShareRecipient[] = people,
    nextAllowDownload: boolean = allowDownload
  ) => {
    setBusy(true);
    try {
      await onUpdateShare({
        shared: nextAccess === 'anyone',
        shareAccess: nextAccess,
        shareRole: nextRole,
        allowDownload: nextAllowDownload,
        sharedWith: nextPeople,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    setPersonError(null);
    const cleaned = personInput.trim();
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly.length < 6) {
      setPersonError('Enter a valid phone number (with country code).');
      return;
    }
    if (people.some((p) => p.identifier.replace(/\D/g, '') === digitsOnly)) {
      setPersonError('This phone number is already added.');
      return;
    }
    const nextPeople: ShareRecipient[] = [
      ...people,
      {
        identifier: cleaned,
        role: personRole,
        addedAt: new Date().toISOString(),
      },
    ];
    setPersonInput('');
    await applyChange(access, role, nextPeople);
  };

  const handleUpdatePersonRole = async (identifier: string, nextRole: ShareRole) => {
    const nextPeople = people.map((p) =>
      p.identifier === identifier ? { ...p, role: nextRole } : p
    );
    await applyChange(access, role, nextPeople);
  };

  const handleRemovePerson = async (identifier: string) => {
    const nextPeople = people.filter((p) => p.identifier !== identifier);
    await applyChange(access, role, nextPeople);
  };

  const copy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${item.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#1e2024] p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-medium text-slate-900 dark:text-[#e3e3e3] truncate">
            Share “{item.name}”
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="p-1.5 rounded-full text-slate-500 dark:text-[#c4c7c5] hover:bg-slate-100 dark:hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add specific people (phone number only) */}
        <form onSubmit={handleAddPerson} className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="tel"
              value={personInput}
              onChange={(e) => {
                setPersonInput(e.target.value.replace(/[^\d+\s-]/g, ''));
                if (personError) setPersonError(null);
              }}
              placeholder="Add phone (e.g. +880 1700 000000)"
              aria-label="Add phone number to share with"
              className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#131518] px-3 py-2 text-xs font-mono text-slate-900 dark:text-[#e3e3e3] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/40"
            />
            <select
              aria-label="New person role"
              value={personRole}
              onChange={(e) => setPersonRole(e.target.value as ShareRole)}
              className="rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-[#2a2d32] px-2 py-2 text-xs font-medium text-slate-800 dark:text-[#e3e3e3] focus:outline-none"
            >
              <option value="viewer" className="bg-white dark:bg-[#1e2024]">
                Viewer
              </option>
              <option value="commenter" className="bg-white dark:bg-[#1e2024]">
                Commenter
              </option>
              <option value="editor" className="bg-white dark:bg-[#1e2024]">
                Editor
              </option>
            </select>
            <button
              type="submit"
              disabled={busy}
              aria-label="Add person"
              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#8ab4f8] text-white dark:text-[#062e6f] text-xs font-semibold disabled:opacity-60 shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
          {personError && (
            <p className="text-[11px] font-medium text-rose-500">{personError}</p>
          )}
        </form>

        {/* People with access */}
        <div className="space-y-2.5 max-h-40 overflow-y-auto">
          <p className="text-sm font-medium text-slate-800 dark:text-[#e3e3e3]">
            People with access
          </p>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-sky-600 text-white text-xs font-semibold flex items-center justify-center shrink-0">
                Y
              </div>
              <span className="text-xs font-medium text-slate-900 dark:text-[#e3e3e3] truncate">
                You (owner)
              </span>
            </div>
            <span className="text-xs text-slate-500 dark:text-[#9aa0a6] shrink-0">Owner</span>
          </div>

          {people.map((person) => {
            const initial = person.identifier.replace(/^[@+]/, '')[0]?.toUpperCase() || '?';
            return (
              <div key={person.identifier} className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-[#2e3136] text-slate-700 dark:text-[#e3e3e3] text-xs font-semibold flex items-center justify-center shrink-0">
                    {initial}
                  </div>
                  <span className="text-xs text-slate-800 dark:text-[#e3e3e3] truncate">
                    {person.identifier}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <select
                    aria-label={`Role for ${person.identifier}`}
                    disabled={busy}
                    value={person.role}
                    onChange={(e) =>
                      handleUpdatePersonRole(person.identifier, e.target.value as ShareRole)
                    }
                    className="rounded-md border border-transparent hover:bg-slate-100 dark:hover:bg-white/10 bg-transparent px-1.5 py-1 text-xs font-medium text-slate-700 dark:text-[#c4c7c5] focus:outline-none cursor-pointer"
                  >
                    <option value="viewer" className="bg-white dark:bg-[#1e2024]">
                      Viewer
                    </option>
                    <option value="commenter" className="bg-white dark:bg-[#1e2024]">
                      Commenter
                    </option>
                    <option value="editor" className="bg-white dark:bg-[#1e2024]">
                      Editor
                    </option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRemovePerson(person.identifier)}
                    aria-label={`Remove ${person.identifier}`}
                    className="p-1 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* General access (Google Drive style) */}
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/10">
          <p className="text-sm font-medium text-slate-800 dark:text-[#e3e3e3]">General access</p>

          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                access === 'anyone'
                  ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                  : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-[#c4c7c5]'
              }`}
            >
              {access === 'anyone' ? <Globe className="w-4.5 h-4.5" /> : <Lock className="w-4 h-4" />}
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  aria-label="General access"
                  disabled={busy}
                  value={access}
                  onChange={(e) => applyChange(e.target.value as ShareAccess, role)}
                  className="rounded-lg border border-transparent hover:bg-slate-100 dark:hover:bg-white/10 bg-transparent px-1.5 py-1 -ml-1.5 text-sm font-medium text-slate-900 dark:text-[#e3e3e3] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/40 cursor-pointer disabled:opacity-60"
                >
                  <option value="restricted" className="bg-white dark:bg-[#1e2024]">
                    Restricted
                  </option>
                  <option value="anyone" className="bg-white dark:bg-[#1e2024]">
                    Anyone with the link
                  </option>
                </select>

                {access === 'anyone' && (
                  <select
                    aria-label="Link role"
                    disabled={busy}
                    value={role}
                    onChange={(e) => applyChange('anyone', e.target.value as ShareRole)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#2a2d32] px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-[#e3e3e3] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/40 cursor-pointer disabled:opacity-60"
                  >
                    <option value="viewer" className="bg-white dark:bg-[#1e2024]">
                      Viewer
                    </option>
                    <option value="commenter" className="bg-white dark:bg-[#1e2024]">
                      Commenter
                    </option>
                    <option value="editor" className="bg-white dark:bg-[#1e2024]">
                      Editor
                    </option>
                  </select>
                )}
              </div>

              <p className="text-xs text-slate-500 dark:text-[#9aa0a6] leading-relaxed">
                {access === 'anyone'
                  ? ROLE_DESCRIPTIONS[role]
                  : people.length > 0
                    ? 'Only people added above can open this link after signing in with Telegram.'
                    : 'Only you can open this item with your Telegram account. Add a phone number above to share privately.'}
              </p>
            </div>
          </div>
        </div>

        {/* Allow viewers to download toggle */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-white/10">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-800 dark:text-[#e3e3e3]">
              Allow viewers to download
            </p>
            <p className="text-[11px] text-slate-500 dark:text-[#9aa0a6]">
              {allowDownload
                ? 'Recipients can download a copy of this file'
                : 'View only — download button is hidden & blocked'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={allowDownload}
            disabled={busy}
            onClick={() => applyChange(access, role, people, !allowDownload)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors disabled:opacity-60 ${
              allowDownload ? 'bg-[#0b57d0] dark:bg-[#8ab4f8]' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                allowDownload ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Link box when shared (Anyone or Restricted with added people) */}
        {shareUrl && (
          <input
            type="text"
            readOnly
            value={shareUrl}
            aria-label="Share link URL"
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#131518] px-3 py-2 text-xs font-mono text-slate-700 dark:text-[#c4c7c5]"
          />
        )}

        {/* Footer buttons */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={!shareUrl}
            onClick={copy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-medium text-[#1a73e8] dark:text-[#a8c7fa] disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Link copied</span>
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5" />
                <span>Copy link</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#8ab4f8] text-white dark:text-[#062e6f] text-xs font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
