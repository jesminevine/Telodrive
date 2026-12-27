import React, { useState } from 'react';
import { CloudCog, Eye, EyeOff, KeyRound, Lock, LogOut, ShieldCheck } from 'lucide-react';
import type { AuthStatus } from '../types/drive';
import { api } from '../services/api';

interface MandatorySecuritySetupModalProps {
  loginRequirements: AuthStatus['loginRequirements'];
  onUpdated: (patch: {
    accountUsername?: string | null;
    loginRequirements: AuthStatus['loginRequirements'];
  }) => void;
  onLock: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

/**
 * Non-dismissible security gate shown immediately after account creation:
 * 1) Sets local account password if account was created directly via Telegram QR/Phone.
 * 2) Requires setting a Cloud password before continuing.
 * 3) Asks the "Remember" popup: clicking Remember locks future sign-ins to Cloud Password only
 *    (no QR, no Phone); clicking Not now keeps the normal QR/Phone/Password flow unchanged.
 */
export const MandatorySecuritySetupModal: React.FC<MandatorySecuritySetupModalProps> = ({
  loginRequirements,
  onUpdated,
  onLock,
  onNotify,
}) => {
  const needsAccountPassword = loginRequirements.hasLocalPassword === false;
  const needsCloudPassword = !loginRequirements.requiresCloudPassword;

  // Capture whether account password was needed at entry so step numbering stays stable
  const [hadAccountStep] = useState(needsAccountPassword);
  const currentStep: 'account_password' | 'cloud_password' | 'remember_choice' =
    needsAccountPassword
      ? 'account_password'
      : needsCloudPassword
        ? 'cloud_password'
        : 'remember_choice';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 6) {
      setError(
        currentStep === 'account_password'
          ? 'Account password must be at least 6 characters.'
          : 'Cloud password must be at least 6 characters.'
      );
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      if (currentStep === 'account_password') {
        const res = await api.changePassword('', password);
        setPassword('');
        setConfirmPassword('');
        if (res.loginRequirements) {
          onUpdated({ loginRequirements: res.loginRequirements });
        }
        onNotify('Account password saved. Now set your required cloud password.');
      } else {
        const res = await api.setCloudPassword(password);
        setPassword('');
        setConfirmPassword('');
        onUpdated({
          accountUsername: res.accountUsername,
          loginRequirements: res.loginRequirements,
        });
        onNotify('Cloud password saved. Choose whether to remember cloud-password-only sign-in.');
      }
    } catch (err) {
      setError((err as Error).message || 'Could not save password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRememberChoice = async (remember: boolean) => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.setRememberCloudOnly(remember);
      onUpdated({ loginRequirements: res.loginRequirements });
      onNotify(
        remember
          ? 'Saved. Only your cloud password will be used to sign in (QR and Phone are hidden).'
          : 'Skipped. Normal QR, Phone, and password sign-in remain available.'
      );
    } catch (err) {
      setError((err as Error).message || 'Could not save your preference.');
    } finally {
      setSubmitting(false);
    }
  };

  const totalSteps = hadAccountStep ? 3 : 2;
  const stepNumber =
    currentStep === 'account_password'
      ? 1
      : currentStep === 'cloud_password'
        ? hadAccountStep
          ? 2
          : 1
        : totalSteps;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mandatory-security-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-6 pt-6 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-sky-50 dark:bg-sky-950/70 border border-sky-200 dark:border-sky-900 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
              {currentStep === 'account_password' ? (
                <Lock className="w-5 h-5" />
              ) : currentStep === 'cloud_password' ? (
                <CloudCog className="w-5 h-5" />
              ) : (
                <KeyRound className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                {currentStep === 'remember_choice'
                  ? `Step ${stepNumber} of ${totalSteps} · Optional`
                  : `Required · Step ${stepNumber} of ${totalSteps}`}
              </p>
              <h2
                id="mandatory-security-title"
                className="font-display text-lg font-semibold text-slate-900 dark:text-white mt-0.5"
              >
                {currentStep === 'account_password'
                  ? 'Set your account password'
                  : currentStep === 'cloud_password'
                    ? 'Set your cloud password'
                    : 'Remember cloud password sign-in?'}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-1">
                {currentStep === 'account_password'
                  ? 'Protect your TeloDrive account and Windows File Explorer drive mount. Next, you must set a cloud password.'
                  : currentStep === 'cloud_password'
                    ? 'You must set a cloud password to finish securing your TeloDrive account before opening your drive.'
                    : 'If you choose Remember, future sign-ins will only ask for your cloud password—QR code and Phone options will be hidden and disabled.'}
              </p>
            </div>
          </div>
        </div>

        {currentStep === 'remember_choice' ? (
          <div className="p-6 space-y-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              <p>
                <strong className="text-slate-900 dark:text-slate-100">Remember:</strong> Only the
                cloud password you just set will work to sign in. QR code and Phone login will not
                appear.
              </p>
              <p>
                <strong className="text-slate-900 dark:text-slate-100">Not now:</strong> Nothing
                changes—QR code, Phone, and normal password login keep working as usual.
              </p>
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleRememberChoice(true)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{submitting ? 'Saving...' : 'Remember (cloud password only)'}</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleRememberChoice(false)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors disabled:opacity-60"
              >
                <span>Not now — keep QR &amp; Phone options</span>
              </button>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>You can change this later in Settings → Security.</span>
              <button
                type="button"
                onClick={() => void onLock()}
                className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
              >
                <LogOut className="w-3 h-3" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            <div>
              <label
                htmlFor="mandatory-pw-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {currentStep === 'account_password' ? 'Account password' : 'Cloud password'}
              </label>
              <div className="relative">
                <input
                  id="mandatory-pw-input"
                  type={showPassword ? 'text' : 'password'}
                  autoFocus
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="mandatory-pw-confirm"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {currentStep === 'account_password'
                  ? 'Confirm account password'
                  : 'Confirm cloud password'}
              </label>
              <input
                id="mandatory-pw-confirm"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {submitting
                  ? 'Saving...'
                  : currentStep === 'account_password'
                    ? 'Save password & continue'
                    : 'Save cloud password & continue'}
              </span>
            </button>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Stored as salted scrypt hashes on the server.</span>
              <button
                type="button"
                onClick={() => void onLock()}
                className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
              >
                <LogOut className="w-3 h-3" />
                <span>Sign out</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
