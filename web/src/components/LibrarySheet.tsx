import {
  ChevronDown, ChevronRight, Clock3, Eye, Folder, FolderOpen, Heart, LibraryBig, Play, RefreshCw, Search, Settings2, X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getFolderVideos, getLibraryFolders } from '../api';
import { formatBytes, formatDate, formatDuration, formatLongDuration, resolutionLabel } from '../format';
import { PLAYBACK_RATES, type FitMode, type HlsProfile, type LibraryFolderSummary, type MediaItem, type Preferences, type StatsResponse } from '../types';

interface LibrarySheetProps {
  open: boolean;
  onClose(): void;
  stats: StatsResponse | null;
  preferences: Preferences;
  onPlayItem(item: MediaItem): void;
  onPreferences(patch: Partial<Preferences>): void;
  onRescan(): void;
}

interface ExpandedFolder {
  items: MediaItem[];
  total: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
}

export function LibrarySheet({
  open, onClose, stats, preferences, onPlayItem, onPreferences, onRescan,
}: LibrarySheetProps) {
  const [draft, setDraft] = useState('');
  const [folderQuery, setFolderQuery] = useState('');
  const [folders, setFolders] = useState<LibraryFolderSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [folderFiles, setFolderFiles] = useState<Record<string, ExpandedFolder>>({});
  const sawBackgroundWork = useRef(false);

  useEffect(() => {
    if (!open) return;
    setDraft('');
    setFolderQuery('');
    setExpanded(new Set());
    setFolderFiles({});
  }, [open]);

  useEffect(() => {
    if (!open || draft.trim() === folderQuery) return;
    const timer = window.setTimeout(() => {
      setFolderQuery(draft.trim());
      setExpanded(new Set());
      setFolderFiles({});
    }, 280);
    return () => window.clearTimeout(timer);
  }, [draft, folderQuery, open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setFolders([]);
    void getLibraryFolders({ q: folderQuery, offset: 0, limit: 30 }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setFolders(page.items);
        setTotal(page.total);
        setHasMore(page.hasMore);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '暂时打不开文件夹列表');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [folderQuery, open, reloadKey]);

  useEffect(() => {
    if (!open) {
      sawBackgroundWork.current = false;
      return;
    }
    if (!stats) return;
    const working = stats.scan.running || stats.scan.pendingMetadata > 0;
    if (sawBackgroundWork.current && !working) setReloadKey((value) => value + 1);
    sawBackgroundWork.current = working;
  }, [open, stats?.scan.pendingMetadata, stats?.scan.running]);

  const loadMoreFolders = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const page = await getLibraryFolders({ q: folderQuery, offset: folders.length, limit: 30 });
      setFolders((current) => {
        const known = new Set(current.map((folder) => folder.name));
        return [...current, ...page.items.filter((item) => !known.has(item.name))];
      });
      setTotal(page.total);
      setHasMore(page.hasMore);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载更多文件夹失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const loadFolderFiles = async (name: string, offset = 0) => {
    setFolderFiles((current) => ({
      ...current,
      [name]: { items: current[name]?.items ?? [], total: current[name]?.total ?? 0, hasMore: current[name]?.hasMore ?? false, loading: offset === 0, loadingMore: offset > 0, error: null },
    }));
    try {
      const page = await getFolderVideos(name, offset, 80);
      setFolderFiles((current) => {
        const previous = current[name]?.items ?? [];
        const known = new Set(previous.map((item) => item.id));
        return { ...current, [name]: { items: offset === 0 ? page.items : [...previous, ...page.items.filter((item) => !known.has(item.id))], total: page.total, hasMore: page.hasMore, loading: false, loadingMore: false, error: null } };
      });
    } catch (reason) {
      setFolderFiles((current) => ({ ...current, [name]: { items: current[name]?.items ?? [], total: current[name]?.total ?? 0, hasMore: false, loading: false, loadingMore: false, error: reason instanceof Error ? reason.message : '打不开这个文件夹' } }));
    }
  };

  const toggleFolder = (name: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
    if (!expanded.has(name) && !folderFiles[name]) void loadFolderFiles(name);
  };

  if (!open) return null;
  const library = stats?.library;
  const scan = stats?.scan;
  const working = Boolean(scan?.running || (scan?.pendingMetadata ?? 0) > 0);
  const analyzeText = scan?.running
    ? `正在发现并分析 · 已发现 ${scan.scanned} 个 · 已就绪 ${library?.readyCount ?? 0} 段`
    : scan?.pendingMetadata
      ? `已就绪 ${library?.readyCount ?? 0} 段 · 后台还剩 ${scan.pendingMetadata} 个`
      : '片库已经整理好';

  return (
    <div className="sheet-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="sheet sheet--library" role="dialog" aria-modal="true" aria-label="整理片库">
        <div className="sheet__handle" />
        <header className="sheet__header">
          <div>
            <span className="eyebrow">LIBRARY</span>
            <h2>整理片库</h2>
          </div>
          <button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button>
        </header>

        <div className="sheet__scroll">
          <label className="search-box">
            <Search size={18} />
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="搜索文件夹名称或路径，例如：旅行 / 2026"
              aria-label="搜索文件夹"
            />
            {draft && <button aria-label="清空文件夹搜索" onClick={() => { setDraft(''); setFolderQuery(''); setExpanded(new Set()); setFolderFiles({}); }}><X size={15} /></button>}
          </label>

          <div className="stat-grid">
            <div className="stat-card stat-card--cream"><LibraryBig size={18} /><strong>{library?.totalCount ?? 0}</strong><span>视频文件 · 已就绪 {library?.readyCount ?? 0}</span></div>
            <div className="stat-card"><Clock3 size={18} /><strong>{formatLongDuration(library?.totalDuration ?? 0)}</strong><span>总片长</span></div>
            <div className="stat-card"><Eye size={18} /><strong>{library?.watchedCount ?? 0}</strong><span>已经看过</span></div>
            <div className="stat-card"><Heart size={18} /><strong>{library?.favoriteCount ?? 0}</strong><span>珍藏片段</span></div>
          </div>

          {scan?.lastError && <div className="inline-alert">扫描遇到问题：{scan.lastError}</div>}

          <div className="scan-panel">
            <div className={`scan-orbit ${working ? 'is-working' : ''}`}><RefreshCw size={20} /></div>
            <div className="scan-panel__copy"><strong>{analyzeText}</strong><span>新放入 NAS 的视频也会自动出现</span></div>
            <button className="small-action" disabled={Boolean(scan?.running)} onClick={onRescan}>{scan?.running ? '扫描中' : '重新扫描'}</button>
          </div>

          <div className="library-files-heading">
            <div><FolderOpen size={17} /><h3>文件夹</h3><span>{folderQuery ? `找到 ${total} 个匹配文件夹` : `共 ${total} 个文件夹，每次只加载 30 个`}</span></div>
            <span className="library-fold-hint">默认折叠 · 展开后才加载文件</span>
          </div>

          {error && <div className="inline-alert">{error}</div>}
          {loading && folders.length === 0 && <div className="library-files-state"><RefreshCw className="is-spinning" size={22} /><span>正在整理文件夹…</span></div>}
          {!loading && !error && folders.length === 0 && <div className="library-files-state"><FolderOpen size={25} /><b>{folderQuery ? '没有匹配的文件夹' : '还没有发现视频文件夹'}</b><span>{folderQuery ? '换一个文件夹名称或路径关键词试试。' : '目录内容会分批加入这里，默认保持折叠。'}</span></div>}
          {folders.length > 0 && (
            <div className="library-folder-list">
              {folders.map((folder) => {
                const isOpen = expanded.has(folder.name);
                const parts = folder.name.split('/').filter(Boolean);
                const displayName = parts.pop() || folder.name;
                const parentPath = parts.join('/');
                const children = folderFiles[folder.name];
                return (
                  <section className={`library-folder-group ${isOpen ? 'is-open' : ''}`} key={folder.name}>
                    <button className="library-folder-row" aria-expanded={isOpen} onClick={() => toggleFolder(folder.name)}>
                      <span className="library-folder-row__chevron">{isOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}</span>
                      <span className="library-folder-row__icon">{isOpen ? <FolderOpen size={21} /> : <Folder size={21} />}</span>
                      <span className="library-folder-row__name"><b>{displayName}</b><small>{parentPath || '片库根目录'}</small></span>
                      {folder.pendingCount > 0 && <span className="library-folder-row__pending">{folder.pendingCount} 个处理中</span>}
                      <span className="library-folder-row__count"><b>{folder.readyCount}</b><small>段可播放</small></span>
                    </button>
                    {isOpen && (
                      <div className="library-folder-children">
                        {children?.loading && <div className="folder-children-state"><RefreshCw className="is-spinning" size={16} />正在读取这个文件夹…</div>}
                        {children?.error && <div className="folder-children-state is-error">{children.error}</div>}
                        {!children?.loading && !children?.error && children?.items.length === 0 && <div className="folder-children-state">这个文件夹里的视频仍在后台分析，就绪后会出现在这里。</div>}
                        {children?.items.map((item) => (
                          <button className="folder-video-row" key={item.id} onClick={() => onPlayItem(item)}>
                            <span className="folder-video-row__play"><Play size={13} fill="currentColor" /></span>
                            <span className="folder-video-row__copy"><b>{item.title}</b><small>{item.ext.toUpperCase()} · {resolutionLabel(item.width, item.height)} · {formatDate(item.mtimeMs)}</small></span>
                            {item.favorite && <Heart size={13} fill="currentColor" />}
                            {item.watched && <span className="folder-video-row__tag">看过</span>}
                            <span className="folder-video-row__duration">{formatDuration(item.duration)}</span>
                          </button>
                        ))}
                        {children?.hasMore && <button className="small-action folder-children-more" disabled={children.loadingMore} onClick={() => { void loadFolderFiles(folder.name, children.items.length); }}>{children.loadingMore ? '正在加载…' : `再显示 ${Math.min(80, children.total - children.items.length)} 个文件`}</button>}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
          {hasMore && <button className="soft-button library-files-more" disabled={loadingMore} onClick={() => { void loadMoreFolders(); }}>{loadingMore ? '正在加载下一批文件夹…' : `再加载 30 个文件夹（已显示 ${folders.length} / ${total}）`}</button>}

          <div className="section-heading"><div><Settings2 size={17} /><h3>播放习惯</h3></div></div>
          <div className="preference-list">
            <label className="preference-row">
              <span><b>播完自动下一条</b><small>像短视频一样自然接上，关闭后停留并显示重播</small></span>
              <input type="checkbox" checked={preferences.autoNext} onChange={(event) => onPreferences({ autoNext: event.target.checked })} />
              <i className="switch" />
            </label>
          </div>

          <div className="setting-block">
            <div className="setting-block__title"><b>画面适配</b><span>随时也能在播放页右侧切换</span></div>
            <div className="segmented">
              {([['smart', '智能'], ['contain', '完整'], ['cover', '填满']] as Array<[FitMode, string]>).map(([value, label]) => (
                <button key={value} className={preferences.fit === value ? 'is-active' : ''} onClick={() => onPreferences({ fit: value })}>{label}</button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-block__title"><b>播放速度</b><span>原片直放和重新封装最适合倍速</span></div>
            <div className="segmented segmented--rates">
              {PLAYBACK_RATES.map((rate) => (
                <button key={rate} className={preferences.playbackRate === rate ? 'is-active' : ''} onClick={() => onPreferences({ playbackRate: rate })}>{Number.isInteger(rate) ? rate.toFixed(1) : rate}×</button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-block__title"><b>兼容播放清晰度</b><span>原片能直接播放时始终使用原画</span></div>
            <div className="segmented">
              {([['1080', '高清 1080P'], ['720', '流畅 720P'], ['480', '省心 480P']] as Array<[HlsProfile, string]>).map(([value, label]) => (
                <button key={value} className={preferences.quality === value ? 'is-active' : ''} onClick={() => onPreferences({ quality: value })}>{label}</button>
              ))}
            </div>
          </div>

        </div>
      </section>
    </div>
  );
}

interface PlaybackSettingsSheetProps {
  open: boolean;
  onClose(): void;
  preferences: Preferences;
  onPreferences(patch: Partial<Preferences>): void;
}

export function PlaybackSettingsSheet({ open, onClose, preferences, onPreferences }: PlaybackSettingsSheetProps) {
  if (!open) return null;
  return (
    <div className="sheet-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="sheet playback-sheet" role="dialog" aria-modal="true" aria-label="播放设置">
        <div className="sheet__handle" />
        <header className="sheet__header">
          <div><span className="eyebrow">PLAYBACK</span><h2>播放设置</h2></div>
          <button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button>
        </header>
        <div className="sheet__scroll">
          <div className="playback-sheet__intro">
            <span><Settings2 size={21} /></span>
            <p>这里只放和看视频有关的选项，改完回到画面就生效。</p>
          </div>

          <div className="preference-list">
            <label className="preference-row">
              <span><b>播完自动下一条</b><small>关闭后停留在当前画面，并显示“再看一遍”</small></span>
              <input type="checkbox" checked={preferences.autoNext} onChange={(event) => onPreferences({ autoNext: event.target.checked })} />
              <i className="switch" />
            </label>
          </div>

          <div className="setting-block">
            <div className="setting-block__title"><b>画面适配</b><span>竖屏填满，横屏保留完整画面</span></div>
            <div className="segmented">
              {([['smart', '智能'], ['contain', '完整'], ['cover', '填满']] as Array<[FitMode, string]>).map(([value, label]) => (
                <button key={value} className={preferences.fit === value ? 'is-active' : ''} onClick={() => onPreferences({ fit: value })}>{label}</button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-block__title"><b>播放速度</b><span>看评论、听对话或快速回顾时随时调整</span></div>
            <div className="segmented segmented--rates">
              {PLAYBACK_RATES.map((rate) => (
                <button key={rate} className={preferences.playbackRate === rate ? 'is-active' : ''} onClick={() => onPreferences({ playbackRate: rate })}>{Number.isInteger(rate) ? rate.toFixed(1) : rate}×</button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-block__title"><b>兼容播放清晰度</b><span>原片能直接播放时始终使用原画</span></div>
            <div className="segmented">
              {([['1080', '高清 1080P'], ['720', '流畅 720P'], ['480', '省心 480P']] as Array<[HlsProfile, string]>).map(([value, label]) => (
                <button key={value} className={preferences.quality === value ? 'is-active' : ''} onClick={() => onPreferences({ quality: value })}>{label}</button>
              ))}
            </div>
          </div>

          <div className="playback-sheet__note">
            <span>播放位置、收藏和看过状态会自动保存在你的 NAS 上。</span>
          </div>
          <button className="primary-button primary-button--wide" onClick={onClose}>回到画面</button>
        </div>
      </section>
    </div>
  );
}

interface DetailsSheetProps {
  item: MediaItem | null;
  open: boolean;
  onClose(): void;
  onToggleFavorite(id: number): void;
  onToggleWatched(id: number): void;
}

export function DetailsSheet({ item, open, onClose, onToggleFavorite, onToggleWatched }: DetailsSheetProps) {
  if (!open || !item) return null;
  const rows = [
    ['所在位置', item.folder],
    ['视频规格', [resolutionLabel(item.width, item.height), item.fps ? `${item.fps} fps` : '', item.videoCodec?.toUpperCase()].filter(Boolean).join(' · ')],
    ['声音编码', item.audioCodec ? item.audioCodec.toUpperCase() : '无音轨'],
    ['文件大小', formatBytes(item.size)],
    ['拍摄 / 修改时间', new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'short' }).format(item.mtimeMs)],
    ['已经播放', `${Math.round(item.progress * 100)}% · ${item.playCount} 次打开`],
  ];
  return (
    <div className="sheet-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="sheet sheet--details" role="dialog" aria-modal="true" aria-label="视频详情">
        <div className="sheet__handle" />
        <header className="sheet__header">
          <div><span className="eyebrow">THIS MOMENT</span><h2>{item.title}</h2></div>
          <button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button>
        </header>
        <div className="sheet__scroll">
          <div className="details-file"><span>{item.ext.toUpperCase()}</span><p>{item.filename}</p></div>
          <dl className="details-list">
            {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <div className="details-actions">
            <button className={`soft-button ${item.favorite ? 'is-active' : ''}`} onClick={() => onToggleFavorite(item.id)}><Heart size={17} fill={item.favorite ? 'currentColor' : 'none'} />{item.favorite ? '已收藏' : '收藏这一刻'}</button>
            <button className="soft-button" onClick={() => onToggleWatched(item.id)}><Eye size={17} />{item.watched ? '标为未看' : '标为看过'}</button>
          </div>
          <p className="details-footnote">这些信息只保存在你的 NAS 上，不会上传到任何地方。</p>
        </div>
      </section>
    </div>
  );
}
