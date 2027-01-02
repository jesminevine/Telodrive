import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderPlus,
  KeyRound,
  Lock,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  AuthStatus,
  DriveItem,
  TelegramAccountSummary,
  TelegramChannelCheckResult,
  TelegramPublicConfig,
} from '../types/drive';
import { api } from '../services/api';

interface LinkTelegramModalProps {
  telegram: TelegramPublicConfig;
  initialStep?: 'auth' | 'channels';
  onClose: () => void;
  onUpdated: (payload: {
    telegram: TelegramPublicConfig;
    items?: DriveItem[];
    stats?: AuthStatus['stats'];
    accountChanged?: boolean;
  }) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

type LoginTab = 'qr' | 'phone';
type FlowStep = 'auth' | 'otp' | '2fa' | 'channel_conflict' | 'done';

export const LinkTelegramModal: React.FC<LinkTelegramModalProps> = ({
  telegram,
  initialStep = 'auth',
  onClose,
  onUpdated,
  onNotify,
}) => {
  const [tab, setTab] = useState<LoginTab>('qr');
  const [step, setStep] = useState<FlowStep>(initialStep === 'channels' ? 'channel_conflict' : 'auth');

  // Optional API credentials (required by Telegram MTProto if not set in env)
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [showCredsForm, setShowCredsForm] = useState(!telegram.hasApiCredentials);

  // QR login state
  const [qrFlowId, setQrFlowId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);

  // Phone + OTP + 2FA state
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneFlowId, setPhoneFlowId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [activeFlowId, setActiveFlowId] = useState<string | null>(null);

  // Post-auth channel check & conflict resolution
  const [linkedAccount, setLinkedAccount] = useState<TelegramAccountSummary | null>(
    telegram.account || null
  );
  const [channelCheck, setChannelCheck] = useState<TelegramChannelCheckResult | null>(null);
  const [selectedExistingId, setSelectedExistingId] = useState<string | undefined>(undefined);
  const [clearIndexOnOverwrite, setClearIndexOnOverwrite] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load existing channels directly if opened in channel manager mode
  useEffect(() => {
    if (initialStep !== 'channels') return;
    let active = true;
    setBusy(true);
    setError(null);
    api
      .inspectTelegramChannels()
      .then((res) => {
        if (!active) return;
        setChannelCheck(res);
        setSelectedExistingId(res.existingChannel?.id || res.matchingChannels[0]?.id);
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [initialStep]);

  const handleAuthSuccess = (
    account: TelegramAccountSummary,
    check: TelegramChannelCheckResult,
    updatedTelegram: TelegramPublicConfig
  ) => {
    setLinkedAccount(account);
    setChannelCheck(check);
    setSelectedExistingId(check.existingChannel?.id || check.matchingChannels[0]?.id);
    onUpdated({ telegram: updatedTelegram, accountChanged: true });

    if ((check.status === 'auto_created' || check.status === 'selected') && check.activeChannel) {
      setStep('done');
      onNotify(
        check.status === 'auto_created'
          ? `Linked Telegram and created private channel "${check.activeChannel.title}".`
          : `Signed in using your existing channel "${check.activeChannel.title}".`
      );
    } else {
      // Existing "teledrive" channel detected on first link — ask overwrite vs create teledrive 1, 2...
      setStep('channel_conflict');
    }
  };

  const handleAuthSuccessRef = useRef(handleAuthSuccess);
  handleAuthSuccessRef.current = handleAuthSuccess;

  // Poll QR status while QR is active
  useEffect(() => {
    if (!qrFlowId || step !== 'auth' || tab !== 'qr') return;
    let cancelled = false;
    let inFlight = false;

    const timer = window.setInterval(async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const res = await api.pollTelegramQrStatus(qrFlowId);
        if (cancelled) return;
        if (res.status === 'waiting') {
          if (res.qrDataUrl) setQrDataUrl(res.qrDataUrl);
        } else if (res.status === 'needs_2fa') {
          setActiveFlowId(res.flowId);
          setQrFlowId(null);
          setStep('2fa');
        } else if (res.status === 'authorized') {
          setQrFlowId(null);
          handleAuthSuccessRef.current(res.account, res.channelCheck, res.telegram);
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
  }, [qrFlowId, step, tab]);

  const validateCredsBeforeSubmit = (): boolean => {
    const hasInline = Boolean(apiId.trim() && apiHash.trim());
    if (!telegram.hasApiCredentials && !hasInline) {
      setShowCredsForm(true);
      setError('Enter your Telegram API ID and API Hash from my.telegram.org first.');
      return false;
    }
    if ((apiId.trim() && !apiHash.trim()) || (!apiId.trim() && apiHash.trim())) {
      setShowCredsForm(true);
      setError('Enter both your Telegram API ID and API Hash.');
      return false;
    }
    return true;
  };

  const getInlineCredsPayload = () => {
    if (!apiId.trim() || !apiHash.trim()) return undefined;
    return { apiId: apiId.trim(), apiHash: apiHash.trim() };
  };

  const handleGenerateQr = async () => {
    setError(null);
    if (!validateCredsBeforeSubmit()) return;
    setQrLoading(true);
    try {
      const res = await api.startTelegramQrLogin(getInlineCredsPayload());
      if (res.telegram) onUpdated({ telegram: res.telegram });
      setQrFlowId(res.flowId);
      setQrDataUrl(res.qrDataUrl);
      setShowCredsForm(false);
    } catch (err) {
      setError((err as Error).message);
      if ((err as Error).message.toLowerCase().includes('api id')) {
        setShowCredsForm(true);
      }
    } finally {
      setQrLoading(false);
    }
  };

  const handleSaveApiCreds = async () => {
    setError(null);
    if (!apiId.trim() || !apiHash.trim()) {
      setError('Enter both your Telegram API ID and API Hash from my.telegram.org.');
      return;
    }
    setBusy(true);
    try {
      const updated = await api.saveTelegramApiCredentials(apiId.trim(), apiHash.trim());
      onUpdated({ telegram: updated });
      setShowCredsForm(false);
      setApiId('');
      setApiHash('');
      onNotify('Saved Telegram API credentials permanently on the server.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const autoStartedQrRef = useRef(false);
  useEffect(() => {
    if (
      initialStep === 'auth' &&
      step === 'auth' &&
      tab === 'qr' &&
      telegram.hasApiCredentials &&
      !qrFlowId &&
      !qrDataUrl &&
      !autoStartedQrRef.current
    ) {
      autoStartedQrRef.current = true;
      void handleGenerateQr();
    }
  });

  const handleSendPhoneCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateCredsBeforeSubmit()) return;
    if (!phoneNumber.trim()) {
      setError('Enter your phone number with country code (for example, +15552345678).');
      return;
    }
    setBusy(true);
    try {
      const res = await api.sendTelegramPhoneCode({
        phoneNumber: phoneNumber.trim(),
        ...(getInlineCredsPayload() || {}),
      });
      if (res.telegram) onUpdated({ telegram: res.telegram });
      setPhoneFlowId(res.flowId);
      setActiveFlowId(res.flowId);
      setPhoneNumber(res.phoneNumber);
      setShowCredsForm(false);
      setStep('otp');
    } catch (err) {
      setError((err as Error).message);
      if ((err as Error).message.toLowerCase().includes('api id')) {
        setShowCredsForm(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneFlowId) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.verifyTelegramPhoneCode(phoneFlowId, otpCode.trim());
      if (res.status === 'needs_2fa') {
        setActiveFlowId(res.flowId);
        setStep('2fa');
      } else {
        handleAuthSuccess(res.account, res.channelCheck, res.telegram);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFlowId) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.verifyTelegram2FA(activeFlowId, twoFactorPassword);
      handleAuthSuccess(res.account, res.channelCheck, res.telegram);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResolveChannel = async (action: 'overwrite' | 'create_new') => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.resolveTelegramChannel({
        action,
        targetChannelId: selectedExistingId,
        clearIndex: action === 'overwrite' ? clearIndexOnOverwrite : false,
      });
      onUpdated({
        telegram: res.telegram,
        items: res.items,
        stats: res.stats,
      });
      setChannelCheck((prev) =>
        prev
          ? { ...prev, status: 'selected', activeChannel: res.activeChannel }
          : {
              status: 'selected',
              activeChannel: res.activeChannel,
              matchingChannels: [res.activeChannel],
              suggestedNextName: `${res.activeChannel.title} 1`,
            }
      );
      setStep('done');
      onNotify(
        action === 'overwrite'
          ? `Connected to existing channel "${res.activeChannel.title}".`
          : `Created new private channel "${res.activeChannel.title}".`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const nextName = channelCheck?.suggestedNextName || 'teledrive 1';
  const existingChannel = channelCheck?.existingChannel || channelCheck?.matchingChannels?.[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Link Telegram account"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {step === 'channel_conflict'
                ? 'Private channel already exists'
                : step === 'done'
                  ? 'Telegram account linked'
                  : 'Link Telegram account'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {step === 'channel_conflict'
                ? 'Choose whether to overwrite the existing channel or create a numbered one.'
                : step === 'done'
                  ? 'TeloDrive is ready to store files in your private Telegram channel.'
                  : 'Auto-creates a private “teledrive” channel for your files.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Telegram link wizard"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Step 1: QR or Phone Auth */}
          {step === 'auth' && (
            <>
              {/* Mode Tabs */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setTab('qr');
                    setError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-2 py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                    tab === 'qr'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <QrCode className="w-4 h-4" />
                  <span>QR Code</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('phone');
                    setQrFlowId(null);
                    setError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-2 py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                    tab === 'phone'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Phone className="w-4 h-4" />
                  <span>Phone Number</span>
                </button>
              </div>

              {/* One-time Telegram API Credentials — completely hidden once saved */}
              {(!telegram.hasApiCredentials || showCredsForm) && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-3">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <span className="inline-flex items-center gap-2">
                      <KeyRound className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>
                        {telegram.hasApiCredentials
                          ? 'Update Telegram API ID & Hash'
                          : 'One-time setup: Telegram API ID & Hash'}
                      </span>
                    </span>
                    {telegram.hasApiCredentials && (
                      <button
                        type="button"
                        onClick={() => setShowCredsForm(false)}
                        className="text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        Hide
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Get your free API ID and API Hash from{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      my.telegram.org
                    </span>{' '}
                    once. Saved permanently on your server—you won&apos;t be asked again.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="tg-api-id"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                      >
                        API ID
                      </label>
                      <input
                        id="tg-api-id"
                        type="text"
                        inputMode="numeric"
                        value={apiId}
                        onChange={(e) => setApiId(e.target.value)}
                        placeholder="e.g. 12345678"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="tg-api-hash"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                      >
                        API Hash
                      </label>
                      <input
                        id="tg-api-hash"
                        type="password"
                        value={apiHash}
                        onChange={(e) => setApiHash(e.target.value)}
                        placeholder="32-char hex hash"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSaveApiCreds}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-60"
                    >
                      {busy ? 'Saving...' : 'Save once & continue'}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'qr' ? (
                <div className="space-y-4 text-center">
                  {qrDataUrl ? (
                    <div className="space-y-3">
                      <div className="inline-flex p-3 rounded-xl bg-white border border-slate-200 dark:border-slate-700 shadow-sm">
                        <img
                          src={qrDataUrl}
                          alt="Scan this QR code in Telegram Settings > Devices"
                          className="w-52 h-52 object-contain"
                        />
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-xs mx-auto">
                        Open Telegram on your phone → <strong>Settings</strong> →{' '}
                        <strong>Devices</strong> → <strong>Link Desktop Device</strong> and scan
                        this code.
                      </p>
                      <button
                        type="button"
                        onClick={handleGenerateQr}
                        disabled={qrLoading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${qrLoading ? 'animate-spin' : ''}`} />
                        <span>Refresh QR code</span>
                      </button>
                    </div>
                  ) : (
                    <div className="py-6 space-y-4">
                      <div className="w-16 h-16 rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-900 flex items-center justify-center mx-auto text-sky-600 dark:text-sky-400">
                        <QrCode className="w-8 h-8" />
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                        Generate a live Telegram login QR code. After you scan it, TeloDrive will
                        check for an existing <span className="font-mono">teledrive</span> channel
                        or create a private one automatically.
                      </p>
                      <button
                        type="button"
                        onClick={handleGenerateQr}
                        disabled={qrLoading}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                      >
                        <QrCode className="w-4 h-4" />
                        <span>{qrLoading ? 'Connecting to Telegram...' : 'Generate QR code'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSendPhoneCode} className="space-y-4">
                  <div>
                    <label
                      htmlFor="tg-phone"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Phone number (with country code)
                    </label>
                    <input
                      id="tg-phone"
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+1 555 234 5678"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                    />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Telegram will send a one-time login code inside your Telegram app. After you
                    confirm it, TeloDrive automatically sets up your private{' '}
                    <span className="font-mono">teledrive</span> channel.
                  </p>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {busy ? 'Sending code...' : 'Send verification code'}
                  </button>
                </form>
              )}

              {telegram.hasApiCredentials && !showCredsForm && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => setShowCredsForm(true)}
                    className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 hover:underline"
                  >
                    Update saved Telegram API credentials
                  </button>
                </div>
              )}
            </>
          )}

          {/* Step 2: OTP Verification */}
          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Enter code sent to <span className="font-mono">{phoneNumber}</span>
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Check your Telegram app messages for the verification code.
                </p>
              </div>
              <div>
                <label
                  htmlFor="tg-otp"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Verification code
                </label>
                <input
                  id="tg-otp"
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="12345"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStep('auth');
                    setOtpCode('');
                    setError(null);
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-60"
                >
                  {busy ? 'Verifying...' : 'Verify & continue'}
                </button>
              </div>
            </form>
          )}

          {/* Step 3: 2FA Cloud Password */}
          {step === '2fa' && (
            <form onSubmit={handleVerify2FA} className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-sky-950/60 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                  <Lock className="w-4.5 h-4.5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    Two-step verification enabled
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Enter your Telegram cloud password to finish linking your account.
                  </p>
                </div>
              </div>
              <div>
                <label
                  htmlFor="tg-2fa"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Telegram cloud password
                </label>
                <input
                  id="tg-2fa"
                  type="password"
                  autoFocus
                  value={twoFactorPassword}
                  onChange={(e) => setTwoFactorPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-60"
              >
                {busy ? 'Checking password...' : 'Unlock Telegram & set up channel'}
              </button>
            </form>
          )}

          {/* Step 4: Existing "teledrive" Channel Conflict Prompt */}
          {step === 'channel_conflict' && (
            <div className="space-y-4">
              {busy && !channelCheck ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  Checking your Telegram channels...
                </p>
              ) : (
                <>
                  <div className="flex items-start gap-3 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 p-3.5">
                    <AlertTriangle className="w-4.5 h-4.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950 dark:text-amber-100 leading-relaxed">
                      <p className="font-semibold">
                        A private channel named “{existingChannel?.title || 'teledrive'}” already
                        exists on your account.
                      </p>
                      <p className="text-amber-800 dark:text-amber-300 mt-1">
                        Choose whether to overwrite and reuse that channel, or create a brand-new
                        private channel named{' '}
                        <span className="font-mono font-semibold">{nextName}</span>.
                      </p>
                    </div>
                  </div>

                  {channelCheck && channelCheck.matchingChannels.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Matching channels found
                      </p>
                      <ul className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                        {channelCheck.matchingChannels.map((ch) => (
                          <li key={ch.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedExistingId(ch.id)}
                              className={`w-full px-3.5 py-2.5 flex items-center justify-between text-xs text-left transition-colors ${
                                selectedExistingId === ch.id
                                  ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-medium'
                                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              <span>{ch.title}</span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {ch.isPrivate ? 'Private' : 'Public'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={clearIndexOnOverwrite}
                      onChange={(e) => setClearIndexOnOverwrite(e.target.checked)}
                      className="mt-0.5 accent-sky-600"
                    />
                    <span>
                      Clear current TeloDrive file index when overwriting (existing Telegram
                      messages are preserved safely).
                    </span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleResolveChannel('overwrite')}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-60"
                    >
                      <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>
                        Overwrite “
                        {channelCheck?.matchingChannels.find((c) => c.id === selectedExistingId)
                          ?.title ||
                          existingChannel?.title ||
                          'teledrive'}
                        ”
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleResolveChannel('create_new')}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      <FolderPlus className="w-4 h-4" />
                      <span>Create “{nextName}”</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Step 5: Linked & Channel Ready */}
          {step === 'done' && (
            <div className="py-3 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center mx-auto text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {linkedAccount
                    ? `Connected as ${linkedAccount.firstName}${linkedAccount.username ? ` (@${linkedAccount.username})` : ''}`
                    : 'Storage channel ready'}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Active private channel:{' '}
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {channelCheck?.activeChannel?.title || telegram.activeChannel?.title || 'teledrive'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold"
              >
                Open TeloDrive
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
