import {
  ArrowDown, ArrowUp, Bookmark, ChevronDown, ChevronRight, Clock3, Eye, FolderOpen, Heart, History,
  LibraryBig, ListFilter, Pause, Play, RefreshCw, Search, Settings2, Shuffle, SkipForward, Sparkles, Volume2, Wifi,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { getStats, resolveServerUrl, setFavorite, setWatched, startScan } from './api';
import { DetailsSheet, LibrarySheet, PlaybackSettingsSheet } from './components/LibrarySheet';
import { FolderProfile } from './components/FolderProfile';
import { FolderSearchSheet } from './components/FolderSearchSheet';
import { VideoPlayer, type VideoPlayerHandle } from './components/VideoPlayer';
import { formatDate, formatDuration, formatLongDuration, resolutionLabel } from './format';
import { useFeed } from './hooks/useFeed';
import { PLAYBACK_RATES, type FeedScope, type FitMode, type HlsProfile, type MediaItem, type PlaybackRate, type Preferences, type StatsResponse } from './types';

const SCOPES: Array<{ id: FeedScope; label: string; short: string; icon: typeof Sparkles }> = [
  { id: 'discover', label: '为你放映', short: '为你', icon: Sparkles },
  { id: 'unwatched', label: '还没看过', short: '未看', icon: Eye },
  { id: 'continue', label: '接着上次', short: '继续', icon: History },
  { id: 'favorites', label: '我的珍藏', short: '收藏', icon: Heart },
  { id: 'recent', label: '最近入藏', short: '最近', icon: Clock3 },
];

const DEFAULT_PREFERENCES: Preferences = { autoNext: true, quality: '1080', fit: 'smart', playbackRate: 1 };

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem('pianke.preferences') || '{}') as Partial<Preferences>;
    return {
      autoNext: typeof saved.autoNext === 'boolean' ? saved.autoNext : DEFAULT_PREFERENCES.autoNext,
      quality: saved.quality === '720' || saved.quality === '480' || saved.quality === '1080' ? saved.quality : DEFAULT_PREFERENCES.quality,
      fit: saved.fit === 'contain' || saved.fit === 'cover' || saved.fit === 'smart' ? saved.fit : DEFAULT_PREFERENCES.fit,
      playbackRate: PLAYBACK_RATES.includes(saved.playbackRate as PlaybackRate) ? saved.playbackRate as PlaybackRate : DEFAULT_PREFERENCES.playbackRate,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand--compact' : ''}`}>
      <span className="brand__mark" aria-hidden="true"><i /><b /></span>
      <span className="brand__word"><strong>片刻</strong>{!compact && <small>PIANKE</small>}</span>
    </div>
  );
}

function ScopeBar({ scope, onScope, onLibrary, query, folder, settingsOnly = false }: {
  scope: FeedScope;
  onScope(scope: FeedScope): void;
  onLibrary(): void;
  query: string;
  folder: string;
  settingsOnly?: boolean;
}) {
  return (
    <header className="scope-bar" data-no-swipe>
      <div className="mobile-brand"><BrandMark compact /></div>
      <nav className="scope-tabs" aria-label="放映范围">
        {SCOPES.map(({ id, label, short }) => (
          <button key={id} className={scope === id ? 'is-active' : ''} aria-label={label} onClick={(event) => { event.stopPropagation(); onScope(id); }}>
            {short}{scope === id && <i />}
          </button>
        ))}
      </nav>
      <button className={`scope-filter ${!settingsOnly && (query || folder) ? 'has-filter' : ''}`} aria-label={settingsOnly ? '打开播放设置' : '打开片库和筛选'} onClick={(event) => { event.stopPropagation(); onLibrary(); }}>
        {settingsOnly ? <Settings2 size={18} /> : query || folder ? <ListFilter size={18} /> : <Search size={19} />}
        {!settingsOnly && (query || folder) && <i />}
      </button>
    </header>
  );
}

function PosterPreview({ item, className = '' }: { item: MediaItem; className?: string }) {
  const hue = (item.id * 47) % 360;
  return (
    <div className={`poster-preview ${className}`} style={{ background: item.thumbnailUrl ? `center / cover no-repeat url("${resolveServerUrl(item.thumbnailUrl)}")` : `linear-gradient(150deg, hsl(${hue} 45% 24%), hsl(${(hue + 55) % 360} 38% 10%))` }}>
      <div className="poster-preview__grain" />
    </div>
  );
}

function EndSlide({ total, onRestart }: { total: number; onRestart(): void }) {
  return (
    <div className="end-slide">
      <div className="end-slide__halo"><span /><span /><span /></div>
      <span className="eyebrow">END OF THIS REEL</span>
      <h2>这一卷，放映完了</h2>
      <p>刚才路过了 {total} 段属于你的画面。<br />换个顺序，也许会想起另一件事。</p>
      <button className="primary-button" onClick={(event) => { event.stopPropagation(); onRestart(); }}><Shuffle size={17} />重新洗牌再看</button>
    </div>
  );
}

function EmptyLibrary({ stats, onRescan }: { stats: StatsResponse | null; onRescan(): void }) {
  const working = Boolean(stats?.scan.running || stats?.scan.phase === 'analyzing' || (stats?.scan.pendingMetadata ?? 0) > 0);
  return (
    <div className="empty-library">
      <div className="empty-library__frame">
        <span className="empty-library__sun" /><span className="empty-library__strip empty-library__strip--one" /><span className="empty-library__strip empty-library__strip--two" />
        <div className="empty-library__play"><Play size={26} fill="currentColor" /></div>
      </div>
      <span className="eyebrow">YOUR PRIVATE REEL</span>
      <h1>{working ? '正在翻找你的视频…' : stats?.scan.lastError ? '片库暂时没连上' : '第一段画面，还在路上'}</h1>
      <p>{working ? '片刻正在 NAS 里慢慢整理。大容量的片库第一次会多等一会儿，之后就快了。' : stats?.scan.lastError ? `扫描时遇到问题：${stats.scan.lastError}` : '在 Docker 里把存放视频的文件夹挂载到 /media，片刻就会把它们编排成只属于你的放映流。'}</p>
      {!working && <button className="soft-button" onClick={onRescan}><RefreshCw size={16} />再找一次</button>}
      <div className="empty-library__steps">
        <span><b>01</b>把原片留在 NAS</span><i /><span><b>02</b>只在这个局域网里看</span><i /><span><b>03</b>上下滑，遇见旧时光</span>
      </div>
    </div>
  );
}

function FeedSkeleton() {
  return (
    <div className="feed-skeleton">
      <div className="feed-skeleton__glow" />
      <div className="feed-skeleton__line feed-skeleton__line--small" />
      <div className="feed-skeleton__line feed-skeleton__line--title" />
      <div className="feed-skeleton__line feed-skeleton__line--meta" />
      <span>正在为你排片…</span>
    </div>
  );
}

function Sidebar({ scope, onScope, onLibrary, stats, onShuffle }: {
  scope: FeedScope;
  onScope(scope: FeedScope): void;
  onLibrary(): void;
  stats: StatsResponse | null;
  onShuffle(): void;
}) {
  return (
    <aside className="sidebar">
      <BrandMark />
      <div className="sidebar__caption">把旧时光，<br />排成新的流。</div>
      <nav className="sidebar__nav" aria-label="主导航">
        <span className="sidebar__label">放映流</span>
        {SCOPES.map(({ id, label, icon: Icon }) => (
          <button key={id} className={scope === id ? 'is-active' : ''} onClick={() => onScope(id)}>
            <Icon size={18} />{label}{scope === id && <ChevronRight size={16} />}
          </button>
        ))}
      </nav>
      <div className="sidebar__spacer" />
      <button className="sidebar__library" onClick={onLibrary}><span><LibraryBig size={19} /></span><div><b>整理片库</b><small>{stats?.library.totalCount ?? 0} 段视频 · {formatLongDuration(stats?.library.totalDuration ?? 0)}</small></div><ChevronRight size={16} /></button>
      <button className="sidebar__shuffle" onClick={onShuffle}><Shuffle size={16} />换一轮运气</button>
      <div className="sidebar__local"><Wifi size={14} /><span>仅局域网</span><i /><span>原片留在 NAS</span></div>
    </aside>
  );
}

function ContextPanel({ item, nextItem, playing, stats, onPlayPause, onSeek, onNext, onVolume, onFavorite, quality, onQuality, playbackRate, onRateChange, onOpenFolder }: {
  item: MediaItem | null;
  nextItem: MediaItem | null;
  playing: boolean;
  stats: StatsResponse | null;
  onPlayPause(): void;
  onSeek(seconds: number): void;
  onNext(): void;
  onVolume(): void;
  onFavorite(): void;
  quality: HlsProfile;
  onQuality(value: HlsProfile): void;
  playbackRate: PlaybackRate;
  onRateChange(value: PlaybackRate): void;
  onOpenFolder(folder: string): void;
}) {
  const duration = item?.duration ?? 0;
  const position = Math.min(duration || item?.watchSeconds || 0, item?.watchSeconds || 0);
  return (
    <aside className="context-panel">
      <div className="context-panel__top"><span className="eyebrow">NOW PLAYING</span><span className="local-badge"><i />本机直连</span></div>
      {item ? (
        <>
          <div className="context-title">
            <span className="context-title__index">{String(stats?.library.watchedCount ?? 0).padStart(2, '0')}</span>
            <h2><button className="context-title__link" onClick={() => onOpenFolder(item.folder)} title="进入文件夹">{item.title}</button></h2>
            <button className="context-title__folder" onClick={() => onOpenFolder(item.folder)}><FolderOpen size={14} /><span>{item.folder}</span><ChevronRight size={13} /></button>
          </div>
          <div className="transport">
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={0.1}
              value={Math.min(Math.max(0, position), Math.max(1, duration))}
              onChange={(event) => onSeek(Number(event.target.value))}
              style={{ '--seek': `${duration ? Math.min(100, Math.max(0, position / duration) * 100) : 0}%` } as CSSProperties}
              aria-label="拖动播放进度"
            />
            <div><span>{formatDuration(position)}</span><span>{formatDuration(duration)}</span></div>
            <div className="transport__buttons">
              <button className="transport__volume" aria-label="切换声音" onClick={onVolume}><Volume2 size={18} /></button>
              <button className="transport__play" aria-label={playing ? '暂停' : '播放'} onClick={onPlayPause}>{playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}</button>
              <button className="transport__volume" aria-label="下一条" onClick={onNext}><SkipForward size={19} /></button>
            </div>
          </div>

          <div className="context-actions">
            <button className={item.favorite ? 'is-active' : ''} onClick={onFavorite}><Heart size={17} fill={item.favorite ? 'currentColor' : 'none'} />{item.favorite ? '已珍藏' : '珍藏'}</button>
            <button><Bookmark size={17} />{item.watched ? '看过' : '新片段'}</button>
          </div>

          <div className="spec-strip">
            <div><span>画面</span><b>{resolutionLabel(item.width, item.height)}</b></div>
            <div><span>文件</span><b>{item.ext.toUpperCase()}</b></div>
            <div><span>入藏</span><b>{formatDate(item.mtimeMs)}</b></div>
          </div>

          <div className="quality-picker">
            <div><b>播放画质</b><span>原片兼容时自动走原画</span></div>
            <div className="segmented segmented--dark">
              {(['1080', '720', '480'] as HlsProfile[]).map((value) => <button key={value} className={quality === value ? 'is-active' : ''} onClick={() => onQuality(value)}>{value}P</button>)}
            </div>
          </div>

          <div className="quality-picker quality-picker--speed">
            <div><b>播放速度</b><span>倍速播放不会改写原片</span></div>
            <div className="segmented segmented--dark segmented--desktop-rates">
              {PLAYBACK_RATES.map((rate) => <button key={rate} className={playbackRate === rate ? 'is-active' : ''} onClick={() => onRateChange(rate)}>{Number.isInteger(rate) ? rate.toFixed(1) : rate}×</button>)}
            </div>
          </div>

          <div className="up-next">
            <div className="up-next__heading"><span className="eyebrow">UP NEXT</span><span>上滑继续</span></div>
            {nextItem ? (
              <button onClick={onNext}>
                <PosterPreview item={nextItem} className="up-next__poster" />
                <span><b>{nextItem.title}</b><small>{nextItem.folder} · {formatDuration(nextItem.duration)}</small></span>
                <ChevronRight size={17} />
              </button>
            ) : <p className="up-next__empty">这一轮就快放完了。</p>}
          </div>

          <div className="key-hints"><span><kbd>↑</kbd><kbd>↓</kbd>上下切换</span><span><kbd>空格</kbd>暂停</span><span><kbd>F</kbd>珍藏</span></div>
        </>
      ) : (
        <div className="context-panel__waiting"><span className="cinema-spinner" /><p>等第一段画面出现，<br />这里会告诉你它在讲什么。</p></div>
      )}
    </aside>
  );
}

export default function App() {
  const [scope, setScope] = useState<FeedScope>('discover');
  const [androidClient] = useState(() => new URLSearchParams(window.location.search).get('client') === 'android');
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [index, setIndex] = useState(0);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [sheet, setSheet] = useState<'library' | 'details' | 'playback' | null>(null);
  const [folderProfile, setFolderProfile] = useState<string | null>(null);
  const [folderSearchOpen, setFolderSearchOpen] = useState(false);
  const [preferences, setPreferences] = useState<Preferences>(readPreferences);
  const [toast, setToast] = useState<string | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [heartBurst, setHeartBurst] = useState(0);
  const feed = useFeed({ scope, query, folder, refreshKey });
  const playerRef = useRef<VideoPlayerHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<{ pointerId: number; startX: number; startY: number; startedAt: number; horizontal: boolean; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const clickTimerRef = useRef<number | null>(null);
  const pendingAdvanceRef = useRef(false);
  const pendingStartRef = useRef<{ item: MediaItem; folder: string; awaitingReload: boolean } | null>(null);
  const wheelLockRef = useRef(0);
  const lastScanRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const next = await getStats();
      setStats(next);
      const finished = next.scan.finishedAt;
      if (finished && finished !== lastScanRef.current) {
        lastScanRef.current = finished;
        setRefreshKey((value) => value + 1);
      }
    } catch {
      // The feed already shows a connection error. Keep the last useful stats meanwhile.
    }
  }, []);

  useEffect(() => {
    void refreshStats();
    const timer = window.setInterval(() => { void refreshStats(); }, 3000);
    return () => window.clearInterval(timer);
  }, [refreshStats]);

  useEffect(() => {
    setIndex(0);
    pendingAdvanceRef.current = false;
  }, [scope, query, folder, refreshKey]);

  const items = feed.items;
  const current = index < items.length ? items[index] : null;
  const nextItem = index + 1 < items.length ? items[index + 1] : null;
  const totalSlides = items.length + (feed.status === 'ready' && !feed.hasMore ? 1 : 0);

  const updatePreferences = useCallback((patch: Partial<Preferences>) => {
    setPreferences((currentPreferences) => {
      const next = { ...currentPreferences, ...patch };
      localStorage.setItem('pianke.preferences', JSON.stringify(next));
      return next;
    });
  }, []);

  const handleProgress = useCallback((id: number, position: number, watched: boolean) => {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    const duration = item.duration ?? 0;
    feed.updateItem(id, { watchSeconds: position, progress: duration ? Math.min(1, position / duration) : 0, watched });
  }, [feed.updateItem, items]);

  const goNext = useCallback(() => {
    if (index < items.length - 1) {
      setPlaying(false);
      setIndex((value) => value + 1);
      navigator.vibrate?.(7);
    } else if (index === items.length - 1 && feed.hasMore) {
      pendingAdvanceRef.current = true;
      void feed.loadMore();
    } else if (index === items.length - 1 && !feed.hasMore && items.length > 0) {
      setPlaying(false);
      setIndex(items.length);
      navigator.vibrate?.(7);
    }
  }, [feed.hasMore, feed.loadMore, index, items.length]);

  const goPrevious = useCallback(() => {
    if (index > 0) {
      setPlaying(false);
      setIndex((value) => value - 1);
      navigator.vibrate?.(7);
    }
  }, [index]);

  useEffect(() => {
    if (pendingAdvanceRef.current && index < items.length - 1) {
      pendingAdvanceRef.current = false;
      setIndex((value) => value + 1);
    } else if (pendingAdvanceRef.current && !feed.hasMore && feed.status === 'ready') {
      pendingAdvanceRef.current = false;
    }
  }, [feed.hasMore, feed.status, index, items.length]);

  useEffect(() => {
    if (feed.status === 'ready' && feed.hasMore && index >= items.length - 3) void feed.loadMore();
  }, [feed.hasMore, feed.loadMore, feed.status, index, items.length]);

  useEffect(() => {
    if (feed.status !== 'ready' || feed.pending <= 0) return;
    // Pull newly analyzed videos into the same queue without resetting the current position.
    const timer = window.setInterval(() => { void feed.loadMore(true); }, 1600);
    return () => window.clearInterval(timer);
  }, [feed.loadMore, feed.pending, feed.status]);

  useEffect(() => {
    const pending = pendingStartRef.current;
    if (!pending) return;
    if (feed.status === 'loading') {
      pending.awaitingReload = false;
      return;
    }
    if (feed.status !== 'ready' || pending.awaitingReload || pending.folder !== folder) return;
    feed.prependItem(pending.item);
    setIndex(0);
    pendingStartRef.current = null;
  }, [feed.prependItem, feed.status, folder]);

  const toggleFavorite = useCallback(async (id: number, force?: boolean) => {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    const favorite = force ?? !item.favorite;
    feed.updateItem(id, { favorite });
    try {
      const updated = await setFavorite(id, favorite);
      feed.updateItem(id, { favorite: updated.favorite });
      if (favorite) {
        navigator.vibrate?.(10);
        setHeartBurst((value) => value + 1);
      }
    } catch (reason) {
      feed.updateItem(id, { favorite: item.favorite });
      notify(reason instanceof Error ? reason.message : '收藏没有保存成功');
    }
  }, [feed.updateItem, items, notify]);

  const toggleWatched = useCallback(async (id: number) => {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    try {
      const updated = await setWatched(id, !item.watched);
      feed.updateItem(id, { watched: updated.watched, watchSeconds: updated.watchSeconds, progress: updated.progress });
      notify(updated.watched ? '已标为看过' : '已放回未看');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '状态没有保存成功');
    }
  }, [feed.updateItem, items, notify]);

  const restartFeed = useCallback(() => {
    setRefreshKey((value) => value + 1);
    setIndex(0);
    pendingAdvanceRef.current = false;
  }, []);

  const openLibraryOrSettings = useCallback(() => {
    setSheet(androidClient ? 'playback' : 'library');
  }, [androidClient]);

  const openFolderProfile = useCallback((name: string) => {
    playerRef.current?.pause();
    setFolderProfile(name);
  }, []);

  const openFolderSearch = useCallback(() => {
    playerRef.current?.pause();
    setFolderSearchOpen(true);
  }, []);

  const clearFilters = useCallback(() => {
    pendingStartRef.current = null;
    if (query) setQuery('');
    if (folder) setFolder('');
  }, [folder, query]);

  const startFolderFeed = useCallback((name: string, startItem?: MediaItem) => {
    setFolderProfile(null);
    setSheet(null);
    pendingStartRef.current = startItem ? { item: startItem, folder: name, awaitingReload: true } : null;
    if (folder === name && scope === 'discover' && query === '') {
      if (startItem) {
        pendingStartRef.current = null;
        feed.prependItem(startItem);
        setIndex(0);
        return;
      } else {
        restartFeed();
        return;
      }
    }
    setQuery('');
    setScope('discover');
    setFolder(name);
  }, [feed.prependItem, folder, query, restartFeed, scope]);

  const startLibraryItem = useCallback((item: MediaItem) => {
    setFolderProfile(null);
    setSheet(null);
    pendingStartRef.current = { item, folder: '', awaitingReload: true };
    if (folder === '' && scope === 'discover' && query === '') {
      pendingStartRef.current = null;
      feed.prependItem(item);
      setIndex(0);
      return;
    }
    setQuery('');
    setFolder('');
    setScope('discover');
  }, [feed.prependItem, folder, query, scope]);

  const rescan = useCallback(async () => {
    try {
      await startScan();
      notify('开始重新翻找片库');
      window.setTimeout(() => { void refreshStats(); }, 500);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '暂时不能开始扫描');
    }
  }, [notify, refreshStats]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'Escape') { if (folderSearchOpen) setFolderSearchOpen(false); else if (folderProfile) setFolderProfile(null); else setSheet(null); return; }
      if (sheet || folderProfile || folderSearchOpen) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); goNext(); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); goPrevious(); }
      else if (event.key === ' ') { event.preventDefault(); playerRef.current?.togglePlay(); }
      else if (event.key.toLowerCase() === 'f' && current) { void toggleFavorite(current.id); }
      else if (event.key.toLowerCase() === 'm') { playerRef.current?.nudgeVolume(); }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [current, folderProfile, folderSearchOpen, goNext, goPrevious, sheet, toggleFavorite]);

  useEffect(() => {
    if (!androidClient) return;
    const shellWindow = window as typeof window & { __piankeBack?: () => boolean };
    shellWindow.__piankeBack = () => {
      if (folderSearchOpen) {
        setFolderSearchOpen(false);
        return true;
      }
      if (folderProfile) {
        setFolderProfile(null);
        return true;
      }
      if (!sheet) return false;
      setSheet(null);
      return true;
    };
    return () => { delete shellWindow.__piankeBack; };
  }, [androidClient, folderProfile, folderSearchOpen, sheet]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || sheet || folderProfile || folderSearchOpen) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, [data-no-swipe]')) return;
    gestureRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startedAt: performance.now(), horizontal: false, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) gesture.horizontal = true;
    if (gesture.horizontal) return;
    if (Math.abs(dy) > 7) {
      gesture.moved = true;
      setDragging(true);
      const atEdge = (index === 0 && dy > 0) || (index >= totalSlides - 1 && dy < 0);
      setDragY(atEdge ? dy * 0.22 : dy);
    }
  };

  const finishGesture = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dy = event.clientY - gesture.startY;
    const elapsed = Math.max(1, performance.now() - gesture.startedAt);
    const velocity = dy / elapsed;
    const threshold = Math.min(120, (stageRef.current?.clientHeight ?? 700) * 0.15);
    gestureRef.current = null;
    setDragging(false);
    setDragY(0);
    if (gesture.moved) suppressClickRef.current = true;
    if (cancelled || !gesture.moved || gesture.horizontal) return;
    if (dy < -threshold || velocity < -0.48) goNext();
    else if (dy > threshold || velocity > 0.48) goPrevious();
  };

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, [data-no-swipe]')) return;
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (!current) return;
    if (clickTimerRef.current) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      if (!current.favorite) void toggleFavorite(current.id, true);
      else {
        navigator.vibrate?.(8);
        setHeartBurst((value) => value + 1);
      }
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      playerRef.current?.togglePlay();
    }, 245);
  };

  const cycleFit = useCallback(() => {
    const order: FitMode[] = ['smart', 'cover', 'contain'];
    const next = order[(order.indexOf(preferences.fit) + 1) % order.length];
    updatePreferences({ fit: next });
    notify(next === 'smart' ? '智能适配画面' : next === 'cover' ? '优先填满屏幕' : '优先看见完整画面');
    navigator.vibrate?.(6);
  }, [notify, preferences.fit, updatePreferences]);

  useEffect(() => () => {
    if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const hasFilters = Boolean(query || folder);
  const trackStyle = { transform: `translate3d(0, calc(${-index * 100}% + ${dragY}px), 0)` } as CSSProperties;

  return (
    <div className={`app ${androidClient ? 'is-android-client' : ''}`}>
      <div className="app__noise" />
      <Sidebar scope={scope} onScope={setScope} onLibrary={openLibraryOrSettings} stats={stats} onShuffle={restartFeed} />

      <main className="workspace">
        <div
          ref={stageRef}
          className={`stage ${dragging ? 'is-dragging' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => finishGesture(event)}
          onPointerCancel={(event) => finishGesture(event, true)}
          onClick={handleStageClick}
          onWheel={(event) => {
            if (Math.abs(event.deltaY) < 12 || sheet) return;
            const now = performance.now();
            if (now < wheelLockRef.current) return;
            wheelLockRef.current = now + 720;
            if (event.deltaY > 0) goNext(); else goPrevious();
          }}
        >
          {hasFilters && current && feed.status === 'ready' && (
            <div className="active-filter" data-no-swipe>
              <span>{folder || (query ? `搜索「${query}」` : '')}</span><button onClick={(event) => { event.stopPropagation(); clearFilters(); }}>清除</button>
            </div>
          )}

          {feed.status === 'loading' ? (
            <>{scope && <ScopeBar scope={scope} onScope={setScope} onLibrary={openLibraryOrSettings} query={query} folder={folder} settingsOnly={androidClient} />}<FeedSkeleton /></>
          ) : feed.status === 'error' ? (
            <div className="feed-error"><span><Wifi size={24} /></span><h2>画面暂时没有接上</h2><p>{feed.error}</p><button className="primary-button" onClick={restartFeed}><RefreshCw size={16} />重新连接</button></div>
          ) : items.length === 0 ? (
            <>
              <ScopeBar scope={scope} onScope={setScope} onLibrary={openLibraryOrSettings} query={query} folder={folder} settingsOnly={androidClient} />
              {hasFilters ? (
                <div className="no-results"><Search size={30} /><span className="eyebrow">NOTHING HERE YET</span><h2>这个范围里没有视频</h2><p>换个关键词，或者回到全部视频看看。</p><button className="primary-button" onClick={clearFilters}>回到全部</button></div>
              ) : <EmptyLibrary stats={stats} onRescan={() => { void rescan(); }} />}
            </>
          ) : (
            <>
              <ScopeBar scope={scope} onScope={setScope} onLibrary={openLibraryOrSettings} query={query} folder={folder} settingsOnly={androidClient} />
              <div className="deck-clip">
                <div className={`deck-track ${dragging ? 'is-dragging' : ''}`} style={trackStyle}>
                  {items.map((item, itemIndex) => (
                    <section className={`deck-slide ${itemIndex === index ? 'is-current' : ''}`} key={item.id} style={{ top: `${itemIndex * 100}%` }} aria-hidden={itemIndex !== index}>
                      {itemIndex === index ? (
                        <VideoPlayer
                          key={item.id}
                          ref={playerRef}
                          item={item}
                          active={index === itemIndex}
                          quality={preferences.quality}
                          fit={preferences.fit}
                          autoNext={preferences.autoNext}
                          playbackRate={preferences.playbackRate}
                          onProgress={handleProgress}
                          onToggleFavorite={(id) => { void toggleFavorite(id); }}
                          onCycleFit={cycleFit}
                          onOpenDetails={() => setSheet('details')}
                          onOpenFolder={openFolderProfile}
                          onRateChange={(playbackRate) => updatePreferences({ playbackRate })}
                          onEnded={goNext}
                          onPlayingChange={setPlaying}
                        />
                      ) : (
                        <PosterPreview item={item} />
                      )}
                    </section>
                  ))}
                  {feed.status === 'ready' && !feed.hasMore && (
                    <section className="deck-slide deck-slide--end" style={{ top: `${items.length * 100}%` }} aria-hidden={index !== items.length}><EndSlide total={feed.total} onRestart={restartFeed} /></section>
                  )}
                </div>
              </div>
              {heartBurst > 0 && <div key={heartBurst} className="heart-burst" aria-hidden="true"><Heart size={82} fill="currentColor" /><span>珍藏</span></div>}
              <div className="desktop-nav" data-no-swipe>
                <button disabled={index === 0} aria-label="上一条" onClick={(event) => { event.stopPropagation(); goPrevious(); }}><ArrowUp size={18} /></button>
                <span>{index < items.length ? `${index + 1} / ${feed.total}` : '完'}</span>
                <button disabled={index >= totalSlides - 1} aria-label="下一条" onClick={(event) => { event.stopPropagation(); goNext(); }}><ArrowDown size={18} /></button>
              </div>
              {index === 0 && items.length > 0 && <div className="swipe-hint" aria-hidden="true"><ChevronDown size={18} /><span>上滑，下一段</span></div>}
              {(feed.loadingMore || (index === items.length - 1 && feed.pending > 0)) && <span className="loading-next"><i />{feed.pending > 0 && !feed.loadingMore ? '下一段还在后台解析，完成后自动接上…' : '正在排下一段…'}</span>}
            </>
          )}
        </div>
      </main>

      <ContextPanel
        item={current}
        nextItem={nextItem}
        playing={playing}
        stats={stats}
        onPlayPause={() => playerRef.current?.togglePlay()}
        onSeek={(seconds) => playerRef.current?.seekTo(seconds)}
        onNext={goNext}
        onVolume={() => playerRef.current?.nudgeVolume()}
        onFavorite={() => { if (current) void toggleFavorite(current.id); }}
        quality={preferences.quality}
        onQuality={(quality) => updatePreferences({ quality })}
        playbackRate={preferences.playbackRate}
        onRateChange={(playbackRate) => updatePreferences({ playbackRate })}
        onOpenFolder={openFolderProfile}
      />

      <nav className="mobile-dock" aria-label="放映范围">
        {SCOPES.map(({ id, short, icon: Icon }) => <button key={id} className={scope === id ? 'is-active' : ''} onClick={() => setScope(id)}><Icon size={19} /><span>{short}</span></button>)}
        <button onClick={androidClient ? openFolderSearch : openLibraryOrSettings}>{androidClient ? <Search size={19} /> : <LibraryBig size={19} />}<span>{androidClient ? '搜片库' : '片库'}</span></button>
      </nav>

      <LibrarySheet
        open={sheet === 'library'}
        onClose={() => setSheet(null)}
        stats={stats}
        preferences={preferences}
        onPlayItem={startLibraryItem}
        onPreferences={updatePreferences}
        onRescan={() => { void rescan(); }}
      />
      <PlaybackSettingsSheet open={sheet === 'playback'} onClose={() => setSheet(null)} preferences={preferences} onPreferences={updatePreferences} />
      <DetailsSheet item={current} open={sheet === 'details'} onClose={() => setSheet(null)} onToggleFavorite={(id) => { void toggleFavorite(id); }} onToggleWatched={(id) => { void toggleWatched(id); }} />
      <FolderProfile folder={folderProfile} onClose={() => setFolderProfile(null)} onPlayAll={(name) => startFolderFeed(name)} onPlayItem={(name, item) => startFolderFeed(name, item)} />
      <FolderSearchSheet open={folderSearchOpen} onClose={() => setFolderSearchOpen(false)} onSelect={(name) => { setFolderSearchOpen(false); setFolderProfile(name); }} />
      {toast && <div className="toast" role="status"><span />{toast}</div>}
    </div>
  );
}
