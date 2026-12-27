import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';

export interface CountryCodeItem {
  name: string;
  dial: string;
  flag: string;
  iso: string;
}

export const COUNTRY_CODES: CountryCodeItem[] = [
  { name: 'Afghanistan', dial: '+93', flag: '🇦🇫', iso: 'AF' },
  { name: 'Albania', dial: '+355', flag: '🇦🇱', iso: 'AL' },
  { name: 'Algeria', dial: '+213', flag: '🇩🇿', iso: 'DZ' },
  { name: 'Argentina', dial: '+54', flag: '🇦🇷', iso: 'AR' },
  { name: 'Armenia', dial: '+374', flag: '🇦🇲', iso: 'AM' },
  { name: 'Australia', dial: '+61', flag: '🇦🇺', iso: 'AU' },
  { name: 'Austria', dial: '+43', flag: '🇦🇹', iso: 'AT' },
  { name: 'Azerbaijan', dial: '+994', flag: '🇦🇿', iso: 'AZ' },
  { name: 'Bahrain', dial: '+973', flag: '🇧🇭', iso: 'BH' },
  { name: 'Bangladesh', dial: '+880', flag: '🇧🇩', iso: 'BD' },
  { name: 'Belarus', dial: '+375', flag: '🇧🇾', iso: 'BY' },
  { name: 'Belgium', dial: '+32', flag: '🇧🇪', iso: 'BE' },
  { name: 'Brazil', dial: '+55', flag: '🇧🇷', iso: 'BR' },
  { name: 'Bulgaria', dial: '+359', flag: '🇧🇬', iso: 'BG' },
  { name: 'Cambodia', dial: '+855', flag: '🇰🇭', iso: 'KH' },
  { name: 'Canada', dial: '+1', flag: '🇨🇦', iso: 'CA' },
  { name: 'Chile', dial: '+56', flag: '🇨🇱', iso: 'CL' },
  { name: 'China', dial: '+86', flag: '🇨🇳', iso: 'CN' },
  { name: 'Colombia', dial: '+57', flag: '🇨🇴', iso: 'CO' },
  { name: 'Croatia', dial: '+385', flag: '🇭🇷', iso: 'HR' },
  { name: 'Czech Republic', dial: '+420', flag: '🇨🇿', iso: 'CZ' },
  { name: 'Denmark', dial: '+45', flag: '🇩🇰', iso: 'DK' },
  { name: 'Egypt', dial: '+20', flag: '🇪🇬', iso: 'EG' },
  { name: 'Ethiopia', dial: '+251', flag: '🇪🇹', iso: 'ET' },
  { name: 'Finland', dial: '+358', flag: '🇫🇮', iso: 'FI' },
  { name: 'France', dial: '+33', flag: '🇫🇷', iso: 'FR' },
  { name: 'Georgia', dial: '+995', flag: '🇬🇪', iso: 'GE' },
  { name: 'Germany', dial: '+49', flag: '🇩🇪', iso: 'DE' },
  { name: 'Ghana', dial: '+233', flag: '🇬🇭', iso: 'GH' },
  { name: 'Greece', dial: '+30', flag: '🇬🇷', iso: 'GR' },
  { name: 'Hong Kong', dial: '+852', flag: '🇭🇰', iso: 'HK' },
  { name: 'Hungary', dial: '+36', flag: '🇭🇺', iso: 'HU' },
  { name: 'India', dial: '+91', flag: '🇮🇳', iso: 'IN' },
  { name: 'Indonesia', dial: '+62', flag: '🇮🇩', iso: 'ID' },
  { name: 'Iran', dial: '+98', flag: '🇮🇷', iso: 'IR' },
  { name: 'Iraq', dial: '+964', flag: '🇮🇶', iso: 'IQ' },
  { name: 'Ireland', dial: '+353', flag: '🇮🇪', iso: 'IE' },
  { name: 'Israel', dial: '+972', flag: '🇮🇱', iso: 'IL' },
  { name: 'Italy', dial: '+39', flag: '🇮🇹', iso: 'IT' },
  { name: 'Japan', dial: '+81', flag: '🇯🇵', iso: 'JP' },
  { name: 'Jordan', dial: '+962', flag: '🇯🇴', iso: 'JO' },
  { name: 'Kazakhstan', dial: '+7', flag: '🇰🇿', iso: 'KZ' },
  { name: 'Kenya', dial: '+254', flag: '🇰🇪', iso: 'KE' },
  { name: 'Kuwait', dial: '+965', flag: '🇰🇼', iso: 'KW' },
  { name: 'Lebanon', dial: '+961', flag: '🇱🇧', iso: 'LB' },
  { name: 'Malaysia', dial: '+60', flag: '🇲🇾', iso: 'MY' },
  { name: 'Maldives', dial: '+960', flag: '🇲🇻', iso: 'MV' },
  { name: 'Mexico', dial: '+52', flag: '🇲🇽', iso: 'MX' },
  { name: 'Morocco', dial: '+212', flag: '🇲🇦', iso: 'MA' },
  { name: 'Myanmar', dial: '+95', flag: '🇲🇲', iso: 'MM' },
  { name: 'Nepal', dial: '+977', flag: '🇳🇵', iso: 'NP' },
  { name: 'Netherlands', dial: '+31', flag: '🇳🇱', iso: 'NL' },
  { name: 'New Zealand', dial: '+64', flag: '🇳🇿', iso: 'NZ' },
  { name: 'Nigeria', dial: '+234', flag: '🇳🇬', iso: 'NG' },
  { name: 'Norway', dial: '+47', flag: '🇳🇴', iso: 'NO' },
  { name: 'Oman', dial: '+968', flag: '🇴🇲', iso: 'OM' },
  { name: 'Pakistan', dial: '+92', flag: '🇵🇰', iso: 'PK' },
  { name: 'Palestine', dial: '+970', flag: '🇵🇸', iso: 'PS' },
  { name: 'Philippines', dial: '+63', flag: '🇵🇭', iso: 'PH' },
  { name: 'Poland', dial: '+48', flag: '🇵🇱', iso: 'PL' },
  { name: 'Portugal', dial: '+351', flag: '🇵🇹', iso: 'PT' },
  { name: 'Qatar', dial: '+974', flag: '🇶🇦', iso: 'QA' },
  { name: 'Romania', dial: '+40', flag: '🇷🇴', iso: 'RO' },
  { name: 'Russia', dial: '+7', flag: '🇷🇺', iso: 'RU' },
  { name: 'Saudi Arabia', dial: '+966', flag: '🇸🇦', iso: 'SA' },
  { name: 'Serbia', dial: '+381', flag: '🇷🇸', iso: 'RS' },
  { name: 'Singapore', dial: '+65', flag: '🇸🇬', iso: 'SG' },
  { name: 'South Africa', dial: '+27', flag: '🇿🇦', iso: 'ZA' },
  { name: 'South Korea', dial: '+82', flag: '🇰🇷', iso: 'KR' },
  { name: 'Spain', dial: '+34', flag: '🇪🇸', iso: 'ES' },
  { name: 'Sri Lanka', dial: '+94', flag: '🇱🇰', iso: 'LK' },
  { name: 'Sweden', dial: '+46', flag: '🇸🇪', iso: 'SE' },
  { name: 'Switzerland', dial: '+41', flag: '🇨🇭', iso: 'CH' },
  { name: 'Taiwan', dial: '+886', flag: '🇹🇼', iso: 'TW' },
  { name: 'Thailand', dial: '+66', flag: '🇹🇭', iso: 'TH' },
  { name: 'Turkey', dial: '+90', flag: '🇹🇷', iso: 'TR' },
  { name: 'Uganda', dial: '+256', flag: '🇺🇬', iso: 'UG' },
  { name: 'Ukraine', dial: '+380', flag: '🇺🇦', iso: 'UA' },
  { name: 'United Arab Emirates', dial: '+971', flag: '🇦🇪', iso: 'AE' },
  { name: 'United Kingdom', dial: '+44', flag: '🇬🇧', iso: 'GB' },
  { name: 'USA', dial: '+1', flag: '🇺🇸', iso: 'US' },
  { name: 'Uzbekistan', dial: '+998', flag: '🇺🇿', iso: 'UZ' },
  { name: 'Vietnam', dial: '+84', flag: '🇻🇳', iso: 'VN' },
  { name: 'Yemen', dial: '+967', flag: '🇾🇪', iso: 'YE' },
];

interface CountryCodePickerProps {
  value: string;
  onChange: (fullPhone: string) => void;
  inputId?: string;
}

export const CountryCodePicker: React.FC<CountryCodePickerProps> = ({
  value,
  onChange,
  inputId = 'login-phone',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<CountryCodeItem>(
    () => COUNTRY_CODES.find((c) => c.iso === 'BD') || COUNTRY_CODES[0]
  );
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Extract local part after current dial code
  const localNumber = value.startsWith(selected.dial)
    ? value.slice(selected.dial.length).trimStart()
    : value.replace(/^\+\d+\s*/, '');

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => searchInputRef.current?.focus(), 30);
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRY_CODES;
    return COUNTRY_CODES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.dial.includes(q) ||
        c.iso.toLowerCase().includes(q)
    );
  }, [query]);

  const handleSelectCountry = (item: CountryCodeItem) => {
    setSelected(item);
    setOpen(false);
    setQuery('');
    onChange(localNumber ? `${item.dial} ${localNumber}` : `${item.dial} `);
  };

  const handleLocalChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw.startsWith('+')) {
      const match = [...COUNTRY_CODES]
        .sort((a, b) => b.dial.length - a.dial.length)
        .find((c) => raw.startsWith(c.dial));
      if (match) setSelected(match);
      onChange(raw);
      return;
    }
    const digits = raw.replace(/[^\d\s-]/g, '');
    onChange(digits ? `${selected.dial} ${digits}` : '');
  };

  return (
    <div ref={wrapperRef} className="space-y-2.5 relative">
      {/* Country dropdown trigger (Telegram style) */}
      <div>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/90 px-3.5 py-2.5 text-sm flex items-center justify-between gap-2 text-slate-900 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-600 transition-colors"
        >
          <span className="flex items-center gap-2.5 min-w-0 truncate">
            <span className="text-base leading-none">{selected.flag}</span>
            <span className="truncate font-medium">{selected.name}</span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {selected.dial}
            </span>
            {open ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </span>
        </button>

        {open && (
          <div className="absolute left-0 right-0 z-50 mt-1.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1e2630] shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-700/80">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search country or code"
                className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-slate-400 hover:text-slate-200 shrink-0"
                aria-label="Close country list"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto py-1">
              {filtered.length === 0 ? (
                <p className="px-4 py-3 text-xs text-slate-400 text-center">No country found</p>
              ) : (
                filtered.map((item) => {
                  const isActive = item.iso === selected.iso;
                  return (
                    <button
                      key={item.iso}
                      type="button"
                      onClick={() => handleSelectCountry(item)}
                      className={`w-full px-4 py-2.5 text-sm flex items-center justify-between gap-3 text-left transition-colors ${
                        isActive
                          ? 'bg-sky-500/15 dark:bg-[#2a3b4e] text-slate-900 dark:text-white font-semibold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0 truncate">
                        <span className="text-lg leading-none">{item.flag}</span>
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                        {item.dial}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Phone input with fixed dial code prefix */}
      <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus-within:ring-2 focus-within:ring-[#1a73e8]/30 overflow-hidden">
        <span className="pl-3.5 pr-2 py-2.5 text-sm font-mono text-slate-600 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800 select-none shrink-0">
          {selected.dial}
        </span>
        <input
          id={inputId}
          type="tel"
          value={localNumber}
          onChange={handleLocalChange}
          placeholder="1700 000000"
          className="w-full bg-transparent px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
        />
      </div>
    </div>
  );
};
