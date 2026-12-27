import React, { useState } from 'react';
import { Check, Delete, Lock } from 'lucide-react';
import { verifyAppLockPin } from '../utils/platform';
import { TeloCrateLogo } from './TeloCrateLogo';

interface AppPinLockScreenProps {
  onUnlock: () => void;
  onLogout: () => Promise<void>;
}

const MAX_LEN = 6;
const MIN_LEN = 4;

export const AppPinLockScreen: React.FC<AppPinLockScreenProps> = ({ onUnlock, onLogout }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleDigit = (d: string) => {
    setError(null);
    setPin((prev) => (prev.length < MAX_LEN ? prev + d : prev));
  };

  const handleBackspace = () => {
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const handleSubmit = () => {
    if (pin.length < MIN_LEN) {
      setError('Enter your 4 to 6 digit PIN.');
      return;
    }
    if (verifyAppLockPin(pin)) {
      setPin('');
      setError(null);
      onUnlock();
    } else {
      setError('Wrong PIN. Please try again.');
      setPin('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-50 dark:bg-[#0e1013] text-slate-900 dark:text-[#e3e3e3] flex flex-col items-center justify-between px-6 py-12 select-none">
      <div className="flex flex-col items-center gap-3 pt-4">
        <div className="w-12 h-12 rounded-2xl bg-[#e8f0fe] dark:bg-sky-950/60 border border-[#d2e3fc] dark:border-sky-900 flex items-center justify-center text-[#1a73e8] dark:text-[#8ab4f8]">
          <Lock className="w-6 h-6" />
        </div>
        <div className="flex items-center gap-2">
          <TeloCrateLogo size="xs" />
          <span className="font-display text-lg font-semibold">TeloDrive</span>
        </div>
        <p className="text-sm text-slate-600 dark:text-[#9aa0a6]">Enter your app PIN to unlock</p>

        {/* PIN Dots */}
        <div className="flex items-center gap-3.5 pt-4" aria-label={`PIN length ${pin.length}`}>
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const filled = i < pin.length;
            const visibleSlot = i < Math.max(MIN_LEN, pin.length);
            return (
              <span
                key={i}
                className={`rounded-full transition-all duration-150 ${
                  filled
                    ? 'w-3.5 h-3.5 bg-[#1a73e8] dark:bg-[#8ab4f8] scale-110'
                    : visibleSlot
                      ? 'w-3 h-3 border-2 border-slate-400 dark:border-slate-500'
                      : 'w-2 h-2 border border-slate-300 dark:border-slate-700'
                }`}
              />
            );
          })}
        </div>

        <div className="h-5 flex items-center">
          {error && (
            <p role="alert" className="text-xs font-medium text-rose-500">
              {error}
            </p>
          )}
        </div>
      </div>

      {/* Numeric Keypad */}
      <div className="w-full max-w-[290px] grid grid-cols-3 gap-4 pb-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <button
            key={digit}
            type="button"
            onClick={() => handleDigit(digit)}
            className="h-16 rounded-full bg-slate-200/70 dark:bg-[#1e2024] active:bg-slate-300 dark:active:bg-[#2e3136] text-2xl font-medium transition-colors"
          >
            {digit}
          </button>
        ))}

        <button
          type="button"
          onClick={handleBackspace}
          aria-label="Backspace"
          className="h-16 rounded-full flex items-center justify-center text-slate-600 dark:text-[#c4c7c5] active:bg-slate-200 dark:active:bg-white/10 transition-colors"
        >
          <Delete className="w-6 h-6" />
        </button>

        <button
          type="button"
          onClick={() => handleDigit('0')}
          className="h-16 rounded-full bg-slate-200/70 dark:bg-[#1e2024] active:bg-slate-300 dark:active:bg-[#2e3136] text-2xl font-medium transition-colors"
        >
          0
        </button>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={pin.length < MIN_LEN}
          aria-label="Unlock"
          className="h-16 rounded-full bg-[#1a73e8] dark:bg-[#0b57d0] text-white flex items-center justify-center active:scale-95 disabled:opacity-35 transition-all"
        >
          <Check className="w-7 h-7" />
        </button>
      </div>

      <button
        type="button"
        onClick={onLogout}
        className="text-xs font-medium text-slate-500 dark:text-[#9aa0a6] hover:text-rose-500 pb-2"
      >
        Forgot PIN? Log out
      </button>
    </div>
  );
};
