import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, FolderSync, Laptop, Smartphone } from 'lucide-react';
import type { AuthStatus } from '../types/drive';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { fetchApi, resolveApiUrl } from '../utils/platform';

interface AppsAndMountsViewProps {
  webdav: AuthStatus['webdav'];
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

export const AppsAndMountsView: React.FC<AppsAndMountsViewProps> = ({ onNotify }) => {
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
    fetchApi('/api/downloads/android/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setApkStatus(data);
      })
      .catch(() => {});
    fetchApi('/api/downloads/windows/status', { cache: 'no-store' })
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

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-8 py-6 space-y-10">
      {/* Editorial Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-4">
          <p className="text-xs font-medium text-sky-700 dark:text-sky-400">
            Cross-Platform Access
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Use TeloDrive on Windows, Android, and the web.
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Every companion talks to this same password-protected server. Run the standalone
            desktop app on Windows, install on Android for offline browsing, or use TeloDrive
            right in your browser.
          </p>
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

      {/* Windows Desktop App Section */}
      <section className="space-y-4">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Windows Desktop App
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Run TeloDrive as a classic desktop application on Windows 10/11.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6">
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

          {/* Option 2 removed: File Explorer / WebDAV virtual drive card removed */}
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
              download={apkStatus.fileName || 'app-release.apk'}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>
                Direct APK (GitHub){apkStatus.sizeBytes ? ` (${formatApkSize(apkStatus.sizeBytes)})` : ''}
              </span>
            </a>
          )}
          <a
            href="https://telodrive.en.uptodown.com/android"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Uptodown Store</span>
          </a>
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
