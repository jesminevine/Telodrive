import React, { useEffect, useState } from 'react';
import { ArrowLeft, HardDrive, Lock, QrCode, RefreshCw, Send, Trash2, X } from 'lucide-react';
import type { AuthStatus, TelegramPublicConfig } from '../types/drive';
import { api, getSessionToken, setSessionToken, updateRememberLoginPreference } from '../services/api';
import { formatBytes } from '../utils/driveLogic';
import {
  APP_VERSION,
  APP_VERSION_CODE,
  fetchApi,
  hasAppLockPin,
  isAppLockEnabled,
  isDesktopApp,
  isNativeApp,
  isRememberLoginEnabled,
  isValidAppPin,
  resolveApiUrl,
  setAppLockEnabled,
  setAppLockPin,
} from '../utils/platform';

interface SettingsModalProps {
  authStatus: AuthStatus;
  offlineCount: number;
  offlineBytes: number;
  onClose: () => void;
  onTelegramUpdated: (tg: TelegramPublicConfig) => void;
  onOpenLinkTelegram: (step: 'auth' | 'channels') => void;
  onSecurityUpdated: (patch: {
    accountUsername: string | null;
    loginRequirements: AuthStatus['loginRequirements'];
  }) => void;
  onClearOfflineCache: () => Promise<void>;
  onResetAccount: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  authStatus,
  offlineCount,
  offlineBytes,
  onClose,
  onTelegramUpdated,
  onOpenLinkTelegram,
  onSecurityUpdated,
  onClearOfflineCache,
  onResetAccount,
  onNotify,
}) => {
  const [tab, setTab] = useState<'telegram' | 'security' | 'offline'>('telegram');

  // Telegram storage settings
  const [chunkMb, setChunkMb] = useState(() => {
    const saved = Math.max(1, Math.round(authStatus.telegram.chunkSizeBytes / (1024 * 1024)));
    return [50, 128, 250, 330].includes(saved) ? saved : 128;
  });
  const [encryptUploads, setEncryptUploads] = useState(
    Boolean(authStatus.telegram.encryptUploads)
  );
  const [tgBusy, setTgBusy] = useState(false);
  const [tgMessage, setTgMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // Password change settings
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMessage, setPwMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // No-phone login credentials (other computers)
  const [secUsername, setSecUsername] = useState(authStatus.accountUsername || '');
  const [secCloudPassword, setSecCloudPassword] = useState('');
  const [secTelegramPassword, setSecTelegramPassword] = useState('');
  const [secCurrentPassword, setSecCurrentPassword] = useState('');
  const [secClearUsername, setSecClearUsername] = useState(false);
  const [secClearCloud, setSecClearCloud] = useState(false);
  const [secClearTelegram, setSecClearTelegram] = useState(false);
  const [secBusy, setSecBusy] = useState(false);
  const [secMessage, setSecMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // Remember cloud-password-only mode state
  const [rememberBusy, setRememberBusy] = useState(false);
  const [rememberMessage, setRememberMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // Account & drive reset state
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Mobile App Lock (4-6 digit PIN; OFF by default; user turns ON manually)
  const [appLockOn, setAppLockOn] = useState<boolean>(
    () => isAppLockEnabled() && hasAppLockPin()
  );
  const [showPinForm, setShowPinForm] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const runningNative = isNativeApp();
  const runningDesktop = isDesktopApp();
  const supportsInAppUpdate = runningNative || runningDesktop;

  // Web only: "Remember login on this browser" (keep session after browser close)
  const [rememberLogin, setRememberLogin] = useState<boolean>(() => isRememberLoginEnabled());
  const handleToggleRememberLogin = () => {
    const next = !rememberLogin;
    setRememberLogin(next);
    updateRememberLoginPreference(next);
    onNotify(
      next
        ? 'You will stay signed in on this browser even after closing it.'
        : 'You will be signed out when closing the browser.'
    );
  };

  // Windows Desktop File Explorer mount & auto-start settings
  const [driveLetter, setDriveLetter] = useState('T');
  const [driveMounted, setDriveMounted] = useState(false);
  const [drivePassword, setDrivePassword] = useState('');
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [autoStartOn, setAutoStartOn] = useState(false);
  const [autoMountOn, setAutoMountOn] = useState(false);

  const getDesktopBridge = () =>
    (
      window as unknown as {
        __TELODRIVE_DESKTOP__?: {
          getDesktopSettings?: () => Promise<{
            driveLetter: string;
            autoStart: boolean;
            autoMount: boolean;
            serverUrl: string;
            webdavUser: string;
            hasPassword: boolean;
            mounted: boolean;
          }>;
          saveDesktopSettings?: (patch: Record<string, unknown>) => Promise<unknown>;
          mountDrive?: (opts: {
            driveLetter: string;
            password?: string;
          }) => Promise<{ ok: boolean; message?: string; error?: string; letter?: string }>;
          unmountDrive?: (
            letter: string
          ) => Promise<{ ok: boolean; message?: string; error?: string }>;
          getMountStatus?: (letter: string) => Promise<{ mounted: boolean }>;
          openDriveInExplorer?: (letter: string) => Promise<{ ok: boolean; error?: string }>;
          installUpdate?: (url: string) => Promise<{ ok: boolean }>;
        };
      }
    ).__TELODRIVE_DESKTOP__;

  useEffect(() => {
    if (!runningDesktop) return;
    const bridge = getDesktopBridge();
    bridge
      ?.getDesktopSettings?.()
      .then((s) => {
        if (!s) return;
        setDriveLetter(s.driveLetter || 'T');
        setAutoStartOn(Boolean(s.autoStart));
        setAutoMountOn(Boolean(s.autoMount));
        setDriveMounted(Boolean(s.mounted));
      })
      .catch(() => {});
  }, [runningDesktop]);

  const handleMountDrive = async () => {
    const bridge = getDesktopBridge();
    if (!bridge?.mountDrive) return;
    setDriveBusy(true);
    setDriveMessage(null);
    try {
      const sessionTok = getSessionToken() || '';
      const passToUse = drivePassword.trim() || sessionTok;
      const res = await bridge.mountDrive({
        driveLetter,
        ...(passToUse ? { password: passToUse } : {}),
      });
      if (res.ok) {
        setDriveMounted(true);
        setDriveMessage(res.message || `Mounted at ${driveLetter}:`);
        onNotify(`Mounted TeloDrive at ${driveLetter}:`);
      } else {
        setDriveMessage(res.error || 'Could not mount drive.');
        onNotify(res.error || 'Could not mount drive.', 'error');
      }
    } finally {
      setDriveBusy(false);
    }
  };

  const handleUnmountDrive = async () => {
    const bridge = getDesktopBridge();
    if (!bridge?.unmountDrive) return;
    setDriveBusy(true);
    setDriveMessage(null);
    try {
      const res = await bridge.unmountDrive(driveLetter);
      if (res.ok) {
        setDriveMounted(false);
        setDriveMessage(res.message || `Unmounted ${driveLetter}:`);
        onNotify(`Unmounted ${driveLetter}:`);
      } else {
        setDriveMessage(res.error || 'Could not unmount drive.');
      }
    } finally {
      setDriveBusy(false);
    }
  };

  const handleToggleAutoStart = async () => {
    const next = !autoStartOn;
    setAutoStartOn(next);
    await getDesktopBridge()?.saveDesktopSettings?.({ autoStart: next });
    onNotify(
      next
        ? 'TeloDrive will start in the background when Windows boots.'
        : 'Windows auto-start turned OFF.'
    );
  };

  const handleToggleAutoMount = async () => {
    const next = !autoMountOn;
    setAutoMountOn(next);
    await getDesktopBridge()?.saveDesktopSettings?.({ autoMount: next, driveLetter });
    onNotify(
      next
        ? `Drive ${driveLetter}: will mount automatically on startup.`
        : 'Auto-mount on startup turned OFF.'
    );
  };

  const handleChangeDriveLetter = async (nextLetter: string) => {
    setDriveLetter(nextLetter);
    setDriveMessage(null);
    await getDesktopBridge()?.saveDesktopSettings?.({ driveLetter: nextLetter });
    const status = await getDesktopBridge()?.getMountStatus?.(nextLetter);
    setDriveMounted(Boolean(status?.mounted));
  };

  // In-app Android / Windows updater state
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    latestVersion: string;
    latestVersionCode: number;
    releaseNotes: string;
    available: boolean;
    sizeBytes: number;
    downloadUrl: string | null;
  } | null>(null);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);

  const handleCheckUpdate = async () => {
    setUpdateChecking(true);
    setUpdateMessage(null);
    try {
      const endpoint = runningDesktop ? '/api/app/update/windows' : '/api/app/update';
      const res = await fetchApi(endpoint, { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not reach update server.');
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Update server needs a restart to enable Windows updates.');
      }
      const data = await res.json();
      const available = Boolean(runningDesktop ? data.exeAvailable : data.apkAvailable);
      setUpdateInfo({
        latestVersion: data.latestVersion || APP_VERSION,
        latestVersionCode: Number(data.latestVersionCode || APP_VERSION_CODE),
        releaseNotes: data.releaseNotes || '',
        available,
        sizeBytes: Number(data.sizeBytes || 0),
        downloadUrl: data.downloadUrl || null,
      });
      if (available && Number(data.latestVersionCode) > APP_VERSION_CODE) {
        setUpdateMessage(`New version v${data.latestVersion} is ready to install.`);
      } else if (available) {
        setUpdateMessage(`You are on the latest version (v${APP_VERSION}).`);
      } else {
        setUpdateMessage(
          runningDesktop
            ? 'No Windows installer update found on the server yet.'
            : 'No APK update found on the server yet.'
        );
      }
    } catch (err) {
      setUpdateMessage((err as Error).message || 'Update check failed.');
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.downloadUrl) return;
    const fullUrl = resolveApiUrl(updateInfo.downloadUrl);
    if (runningDesktop) {
      const desktop = (
        window as unknown as {
          __TELODRIVE_DESKTOP__?: { installUpdate?: (url: string) => Promise<{ ok: boolean }> };
        }
      ).__TELODRIVE_DESKTOP__;
      if (typeof desktop?.installUpdate === 'function') {
        setUpdateInstalling(true);
        setUpdateMessage('Downloading Windows installer... TeloDrive will restart to install.');
        onNotify('Downloading Windows update...');
        try {
          await desktop.installUpdate(fullUrl);
        } catch (err) {
          setUpdateMessage((err as Error).message || 'Failed to download/launch update.');
          setUpdateInstalling(false);
        }
        return;
      }
    }
    const updater = (
      window as unknown as { TeloDriveUpdater?: { installApk?: (url: string) => void } }
    ).TeloDriveUpdater;
    if (typeof updater?.installApk === 'function') {
      updater.installApk(fullUrl);
      onNotify('Downloading update inside TeloDrive...');
    } else {
      window.location.href = fullUrl;
    }
  };

  const handleToggleAppLock = () => {
    if (appLockOn) {
      setAppLockOn(false);
      setAppLockEnabled(false);
      setShowPinForm(false);
      setPinInput('');
      setPinConfirm('');
      setPinError(null);
      onNotify('App Lock turned OFF.');
    } else {
      setShowPinForm(true);
      setPinInput('');
      setPinConfirm('');
      setPinError(null);
    }
  };

  const handleSavePin = (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (!isValidAppPin(pinInput)) {
      setPinError('PIN must be 4 to 6 digits (numbers only).');
      return;
    }
    if (pinInput !== pinConfirm) {
      setPinError('PINs do not match.');
      return;
    }
    setAppLockPin(pinInput);
    setAppLockOn(true);
    setShowPinForm(false);
    setPinInput('');
    setPinConfirm('');
    const current = getSessionToken();
    if (current) setSessionToken(current);
    onNotify('App Lock ON. Your account stays signed in — PIN required on reopen.');
  };

  const handleSaveChunkSize = async (e: React.FormEvent) => {
    e.preventDefault();
    setTgBusy(true);
    setTgMessage(null);
    try {
      const updated = await api.saveTelegramConfig({
        chunkSizeBytes: chunkMb * 1024 * 1024,
        encryptUploads,
      });
      onTelegramUpdated(updated);
      const label = chunkMb >= 1024 ? `${(chunkMb / 1024).toFixed(0)} GB` : `${chunkMb} MB`;
      setTgMessage({
        text: `Saved. New uploads use ${label} chunks (${encryptUploads ? 'encrypted' : 'unencrypted'}).`,
        ok: true,
      });
    } catch (err) {
      setTgMessage({ text: (err as Error).message, ok: false });
    } finally {
      setTgBusy(false);
    }
  };

  const hasLocalPassword =
    authStatus.source === 'env' || authStatus.loginRequirements?.hasLocalPassword !== false;

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMessage(null);
    if (newPassword.length < 6) {
      setPwMessage({ text: 'New password must be at least 6 characters.', ok: false });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMessage({ text: 'New passwords do not match.', ok: false });
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.changePassword(hasLocalPassword ? currentPassword : '', newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (res.loginRequirements) {
        onSecurityUpdated({
          accountUsername: authStatus.accountUsername || null,
          loginRequirements: res.loginRequirements,
        });
      }
      setPwMessage({
        text: hasLocalPassword
          ? 'Vault password updated. Other sessions have been signed out.'
          : 'Vault password created! You can now add no-phone login credentials below.',
        ok: true,
      });
      onNotify(hasLocalPassword ? 'Vault password updated.' : 'Vault password created.');
    } catch (err) {
      setPwMessage({ text: (err as Error).message, ok: false });
    } finally {
      setPwBusy(false);
    }
  };

  const handleSaveSecurityCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecMessage(null);
    if (!secCurrentPassword) {
      setSecMessage({ text: 'Enter your current vault password to save these changes.', ok: false });
      return;
    }
    if (secCloudPassword && secCloudPassword.length < 6) {
      setSecMessage({ text: 'Cloud password must be at least 6 characters.', ok: false });
      return;
    }
    if (secTelegramPassword && secTelegramPassword.length < 6) {
      setSecMessage({ text: 'Telegram password must be at least 6 characters.', ok: false });
      return;
    }
    setSecBusy(true);
    try {
      const res = await api.saveSecurityCredentials({
        currentPassword: secCurrentPassword,
        accountUsername: secClearUsername ? undefined : secUsername.trim() || undefined,
        cloudPassword: secClearCloud ? undefined : secCloudPassword || undefined,
        telegramPassword: secClearTelegram ? undefined : secTelegramPassword || undefined,
        clearUsername: secClearUsername,
        clearCloudPassword: secClearCloud,
        clearTelegramPassword: secClearTelegram,
      });
      onSecurityUpdated({
        accountUsername: res.accountUsername,
        loginRequirements: res.loginRequirements,
      });
      setSecUsername(res.accountUsername || '');
      setSecCloudPassword('');
      setSecTelegramPassword('');
      setSecCurrentPassword('');
      setSecClearUsername(false);
      setSecClearCloud(false);
      setSecClearTelegram(false);
      setSecMessage({
        text: 'No-phone sign-in credentials saved.',
        ok: true,
      });
      onNotify('No-phone sign-in credentials updated.');
    } catch (err) {
      setSecMessage({ text: (err as Error).message, ok: false });
    } finally {
      setSecBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="TeloDrive settings"
      className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center bg-white dark:bg-[#0e1013] sm:bg-black/50 sm:dark:bg-black/50 sm:backdrop-blur-[2px] p-0 sm:p-4"
    >
      <div className="w-full h-full sm:h-auto sm:max-w-xl rounded-none sm:rounded-xl border-0 sm:border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0e1013] sm:dark:bg-slate-900 shadow-none sm:shadow-xl overflow-hidden flex flex-col max-h-none sm:max-h-[88vh]">
        <div className="flex items-center justify-between gap-3 px-3 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="sm:hidden p-2 -ml-1 rounded-full text-slate-700 dark:text-slate-200 active:bg-slate-100 dark:active:bg-white/10"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="font-display text-xl sm:text-base font-normal sm:font-semibold text-slate-900 dark:text-white truncate">
              Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="hidden sm:inline-flex p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented tabs */}
        <div className="px-4 sm:px-6 pt-3 sm:pt-4 shrink-0">
          <div className="flex sm:inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setTab('telegram')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'telegram'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Telegram Storage</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('security')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'security'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Security</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('offline')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'offline'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Offline Cache</span>
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          {tab === 'telegram' && (
            <div className="space-y-5">
              {/* Primary: Personal Telegram Account (QR / Phone MTProto) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Telegram Account (QR or Phone)
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-0.5">
                      Link directly with a QR code or phone number. TeloDrive auto-creates a private{' '}
                      <span className="font-mono text-slate-800 dark:text-slate-200">teledrive</span>{' '}
                      channel, or asks whether to overwrite or create{' '}
                      <span className="font-mono text-slate-800 dark:text-slate-200">teledrive 1</span>,{' '}
                      <span className="font-mono text-slate-800 dark:text-slate-200">2</span> if it exists.
                    </p>
                  </div>
                </div>

                {authStatus.telegram.account ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Linked account</span>
                        <span className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 block">
                          {[authStatus.telegram.account.firstName, authStatus.telegram.account.lastName]
                            .filter(Boolean)
                            .join(' ') || 'Telegram User'}
                          {authStatus.telegram.account.username
                            ? ` (@${authStatus.telegram.account.username})`
                            : ''}
                        </span>
                        {authStatus.telegram.account.phoneMasked && (
                          <span className="font-mono text-slate-500 dark:text-slate-400 block mt-0.5">
                            {authStatus.telegram.account.phoneMasked}
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Private storage channel</span>
                        <span className="font-medium font-mono text-slate-900 dark:text-slate-100 mt-0.5 block">
                          {authStatus.telegram.activeChannel?.title || 'Not selected yet'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={tgBusy}
                        onClick={() => onOpenLinkTelegram('channels')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Manage / switch channel</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenLinkTelegram('auth')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Link via QR or phone</span>
                  </button>
                )}
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">Active backend</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {authStatus.telegram.storageMode === 'telegram_mtproto' &&
                  authStatus.telegram.activeChannel
                    ? `Private channel (${authStatus.telegram.activeChannel.title})`
                    : 'Local chunk vault (link account to sync)'}
                </span>
              </div>

              <form onSubmit={handleSaveChunkSize} className="space-y-4">
                <div>
                  <label
                    htmlFor="tg-chunk-size"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Upload chunk size (MB)
                  </label>
                  <select
                    id="tg-chunk-size"
                    value={chunkMb}
                    onChange={(e) => setChunkMb(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                  >
                    <option value={50}>50 MB (safest on Render free tier)</option>
                    <option value={128}>128 MB (default)</option>
                    <option value={250}>250 MB</option>
                    <option value={330}>330 MB (max)</option>
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    Default is <span className="font-medium">128 MB</span> per chunk. If an upload fails on Render free tier (512 MB RAM), switch to <span className="font-medium">50 MB</span>.
                  </p>
                </div>

                {/* Encrypt uploads toggle */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex items-center justify-between gap-4">
                  <div className="space-y-0.5 min-w-0">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Encrypt uploads in Telegram
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Off by default so single-part files open and play directly in Telegram with their original filename. Turn on for AES-256 encryption.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={encryptUploads}
                    onClick={() => setEncryptUploads((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                      encryptUploads ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        encryptUploads ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {tgMessage && (
                  <p
                    role="status"
                    className={`text-xs font-medium ${
                      tgMessage.ok
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {tgMessage.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={tgBusy}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                >
                  Save chunk size
                </button>
              </form>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-6">
              {/* Web only: Remember login toggle */}
              {!runningNative && !runningDesktop && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-0.5 min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Remember login on this browser
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        Keep me signed in even after closing the browser or restarting this
                        device.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rememberLogin}
                      onClick={handleToggleRememberLogin}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                        rememberLogin ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                          rememberLogin ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}

              {/* App Lock Toggle (Mobile App only, 4-6 digit PIN, OFF by default) */}
              {runningNative && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-0.5 min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        App Lock (4–6 digit PIN)
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        Keeps you signed in and asks for your PIN when you reopen the app.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={appLockOn}
                      onClick={handleToggleAppLock}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                        appLockOn ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                          appLockOn ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {appLockOn && !showPinForm && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowPinForm(true);
                        setPinInput('');
                        setPinConfirm('');
                        setPinError(null);
                      }}
                      className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      Change PIN
                    </button>
                  )}

                  {showPinForm && (
                    <form onSubmit={handleSavePin} className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          value={pinInput}
                          onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="Enter 4–6 digits"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-center tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          value={pinConfirm}
                          onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="Confirm PIN"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-center tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                      </div>
                      {pinError && (
                        <p className="text-xs font-medium text-rose-500">{pinError}</p>
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                        >
                          Save PIN
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPinForm(false);
                            setPinError(null);
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {runningDesktop && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        File Explorer drive mount
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Mount TeloDrive as a local disk inside This PC with a custom drive letter.
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${
                        driveMounted
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {driveMounted ? `Mounted (${driveLetter}:)` : 'Not mounted'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Drive letter
                      </label>
                      <select
                        value={driveLetter}
                        onChange={(e) => void handleChangeDriveLetter(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                      >
                        {'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => (
                          <option key={l} value={l}>
                            {l}:
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Vault / WebDAV password (optional)
                      </label>
                      <input
                        type="password"
                        value={drivePassword}
                        onChange={(e) => setDrivePassword(e.target.value)}
                        placeholder="Leave blank to use your signed-in account"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => void handleMountDrive()}
                      className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      {driveBusy ? 'Working...' : `Mount ${driveLetter}: drive`}
                    </button>
                    {driveMounted && (
                      <>
                        <button
                          type="button"
                          onClick={() => void getDesktopBridge()?.openDriveInExplorer?.(driveLetter)}
                          className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
                        >
                          Open {driveLetter}:
                        </button>
                        <button
                          type="button"
                          disabled={driveBusy}
                          onClick={() => void handleUnmountDrive()}
                          className="px-3.5 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium disabled:opacity-60"
                        >
                          Unmount
                        </button>
                      </>
                    )}
                  </div>

                  {driveMessage && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {driveMessage}
                    </p>
                  )}

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Auto-start with Windows (background)
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Runs silently in the system tray when your PC turns on — no window opens.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoStartOn}
                        onClick={() => void handleToggleAutoStart()}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          autoStartOn ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                            autoStartOn ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Auto-mount {driveLetter}: on startup
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Automatically mounts your drive in File Explorer whenever TeloDrive starts.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoMountOn}
                        onClick={() => void handleToggleAutoMount()}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          autoMountOn ? 'bg-sky-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                            autoMountOn ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {supportsInAppUpdate && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        App updates
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Installed version: <span className="font-mono">v{APP_VERSION}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={updateChecking || updateInstalling}
                      onClick={handleCheckUpdate}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap disabled:opacity-60"
                    >
                      {updateChecking ? 'Checking...' : 'Check for updates'}
                    </button>
                  </div>

                  {updateMessage && (
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {updateMessage}
                    </p>
                  )}

                  {updateInfo?.available && (
                    <div className="space-y-2 pt-0.5">
                      {updateInfo.releaseNotes && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          {updateInfo.releaseNotes}
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={updateInstalling}
                        onClick={handleInstallUpdate}
                        className="w-full sm:w-auto px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                      >
                        {updateInstalling
                          ? 'Downloading installer...'
                          : Number(updateInfo.latestVersionCode) > APP_VERSION_CODE
                            ? `Download & install v${updateInfo.latestVersion}`
                            : updateInfo.sizeBytes > 0
                              ? `Reinstall v${updateInfo.latestVersion} (${(
                                  updateInfo.sizeBytes /
                                  (1024 * 1024)
                                ).toFixed(1)} MB)`
                              : `Reinstall v${updateInfo.latestVersion}`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {authStatus.source === 'env' ? (
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Your vault password is currently managed by the{' '}
                  <span className="font-mono text-xs">TELEDRIVE_VAULT_PASSWORD</span> environment
                  variable. Update it in your server secrets panel to rotate access.
                </p>
              ) : (
                <>
                  <form onSubmit={handleChangePassword} className="space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {hasLocalPassword ? 'Vault password' : 'Set a vault password (for No-phone login)'}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-0.5">
                        {hasLocalPassword
                          ? 'Changing your vault password immediately invalidates existing browser sessions and updates the WebDAV login used by Windows File Explorer.'
                          : 'You signed in directly with Telegram. Create a local vault password if you also want to sign in without your phone or mount TeloDrive in Windows File Explorer.'}
                      </p>
                    </div>
                    {hasLocalPassword && (
                      <div>
                        <label
                          htmlFor="pw-current"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Current password
                        </label>
                        <input
                          id="pw-current"
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="pw-new"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          New password
                        </label>
                        <input
                          id="pw-new"
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="pw-confirm"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Confirm new password
                        </label>
                        <input
                          id="pw-confirm"
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                      </div>
                    </div>
                    {pwMessage && (
                      <p
                        role="status"
                        className={`text-xs font-medium ${
                          pwMessage.ok
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {pwMessage.text}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={pwBusy}
                      className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      {hasLocalPassword ? 'Update password' : 'Set vault password'}
                    </button>
                  </form>

                  {/* No-phone login credentials section removed */}
                  <div className="hidden">
                    <form onSubmit={handleSaveSecurityCredentials} className="space-y-4">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          No-phone login credentials (other computers)
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-0.5">
                          {hasLocalPassword
                            ? 'When signing in without a phone, TeloDrive asks for your account username, account password, cloud password, and Telegram password. Telegram itself requires QR or phone verification for direct Telegram access, so these extra locks protect your linked server vault as salted hashes.'
                            : 'Set a vault password above first to enable no-phone login credentials.'}
                        </p>
                      </div>
                      {hasLocalPassword && (
                        <>

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label
                            htmlFor="sec-username"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                          >
                            Account username
                          </label>
                          {authStatus.loginRequirements?.requiresUsername && (
                            <button
                              type="button"
                              onClick={() => {
                                setSecClearUsername((v) => !v);
                                if (!secClearUsername) setSecUsername('');
                              }}
                              className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline"
                            >
                              {secClearUsername ? 'Undo remove' : 'Remove username'}
                            </button>
                          )}
                        </div>
                        <input
                          id="sec-username"
                          type="text"
                          autoComplete="username"
                          disabled={secClearUsername}
                          value={secUsername}
                          onChange={(e) => setSecUsername(e.target.value)}
                          placeholder="e.g. alex_drive"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {secClearUsername
                            ? 'Username will be cleared when you save.'
                            : authStatus.accountUsername
                              ? `Currently set to ${authStatus.accountUsername}.`
                              : '3–32 characters: letters, numbers, dots, underscores, or hyphens.'}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label
                              htmlFor="sec-cloud-password"
                              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                            >
                              Cloud password
                            </label>
                            {authStatus.loginRequirements?.requiresCloudPassword && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSecClearCloud((v) => !v);
                                  if (!secClearCloud) setSecCloudPassword('');
                                }}
                                className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline"
                              >
                                {secClearCloud ? 'Undo' : 'Clear'}
                              </button>
                            )}
                          </div>
                          <input
                            id="sec-cloud-password"
                            type="password"
                            autoComplete="new-password"
                            disabled={secClearCloud}
                            value={secCloudPassword}
                            onChange={(e) => setSecCloudPassword(e.target.value)}
                            placeholder={
                              authStatus.loginRequirements?.requiresCloudPassword
                                ? 'Configured (enter to change)'
                                : 'Set cloud password'
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                          />
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {secClearCloud
                              ? 'Will be cleared on save.'
                              : authStatus.loginRequirements?.requiresCloudPassword
                                ? 'Required on no-phone login.'
                                : 'Leave blank to skip.'}
                          </p>
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label
                              htmlFor="sec-telegram-password"
                              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                            >
                              Telegram password
                            </label>
                            {authStatus.loginRequirements?.requiresTelegramPassword && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSecClearTelegram((v) => !v);
                                  if (!secClearTelegram) setSecTelegramPassword('');
                                }}
                                className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline"
                              >
                                {secClearTelegram ? 'Undo' : 'Clear'}
                              </button>
                            )}
                          </div>
                          <input
                            id="sec-telegram-password"
                            type="password"
                            autoComplete="new-password"
                            disabled={secClearTelegram}
                            value={secTelegramPassword}
                            onChange={(e) => setSecTelegramPassword(e.target.value)}
                            placeholder={
                              authStatus.loginRequirements?.requiresTelegramPassword
                                ? 'Configured (enter to change)'
                                : 'Set Telegram password'
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                          />
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {secClearTelegram
                              ? 'Will be cleared on save.'
                              : authStatus.loginRequirements?.requiresTelegramPassword
                                ? 'Required on no-phone login.'
                                : 'Leave blank to skip.'}
                          </p>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="sec-current-password"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Current vault password (required to confirm)
                        </label>
                        <input
                          id="sec-current-password"
                          type="password"
                          autoComplete="current-password"
                          value={secCurrentPassword}
                          onChange={(e) => setSecCurrentPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                      </div>

                      {secMessage && (
                        <p
                          role="status"
                          className={`text-xs font-medium ${
                            secMessage.ok
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {secMessage.text}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={secBusy}
                        className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                      >
                        {secBusy ? 'Saving…' : 'Save no-phone credentials'}
                      </button>
                        </>
                      )}
                    </form>
                  </div>
                  {/* No-phone login credentials section removed */}
                  <div className="hidden">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Remember cloud password only
                          </h3>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {authStatus.loginRequirements?.rememberCloudOnly
                              ? 'Active: Future sign-ins only ask for your cloud password. QR code and Phone login are hidden and disabled.'
                              : 'Off: Normal QR code, Phone, and password sign-in options remain available.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={
                            rememberBusy ||
                            (!authStatus.loginRequirements?.rememberCloudOnly &&
                              !authStatus.loginRequirements?.requiresCloudPassword)
                          }
                          onClick={async () => {
                            const nextEnabled = !authStatus.loginRequirements?.rememberCloudOnly;
                            setRememberBusy(true);
                            setRememberMessage(null);
                            try {
                              const res = await api.setRememberCloudOnly(nextEnabled);
                              onSecurityUpdated({
                                accountUsername: authStatus.accountUsername ?? null,
                                loginRequirements: res.loginRequirements,
                              });
                              setRememberMessage({
                                text: nextEnabled
                                  ? 'Enabled. Only your cloud password will work to sign in (no QR, no Phone).'
                                  : 'Disabled. QR code, Phone, and password sign-in are available again.',
                                ok: true,
                              });
                            } catch (err) {
                              setRememberMessage({ text: (err as Error).message, ok: false });
                            } finally {
                              setRememberBusy(false);
                            }
                          }}
                          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                            authStatus.loginRequirements?.rememberCloudOnly
                              ? 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              : 'bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950'
                          }`}
                        >
                          {rememberBusy
                            ? 'Saving…'
                            : authStatus.loginRequirements?.rememberCloudOnly
                              ? 'Turn off'
                              : 'Enable Remember'}
                        </button>
                      </div>
                      {!authStatus.loginRequirements?.requiresCloudPassword && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Set a cloud password above first to enable this mode.
                        </p>
                      )}
                      {rememberMessage && (
                        <p
                          role="status"
                          className={`text-xs font-medium ${
                            rememberMessage.ok
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {rememberMessage.text}
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}

              <div className="border-t border-rose-200 dark:border-rose-900/60 pt-6">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setResetError(null);
                    if (resetConfirmText.trim() !== 'DELETE') {
                      setResetError('Type DELETE in all caps to confirm.');
                      return;
                    }
                    setResetBusy(true);
                    try {
                      await api.resetAccount('DELETE');
                      await onResetAccount();
                    } catch (err) {
                      setResetError((err as Error).message);
                    } finally {
                      setResetBusy(false);
                    }
                  }}
                  className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 p-4 space-y-3"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                      Delete account &amp; reset all drives
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-0.5">
                      Deletes your TeloDrive account, passwords, linked Telegram session, offline
                      cache, and all local drive files and folders.
                    </p>
                  </div>
                  <div>
                    <label
                      htmlFor="reset-confirm-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Type <span className="font-mono font-semibold">DELETE</span> to confirm
                    </label>
                    <input
                      id="reset-confirm-input"
                      type="text"
                      value={resetConfirmText}
                      onChange={(e) => setResetConfirmText(e.target.value)}
                      placeholder="DELETE"
                      autoComplete="off"
                      className="w-full rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                    />
                  </div>
                  {resetError && (
                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {resetError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={resetBusy || resetConfirmText.trim() !== 'DELETE'}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{resetBusy ? 'Resetting…' : 'Delete account & reset all drives'}</span>
                  </button>
                </form>
              </div>
            </div>
          )}

          {tab === 'offline' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Files saved for offline access live inside your browser’s IndexedDB so videos,
                audio, images, and documents open immediately even without a connection.
              </p>

              <div className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Cached files</p>
                  <p className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                    {offlineCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Local disk used</p>
                  <p className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                    {formatBytes(offlineBytes)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={offlineCount === 0}
                onClick={async () => {
                  await onClearOfflineCache();
                  onNotify('Cleared offline cache.');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-medium disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear all offline files</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
