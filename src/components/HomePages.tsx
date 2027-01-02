import React from 'react';
import {
  ArrowRight,
  Code2,
  Download,
  ExternalLink,
  FolderKanban,
  HardDriveDownload,
  KeyRound,
  Laptop,
  Layers,
  Lock,
  Play,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { HomeHeroVisual } from './HomeHeroVisual';
import { TeloCrateLogo } from './TeloCrateLogo';
import { ANDROID_APK_DOWNLOAD_URL, WINDOWS_INSTALLER_DOWNLOAD_URL } from '../utils/platform';

export type PublicPage = 'overview' | 'features' | 'security' | 'apps';

interface PageCallbacks {
  onNavigate: (page: PublicPage) => void;
  onOpenSignIn: (method?: 'telegram' | 'password', subMode?: 'qr' | 'phone') => void;
  rememberCloudOnly?: boolean;
}

export const OverviewPage: React.FC<PageCallbacks> = ({
  onNavigate,
  onOpenSignIn,
}) => (
  <>
    {/* Hero Section (Google Drive-inspired layout) */}
    <section className="w-full py-12 sm:py-16 lg:py-24">
      <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
        <div className="lg:col-span-5 space-y-6">
          <div className="inline-flex items-center gap-3">
            <TeloCrateLogo size="lg" />
            <span className="font-display text-2xl font-semibold tracking-tight text-slate-800 dark:text-slate-100">
              TeloDrive
            </span>
          </div>

          <h1 className="font-display text-[clamp(2.5rem,4.4vw,3.75rem)] font-bold tracking-tight leading-[1.08] text-slate-900 dark:text-white text-balance">
            Store and share files online
          </h1>

          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed max-w-md">
            Private, unlimited cloud storage backed by your own Telegram account for fast file
            sharing, video streaming, and offline access.
          </p>

          <div className="flex flex-wrap items-center gap-3.5 pt-2">
            <button
              type="button"
              onClick={() => onOpenSignIn()}
              className="inline-flex items-center justify-center px-7 py-3 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a73e8] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
            >
              Sign in
            </button>
          </div>
        </div>

        <div className="lg:col-span-7">
          <HomeHeroVisual />
        </div>
      </div>
    </section>

    {/* Quick gateways to dedicated pages */}
    <section className="w-full py-14 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/30">
      <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        <button
          type="button"
          onClick={() => onNavigate('features')}
          className="text-left group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 hover:border-[#1a73e8]/50 dark:hover:border-sky-500/50 transition-colors space-y-2.5"
        >
          <p className="text-xs font-medium text-[#1a73e8] dark:text-sky-400">Features</p>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
            <span>Chunked storage &amp; streaming</span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#1a73e8] dark:group-hover:text-sky-400 transition-transform group-hover:translate-x-0.5 shrink-0" />
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Upload large files, seek videos instantly, organize folders, and share clean links.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('security')}
          className="text-left group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 hover:border-[#1a73e8]/50 dark:hover:border-sky-500/50 transition-colors space-y-2.5"
        >
          <p className="text-xs font-medium text-[#1a73e8] dark:text-sky-400">Security</p>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
            <span>QR, Phone &amp; Cloud password</span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#1a73e8] dark:group-hover:text-sky-400 transition-transform group-hover:translate-x-0.5 shrink-0" />
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Sign in with your phone or unlock from any computer with salted scrypt password locks.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('apps')}
          className="text-left group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 hover:border-[#1a73e8]/50 dark:hover:border-sky-500/50 transition-colors space-y-2.5"
        >
          <p className="text-xs font-medium text-[#1a73e8] dark:text-sky-400">Apps</p>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
            <span>Web, Windows &amp; Android</span>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#1a73e8] dark:group-hover:text-sky-400 transition-transform group-hover:translate-x-0.5 shrink-0" />
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Install as a PWA, mount as a Windows drive via WebDAV, or cache files offline.
          </p>
        </button>
      </div>
    </section>
  </>
);

export const FeaturesPage: React.FC<PageCallbacks> = ({
  onNavigate,
  onOpenSignIn,
  rememberCloudOnly = false,
}) => (
  <div className="w-full py-12 sm:py-16 lg:py-20">
    <div className="max-w-[1200px] mx-auto px-6 space-y-12">
      <div className="max-w-2xl space-y-4">
        <p className="text-xs font-medium text-[#1a73e8] dark:text-sky-400">Features</p>
        <h1 className="font-display text-[clamp(2rem,3.8vw,3.25rem)] font-bold tracking-tight leading-[1.1] text-slate-900 dark:text-white text-balance">
          Everything you need to store, stream, and organize files
        </h1>
        <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
          TeloDrive wraps your personal Telegram private channel in a fast, familiar cloud drive
          built for large media, clean folders, and everyday sharing.
        </p>
      </div>

      {/* Asymmetric bento feature showcase */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              01. Unlimited chunked uploads
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Drag and drop whole files or high-resolution videos directly into TeloDrive. Large
              uploads split automatically into 2 MB, 4 MB, 8 MB, or 16 MB chunks inside your private{' '}
              <span className="font-mono text-xs text-slate-800 dark:text-slate-200">
                teledrive
              </span>{' '}
              channel, tracked with byte offsets and checksums.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-4">
            <span>Drag &amp; drop queue</span>
            <span aria-hidden="true">·</span>
            <span>Auto chunk manifest</span>
            <span aria-hidden="true">·</span>
            <span>No file-size ceiling</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <Play className="w-5 h-5" />
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            02. Instant HTTP 206 streaming
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Jump to any timestamp in videos and audio tracks immediately. The server serves only the
            chunks matching each requested byte range.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <FolderKanban className="w-5 h-5" />
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            03. Folders, filters &amp; views
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Switch between list and grid layouts, navigate nested breadcrumbs, star important files,
            filter by media type, sort any column, and run bulk actions.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <Share2 className="w-5 h-5" />
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            04. Shareable links &amp; trash
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Toggle share links per item, inspect full chunk manifests in the details drawer, and
            restore deleted files safely from Trash before permanent removal.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <HardDriveDownload className="w-5 h-5" />
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            05. Offline IndexedDB cache
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Pin videos, photos, audio, and documents directly in your browser so they open instantly
            even when you are offline.
          </p>
        </div>
      </div>

      {/* Bottom CTA band */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-7 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Ready to start storing files?
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Scan a Telegram QR code to create your private cloud drive automatically.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('security')}
            className="px-5 py-2.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Explore security
          </button>
          <button
            type="button"
            onClick={() => onOpenSignIn(rememberCloudOnly ? 'password' : 'telegram', rememberCloudOnly ? undefined : 'qr')}
            className="px-6 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {rememberCloudOnly ? 'Sign in with cloud password' : 'Try with QR'}
          </button>
        </div>
      </div>
    </div>
  </div>
);

export const SecurityPage: React.FC<PageCallbacks> = ({
  onNavigate,
  onOpenSignIn,
  rememberCloudOnly = false,
}) => (
  <div className="w-full py-12 sm:py-16 lg:py-20">
    <div className="max-w-[1200px] mx-auto px-6 space-y-12">
      <div className="max-w-2xl space-y-4">
        <p className="text-xs font-medium text-[#1a73e8] dark:text-sky-400">Security</p>
        <h1 className="font-display text-[clamp(2rem,3.8vw,3.25rem)] font-bold tracking-tight leading-[1.1] text-slate-900 dark:text-white text-balance">
          Your files stay inside your own Telegram account
        </h1>
        <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
          Every account begins with real Telegram QR or phone verification—never an unlinked blank
          vault. Layer optional username, cloud password, and Telegram password locks for safe
          access on computers without your phone.
        </p>
      </div>

      {/* Two-way sign-in comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <QrCode className="w-6 h-6" />
          </div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Sign in with QR Code or Phone
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Scan directly from Telegram Settings → Devices, or sign in with your phone number and
            one-time code (with full 2FA cloud password support). On your first sign-in, TeloDrive
            automatically creates your account and links your private channel.
          </p>
          {!rememberCloudOnly && (
            <button
              type="button"
              onClick={() => onOpenSignIn('telegram', 'qr')}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1a73e8] dark:text-sky-400 hover:underline pt-1"
            >
              <span>Open QR login</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <KeyRound className="w-6 h-6" />
          </div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Private Telegram session
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Every sign-in uses your Telegram account directly via QR code, phone number, or
            in-app Telegram approval. Clicking Log out clears your active session so nobody can
            re-enter without signing in again.
          </p>
        </div>
      </div>

      {/* Security architecture list */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-6 space-y-2.5">
          <Lock className="w-5 h-5 text-[#1a73e8] dark:text-sky-400" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Salted scrypt hashes
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Account, cloud, and Telegram passwords are never stored in plain text on the server.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-6 space-y-2.5">
          <ShieldCheck className="w-5 h-5 text-[#1a73e8] dark:text-sky-400" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            In-memory tokens
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Bearer session tokens live strictly in browser memory and clear when you lock or refresh.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-6 space-y-2.5">
          <RefreshCw className="w-5 h-5 text-[#1a73e8] dark:text-sky-400" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            One-time channel check
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            If an earlier app already created a channel named <span className="font-mono">teledrive</span>,
            you are prompted once to overwrite or create a numbered drive.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-6 space-y-2.5">
          <Trash2 className="w-5 h-5 text-[#1a73e8] dark:text-sky-400" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Full account reset
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Delete your account, passwords, linked session, offline cache, and local drive data
            anytime from Settings → Security.
          </p>
        </div>
      </div>

      {/* Open source card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center shrink-0">
            <Code2 className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              100% Open Source
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
              TeloDrive is an open-source project. Anyone can inspect the source code, audit how
              sessions and uploads are handled, contribute improvements, or self-host their own
              instance.
            </p>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 break-all pt-0.5">
              https://github.com/jesminevine/Telodrive
            </p>
          </div>
        </div>
        <a
          href="https://github.com/jesminevine/Telodrive"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <span>View on GitHub</span>
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 dark:border-slate-800 pt-8">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Want to see how TeloDrive runs on Windows and Android?
        </p>
        <button
          type="button"
          onClick={() => onNavigate('apps')}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1a73e8] dark:text-sky-400 hover:underline"
        >
          <span>View Apps &amp; Mounts</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  </div>
);

export const AppsPage: React.FC<PageCallbacks> = ({ onOpenSignIn }) => (
  <div className="w-full py-12 sm:py-16 lg:py-20">
    <div className="max-w-[1200px] mx-auto px-6 space-y-12">
      {/* Split hero with cross-platform desk photo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="lg:col-span-6 p-7 sm:p-10 flex flex-col justify-center space-y-5">
          <p className="text-xs font-medium text-[#1a73e8] dark:text-sky-400">Apps</p>
          <h1 className="font-display text-[clamp(2rem,3.6vw,3rem)] font-bold tracking-tight leading-[1.1] text-slate-900 dark:text-white text-balance">
            Use TeloDrive on Windows, Android, and the web
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-md">
            Every companion talks to the same password-protected server. Mount your drive inside
            Windows File Explorer, install the offline PWA, or package a standalone mobile app.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={WINDOWS_INSTALLER_DOWNLOAD_URL}
              download="TeloDrive-Setup.exe"
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Download Windows App (.exe)</span>
            </a>
            <a
              href={ANDROID_APK_DOWNLOAD_URL}
              download="app-release.apk"
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Android APK (GitHub)</span>
            </a>
            <a
              href="https://telodrive.en.uptodown.com/android"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Uptodown Store</span>
            </a>
            <button
              type="button"
              onClick={() => onOpenSignIn()}
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-full border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium transition-colors whitespace-nowrap"
            >
              Create account
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 min-h-[240px] bg-slate-100 dark:bg-slate-800 relative">
          <img
            src="/src/assets/images/apps_crossplatform_desk_1798048507337.jpg"
            alt="Laptop and smartphone running TeloDrive on a clean desk"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover lg:h-full"
          />
        </div>
      </div>

      {/* Platform cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <HardDriveDownload className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Web &amp; Offline PWA
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Install TeloDrive straight from Chrome, Edge, or Safari for a standalone window and
              pin files inside IndexedDB so they open without a network connection.
            </p>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            Desktop &amp; mobile browsers · Offline ready
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <Laptop className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Windows PC Drive (.exe &amp; WebDAV)
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Download ready-made <span className="font-mono text-xs">.bat</span> and{' '}
              <span className="font-mono text-xs">.ps1</span> mount scripts inside the app to map
              TeloDrive beside <span className="font-mono text-xs">C:</span> and{' '}
              <span className="font-mono text-xs">D:</span> via WebDAV, or package a desktop shell.
            </p>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            Live <span className="font-mono">/dav</span> endpoint · Windows 10 &amp; 11
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-400 flex items-center justify-center">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Android Companion (.apk)
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Export the Capacitor wrapper configuration after signing in to build a standalone APK,
              or install directly from Android Chrome to your home screen.
            </p>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            Full-screen mobile · Light &amp; dark themes
          </p>
        </div>
      </div>

      {/* Setup callout */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-7 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Upload className="w-5 h-5 text-[#1a73e8] dark:text-sky-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Download mount scripts &amp; configs from inside your drive
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Sign in and open the <strong>Apps &amp; Mounts</strong> section in the sidebar to copy
              your live WebDAV URL and rclone command.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenSignIn()}
          className="px-6 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          Open TeloDrive
        </button>
      </div>
    </div>
  </div>
);
