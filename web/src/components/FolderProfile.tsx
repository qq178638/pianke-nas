import { Check, ChevronRight, FolderOpen, Play, X } from 'lucide-react';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { getFolderVideos, resolveServerUrl } from '../api';
import { formatDate, formatDuration, formatLongDuration, resolutionLabel } from '../format';
import type { FolderVideosPage, MediaItem } from '../types';

interface FolderProfileProps {
  folder: string | null;
  onClose(): void;
  onPlayAll(folder: string): void;
  onPlayItem(folder: string, item: MediaItem): void;
}

function folderName(folder: string): string {
  return folder.split('/').filter(Boolean).pop() || folder;
}

function folderHue(folder: string): number {
  let hash = 0;
  for (const character of folder) hash = (hash * 31 + character.codePointAt(0)!) % 360;
  return hash;
}

export function FolderProfile({ folder, onClose, onPlayAll, onPlayItem }: FolderProfileProps) {
  const [page, setPage] = useState<FolderVideosPage | null>(null);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!folder) return;
    const controller = new AbortController();
    setPage(null);
    setItems([]);
    setError(null);
    setLoading(true);
    void getFolderVideos(folder, 0, 48, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setPage(result);
        setItems(result.items);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '暂时打不开这个文件夹');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [folder]);

  const loadMore = useCallback(async () => {
    if (!folder || !page?.hasMore || loading) return;
    setLoading(true);
    try {
      const next = await getFolderVideos(folder, items.length, 48, undefined, page.session);
      setPage(next);
      setItems((current) => {
        const known = new Set(current.map((item) => item.id));
        return [...current, ...next.items.filter((item) => !known.has(item.id))];
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载更多失败');
    } finally {
      setLoading(false);
    }
  }, [folder, items.length, loading, page?.hasMore, page?.session]);

  if (!folder) return null;
  const name = folderName(folder);
  const hue = folderHue(folder);
  const progress = page?.total ? Math.round((page.watchedCount / page.total) * 100) : 0;

  return (
    <div className="folder-profile-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="folder-profile" role="dialog" aria-modal="true" aria-label={`${name}的文件夹主页`}>
        <header className="folder-profile__hero" style={{ '--folder-hue': hue } as CSSProperties}>
          <div className="folder-profile__cover" />
          <div className="folder-profile__bar">
            <span><FolderOpen size={15} />文件夹主页</span>
            <button className="icon-button" aria-label="关闭文件夹" onClick={onClose}><X size={20} /></button>
          </div>
          <div className="folder-profile__identity">
            <div className="folder-profile__avatar"><span>{Array.from(name)[0]?.toUpperCase()}</span><i /></div>
            <div className="folder-profile__name">
              <span className="eyebrow">MY LITTLE COLLECTION</span>
              <h2>{name}</h2>
              <p><FolderOpen size={13} />{folder}</p>
            </div>
          </div>
          <div className="folder-profile__summary">
            <div><strong>{page?.total ?? '—'}</strong><span>段作品</span></div>
            <div><strong>{formatLongDuration(page?.totalDuration ?? 0)}</strong><span>{page?.partialSummary ? '已载入片长' : '总片长'}</span></div>
            <div><strong>{progress}%</strong><span>{page?.partialSummary ? '已载入看过' : '已经看过'}</span></div>
            <button className="primary-button" disabled={!page?.total} onClick={() => onPlayAll(folder)}><Play size={16} fill="currentColor" />播放这个文件夹</button>
          </div>
          {Boolean(page?.pendingCount) && <div className="folder-profile__pending"><i />还有 {page?.pendingCount} 段正在后台分析，完成后会出现在这里</div>}
        </header>

        <div className="folder-profile__body">
          <div className="folder-profile__heading"><div><b>全部作品</b><span>点开任意一段，就从它开始按这个文件夹连续播放</span></div><small>{items.length} / {page?.total ?? 0}</small></div>
          {error && items.length === 0 && <div className="folder-profile__state"><FolderOpen size={28} /><b>没能打开这个文件夹</b><span>{error}</span><button className="soft-button" onClick={onClose}>返回播放</button></div>}
          {!error && !loading && items.length === 0 && <div className="folder-profile__state"><span className="cinema-spinner" /><b>这个文件夹的第一段作品还在路上</b><span>后台分析完成后，它会自动加入播放流。</span></div>}
          {items.length > 0 && (
            <div className="folder-grid">
              {items.map((item, index) => (
                <button className="folder-work" key={item.id} onClick={() => onPlayItem(folder, item)} aria-label={`播放 ${item.title}`}>
                  <div className={`folder-work__poster ${item.isPortrait ? 'is-portrait' : 'is-landscape'}`}>
                    {item.thumbnailUrl ? <img src={resolveServerUrl(item.thumbnailUrl)} alt="" loading="lazy" /> : <span className="folder-work__fallback" />}
                    <div className="folder-work__shade" />
                    <span className="folder-work__index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="folder-work__duration"><Play size={10} fill="currentColor" />{formatDuration(item.duration)}</span>
                    <span className="folder-work__hover"><Play size={22} fill="currentColor" /></span>
                    {item.watched && <span className="folder-work__watched"><Check size={11} />看过</span>}
                    {item.progress > 0 && !item.watched && <span className="folder-work__progress"><i style={{ width: `${Math.round(item.progress * 100)}%` }} /></span>}
                  </div>
                  <h3>{item.title}</h3>
                  <p>{resolutionLabel(item.width, item.height)} · {formatDate(item.mtimeMs)}</p>
                </button>
              ))}
            </div>
          )}
          {page?.hasMore && <button className="folder-profile__more soft-button" disabled={loading} onClick={() => { void loadMore(); }}>{loading ? '正在翻下一页…' : '加载更多作品'}<ChevronRight size={15} /></button>}
        </div>
      </section>
    </div>
  );
}
