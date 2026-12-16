import type HlsType from 'hls.js';
import {
  Check, Gauge, Heart, Info, Maximize2, Minimize2, Pause, Play, RotateCcw, SlidersHorizontal, Volume2, VolumeX,
} from 'lucide-react';
import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties,
} from 'react';
import { acquireHls, ApiError, registerView, releaseHls, resolveServerUrl, saveProgress } from '../api';
import { codecLabel, formatDuration, formatSizeLabel, resolutionLabel } from '../format';
import { PLAYBACK_RATES, type FitMode, type HlsProfile, type MediaItem, type PlaybackRate } from '../types';

const DIRECT_CONTAINERS = new Set(['mp4', 'm4v', 'mov', 'webm', '3gp']);

export interface VideoPlayerHandle {
  togglePlay(): void;
  pause(): void;
  seekTo(seconds: number): void;
  replay(): void;
  getActualTime(): number;
  nudgeVolume(): void;
}

interface VideoPlayerProps {
  item: MediaItem;
  active: boolean;
  quality: HlsProfile;
  fit: FitMode;
  autoNext: boolean;
  playbackRate: PlaybackRate;
  onProgress(id: number, position: number, watched: boolean): void;
  onToggleFavorite(id: number): void;
  onCycleFit(): void;
  onOpenDetails(): void;
  onOpenFolder(folder: string): void;
  onRateChange(rate: PlaybackRate): void;
  onEnded(): void;
  onPlayingChange?(playing: boolean): void;
  hideChrome?: boolean;
}

function initialStart(item: MediaItem): number {
  const duration = item.duration ?? 0;
  if (item.watched) return 0;
  if (item.watchSeconds >= 2 && duration > 0 && item.watchSeconds < duration * 0.9) return Math.floor(item.watchSeconds);
  return 0;
}

function ambientGradient(id: number): string {
  const hue = (id * 47) % 360;
  return `radial-gradient(circle at 72% 20%, hsl(${hue} 55% 28%), transparent 54%), linear-gradient(155deg, hsl(${(hue + 42) % 360} 38% 15%), #08090d 68%)`;
}

export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer({
  item, active, quality, fit, autoNext, playbackRate, onProgress, onToggleFavorite, onCycleFit, onOpenDetails, onOpenFolder, onRateChange, onEnded, onPlayingChange, hideChrome,
}, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const jobRef = useRef<string | null>(null);
  const actualTimeRef = useRef(initialStart(item));
  const watchedRef = useRef(item.watched);
  const lastSavedRef = useRef({ second: -20, time: 0 });
  const viewedRef = useRef(false);
  const endedRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const progressCallbackRef = useRef(onProgress);
  const playingCallbackRef = useRef(onPlayingChange);
  progressCallbackRef.current = onProgress;
  playingCallbackRef.current = onPlayingChange;

  const [kind, setKind] = useState<'direct' | 'hls'>(() => DIRECT_CONTAINERS.has(item.ext) && quality === '1080' ? 'direct' : 'hls');
  const [hlsStart, setHlsStart] = useState(() => initialStart(item));
  const [hlsOffset, setHlsOffset] = useState(hlsStart);
  const [reloadKey, setReloadKey] = useState(0);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [slowLoad, setSlowLoad] = useState(false);
  const [waitingAnalysis, setWaitingAnalysis] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [displayTime, setDisplayTime] = useState(() => initialStart(item));
  const rateRef = useRef(playbackRate);
  rateRef.current = playbackRate;
  const previousQuality = useRef(quality);

  const duration = item.duration ?? 0;
  const actualTime = useCallback(() => {
    const video = videoRef.current;
    if (!video) return actualTimeRef.current;
    return kind === 'direct' ? video.currentTime || 0 : hlsOffset + (video.currentTime || 0);
  }, [kind, hlsOffset]);

  const persist = useCallback((force = false, keepalive = false) => {
    const position = actualTimeRef.current;
    const previous = lastSavedRef.current;
    if (!force && Math.abs(position - previous.second) < 8 && Date.now() - previous.time < 5000) return;
    lastSavedRef.current = { second: position, time: Date.now() };
    void saveProgress(item.id, position, keepalive).catch(() => undefined);
  }, [item.id]);

  const reportTime = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const position = kind === 'direct' ? video.currentTime || 0 : hlsOffset + (video.currentTime || 0);
    actualTimeRef.current = position;
    setDisplayTime(position);
    const total = item.duration ?? (kind === 'direct' ? video.duration || null : video.duration ? hlsOffset + video.duration : null);
    const complete = Boolean(total && total > 0 && position >= Math.min(total * 0.9, total - 1.5));
    watchedRef.current = watchedRef.current || complete;
    progressCallbackRef.current(item.id, position, watchedRef.current);
    persist();
  }, [item.duration, item.id, kind, hlsOffset, persist]);

  const tryPlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      await video.play();
    } catch {
      if (!video.muted) {
        video.muted = true;
        setMuted(true);
        try {
          await video.play();
        } catch {
          setBuffering(false);
        }
      } else {
        setBuffering(false);
      }
    }
  }, []);

  const switchToHls = useCallback((start: number, reason: string | null) => {
    const position = Math.max(0, start);
    endedRef.current = false;
    setEnded(false);
    setHlsStart(Math.floor(position));
    setHlsOffset(Math.floor(position));
    setError(null);
    setBuffering(true);
    setNotice(reason);
    setKind('hls');
  }, []);

  const directFailed = useCallback((message?: string) => {
    if (jobRef.current || kind !== 'direct') return;
    const position = Math.max(0, actualTimeRef.current || hlsStart);
    switchToHls(position, message ?? '正在切换到兼容播放');
  }, [hlsStart, kind, switchToHls]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !active) return;
    if (kind === 'direct' && quality !== '1080') return;
    video.defaultPlaybackRate = rateRef.current;
    video.playbackRate = rateRef.current;
    let cancelled = false;
    setError(null);
    setEnded(false);
    endedRef.current = false;
    setBuffering(true);
    setSlowLoad(false);
    setWaitingAnalysis(false);
    const slowTimer = window.setTimeout(() => { if (!cancelled) setSlowLoad(true); }, 4500);

    if (kind === 'direct') {
      setNotice(null);
      const start = hlsStart;
      video.src = resolveServerUrl(`/api/media/${item.id}/stream`);
      video.load();
      void tryPlay();
      fallbackTimerRef.current = window.setTimeout(() => {
        if (!cancelled && video.readyState < 2) directFailed('原片加载较慢，正在准备兼容播放');
      }, 12000);
      return () => {
        cancelled = true;
        window.clearTimeout(slowTimer);
        if (fallbackTimerRef.current) window.clearTimeout(fallbackTimerRef.current);
        video.pause();
        video.removeAttribute('src');
        video.load();
      };
    }

    const controller = new AbortController();
    let localHls: HlsType | null = null;
    void (async () => {
      try {
        let lease: Awaited<ReturnType<typeof acquireHls>>;
        while (true) {
          try {
            lease = await acquireHls(item.id, quality, hlsStart, controller.signal);
            break;
          } catch (reason) {
            if (cancelled || controller.signal.aborted) return;
            if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
            setWaitingAnalysis(true);
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 900);
              controller.signal.addEventListener('abort', () => { window.clearTimeout(timer); resolve(); }, { once: true });
            });
            if (cancelled || controller.signal.aborted) return;
          }
        }
        setWaitingAnalysis(false);
        if (cancelled) {
          void releaseHls(lease.jobId);
          return;
        }
        jobRef.current = lease.jobId;
        setHlsOffset(lease.offset);
        actualTimeRef.current = lease.offset;
        const { default: Hls } = await import('hls.js');
        if (cancelled) return;
        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 20,
            maxBufferLength: 36,
            maxMaxBufferLength: 72,
            manifestLoadingTimeOut: 60000,
            manifestLoadingMaxRetry: 8,
            manifestLoadingRetryDelay: 600,
            fragLoadingTimeOut: 40000,
            fragLoadingMaxRetry: 8,
            fragLoadingRetryDelay: 500,
            startPosition: 0,
            xhrSetup: (xhr, url) => {
              const resolved = resolveServerUrl(url);
              if (resolved !== url) xhr.open('GET', resolved, true);
            },
          });
          localHls = hls;
          hlsRef.current = hls;
          hls.on(Hls.Events.MANIFEST_PARSED, () => { void tryPlay(); });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
              return;
            }
            setError('这段视频暂时无法播放，可能是文件损坏或格式特殊');
            setBuffering(false);
          });
          hls.loadSource(resolveServerUrl(lease.playlistUrl));
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = resolveServerUrl(lease.playlistUrl);
          video.load();
          void tryPlay();
        } else {
          setError('当前浏览器不支持播放这种视频格式');
          setBuffering(false);
        }
      } catch (reason) {
        if (cancelled || controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : '暂时无法准备这段视频');
        setBuffering(false);
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
      controller.abort();
      if (localHls) {
        localHls.destroy();
        hlsRef.current = null;
      }
      const job = jobRef.current;
      jobRef.current = null;
      if (job) void releaseHls(job);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [active, directFailed, hlsStart, item.id, kind, quality, reloadKey, tryPlay]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.defaultPlaybackRate = playbackRate;
    video.playbackRate = playbackRate;
  }, [playbackRate, kind, hlsOffset, reloadKey]);

  useEffect(() => {
    if (previousQuality.current === quality) return;
    previousQuality.current = quality;
    const position = actualTimeRef.current;
    switchToHls(position, null);
    setReloadKey((value) => value + 1);
  }, [quality, switchToHls]);

  useEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        reportTime();
        persist(true, true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      persist(true, true);
    };
  }, [active, persist, reportTime]);

  useEffect(() => () => {
    if (fallbackTimerRef.current) window.clearTimeout(fallbackTimerRef.current);
  }, []);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video || kind !== 'direct') return;
    video.defaultPlaybackRate = rateRef.current;
    video.playbackRate = rateRef.current;
    const start = Math.min(hlsStart, Math.max(0, (video.duration || 0) - 0.5));
    if (start > 0.2) video.currentTime = start;
    actualTimeRef.current = start;
  };

  const handlePlaying = () => {
    const video = videoRef.current;
    if (video) {
      video.defaultPlaybackRate = rateRef.current;
      video.playbackRate = rateRef.current;
    }
    setPlaying(true);
    setBuffering(false);
    setError(null);
    playingCallbackRef.current?.(true);
    if (!viewedRef.current) {
      viewedRef.current = true;
      void registerView(item.id).catch(() => undefined);
    }
  };

  const handlePause = () => {
    setPlaying(false);
    playingCallbackRef.current?.(false);
    reportTime();
    persist(true);
  };

  const handleEnded = () => {
    if (endedRef.current) return;
    endedRef.current = true;
    watchedRef.current = true;
    const finalPosition = duration || actualTime();
    actualTimeRef.current = finalPosition;
    progressCallbackRef.current(item.id, finalPosition, true);
    void saveProgress(item.id, finalPosition).catch(() => undefined);
    setEnded(true);
    setPlaying(false);
    playingCallbackRef.current?.(false);
    if (autoNext) window.setTimeout(onEnded, 220);
  };

  const handleVideoError = () => {
    if (kind === 'direct') {
      directFailed('原片格式不受当前浏览器支持，已自动切换');
      return;
    }
    setError('这段视频暂时无法播放，可能是文件损坏或格式特殊');
    setBuffering(false);
  };

  const replayPlayback = useCallback(() => {
    const video = videoRef.current;
    endedRef.current = false;
    setEnded(false);
    watchedRef.current = true;
    setDisplayTime(0);
    if (kind === 'hls' && hlsOffset > 0.2) {
      setHlsStart(0);
      setHlsOffset(0);
      actualTimeRef.current = 0;
      setReloadKey((value) => value + 1);
      return;
    }
    if (video) {
      video.currentTime = 0;
      actualTimeRef.current = 0;
      void tryPlay();
    }
  }, [hlsOffset, kind, tryPlay]);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video || error) return;
    if (ended) {
      replayPlayback();
    } else if (video.paused) {
      void tryPlay();
    } else {
      video.pause();
    }
  }, [ended, error, replayPlayback, tryPlay]);

  const seekToTime = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || error) return;
    const target = Math.max(0, Math.min(seconds, duration || seconds));
    const wasEnded = endedRef.current;
    endedRef.current = false;
    setEnded(false);
    setDisplayTime(target);
    if (kind === 'direct') {
      video.currentTime = target;
      actualTimeRef.current = target;
      if (wasEnded) void tryPlay();
      return;
    }
    const availableEnd = hlsOffset + (Number.isFinite(video.duration) ? video.duration : 0);
    if (target < hlsOffset - 0.15 || target > availableEnd) {
      setHlsStart(Math.floor(target));
      setHlsOffset(Math.floor(target));
      actualTimeRef.current = target;
      setReloadKey((value) => value + 1);
    } else {
      video.currentTime = Math.max(0, target - hlsOffset);
      actualTimeRef.current = target;
    }
  }, [duration, error, hlsOffset, kind, tryPlay]);

  useImperativeHandle(ref, () => ({
    pause() {
      videoRef.current?.pause();
    },
    togglePlay() {
      togglePlayback();
    },
    seekTo(seconds) {
      seekToTime(seconds);
    },
    replay() {
      replayPlayback();
    },
    getActualTime: actualTime,
    nudgeVolume() {
      const video = videoRef.current;
      if (!video) return;
      const next = !video.muted;
      video.muted = next;
      setMuted(next);
      if (!next) void tryPlay();
    },
  }), [actualTime, replayPlayback, seekToTime, togglePlayback, tryPlay]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const next = !video.muted;
    video.muted = next;
    setMuted(next);
    if (!next) void tryPlay();
  };

  const fitClass = useMemo(() => {
    const actual = fit === 'smart' ? (item.isPortrait ? 'cover' : 'contain') : fit;
    return actual;
  }, [fit, item.isPortrait]);
  const meta = [resolutionLabel(item.width, item.height), codecLabel(item.videoCodec), formatSizeLabel(item.size)].filter(Boolean).join(' · ');
  const thumbnailUrl = resolveServerUrl(item.thumbnailUrl);
  const background = thumbnailUrl ? `url("${thumbnailUrl}")` : undefined;
  const formatRate = (rate: PlaybackRate) => `${Number.isInteger(rate) ? rate.toFixed(1) : rate}×`;

  return (
    <div className={`player ${hideChrome ? 'is-secondary' : ''}`} style={{ '--ambient': background, backgroundImage: background ? undefined : ambientGradient(item.id) } as React.CSSProperties}>
      <div className="player__ambient" style={{ backgroundImage: background ? `url("${thumbnailUrl}")` : undefined }} />
      <div className="player__shade" />

      <video
        ref={videoRef}
        className={`player__video fit-${fitClass}`}
        poster={thumbnailUrl || undefined}
        playsInline
        preload="metadata"
        muted={muted}
        onLoadedMetadata={handleLoadedMetadata}
        onLoadedData={() => { if (fallbackTimerRef.current) window.clearTimeout(fallbackTimerRef.current); setBuffering(false); }}
        onCanPlay={() => setBuffering(false)}
        onPlaying={handlePlaying}
        onPause={handlePause}
        onWaiting={() => setBuffering(true)}
        onStalled={() => setBuffering(true)}
        onTimeUpdate={reportTime}
        onEnded={handleEnded}
        onError={handleVideoError}
      />

      {!hideChrome && (
        <>
          <div className="player__topline" data-no-swipe>
            {notice && <span className="notice-pill"><span className="notice-pill__dot" />{notice}</span>}
            {kind === 'hls' && !notice && <span className="quality-pill">兼容播放 · {quality}P</span>}
          </div>

          {buffering && !error && (
            <div className="player__loading" aria-live="polite">
              <span className="cinema-spinner" />
              <span>{waitingAnalysis ? 'NAS 正在分析这段视频，完成后会自动开始播放…' : slowLoad ? '正在准备画面，首次打开会比下一条稍久…' : '正在打开这一刻'}</span>
            </div>
          )}

          {muted && playing && !error && (
            <button className="sound-hint" data-no-swipe onClick={(event) => { event.stopPropagation(); toggleMute(); }}>
              <VolumeX size={15} /> 轻触开启声音
            </button>
          )}

          {error && (
            <div className="player__error" data-no-swipe>
              <div className="player__error-mark"><SlidersHorizontal size={24} /></div>
              <strong>这段画面没能打开</strong>
              <p>{error}</p>
              <button className="soft-button" onClick={(event) => { event.stopPropagation(); setReloadKey((value) => value + 1); setError(null); }}>
                <RotateCcw size={15} /> 再试一次
              </button>
            </div>
          )}

          {ended && !autoNext && !error && (
            <button className="replay-button" data-no-swipe onClick={(event) => { event.stopPropagation(); const video = videoRef.current; endedRef.current = false; setEnded(false); if (kind === 'hls' && hlsOffset > 0.2) { setHlsStart(0); setHlsOffset(0); setReloadKey((value) => value + 1); } else if (video) { video.currentTime = 0; void tryPlay(); } }}>
              <RotateCcw size={22} /><span>再看一遍</span>
            </button>
          )}

          <aside className="reel-rail" data-no-swipe>
            <button className={`rail-button rail-button--play ${playing ? 'is-playing' : ''}`} aria-label={playing ? '暂停' : '播放'} onClick={(event) => { event.stopPropagation(); togglePlayback(); }}>
              <span className="rail-button__icon">{playing ? <Pause size={23} fill="currentColor" /> : <Play size={23} fill="currentColor" />}</span>
              <span>{playing ? '暂停' : '播放'}</span>
            </button>
            <button className={`rail-button rail-button--like ${item.favorite ? 'is-active' : ''}`} aria-label={item.favorite ? '取消收藏' : '收藏'} onClick={(event) => { event.stopPropagation(); onToggleFavorite(item.id); }}>
              <span className="rail-button__icon"><Heart size={25} fill={item.favorite ? 'currentColor' : 'none'} /></span>
              <span>{item.favorite ? '已收藏' : '收藏'}</span>
            </button>
            <button className="rail-button" aria-label={muted ? '开启声音' : '静音'} onClick={(event) => { event.stopPropagation(); toggleMute(); }}>
              <span className="rail-button__icon">{muted ? <VolumeX size={24} /> : <Volume2 size={24} />}</span>
              <span>{muted ? '静音' : '声音'}</span>
            </button>
            <button className="rail-button" aria-label="切换画面适配" onClick={(event) => { event.stopPropagation(); onCycleFit(); }}>
              <span className="rail-button__icon">{fitClass === 'cover' ? <Minimize2 size={23} /> : <Maximize2 size={23} />}</span>
              <span>{fitClass === 'cover' ? '完整' : '填满'}</span>
            </button>
            <button className={`rail-button ${playbackRate !== 1 ? 'is-active' : ''}`} aria-label="选择播放速度" aria-expanded={speedMenuOpen} onClick={(event) => { event.stopPropagation(); setSpeedMenuOpen((open) => !open); }}>
              <span className="rail-button__icon rail-button__speed"><Gauge size={21} /><small>{formatRate(playbackRate)}</small></span>
              <span>倍速</span>
            </button>
            <button className="rail-button" aria-label="视频详情" onClick={(event) => { event.stopPropagation(); onOpenDetails(); }}>
              <span className="rail-button__icon"><Info size={24} /></span>
              <span>详情</span>
            </button>
          </aside>

          {speedMenuOpen && (
            <div className="speed-menu" data-no-swipe>
              <div className="speed-menu__heading"><Gauge size={15} /><span>播放速度</span><small>{formatRate(playbackRate)}</small></div>
              <div className="speed-menu__options">
                {PLAYBACK_RATES.map((rate) => (
                  <button key={rate} className={playbackRate === rate ? 'is-active' : ''} onClick={(event) => { event.stopPropagation(); onRateChange(rate); setSpeedMenuOpen(false); }}>
                    <span>{formatRate(rate)}</span><small>{rate === 1 ? '正常' : rate < 1 ? '慢放' : rate === 2 ? '两倍速' : '加快'}</small>{playbackRate === rate && <Check size={14} />}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="reel-meta" data-no-swipe>
            <div className="reel-meta__folder"><span className="folder-gem" />{item.folder}</div>
            <h2><button className="reel-title-button" aria-label={`进入 ${item.folder} 文件夹`} onClick={(event) => { event.stopPropagation(); onOpenFolder(item.folder); }}>{item.title}</button></h2>
            <div className="reel-meta__line">
              <span>{formatDuration(item.duration)}</span><i /> <span>{meta}</span>
              {item.watched && <span className="watched-tag">看过</span>}
            </div>
            <input
              className="reel-progress-slider"
              type="range"
              min={0}
              max={Math.max(1, duration || 1)}
              step={0.1}
              value={Math.min(displayTime, Math.max(1, duration || 1))}
              onChange={(event) => seekToTime(Number(event.target.value))}
              style={{ '--played': `${duration ? Math.min(100, Math.max(0, displayTime / duration) * 100) : 0}%` } as CSSProperties}
              aria-label={`播放进度，已播放 ${Math.round((duration ? Math.min(1, displayTime / duration) : 0) * 100)}%`}
            />
          </div>

          <button className="play-ghost" data-no-swipe aria-label={playing ? '暂停' : '播放'} onClick={(event) => { event.stopPropagation(); const video = videoRef.current; if (!video) return; if (ended) { (ref as React.RefObject<VideoPlayerHandle>).current?.replay(); } else if (video.paused) void tryPlay(); else video.pause(); }}>
            {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </button>
        </>
      )}
    </div>
  );
});
