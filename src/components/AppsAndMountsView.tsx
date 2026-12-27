import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FolderSync,
  HardDrive,
  Laptop,
  Smartphone,
  Terminal,
} from 'lucide-react';
import type { AuthStatus } from '../types/drive';
import { api } from '../services/api';
import { buildWindowsMountScript } from '../utils/driveLogic';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { resolveApiUrl } from '../utils/platform';

interface AppsAndMountsViewProps {
  webdav: AuthStatus['webdav'];
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

const DRIVE_LETTERS = ['T', 'Z', 'S', 'M', 'V'];

export const AppsAndMountsView: React.FC<AppsAndMountsViewProps> = ({ webdav, onNotify }) => {
  const [driveLetter, setDriveLetter] = useState('T');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [apkStatus, setApkStatus] = useState<{
    available: boolean;
    fileName: string;
    sizeBytes: number;
    downloadUrl: string | null;
  } | null>(null);
  const [exeStatus, setExeStatus] = useState<{
    available: boolean;
    fileName: string;
    sizeBytes: number;
    downloadUrl: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch(resolveApiUrl('/api/downloads/android/status'), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setApkStatus(data);
      })
      .catch(() => {});
    fetch(resolveApiUrl('/api/downloads/windows/status'), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setExeStatus(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const formatApkSize = (bytes: number) => {
    if (!bytes) return '';
    const mb = bytes / (1024 * 1024);
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const davUrl = `${origin}${webdav.mountPath}`;
  const rcloneCommand = `rclone mount teledrive: ${driveLetter}: --vfs-cache-mode full --vfs-read-chunk-size 16M --volname "TeloDrive"`;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify('Copied to clipboard.');
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotify('Could not copy automatically. Please select and copy manually.', 'error');
    }
  };

  const handleDownloadScript = async (format: 'ps1' | 'bat') => {
    setDownloading(format);
    try {
      await api.downloadWindowsScript(format, driveLetter);
      onNotify(`Downloaded mount-teledrive-${driveLetter}.${format}`);
    } catch {
      // Fallback client-side download if token missing
      const content = buildWindowsMountScript({
        serverUrl: origin,
        driveLetter,
        username: webdav.username,
        format,
      });
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mount-teledrive-${driveLetter}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-8 py-6 space-y-10">
      {/* Editorial Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-4">
          <p className="text-xs font-medium text-sky-700 dark:text-sky-400">
            Cross-Platform Access
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Use TeloDrive on Windows, Android, and right in File Explorer.
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Every companion talks to this same password-protected server. Mount your Telegram
            storage as a native drive letter on Windows, run the standalone desktop app, or install
            on Android for offline browsing.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => handleDownloadScript('ps1')}
              disabled={downloading === 'ps1'}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <HardDrive className="w-4 h-4" />
              <span>Download {driveLetter}: Drive Script (.ps1)</span>
            </button>
            <button
              type="button"
              onClick={() => copyText('dav', davUrl)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              {copiedKey === 'dav' ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              <span>Copy WebDAV URL</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 min-h-[200px] bg-slate-100 dark:bg-slate-800 relative">
          <img
            src="/src/assets/images/apps_crossplatform_desk_1798048507337.jpg"
            alt="Laptop and smartphone running TeloDrive on a clean desk"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover lg:h-full"
          />
        </div>
      </section>

      {/* Two Windows Apps Section (explicitly requested) */}
      <section className="space-y-4">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Two Windows apps, built for different workflows
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Run TeloDrive as a classic desktop application, mount it as a real local disk in File
            Explorer, or use both together.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Option 1: Windows Desktop .exe */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                  <Laptop className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Windows Desktop App (.exe)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Standalone application · Windows 10/11 (x64)
                  </p>
                </div>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Opens in its own window like any native Windows program with system-tray background
                uploads, pause/resume chunk queues, desktop notifications, and the built-in video
                player.
              </p>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
                <li className="flex items-center gap-2">
                  <FolderSync className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Watch a local folder for automatic Telegram backups</span>
                </li>
                <li className="flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Hardware-accelerated media streaming and offline cache</span>
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
              {exeStatus?.available && exeStatus.downloadUrl && (
                <a
                  href={resolveApiUrl(exeStatus.downloadUrl)}
                  download={exeStatus.fileName || 'TeloDrive-Setup.exe'}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Download Windows App (.exe)
                    {exeStatus.sizeBytes ? ` (${formatApkSize(exeStatus.sizeBytes)})` : ''}
                  </span>
                </a>
              )}
              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={install}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Install web app</span>
                </button>
              )}
              {!exeStatus?.available && !isInstallable && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Windows installer (.exe) is not built yet.
                </span>
              )}
            </div>
          </div>

          {/* Option 2: Windows File Explorer Virtual Drive */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-sky-950/60 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                  <HardDrive className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    File Explorer Drive ({driveLetter}:)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Mounts inside This PC · Live WebDAV endpoint
                  </p>
                </div>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Shows TeloDrive right beside C: and D: in Windows File Explorer so you can browse,
                drag files, and open videos straight from any PC app via this server’s live{' '}
                <span className="font-mono text-xs">/dav</span> WebDAV route.
              </p>

              {/* Drive Letter Picker */}
              <div className="space-y-1.5 pt-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Choose drive letter
                </span>
                <div className="flex items-center gap-1.5">
                  {DRIVE_LETTERS.map((letter) => (
                    <button
                      key={letter}
                      type="button"
                      onClick={() => setDriveLetter(letter)}
                      className={`px-3 py-1.5 rounded-md font-mono text-xs font-medium transition-colors ${
                        driveLetter === letter
                          ? 'bg-sky-600 dark:bg-sky-500 text-white dark:text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {letter}:
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span>WebDAV URL · user: {webdav.username}</span>
                  <button
                    type="button"
                    onClick={() => copyText('dav-inline', davUrl)}
                    className="text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
                  >
                    {copiedKey === 'dav-inline' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
                  {davUrl}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleDownloadScript('ps1')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>rclone + WinFsp (.ps1)</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadScript('bat')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Native net use (.bat)</span>
              </button>
            </div>
          </div>
        </div>

        {/* One-line rclone command strip */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <code className="font-mono text-xs text-slate-700 dark:text-slate-300 break-all">
            {rcloneCommand}
          </code>
          <button
            type="button"
            onClick={() => copyText('rclone', rcloneCommand)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {copiedKey === 'rclone' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>Copy command</span>
          </button>
        </div>
      </section>

      {/* Android APK & Web PWA Section */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start gap-4 max-w-2xl">
          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0 mt-0.5">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Android App (.apk) & Mobile Web PWA
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Download the TeloDrive Android app (.apk) directly for offline IndexedDB file caching,
              mobile video streaming, and a Google Drive-style mobile interface.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {apkStatus?.available && apkStatus.downloadUrl && (
            <a
              href={resolveApiUrl(apkStatus.downloadUrl)}
              download={apkStatus.fileName || 'TeloDrive.apk'}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>
                Download APK{apkStatus.sizeBytes ? ` (${formatApkSize(apkStatus.sizeBytes)})` : ''}
              </span>
            </a>
          )}
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={install}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Install app now</span>
            </button>
          )}
          {isIOS && !isInstalled && (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>iOS install steps</span>
            </button>
          )}
        </div>
      </section>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Install on iPhone or iPad
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              1. Tap the <strong>Share</strong> icon in Safari’s toolbar.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
