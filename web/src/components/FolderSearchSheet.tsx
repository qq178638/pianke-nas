import { ArrowLeft, ChevronRight, FolderOpen, RefreshCw, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { searchFolders } from '../api';
import { formatLongDuration } from '../format';
import type { LibraryFolderSummary } from '../types';

interface FolderSearchSheetProps {
  open: boolean;
  onClose(): void;
  onSelect(name: string): void;
}

function splitFolder(pathName: string) {
  const parts = pathName.split('/').filter(Boolean);
  const name = parts.pop() || pathName;
  return { name, parent: parts.join(' / ') || '片库根目录' };
}

function hueFor(value: string): number {
  let hue = 0;
  for (const character of value) hue = (hue * 37 + character.codePointAt(0)!) % 360;
  return hue;
}

export function FolderSearchSheet({ open, onClose, onSelect }: FolderSearchSheetProps) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [folders, setFolders] = useState<LibraryFolderSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft('');
    setQuery('');
    setFolders([]);
    setError(null);
    const focus = window.setTimeout(() => inputRef.current?.focus(), 220);
    return () => window.clearTimeout(focus);
  }, [open]);

  useEffect(() => {
    if (!open || draft.trim() === query) return;
    const timer = window.setTimeout(() => setQuery(draft.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [draft, open, query]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void searchFolders(query, 20, 0, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setFolders(page.items);
        setTotal(page.total);
        setHasMore(page.hasMore);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '暂时无法搜索文件夹');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, query, reloadKey]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const page = await searchFolders(query, 20, folders.length);
      setFolders((current) => {
        const known = new Set(current.map((folder) => folder.name));
        return [...current, ...page.items.filter((folder) => !known.has(folder.name))];
      });
      setTotal(page.total);
      setHasMore(page.hasMore);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载更多文件夹失败');
    } finally {
      setLoadingMore(false);
    }
  };

  if (!open) return null;
  return (
    <div className="folder-search-layer" role="presentation">
      <section className="folder-search" role="dialog" aria-modal="true" aria-label="搜索文件夹">
        <header className="folder-search__header">
          <button className="folder-search__back" aria-label="返回播放" onClick={onClose}><ArrowLeft size={21} /></button>
          <label className="folder-search__input">
            <Search size={18} />
            <input
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="搜索文件夹 / 用户"
              aria-label="搜索文件夹"
              enterKeyHint="search"
            />
            {draft && <button aria-label="清空搜索" onClick={() => { setDraft(''); setQuery(''); }}><X size={15} /></button>}
          </label>
        </header>

        <div className="folder-search__intro">
          <span className="eyebrow">{query ? 'SEARCH RESULTS' : 'FOLDERS IN YOUR LIBRARY'}</span>
          <h2>{query ? `“${query}” 的搜索结果` : '找到想看的文件夹'}</h2>
          <p>{query ? `找到 ${total} 个匹配的文件夹，点击即可进入它的主页` : '像选择一位发布者一样，点进文件夹查看全部作品'}</p>
        </div>

        <div className="folder-search__scroll">
          {error && <div className="folder-search__state"><span>{error}</span><button className="soft-button" onClick={() => setReloadKey((value) => value + 1)}><RefreshCw size={14} />重新加载</button></div>}
          {loading && folders.length === 0 && <div className="folder-search__state"><RefreshCw className="is-spinning" size={22} /><span>正在寻找文件夹…</span></div>}
          {!loading && !error && folders.length === 0 && (
            <div className="folder-search__state"><span className="folder-search__empty-icon"><FolderOpen size={27} /></span><b>{query ? '没有找到这个文件夹' : '片库还没有文件夹'}</b><span>{query ? '试试更短的名称，或者只输入文件夹路径中的一部分。' : '视频完成目录扫描后，会在这里按文件夹出现。'}</span></div>
          )}
          {folders.length > 0 && (
            <div className="folder-user-list">
              {folders.map((folder) => {
                const { name, parent } = splitFolder(folder.name);
                const hue = hueFor(folder.name);
                return (
                  <button key={folder.name} className="folder-user-row" onClick={() => onSelect(folder.name)}>
                    <span className="folder-user-row__avatar" style={{ '--user-hue': `${hue}deg` } as CSSProperties}><b>{Array.from(name)[0]?.toUpperCase()}</b><i /></span>
                    <span className="folder-user-row__copy">
                      <span className="folder-user-row__name"><b>{name}</b>{folder.pendingCount > 0 && <em>{folder.pendingCount} 个处理中</em>}</span>
                      <small>{parent}</small>
                      <span className="folder-user-row__stats"><strong>{folder.readyCount}</strong> 段作品{folder.totalDuration > 0 ? ` · ${formatLongDuration(folder.totalDuration)}` : ''}{folder.readyCount === 0 && folder.pendingCount > 0 ? ' · 正在后台分析' : ''}</span>
                    </span>
                    <span className="folder-user-row__go"><ChevronRight size={18} /></span>
                  </button>
                );
              })}
            </div>
          )}
          {hasMore && <button className="soft-button folder-search__more" disabled={loadingMore} onClick={() => { void loadMore(); }}>{loadingMore ? '正在加载…' : `显示更多文件夹（${folders.length} / ${total}）`}</button>}
        </div>
      </section>
    </div>
  );
}

