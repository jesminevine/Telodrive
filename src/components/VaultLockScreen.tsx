import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Moon,
  Phone,
  QrCode,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import type { AuthStatus } from '../types/drive';
import { api } from '../services/api';
import { validateMultiFactorLoginInput } from '../utils/authLogic';
import {
  DEFAULT_LAN_SERVER_URL,
  getConfiguredServerUrl,
  isDesktopApp,
  isNativeApp,
  setConfiguredServerUrl,
} from '../utils/platform';
import {
  AppsPage,
  FeaturesPage,
  OverviewPage,
  SecurityPage,
  type PublicPage,
} from './HomePages';
import { TeloCrateLogo } from './TeloCrateLogo';
import { CountryCodePicker } from './CountryCodePicker';

const VALID_PAGES: PublicPage[] = ['overview', 'features', 'security', 'apps'];

function parseHashPage(): PublicPage {
  if (typeof window === 'undefined') return 'overview';
  const raw = window.location.hash.replace(/^#\/?/, '').toLowerCase() as PublicPage;
  return VALID_PAGES.includes(raw) ? raw : 'overview';
}

const NAV_ITEMS: Array<{ id: PublicPage; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'features', label: 'Features' },
  { id: 'security', label: 'Security' },
  { id: 'apps', label: 'Apps' },
];

interface VaultLockScreenProps {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  serverUnreachable?: boolean;
  loginRequirements: AuthStatus['loginRequirements'];
  darkMode: boolean;
  onToggleTheme: () => void;
  onLogin: (payload: {
    password: string;
    username?: string;
    cloudPassword?: string;
    telegramPassword?: string;
  }) => Promise<void>;
  onTelegramAuthorized: (info?: {
    isNewAccount?: boolean;
    needsChannelChoice?: boolean;
  }) => Promise<void>;
}

type LoginMethod = 'password' | 'telegram';
type TelegramSubMode = 'qr' | 'phone';
type TelegramAuthStep = 'start' | 'otp' | '2fa';

export const VaultLockScreen: React.FC<VaultLockScreenProps> = ({
  configured,
  source,
  serverUnreachable = false,
  loginRequirements,
  darkMode,
  onToggleTheme,
  onLogin,
  onTelegramAuthorized,
}) => {
  const canUseNoPhoneLogin =
    source === 'env' ||
    Boolean(
      loginRequirements.telegramLinked &&
        configured &&
        loginRequirements.hasLocalPassword !== false
    );

  // Dedicated public page routing synced with URL hash
  const [activePage, setActivePage] = useState<PublicPage>(() => parseHashPage());
  useEffect(() => {
    const onHashChange = () => setActivePage(parseHashPage());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateTo = (page: PublicPage) => {
    setActivePage(page);
    if (typeof window !== 'undefined') {
      const targetHash = `#${page}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // On mobile native app and Windows desktop app, skip the web landing page and go straight to Sign In / Create Account.
  const runningNative = isNativeApp();
  const runningDesktop = isDesktopApp();
  const isStandaloneApp = runningNative || runningDesktop;
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(() => isStandaloneApp);
  const [mobileServerUrl, setMobileServerUrl] = useState<string>(() => getConfiguredServerUrl());
  const [showServerUrlField, setShowServerUrlField] = useState(false);

  const isCloudOnlyMode = Boolean(
    loginRequirements.rememberCloudOnly && loginRequirements.requiresCloudPassword
  );

  // Always default to password in Cloud-Password-Only mode; otherwise QR / Phone when available
  const [method, setMethod] = useState<LoginMethod>(
    isCloudOnlyMode
      ? 'password'
      : loginRequirements.telegramLoginAvailable
        ? 'telegram'
        : 'password'
  );
  const userSelectedMethodRef = useRef(false);
  useEffect(() => {
    if (isCloudOnlyMode) {
      setMethod('password');
      setQrFlowId(null);
      return;
    }
    if (loginRequirements.telegramLoginAvailable && !userSelectedMethodRef.current) {
      setMethod('telegram');
    }
  }, [isCloudOnlyMode, loginRequirements.telegramLoginAvailable]);

  // Password / No-phone login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [cloudPassword, setCloudPassword] = useState('');
  const [telegramPassword, setTelegramPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Telegram QR / Phone login state (Option 1)
  const [tgMode, setTgMode] = useState<TelegramSubMode>(runningNative ? 'phone' : 'qr');
  const [tgStep, setTgStep] = useState<TelegramAuthStep>('start');
  const [qrFlowId, setQrFlowId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoginUrl, setQrLoginUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneFlowId, setPhoneFlowId] = useState<string | null>(null);
  const [activeFlowId, setActiveFlowId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [twoFactorStep, setTwoFactorStep] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onTelegramAuthorizedRef = useRef(onTelegramAuthorized);
  onTelegramAuthorizedRef.current = onTelegramAuthorized;

  const openAuthModal = (preferredMethod?: LoginMethod, preferredSubMode?: TelegramSubMode) => {
    setError(null);
    if (isCloudOnlyMode) {
      setMethod('password');
      setQrFlowId(null);
      setAuthModalOpen(true);
      return;
    }
    if (preferredMethod) {
      userSelectedMethodRef.current = true;
      setMethod(preferredMethod);
    } else if (loginRequirements.telegramLoginAvailable && !userSelectedMethodRef.current) {
      setMethod('telegram');
    }
    if (preferredSubMode) {
      setTgMode(runningNative ? 'phone' : preferredSubMode);
      setTgStep('start');
    }
    setAuthModalOpen(true);
  };

  const closeAuthModal = () => {
    setAuthModalOpen(false);
    setQrFlowId(null);
    setError(null);
  };

  // Close modal with Escape key
  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAuthModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authModalOpen]);

  const handleStartQr = async () => {
    setError(null);
    setQrLoading(true);
    try {
      const started = await api.startAuthTelegramQr();
      setQrFlowId(started.flowId);
      setQrDataUrl(started.qrDataUrl);
      setQrLoginUrl(started.loginUrl || null);
    } catch (err) {
      setError((err as Error).message || 'Could not start QR login.');
    } finally {
      setQrLoading(false);
    }
  };

  // Auto-generate QR code once when the Sign In modal opens on QR / Phone
  const autoQrAttemptedRef = useRef(false);
  useEffect(() => {
    if (
      isCloudOnlyMode ||
      !authModalOpen ||
      method !== 'telegram' ||
      tgMode !== 'qr' ||
      tgStep !== 'start'
    ) {
      autoQrAttemptedRef.current = false;
      return;
    }
    if (
      !loginRequirements.telegramLoginAvailable ||
      qrFlowId ||
      qrDataUrl ||
      qrLoading ||
      autoQrAttemptedRef.current
    ) {
      return;
    }
    autoQrAttemptedRef.current = true;
    void handleStartQr();
  }, [
    isCloudOnlyMode,
    authModalOpen,
    method,
    tgMode,
    tgStep,
    loginRequirements.telegramLoginAvailable,
    qrFlowId,
    qrDataUrl,
    qrLoading,
  ]);

  // Poll QR status while modal is open and waiting for scan
  useEffect(() => {
    if (
      !authModalOpen ||
      !qrFlowId ||
      method !== 'telegram' ||
      tgMode !== 'qr' ||
      tgStep !== 'start'
    ) {
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const res = await api.pollAuthTelegramQr(qrFlowId);
        if (cancelled) return;
        if (res.status === 'waiting') {
          if (res.qrDataUrl) setQrDataUrl(res.qrDataUrl);
        } else if (res.status === 'needs_2fa') {
          setActiveFlowId(res.flowId);
          setQrFlowId(null);
          setTgStep('2fa');
        } else if (res.status === 'authorized') {
          setQrFlowId(null);
          await onTelegramAuthorizedRef.current({
            isNewAccount: res.isNewAccount,
            needsChannelChoice: res.needsChannelChoice,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError((err as Error).message);
          setQrFlowId(null);
        }
      } finally {
        inFlight = false;
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authModalOpen, qrFlowId, method, tgMode, tgStep]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isCloudOnlyMode && !canUseNoPhoneLogin) {
      setError('Sign in with Telegram QR or Phone first to create your account.');
      return;
    }

    const check = validateMultiFactorLoginInput(
      { username, password, cloudPassword, telegramPassword },
      loginRequirements
    );
    if (!check.valid) {
      setError(check.reason || 'Enter all required login fields.');
      return;
    }

    setSubmitting(true);
    try {
      await onLogin({
        password,
        username: username.trim() || undefined,
        cloudPassword: cloudPassword || undefined,
        telegramPassword: telegramPassword || undefined,
      });
      setPassword('');
      setCloudPassword('');
      setTelegramPassword('');
    } catch (err) {
      setError((err as Error).message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!phoneNumber.trim()) {
      setError('Enter your phone number with country code (e.g. +15552345678).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.sendAuthTelegramPhoneCode(phoneNumber.trim());
      setPhoneFlowId(res.flowId);
      setActiveFlowId(res.flowId);
      setPhoneNumber(res.phoneNumber);
      setTgStep('otp');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneFlowId) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.verifyAuthTelegramPhoneCode(phoneFlowId, otpCode.trim());
      if (res.status === 'needs_2fa') {
        setActiveFlowId(res.flowId);
        setTgStep('2fa');
      } else {
        await onTelegramAuthorized({
          isNewAccount: res.isNewAccount,
          needsChannelChoice: res.needsChannelChoice,
        });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFlowId) return;
    setError(null);
    setTwoFactorStep('');
    setSubmitting(true);
    try {
      const res = await api.verifyAuthTelegram2FA(
        activeFlowId,
        twoFactorPassword,
        (step) => setTwoFactorStep(step)
      );
      setTwoFactorStep('Opening Drive...');
      await onTelegramAuthorized({
        isNewAccount: res.isNewAccount,
        needsChannelChoice: res.needsChannelChoice,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
      setTwoFactorStep('');
    }
  };

  const hasExtraLocks =
    loginRequirements.requiresUsername ||
    loginRequirements.requiresCloudPassword ||
    loginRequirements.requiresTelegramPassword;

  return (
    <div className="min-h-screen w-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors duration-200">
      {/* Top Bar Contract: 3 zones, single row, whitespace-nowrap */}
      <header className="sticky top-0 z-30 h-[72px] w-full border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm">
        <div className="h-full max-w-[1200px] mx-auto px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => navigateTo('overview')}
            className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <TeloCrateLogo size="md" />
            <span>TeloDrive</span>
          </button>

          {/* Zone 2: 4 concise single-line links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-[#1a73e8] dark:border-sky-400 text-[#1a73e8] dark:text-sky-400'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal()}
              className="inline-flex items-center justify-center px-6 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a73e8] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
            >
              Sign in
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Mobile page switcher */}
        <nav
          aria-label="Mobile pages"
          className="md:hidden border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-6 flex items-center gap-5 overflow-x-auto text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`py-3 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-[#1a73e8] dark:border-sky-400 text-[#1a73e8] dark:text-sky-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {activePage === 'overview' && (
          <OverviewPage
            onNavigate={navigateTo}
            onOpenSignIn={openAuthModal}
            rememberCloudOnly={isCloudOnlyMode}
          />
        )}
        {activePage === 'features' && (
          <FeaturesPage
            onNavigate={navigateTo}
            onOpenSignIn={openAuthModal}
            rememberCloudOnly={isCloudOnlyMode}
          />
        )}
        {activePage === 'security' && (
          <SecurityPage
            onNavigate={navigateTo}
            onOpenSignIn={openAuthModal}
            rememberCloudOnly={isCloudOnlyMode}
          />
        )}
        {activePage === 'apps' && (
          <AppsPage
            onNavigate={navigateTo}
            onOpenSignIn={openAuthModal}
            rememberCloudOnly={isCloudOnlyMode}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="w-full border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-[1200px] mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => navigateTo('overview')}
              className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-slate-900 dark:text-white"
            >
              <TeloCrateLogo size="xs" />
              <span>TeloDrive</span>
            </button>
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`transition-colors whitespace-nowrap ${
                  activePage === item.id
                    ? 'text-[#1a73e8] dark:text-sky-400 font-medium'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-4">
            <span>Backed by your Telegram account</span>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Sign In / Create Account Dialog */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sign in to TeloDrive"
          onClick={(e) => {
            if (!isStandaloneApp && e.target === e.currentTarget) closeAuthModal();
          }}
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
            isStandaloneApp
              ? 'bg-slate-50 dark:bg-slate-950'
              : 'bg-slate-950/50 backdrop-blur-[2px]'
          }`}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 shadow-2xl relative max-h-[92vh] overflow-y-auto">
            {!isStandaloneApp && (
              <button
                type="button"
                onClick={closeAuthModal}
                aria-label="Close sign in dialog"
                className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            {isStandaloneApp && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                className="absolute top-4 right-4 p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}

            <div className="flex items-center gap-3 mb-5 pr-8">
              <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] dark:bg-sky-950/60 border border-[#d2e3fc] dark:border-sky-900 flex items-center justify-center text-[#1a73e8] dark:text-sky-400 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  {isCloudOnlyMode || loginRequirements.telegramLinked
                    ? 'Sign in to TeloDrive'
                    : 'Sign in or create account'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isCloudOnlyMode
                    ? 'Enter your cloud password to unlock your TeloDrive drive.'
                    : method === 'telegram'
                      ? runningNative
                        ? 'Enter your phone number to receive a login code inside Telegram.'
                        : loginRequirements.telegramLinked
                          ? 'Scan with Telegram or enter your phone number to unlock.'
                          : 'Scan with Telegram or enter your phone number. New accounts are created automatically.'
                      : !loginRequirements.telegramLinked && source !== 'env'
                        ? 'Available after creating your account with Telegram.'
                        : source === 'env'
                          ? 'Use Telegram QR/Phone or the server password.'
                          : 'Sign in without your phone using your TeloDrive credentials.'}
                </p>
              </div>
            </div>

            {/* Two-option switcher removed: Telegram sign-in only */}

            {/* Cloud Password Only Mode (no QR, no Phone) */}
            {isCloudOnlyMode && (
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="vault-cloud-only-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Cloud password
                  </label>
                  <div className="relative">
                    <input
                      id="vault-cloud-only-password"
                      type={showPassword ? 'text' : 'password'}
                      autoFocus
                      autoComplete="current-password"
                      value={cloudPassword}
                      onChange={(e) => setCloudPassword(e.target.value)}
                      placeholder="Enter your cloud password"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30 focus:border-[#1a73e8] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a73e8] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                >
                  {submitting ? 'Unlocking...' : 'Unlock with cloud password'}
                </button>
              </form>
            )}

            {/* Option 1: Direct Sign in / Create Account with Telegram QR or Phone Number */}
            {!isCloudOnlyMode && (
              <div className="space-y-4">
                {!loginRequirements.telegramLoginAvailable ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5 text-xs text-slate-600 dark:text-slate-400">
                    {serverUnreachable ? (
                      <>
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          Cannot reach TeloDrive server
                        </p>
                        <p className="leading-relaxed">
                          Make sure your TeloDrive server is running (default{' '}
                          <span className="font-mono">{DEFAULT_LAN_SERVER_URL}</span>
                          ), or enter your server address below.
                        </p>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="url"
                            value={mobileServerUrl}
                            onChange={(e) => setMobileServerUrl(e.target.value)}
                            placeholder="https://your-server.example.com"
                            className="flex-1 min-w-0 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setConfiguredServerUrl(mobileServerUrl);
                              window.location.reload();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold shrink-0"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Save &amp; retry</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => window.location.reload()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Retry connection</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          Telegram server credentials not configured
                        </p>
                        <p className="leading-relaxed">
                          Add <span className="font-mono">TELEGRAM_API_ID</span> and{' '}
                          <span className="font-mono">TELEGRAM_API_HASH</span> on the server to
                          enable QR and phone sign-in.
                        </p>
                      </>
                    )}
                  </div>
                ) : tgStep === 'start' ? (
                  <>
                    <div className="flex items-center justify-center gap-4 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setTgMode('qr');
                          setError(null);
                        }}
                        className={`inline-flex items-center gap-1.5 pb-1 font-medium border-b-2 transition-colors ${
                          tgMode === 'qr'
                            ? 'border-[#1a73e8] dark:border-sky-400 text-[#1a73e8] dark:text-sky-300'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>{runningNative ? 'Telegram Approve' : 'QR Code'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTgMode('phone');
                          setQrFlowId(null);
                          setError(null);
                        }}
                        className={`inline-flex items-center gap-1.5 pb-1 font-medium border-b-2 transition-colors ${
                          tgMode === 'phone'
                            ? 'border-[#1a73e8] dark:border-sky-400 text-[#1a73e8] dark:text-sky-300'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Phone Number</span>
                      </button>
                    </div>

                    {tgMode === 'qr' ? (
                      <div className="text-center space-y-3">
                        {qrDataUrl ? (
                          <div className="inline-flex p-2.5 rounded-xl bg-white border border-slate-200 dark:border-slate-700 shadow-sm">
                            <img
                              src={qrDataUrl}
                              alt="Scan this QR code in Telegram Settings > Devices"
                              className="w-44 h-44 object-contain"
                            />
                          </div>
                        ) : (
                          <div className="h-44 flex items-center justify-center">
                            <button
                              type="button"
                              onClick={handleStartQr}
                              disabled={qrLoading}
                              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] text-white text-xs font-semibold disabled:opacity-60"
                            >
                              <QrCode className="w-4 h-4" />
                              <span>{qrLoading ? 'Loading QR...' : 'Generate QR code'}</span>
                            </button>
                          </div>
                        )}
                        {qrLoginUrl && (
                          <div className={runningNative ? 'block' : 'md:hidden'}>
                            <a
                              href={qrLoginUrl}
                              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] text-white text-xs font-semibold transition-colors"
                            >
                              <span>Open in Telegram to approve</span>
                            </a>
                          </div>
                        )}
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {runningNative
                            ? 'Tap the button above to open Telegram and approve sign-in, or scan this QR from another device.'
                            : 'Telegram → Settings → Devices → Link Desktop Device'}
                        </p>
                        {qrDataUrl && (
                          <button
                            type="button"
                            onClick={handleStartQr}
                            disabled={qrLoading}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${qrLoading ? 'animate-spin' : ''}`} />
                            <span>Refresh QR</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <form onSubmit={handleSendPhoneCode} className="space-y-3">
                        <div>
                          <label
                            htmlFor="login-phone"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            Country &amp; phone number
                          </label>
                          <CountryCodePicker
                            inputId="login-phone"
                            value={phoneNumber}
                            onChange={setPhoneNumber}
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full py-2.5 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold disabled:opacity-60"
                        >
                          {submitting ? 'Sending code...' : 'Send login code'}
                        </button>
                      </form>
                    )}
                  </>
                ) : tgStep === 'otp' ? (
                  <form onSubmit={handleVerifyOtp} className="space-y-3">
                    <div>
                      <label
                        htmlFor="login-otp"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Verification code sent to {phoneNumber}
                      </label>
                      <input
                        id="login-otp"
                        type="text"
                        inputMode="numeric"
                        autoFocus
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="12345"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tracking-widest text-center text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] text-white text-sm font-semibold disabled:opacity-60"
                    >
                      {submitting ? 'Verifying...' : 'Verify & unlock'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerify2FA} className="space-y-3">
                    <div>
                      <label
                        htmlFor="login-2fa"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Telegram 2FA cloud password
                      </label>
                      <div className="relative">
                        <input
                          id="login-2fa"
                          type={showPassword ? 'text' : 'password'}
                          autoFocus
                          value={twoFactorPassword}
                          onChange={(e) => setTwoFactorPassword(e.target.value)}
                          placeholder="Enter existing Telegram 2FA password"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        This is the Two-Step Verification password already set inside your{' '}
                        <strong>Telegram app</strong> (Settings → Privacy and Security → Two-Step
                        Verification), not a new password.
                      </p>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] text-white text-sm font-semibold disabled:opacity-60"
                    >
                      {submitting ? twoFactorStep || 'Signing in...' : 'Confirm & unlock'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTgStep('start');
                        setTwoFactorPassword('');
                        setError(null);
                      }}
                      className="w-full py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      ← Back / Start over
                    </button>
                  </form>
                )}

                {error && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {error}
                  </p>
                )}
              </div>
            )}

            {/* No-phone login removed */}
            {false && !isCloudOnlyMode && method === 'password' &&
              (!loginRequirements.telegramLinked && source !== 'env' ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3 text-xs text-slate-600 dark:text-slate-400">
                  <p className="font-medium text-slate-800 dark:text-slate-200">
                    No account created yet
                  </p>
                  <p className="leading-relaxed">
                    TeloDrive stores your files in your own Telegram account, so you must sign in
                    with <strong>QR / Phone</strong> first to create your account. Right after
                    signing in, you will set your account password and cloud password—then{' '}
                    <strong>No phone</strong> login will work from any computer.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      userSelectedMethodRef.current = true;
                      setMethod('telegram');
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Go to QR / Phone login</span>
                  </button>
                </div>
              ) : !canUseNoPhoneLogin ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3 text-xs text-slate-600 dark:text-slate-400">
                  <p className="font-medium text-slate-800 dark:text-slate-200">
                    No local password set yet
                  </p>
                  <p className="leading-relaxed">
                    Sign in with the <strong>QR / Phone</strong> tab to finish setting your account
                    password and cloud password for no-phone login.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      userSelectedMethodRef.current = true;
                      setMethod('telegram');
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Go to QR / Phone login</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handlePasswordSubmit} className="space-y-3.5">
                  {loginRequirements.requiresUsername && (
                    <div>
                      <label
                        htmlFor="vault-username"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Account username
                      </label>
                      <input
                        id="vault-username"
                        type="text"
                        autoFocus
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="@username"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30 focus:border-[#1a73e8] transition-colors"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="vault-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Account password
                    </label>
                    <div className="relative">
                      <input
                        id="vault-password"
                        type={showPassword ? 'text' : 'password'}
                        autoFocus={!loginRequirements.requiresUsername}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30 focus:border-[#1a73e8] transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {loginRequirements.requiresCloudPassword && (
                    <div>
                      <label
                        htmlFor="vault-cloud-password"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Cloud password
                      </label>
                      <input
                        id="vault-cloud-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="off"
                        value={cloudPassword}
                        onChange={(e) => setCloudPassword(e.target.value)}
                        placeholder="Enter cloud password"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30 focus:border-[#1a73e8] transition-colors"
                      />
                    </div>
                  )}

                  {loginRequirements.requiresTelegramPassword && (
                    <div>
                      <label
                        htmlFor="vault-telegram-password"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Telegram password
                      </label>
                      <input
                        id="vault-telegram-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="off"
                        value={telegramPassword}
                        onChange={(e) => setTelegramPassword(e.target.value)}
                        placeholder="Enter Telegram password"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/30 focus:border-[#1a73e8] transition-colors"
                      />
                    </div>
                  )}

                  {error && (
                    <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a73e8] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                  >
                    {submitting ? 'Unlocking...' : 'Unlock drive'}
                  </button>

                  {!hasExtraLocks && source !== 'env' && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Tip: You can also require an account username, cloud password, and Telegram
                      password in <strong>Settings → Security</strong> for no-phone sign-in.
                    </p>
                  )}
                </form>
              ))}

                  <p className="mt-5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Sign in with your Telegram account. Your session stays active until you click Log out.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
