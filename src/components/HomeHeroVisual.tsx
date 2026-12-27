import React from 'react';
import {
  Check,
  Clock,
  FileSpreadsheet,
  FileText,
  Folder,
  HardDrive,
  Home,
  Image as ImageIcon,
  Link2,
  Lock,
  Plus,
  Search,
  Share2,
  Shield,
  Star,
  Users,
  Video,
} from 'lucide-react';
import { TeloCrateLogo } from './TeloCrateLogo';

export const HomeHeroVisual: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="relative w-full max-w-[600px] mx-auto select-none pt-6 pb-16 sm:pb-20 px-2 sm:px-4"
    >
      {/* Subtle soft ambient glow behind the product stack */}
      <div className="pointer-events-none absolute inset-x-10 top-10 bottom-14 rounded-full bg-sky-100/70 dark:bg-sky-900/20 blur-3xl" />

      {/* Main TeloDrive Workspace Preview Window */}
      <div className="relative z-10 w-[86%] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_24px_60px_-20px_rgba(15,23,42,0.14)] dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)] overflow-hidden">
        {/* Mini top bar */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 shrink-0">
            <TeloCrateLogo size="xs" />
            <span className="font-display text-[11px] font-semibold tracking-tight">Crate</span>
          </div>
          <div className="flex-1 max-w-[230px] flex items-center gap-2 rounded-full bg-[#edf2fc] dark:bg-slate-800/90 px-3 py-1 text-[10px] text-slate-400 dark:text-slate-500">
            <Search className="w-3 h-3 shrink-0" />
            <span className="truncate">Search in TeloDrive</span>
          </div>
        </div>

        {/* Mini workspace body */}
        <div className="grid grid-cols-12 min-h-[250px] sm:min-h-[275px]">
          {/* Sidebar */}
          <div className="col-span-4 sm:col-span-3 border-r border-slate-100 dark:border-slate-800 p-2.5 space-y-2 bg-slate-50/40 dark:bg-slate-950/30">
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 shadow-sm text-[10px] font-medium text-slate-700 dark:text-slate-200">
              <Plus className="w-3 h-3 text-[#1a73e8] dark:text-sky-400" />
              <span>New</span>
            </div>
            <div className="pt-1 space-y-0.5 text-[10px] text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-2 px-2 py-1 rounded-md">
                <Home className="w-3 h-3 shrink-0" />
                <span className="truncate">Home</span>
              </div>
              <div className="flex items-center gap-2 px-2 py-1 rounded-md bg-[#e8f0fe] dark:bg-sky-950/70 text-[#1a73e8] dark:text-sky-300 font-medium">
                <HardDrive className="w-3 h-3 shrink-0" />
                <span className="truncate">My Drive</span>
              </div>
              <div className="flex items-center gap-2 px-2 py-1 rounded-md">
                <Users className="w-3 h-3 shrink-0" />
                <span className="truncate">Shared</span>
              </div>
              <div className="flex items-center gap-2 px-2 py-1 rounded-md">
                <Clock className="w-3 h-3 shrink-0" />
                <span className="truncate">Recent</span>
              </div>
              <div className="flex items-center gap-2 px-2 py-1 rounded-md">
                <Star className="w-3 h-3 shrink-0" />
                <span className="truncate">Starred</span>
              </div>
            </div>
          </div>

          {/* File list */}
          <div className="col-span-8 sm:col-span-9 p-3 sm:p-4 space-y-1.5">
            <div className="flex items-center justify-between pb-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200">
              <span>Project files</span>
              <span className="text-[9px] text-slate-400">5 items</span>
            </div>

            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50">
              <Folder className="w-3.5 h-3.5 text-slate-500 fill-slate-400/30 shrink-0" />
              <div className="h-2 w-24 sm:w-28 rounded-full bg-slate-200 dark:bg-slate-700" />
              <span className="ml-auto text-[9px] text-slate-400 hidden sm:inline">Folder</span>
            </div>

            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-transparent">
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div className="h-2 w-28 sm:w-36 rounded-full bg-slate-200 dark:bg-slate-700" />
              <Users className="ml-auto w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0" />
            </div>

            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-[#e8f0fe]/70 dark:bg-sky-950/50 border border-[#d2e3fc] dark:border-sky-900">
              <FileText className="w-3.5 h-3.5 text-[#1a73e8] dark:text-sky-400 shrink-0" />
              <div className="h-2 w-24 sm:w-32 rounded-full bg-[#1a73e8]/35 dark:bg-sky-400/40" />
              <Lock className="ml-auto w-3 h-3 text-[#1a73e8]/70 dark:text-sky-400/80 shrink-0" />
            </div>

            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg">
              <Video className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
              <div className="h-2 w-20 sm:w-28 rounded-full bg-slate-200 dark:bg-slate-700" />
              <span className="ml-auto text-[9px] font-mono text-slate-400 hidden sm:inline">
                4K
              </span>
            </div>

            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg">
              <ImageIcon className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
              <div className="h-2 w-24 sm:w-32 rounded-full bg-slate-200 dark:bg-slate-700" />
              <Share2 className="ml-auto w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0" />
            </div>
          </div>
        </div>
      </div>

      {/* Floating Share Card (top-right, mirroring reference) */}
      <div className="relative sm:absolute z-20 sm:top-0 sm:right-0 mt-3 sm:mt-0 w-[230px] sm:w-[228px] ml-auto rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-[0_18px_42px_-12px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_42px_-12px_rgba(0,0,0,0.65)] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold text-slate-900 dark:text-white truncate">
            Share &ldquo;Project files&rdquo;
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-[9px] font-medium text-slate-500 dark:text-slate-400">
            People with access
          </p>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full bg-[#1a73e8] text-white flex items-center justify-center text-[10px] font-semibold shrink-0">
              A
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-medium text-slate-800 dark:text-slate-100 truncate">
                Alex Rivera
              </p>
              <p className="text-[9px] text-slate-400 truncate">Owner</p>
            </div>
          </div>
        </div>

        <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <p className="text-[9px] font-medium text-slate-500 dark:text-slate-400">
            General access
          </p>
          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-700 dark:text-slate-200">
            <span className="truncate font-medium">Anyone with link</span>
            <span className="text-[9px] text-slate-400 shrink-0">Viewer</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="inline-flex items-center gap-1 rounded-full border border-[#d2e3fc] dark:border-sky-800 px-2.5 py-1 text-[9px] font-medium text-[#1a73e8] dark:text-sky-400">
            <Link2 className="w-2.5 h-2.5" />
            Copy link
          </span>
          <span className="inline-flex items-center rounded-full bg-[#1a73e8] dark:bg-sky-500 px-3 py-1 text-[9px] font-semibold text-white dark:text-slate-950">
            Done
          </span>
        </div>
      </div>

      {/* Floating Encryption / Cloud Password Card (bottom-center, mirroring reference) */}
      <div className="absolute z-20 bottom-2 left-[14%] sm:left-[26%] w-[210px] sm:w-[225px] rounded-2xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-[0_18px_40px_-14px_rgba(15,23,42,0.16)] dark:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.65)] p-3.5 space-y-2.5">
        <div className="flex items-center gap-2.5 rounded-xl bg-[#edf2fc] dark:bg-slate-800/80 p-2.5">
          <div className="w-7 h-7 rounded-lg bg-white dark:bg-slate-900 flex items-center justify-center text-[#1a73e8] dark:text-sky-400 shrink-0 shadow-sm">
            <Shield className="w-3.5 h-3.5" />
          </div>
          <div className="space-y-1.5 flex-1">
            <div className="h-2 w-24 rounded-full bg-[#1a73e8]/25 dark:bg-sky-400/25" />
            <div className="h-1.5 w-16 rounded-full bg-slate-300/70 dark:bg-slate-700" />
          </div>
        </div>
        <div className="flex items-center gap-2 px-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-200">
          <span className="w-3.5 h-3.5 rounded bg-[#1a73e8] dark:bg-sky-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
            <Check className="w-2.5 h-2.5 stroke-[3]" />
          </span>
          <span className="truncate">Cloud password protection</span>
        </div>
      </div>

      {/* Cobalt Security Shield Emblem (bottom-right, mirroring reference) */}
      <div className="hidden sm:flex absolute z-20 bottom-6 right-4 items-center justify-center w-20 h-20">
        <svg
          viewBox="0 0 64 72"
          className="w-16 h-16 drop-shadow-[0_12px_24px_rgba(26,115,232,0.3)]"
          fill="none"
        >
          <path
            d="M32 2L6 13v20c0 16.6 11.1 32 26 37 14.9-5 26-20.4 26-37V13L32 2z"
            className="fill-[#1a73e8] dark:fill-sky-500"
          />
          <path
            d="M32 2v68c14.9-5 26-20.4 26-37V13L32 2z"
            className="fill-[#174ea6]/30 dark:fill-sky-700/30"
          />
          <path
            d="M22.5 36.5l6.5 6.5 13.5-14"
            stroke="#ffffff"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
};
