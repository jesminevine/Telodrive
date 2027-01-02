import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  FolderInput,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  Maximize2,
  MessageSquarePlus,
  Minus,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DriveItem } from '../types/drive';
import { api } from '../services/api';
import { getOfflineBlob } from '../utils/offlineCache';
import { formatBytes, formatDuration, isTextPreviewable } from '../utils/driveLogic';

interface MediaPlayerModalProps {
  item: DriveItem;
  isOfflineCached: boolean;
  onClose: () => void;
  onToggleOffline: (item: DriveItem) => Promise<void>;
  onDownload: (item: DriveItem) => Promise<void>;
  onShare?: (item: DriveItem) => void;
  onMove?: (item: DriveItem) => void;
  onPrev?: () => void;
  onNext?: () => void;
}

export const MediaPlayerModal: React.FC<MediaPlayerModalProps> = ({
  item,
  isOfflineCached,
  onClose,
  onToggleOffline,
  onDownload,
  onShare,
  onMove,
  onPrev,
  onNext,
}) => {
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceKind, setSourceKind] = useState<'offline' | 'stream'>('stream');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);

  // Media player controls
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const desktopVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(item.durationSec || 0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [busyOffline, setBusyOffline] = useState(false);
  const [mobileControls, setMobileControls] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? (window.matchMedia?.('(min-width: 768px)').matches ?? false)
      : true
  );
  const hideControlsTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktopViewport(e.matches);
    setIsDesktopViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const updateBuffered = (el: HTMLVideoElement | null) => {
    if (!el || !el.duration || el.buffered.length === 0) return;
    try {
      const end = el.buffered.end(el.buffered.length - 1);
      setBufferedPct(Math.min(100, (end / el.duration) * 100));
    } catch {
      // Ignore empty ranges
    }
  };

  const isVideo = item.type === 'video';
  const isAudio = item.type === 'audio';
  const isImage = item.type === 'image';
  const isText = isTextPreviewable(item.mimeType, item.name);

  useEffect(() => {
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (isVideo && playing && mobileControls) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setMobileControls(false);
        hideControlsTimerRef.current = null;
      }, 5000);
    }
    return () => {
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
    };
  }, [isVideo, playing, mobileControls]);

  const resetMobileControlsTimer = () => {
    setMobileControls(true);
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (playing) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setMobileControls(false);
        hideControlsTimerRef.current = null;
      }, 5000);
    }
  };

  useEffect(() => {
    let active = true;
    let revokeUrl: string | null = null;

    async function loadMedia() {
      setLoading(true);
      setError(null);
      setTextContent(null);

      try {
        const offlineBlob = await getOfflineBlob(item.id);
        if (offlineBlob && active) {
          const objectUrl = URL.createObjectURL(offlineBlob);
          revokeUrl = objectUrl;
          setSourceUrl(objectUrl);
          setSourceKind('offline');
          if (isText) {
            const text = await offlineBlob.text();
            if (active) setTextContent(text);
          }
          setLoading(false);
          return;
        }

        const { streamUrl } = await api.getStreamToken(item.id);
        if (!active) return;
        setSourceUrl(streamUrl);
        setSourceKind('stream');

        if (isText) {
          const res = await fetch(streamUrl);
          if (!res.ok) throw new Error('Unable to load text preview.');
          const text = await res.text();
          if (active) setTextContent(text);
        }
      } catch (err) {
        if (active) setError((err as Error).message || 'Could not load file preview.');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadMedia();

    return () => {
      active = false;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [item.id, isText]);

  const getActiveVideoEl = () => {
    const isDesktop =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(min-width: 768px)').matches ?? false);
    if (isDesktop && desktopVideoRef.current) return desktopVideoRef.current;
    return videoRef.current || desktopVideoRef.current;
  };

  const activeMediaEl = () => (isVideo ? getActiveVideoEl() : isAudio ? audioRef.current : null);

  const togglePlay = () => {
    const el = activeMediaEl();
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  };

  const skip = (seconds: number) => {
    const el = activeMediaEl();
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || duration, el.currentTime + seconds));
  };

  const toggleMute = () => {
    const el = activeMediaEl();
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };

  const changeVolume = (val: number) => {
    const el = activeMediaEl();
    setVolume(val);
    if (el) {
      el.volume = val;
      el.muted = val === 0;
      setMuted(val === 0);
    }
  };

  const changeSpeed = (rate: number) => {
    setPlaybackRate(rate);
    const el = activeMediaEl();
    if (el) el.playbackRate = rate;
  };

  const handleFullscreen = () => {
    const el = getActiveVideoEl();
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    } else {
      el.requestFullscreen().catch(() => undefined);
    }
  };

  const handlePiP = () => {
    const el = getActiveVideoEl();
    if (!el || !('pictureInPictureEnabled' in document)) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => undefined);
    } else {
      el.requestPictureInPicture().catch(() => undefined);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if ((isVideo || isAudio) && e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if ((isVideo || isAudio) && e.key === 'ArrowRight') {
        skip(5);
      } else if ((isVideo || isAudio) && e.key === 'ArrowLeft') {
        skip(-5);
      } else if ((isVideo || isAudio) && e.key.toLowerCase() === 'm') {
        toggleMute();
      } else if (isVideo && e.key.toLowerCase() === 'f') {
        handleFullscreen();
      } else if (isImage && e.key === 'ArrowLeft' && onPrev) {
        onPrev();
      } else if (isImage && e.key === 'ArrowRight' && onNext) {
        onNext();
      } else if (isImage && (e.key === '+' || e.key === '=')) {
        setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      } else if (isImage && e.key === '-') {
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleOfflineClick = async () => {
    setBusyOffline(true);
    try {
      await onToggleOffline(item);
    } finally {
      setBusyOffline(false);
    }
  };

  const cycleSpeed = () => {
    const speeds = [0.5, 1, 1.25, 1.5, 2];
    const idx = speeds.indexOf(playbackRate);
    changeSpeed(speeds[(idx + 1) % speeds.length]);
  };

  if (isVideo && sourceUrl && !loading && !error) {
    const displayTime = scrubTime !== null ? scrubTime : currentTime;
    const pct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
    const commitSeek = (next: number) => {
      const el = getActiveVideoEl();
      setCurrentTime(next);
      setScrubTime(null);
      if (el) el.currentTime = next;
    };
    if (!isDesktopViewport) {
      return (
        /* Exact Google Drive-style Mobile Video Player (< md) */
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Play ${item.name}`}
          className="fixed inset-0 z-50 bg-[#121316] text-white flex flex-col justify-between select-none"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-2 px-3 py-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back"
                className="w-10 h-10 rounded-full flex items-center justify-center active:bg-white/10 shrink-0"
              >
                <ArrowLeft className="w-6 h-6" />
              </button>
              <h2 className="text-[19px] font-normal truncate">{item.name}</h2>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={busyOffline}
                onClick={handleOfflineClick}
                aria-label={isOfflineCached ? 'Remove offline' : 'Save offline'}
                className="w-10 h-10 rounded-full flex items-center justify-center active:bg-white/10"
              >
                <HardDriveDownload
                  className={`w-5 h-5 ${isOfflineCached ? 'text-amber-400' : 'text-[#e3e3e3]'}`}
                />
              </button>
              <button
                type="button"
                onClick={() => onDownload(item)}
                aria-label="Download"
                className="w-10 h-10 rounded-full flex items-center justify-center active:bg-white/10"
              >
                <Download className="w-5 h-5 text-[#e3e3e3]" />
              </button>
            </div>
          </div>

          {/* Center Video Stage + Floating Pill Controls */}
          <div
            className="relative flex-1 flex items-center justify-center overflow-hidden"
            onClick={() => setMobileControls((v) => !v)}
          >
            <video
              ref={videoRef}
              src={sourceUrl}
              poster={item.thumbnailUrl || undefined}
              playsInline
              preload="auto"
              onPlay={() => {
                setPlaying(true);
                setMobileControls(true);
              }}
              onPlaying={() => setBuffering(false)}
              onWaiting={() => setBuffering(true)}
              onCanPlay={() => setBuffering(false)}
              onProgress={(e) => updateBuffered(e.currentTarget)}
              onPause={() => {
                setPlaying(false);
                setMobileControls(true);
              }}
              onTimeUpdate={(e) => {
                if (scrubTime === null) setCurrentTime(e.currentTarget.currentTime);
                updateBuffered(e.currentTarget);
              }}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || item.durationSec || 0);
                updateBuffered(e.currentTarget);
              }}
              onEnded={() => {
                setPlaying(false);
                setMobileControls(true);
              }}
              className="w-full max-h-full bg-black object-contain transform-gpu"
            />

            {buffering && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-12 h-12 rounded-full border-4 border-white/25 border-t-white animate-spin" />
              </div>
            )}

            {(mobileControls || !playing) && (
              <div
                className="absolute inset-0 flex items-center justify-center gap-2.5 pointer-events-none"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    skip(-10);
                    resetMobileControlsTimer();
                  }}
                  aria-label="Back 10 seconds"
                  className="pointer-events-auto w-11 h-14 rounded-xl bg-[#1b1c1f]/90 active:scale-95 flex items-center justify-center text-white shadow-lg"
                >
                  <span className="relative inline-flex items-center justify-center w-7 h-7">
                    <RotateCcw className="w-7 h-7" strokeWidth={1.75} />
                    <span className="absolute inset-0 flex items-center justify-center pt-[2px] text-[8px] font-bold leading-none">
                      10
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePlay();
                  }}
                  aria-label={playing ? 'Pause' : 'Play'}
                  className="pointer-events-auto w-20 h-14 rounded-[20px] bg-[#e6e6e8] active:scale-95 flex items-center justify-center text-[#121316] shadow-xl transition-transform"
                >
                  {playing ? (
                    <Pause className="w-6 h-6 fill-[#121316]" />
                  ) : (
                    <Play className="w-6 h-6 fill-[#121316] ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    skip(10);
                    resetMobileControlsTimer();
                  }}
                  aria-label="Forward 10 seconds"
                  className="pointer-events-auto w-11 h-14 rounded-xl bg-[#1b1c1f]/90 active:scale-95 flex items-center justify-center text-white shadow-lg"
                >
                  <span className="relative inline-flex items-center justify-center w-7 h-7">
                    <RotateCw className="w-7 h-7" strokeWidth={1.75} />
                    <span className="absolute inset-0 flex items-center justify-center pt-[2px] text-[8px] font-bold leading-none">
                      10
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Bottom Pill Toolbar + Minimal Seek Bar */}
          <div className="px-5 pt-4 pb-8 space-y-5">
            <div className="flex justify-center">
              <div className="inline-flex items-center gap-6 px-6 py-3 rounded-2xl bg-[#1d1f23] text-[#e3e3e3]">
                <button
                  type="button"
                  onClick={cycleSpeed}
                  className="text-sm font-semibold tabular-nums min-w-[32px]"
                  aria-label="Change playback speed"
                >
                  {playbackRate}x
                </button>
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="flex items-center justify-center"
                >
                  {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                </button>
                <button
                  type="button"
                  onClick={handleFullscreen}
                  aria-label="Fullscreen"
                  className="flex items-center justify-center"
                >
                  <Maximize2 className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium tabular-nums text-white">
                {formatDuration(displayTime)} <span className="text-[#9aa0a6]">/ {formatDuration(duration)}</span>
              </div>
              <div className="relative h-7 flex items-center">
                <div className="relative w-full h-1 rounded-full bg-white/25 overflow-hidden">
                  <div
                    className="absolute inset-y-0 left-0 bg-white/40 transition-[width] duration-200"
                    style={{ width: `${bufferedPct}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 bg-white"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div
                  className="absolute w-1 h-6 rounded-full bg-white shadow pointer-events-none -translate-x-1/2"
                  style={{ left: `${pct}%` }}
                />
                <input
                  type="range"
                  aria-label="Seek video position"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(displayTime, duration || 1)}
                  onChange={(e) => setScrubTime(Number(e.target.value))}
                  onPointerUp={(e) => commitSeek(Number(e.currentTarget.value))}
                  onTouchEnd={() => {
                    if (scrubTime !== null) commitSeek(scrubTime);
                  }}
                  onKeyUp={(e) => commitSeek(Number(e.currentTarget.value))}
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
        /* Desktop Google Drive Material 3 Video Player (>= md) */
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${item.name}`}
          className="fixed inset-0 z-50 flex flex-col bg-black/90 text-[#e3e3e3] backdrop-blur-sm select-none"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-4 px-5 py-3.5 shrink-0">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close preview"
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#e3e3e3] hover:bg-white/10 transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="w-8 h-8 rounded-lg bg-rose-500/20 flex items-center justify-center shrink-0">
                <Film className="w-4.5 h-4.5 text-rose-500" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base font-medium text-white truncate leading-tight">
                  {item.name}
                </h2>
                <p className="text-[11px] text-[#9aa0a6] flex items-center gap-1.5 tabular-nums">
                  <span>{formatBytes(item.size)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {item.chunks.length} {item.chunks.length === 1 ? 'chunk' : 'chunks'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {sourceKind === 'offline' ? 'Offline cache' : 'HTTP Range stream'}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busyOffline}
                onClick={handleOfflineClick}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#282a2c] hover:bg-[#333639] text-[#e3e3e3] transition-colors disabled:opacity-60"
              >
                {isOfflineCached ? (
                  <>
                    <Trash2 className="w-3.5 h-3.5 text-amber-400" />
                    <span>Remove offline</span>
                  </>
                ) : (
                  <>
                    <HardDriveDownload className="w-3.5 h-3.5 text-[#8ab4f8]" />
                    <span>Save offline</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => onDownload(item)}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold bg-[#004a77] hover:bg-[#0b57d0] text-[#c2e7ff] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          {/* Center Video Stage */}
          <div className="flex-1 flex flex-col items-center justify-center px-8 pb-6 min-h-0">
            <div className="w-full max-w-5xl flex flex-col items-center gap-3">
              <div className="relative w-full max-h-[68vh] bg-black rounded-2xl overflow-hidden flex items-center justify-center shadow-2xl">
                <video
                  ref={desktopVideoRef}
                  src={sourceUrl}
                  poster={item.thumbnailUrl || undefined}
                  playsInline
                  preload="auto"
                  onClick={togglePlay}
                  onPlay={() => setPlaying(true)}
                  onPlaying={() => setBuffering(false)}
                  onWaiting={() => setBuffering(true)}
                  onCanPlay={() => setBuffering(false)}
                  onProgress={(e) => updateBuffered(e.currentTarget)}
                  onPause={() => setPlaying(false)}
                  onTimeUpdate={(e) => {
                    if (scrubTime === null) setCurrentTime(e.currentTarget.currentTime);
                    updateBuffered(e.currentTarget);
                  }}
                  onLoadedMetadata={(e) => {
                    setDuration(e.currentTarget.duration || item.durationSec || 0);
                    updateBuffered(e.currentTarget);
                  }}
                  onEnded={() => setPlaying(false)}
                  className="w-full max-h-[68vh] bg-black object-contain cursor-pointer transform-gpu"
                />
                {buffering && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-12 h-12 rounded-full border-4 border-white/25 border-t-white animate-spin" />
                  </div>
                )}
              </div>

              {/* Seek Bar with Google Drive Vertical Pill Thumb */}
              <div className="w-full max-w-4xl px-2">
                <div className="relative h-7 flex items-center">
                  <div className="relative w-full h-1 rounded-full bg-white/25 overflow-hidden">
                    <div
                      className="absolute inset-y-0 left-0 bg-white/40 transition-[width] duration-200"
                      style={{ width: `${bufferedPct}%` }}
                    />
                    <div
                      className="absolute inset-y-0 left-0 bg-white"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div
                    className="absolute w-1 h-5 rounded-full bg-white shadow pointer-events-none -translate-x-1/2"
                    style={{ left: `${pct}%` }}
                  />
                  <input
                    type="range"
                    aria-label="Seek video position"
                    min={0}
                    max={duration || 1}
                    step={0.1}
                    value={Math.min(displayTime, duration || 1)}
                    onChange={(e) => setScrubTime(Number(e.target.value))}
                    onPointerUp={(e) => commitSeek(Number(e.currentTarget.value))}
                    onKeyUp={(e) => commitSeek(Number(e.currentTarget.value))}
                    className="absolute inset-0 w-full opacity-0 cursor-pointer"
                  />
                </div>
              </div>

              {/* Floating Pill Controls Row */}
              <div className="flex flex-wrap items-center justify-center gap-3">
                {/* White Circle Play / Pause */}
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause' : 'Play'}
                  className="w-12 h-12 rounded-full bg-white hover:bg-slate-200 active:scale-95 text-[#121316] flex items-center justify-center shadow-lg transition-all"
                >
                  {playing ? (
                    <Pause className="w-5 h-5 fill-[#121316]" />
                  ) : (
                    <Play className="w-5 h-5 fill-[#121316] ml-0.5" />
                  )}
                </button>

                {/* Skip -10 / +10 / Timestamp Pill */}
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1e2024]/95 border border-white/10 text-[#e3e3e3]">
                  <button
                    type="button"
                    onClick={() => skip(-10)}
                    aria-label="Back 10 seconds"
                    className="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                  >
                    <span className="relative inline-flex items-center justify-center w-6 h-6">
                      <RotateCcw className="w-6 h-6" strokeWidth={1.75} />
                      <span className="absolute inset-0 flex items-center justify-center pt-[2px] text-[7px] font-bold leading-none">
                        10
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => skip(10)}
                    aria-label="Forward 10 seconds"
                    className="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                  >
                    <span className="relative inline-flex items-center justify-center w-6 h-6">
                      <RotateCw className="w-6 h-6" strokeWidth={1.75} />
                      <span className="absolute inset-0 flex items-center justify-center pt-[2px] text-[7px] font-bold leading-none">
                        10
                      </span>
                    </span>
                  </button>
                  <span className="text-xs font-medium tabular-nums pl-1 pr-1 text-[#e3e3e3]">
                    {formatDuration(displayTime)}{' '}
                    <span className="text-[#9aa0a6]">/ {formatDuration(duration)}</span>
                  </span>
                </div>

                {/* Volume / Speed / PiP / Fullscreen Pill */}
                <div className="inline-flex items-center gap-3 px-4 py-2 rounded-full bg-[#1e2024]/95 border border-white/10 text-[#e3e3e3]">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Unmute' : 'Mute'}
                    className="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4.5 h-4.5" />
                    ) : (
                      <Volume2 className="w-4.5 h-4.5" />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label="Volume"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => changeVolume(Number(e.target.value))}
                    className="w-20 accent-white h-1 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={cycleSpeed}
                    aria-label="Playback speed"
                    className="px-2 py-1 rounded-full hover:bg-white/10 text-xs font-semibold tabular-nums min-w-[34px] transition-colors"
                  >
                    {playbackRate}x
                  </button>
                  <button
                    type="button"
                    onClick={handlePiP}
                    aria-label="Picture in picture"
                    className="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                  >
                    <PictureInPicture2 className="w-4.5 h-4.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFullscreen}
                    aria-label="Fullscreen"
                    className="p-1.5 rounded-full hover:bg-white/10 transition-colors"
                  >
                    <Maximize2 className="w-4.5 h-4.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
    );
  }

  if (isImage && sourceUrl && !loading && !error) {
    const handleImageFullscreen = async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await imageStageRef.current?.requestFullscreen();
        }
      } catch {
        // Ignore fullscreen errors
      }
    };

    const handlePrintImage = () => {
      const win = window.open('', '_blank', 'width=900,height=700');
      if (!win) return;
      win.document.write(
        `<!doctype html><html><head><title>${item.name}</title><style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${sourceUrl}" onload="window.print();"/></body></html>`
      );
      win.document.close();
    };

    return (
      <div
        ref={imageStageRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${item.name}`}
        className="fixed inset-0 z-50 flex flex-col bg-black/88 text-[#e3e3e3] backdrop-blur-[2px] select-none"
      >
        {/* Top Google Drive Header Row */}
        <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-2 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#e3e3e3] hover:bg-white/10 transition-colors shrink-0 mt-0.5"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-7 h-7 rounded bg-[#ea4335] flex items-center justify-center shrink-0 mt-1">
              <ImageIcon className="w-4 h-4 text-white" />
            </div>

            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-medium text-white truncate leading-snug">
                {item.name}
              </h2>
              <div className="hidden sm:flex items-center gap-3 text-[12px] text-[#c4c7c5] mt-0.5">
                {['File', 'View', 'Insert', 'Tools', 'Help'].map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      if (label === 'File') void onDownload(item);
                      if (label === 'View') void handleImageFullscreen();
                    }}
                    className="hover:text-white transition-colors"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onMove && (
              <button
                type="button"
                onClick={() => onMove(item)}
                aria-label="Move"
                title="Move"
                className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-[#e3e3e3] hover:bg-white/10 transition-colors"
              >
                <FolderInput className="w-4.5 h-4.5" />
              </button>
            )}
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open in new tab"
              title="Open in new tab"
              className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-[#e3e3e3] hover:bg-white/10 transition-colors border border-white/15"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={() => onDownload(item)}
              className="hidden md:inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-white/25 bg-[#1e2024]/90 hover:bg-[#2a2d32] text-xs font-medium text-[#e3e3e3] transition-colors whitespace-nowrap"
            >
              <span>Open with</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#c4c7c5]" />
            </button>
            {onShare && (
              <button
                type="button"
                onClick={() => onShare(item)}
                className="inline-flex items-center rounded-full bg-[#004a77] hover:bg-[#0b57d0] text-[#c2e7ff] text-xs font-semibold overflow-hidden transition-colors whitespace-nowrap"
              >
                <span className="inline-flex items-center gap-1.5 px-3.5 py-2">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Share</span>
                </span>
                <span className="px-2 py-2 border-l border-white/15">
                  <ChevronDown className="w-3.5 h-3.5" />
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Second Floating Pill Toolbar Row */}
        <div className="flex items-center gap-2.5 px-3 sm:px-4 pb-3 shrink-0">
          {/* Left Action & Zoom Pill */}
          <div className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-full bg-[#3c4043]/95 border border-white/10 text-[#e3e3e3] shadow-lg">
            <button
              type="button"
              onClick={() => onDownload(item)}
              aria-label="Download"
              title="Download"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handlePrintImage}
              aria-label="Print"
              title="Print"
              className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center hover:bg-white/10 transition-colors"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleImageFullscreen}
              aria-label="Fullscreen"
              title="Fullscreen"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            <span className="w-px h-4 bg-white/20 mx-1" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              aria-label="Zoom out"
              title="Zoom out"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Reset zoom"
              title={`Reset zoom (${Math.round(zoom * 100)}%)`}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
              aria-label="Zoom in"
              title="Zoom in"
              className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Right Comment Pill */}
          <button
            type="button"
            onClick={handleOfflineClick}
            disabled={busyOffline}
            title={isOfflineCached ? 'Saved offline — click to remove' : 'Save offline'}
            className="flex-1 min-w-0 flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#3c4043]/95 hover:bg-[#494c50] border border-white/10 text-xs font-medium text-[#e3e3e3] shadow-lg transition-colors text-left"
          >
            <MessageSquarePlus className="w-4 h-4 text-[#c4c7c5] shrink-0" />
            <span className="truncate">
              {zoom !== 1 ? `Comment · ${Math.round(zoom * 100)}%` : 'Comment'}
            </span>
          </button>
        </div>

        {/* Center Photo Stage + Prev/Next Edge Buttons */}
        <div
          className="relative flex-1 min-h-0 flex items-center justify-center overflow-auto px-14 sm:px-20 pb-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          {onPrev && (
            <button
              type="button"
              onClick={onPrev}
              aria-label="Previous photo"
              className="fixed left-3 sm:left-5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-[#282a2c]/85 hover:bg-[#3c4043] border border-white/25 flex items-center justify-center text-white shadow-lg transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          <img
            src={sourceUrl}
            alt={item.name}
            referrerPolicy="no-referrer"
            onDoubleClick={() => setZoom((z) => (z === 1 ? 1.75 : 1))}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'center' }}
            className="max-h-[78vh] max-w-full w-auto object-contain shadow-2xl transition-transform duration-150 cursor-zoom-in"
          />

          {onNext && (
            <button
              type="button"
              onClick={onNext}
              aria-label="Next photo"
              className="fixed right-3 sm:right-5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-[#282a2c]/85 hover:bg-[#3c4043] border border-white/25 flex items-center justify-center text-white shadow-lg transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.name}`}
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 text-slate-100 backdrop-blur-sm"
    >
      {/* Top Preview Bar */}
      <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800/90 bg-slate-950/80">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-sm sm:text-base font-semibold text-white truncate">
            {item.name}
          </h2>
          <p className="text-xs text-slate-400 flex items-center gap-2 mt-0.5 tabular-nums">
            <span>{formatBytes(item.size)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {item.chunks.length} {item.chunks.length === 1 ? 'chunk' : 'chunks'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{sourceKind === 'offline' ? 'Playing from offline cache' : 'Direct HTTP Range stream'}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busyOffline}
            onClick={handleOfflineClick}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {isOfflineCached ? (
              <>
                <Trash2 className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">Remove offline</span>
              </>
            ) : (
              <>
                <HardDriveDownload className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Save offline</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onDownload(item)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Download</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Stage */}
      <div className="flex-1 overflow-auto flex items-center justify-center p-4 sm:p-8">
        {loading ? (
          <div className="text-center space-y-2">
            <div className="w-8 h-8 border-2 border-slate-700 border-t-sky-400 rounded-full animate-spin mx-auto" />
            <p className="text-xs text-slate-400">Preparing stream...</p>
          </div>
        ) : error ? (
          <div className="max-w-md text-center space-y-3 bg-slate-900 border border-slate-800 rounded-xl p-6">
            <p className="text-sm font-medium text-rose-400">{error}</p>
            <button
              type="button"
              onClick={() => onDownload(item)}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white"
            >
              Download instead
            </button>
          </div>
        ) : isVideo && sourceUrl ? (
          <div className="w-full max-w-4xl flex flex-col bg-black rounded-xl overflow-hidden border border-slate-800">
            <video
              ref={videoRef}
              src={sourceUrl}
              poster={item.thumbnailUrl || undefined}
              playsInline
              preload="metadata"
              onClick={togglePlay}
              onPlay={() => {
                setPlaying(true);
                setMobileControls(true);
              }}
              onPause={() => {
                setPlaying(false);
                setMobileControls(true);
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || item.durationSec || 0)}
              onEnded={() => setPlaying(false)}
              className="w-full max-h-[64vh] bg-black object-contain cursor-pointer"
            />
            {/* Custom Video Control Bar */}
            <div className="bg-slate-900/95 border-t border-slate-800 px-4 py-3 space-y-2.5">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-slate-400 tabular-nums w-11">
                  {formatDuration(currentTime)}
                </span>
                <input
                  type="range"
                  aria-label="Seek video position"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(currentTime, duration || 1)}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setCurrentTime(next);
                    if (videoRef.current) videoRef.current.currentTime = next;
                  }}
                  className="flex-1 accent-sky-500 h-1.5 cursor-pointer"
                />
                <span className="font-mono text-xs text-slate-400 tabular-nums w-11 text-right">
                  {formatDuration(duration)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => skip(-5)}
                    aria-label="Rewind 5 seconds"
                    className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? 'Pause video' : 'Play video'}
                    className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    <span>{playing ? 'Pause' : 'Play'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => skip(5)}
                    aria-label="Forward 5 seconds"
                    className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                    className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                  >
                    {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    type="range"
                    aria-label="Volume"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => changeVolume(Number(e.target.value))}
                    className="w-16 sm:w-20 accent-sky-500 h-1 cursor-pointer hidden sm:block"
                  />
                  <select
                    aria-label="Playback speed"
                    value={playbackRate}
                    onChange={(e) => changeSpeed(Number(e.target.value))}
                    className="bg-slate-800 border border-slate-700 text-slate-200 text-xs font-mono rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                  >
                    <option value={0.5}>0.5×</option>
                    <option value={1}>1.0×</option>
                    <option value={1.25}>1.25×</option>
                    <option value={1.5}>1.5×</option>
                    <option value={2}>2.0×</option>
                  </select>
                  <button
                    type="button"
                    onClick={handlePiP}
                    aria-label="Picture in picture"
                    className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors hidden sm:inline-flex"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFullscreen}
                    aria-label="Toggle fullscreen"
                    className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : isAudio && sourceUrl ? (
          <div className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 p-7 space-y-6">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-xl bg-sky-950/70 border border-sky-900 flex items-center justify-center text-sky-400 shrink-0">
                <Music className="w-7 h-7" />
              </div>
              <div className="min-w-0">
                <p className="font-display text-base font-semibold text-white truncate">
                  {item.name}
                </p>
                <p className="text-xs text-slate-400 mt-1 tabular-nums">
                  {item.mimeType} · {formatBytes(item.size)}
                </p>
              </div>
            </div>

            <audio
              ref={audioRef}
              src={sourceUrl}
              preload="metadata"
              onPlay={() => {
                setPlaying(true);
                setMobileControls(true);
              }}
              onPause={() => {
                setPlaying(false);
                setMobileControls(true);
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || item.durationSec || 0)}
              onEnded={() => setPlaying(false)}
            />

            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-slate-400 tabular-nums w-10">
                  {formatDuration(currentTime)}
                </span>
                <input
                  type="range"
                  aria-label="Seek audio position"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(currentTime, duration || 1)}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setCurrentTime(next);
                    if (audioRef.current) audioRef.current.currentTime = next;
                  }}
                  className="flex-1 accent-sky-500 h-1.5 cursor-pointer"
                />
                <span className="font-mono text-xs text-slate-400 tabular-nums w-10 text-right">
                  {formatDuration(duration)}
                </span>
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => skip(-5)}
                  aria-label="Rewind 5 seconds"
                  className="p-2.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause audio' : 'Play audio'}
                  className="px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium inline-flex items-center gap-2"
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => skip(5)}
                  aria-label="Forward 5 seconds"
                  className="p-2.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ) : isImage && sourceUrl ? (
          <div className="flex flex-col items-center gap-4 max-w-5xl w-full">
            <div className="overflow-auto max-h-[72vh] rounded-xl border border-slate-800 bg-slate-900">
              <img
                src={sourceUrl}
                alt={item.name}
                referrerPolicy="no-referrer"
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center' }}
                className="max-h-[70vh] w-auto object-contain transition-transform duration-150"
              />
            </div>
            <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-lg p-1.5">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="p-1.5 rounded text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="font-mono text-xs text-slate-300 tabular-nums px-2">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="p-1.5 rounded text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : isText && textContent !== null ? (
          <div className="w-full max-w-4xl max-h-[76vh] overflow-auto rounded-xl border border-slate-800 bg-slate-900 p-6">
            <pre className="font-mono text-xs sm:text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
              {textContent}
            </pre>
          </div>
        ) : (
          <div className="max-w-md text-center space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-8">
            <p className="font-display text-base font-semibold text-white">{item.name}</p>
            <p className="text-xs text-slate-400">
              Preview isn’t available for this file type. Download it directly or save a copy for
              offline access.
            </p>
            <button
              type="button"
              onClick={() => onDownload(item)}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Download file ({formatBytes(item.size)})</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};