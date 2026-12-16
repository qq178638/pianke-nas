import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getFeed } from '../api';
import type { FeedScope, MediaItem } from '../types';

interface FeedOptions {
  scope: FeedScope;
  query: string;
  folder: string;
  refreshKey: number;
}

export function useFeed(options: FeedOptions) {
  const { scope, query, folder, refreshKey } = options;
  const [items, setItems] = useState<MediaItem[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const sessionRef = useRef('');
  const pageRef = useRef(1);
  const generationRef = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const generation = ++generationRef.current;
    setStatus('loading');
    setError(null);
    setItems([]);
    setHasMore(false);
    setTotal(0);
    setPending(0);
    sessionRef.current = '';
    pageRef.current = 1;
    loadingMoreRef.current = false;
    const seed = Math.floor(Math.random() * 0x7fffffff) + 1;
    void getFeed({ scope, q: query, folder, seed, limit: 8 }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted || generation !== generationRef.current) return;
        sessionRef.current = page.session;
        pageRef.current = page.items.length >= page.limit ? page.page : 0;
        setItems(page.items);
        setHasMore(page.hasMore);
        setTotal(page.total);
        setPending(page.pending ?? 0);
        setStatus('ready');
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : '加载片库失败');
        setStatus('error');
      });
    return () => controller.abort();
  }, [scope, query, folder, refreshKey]);

  const loadMore = useCallback(async (forceWhenPending = false): Promise<void> => {
    if (loadingMoreRef.current || (!hasMore && !(forceWhenPending && pending > 0)) || !sessionRef.current) return;
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await getFeed({ scope, q: query, folder, session: sessionRef.current, page: pageRef.current + 1, limit: 8 });
      if (generation !== generationRef.current) return;
      // A partial page means more ready videos may still arrive at the same cursor.
      if (page.items.length >= page.limit) pageRef.current = page.page;
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setHasMore(page.hasMore);
      setPending(page.pending ?? 0);
    } catch (reason) {
      if (generation !== generationRef.current) return;
      if (reason instanceof ApiError && reason.status === 410) {
        // The session lived only in server memory. Starting again is the least surprising recovery.
        sessionRef.current = '';
        setHasMore(false);
      }
      setError(reason instanceof Error ? reason.message : '加载更多失败');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [scope, query, folder, hasMore, pending]);

  const updateItem = useCallback((id: number, patch: Partial<MediaItem>) => {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }, []);

  const prependItem = useCallback((item: MediaItem) => {
    setItems((current) => [item, ...current.filter((entry) => entry.id !== item.id)]);
  }, []);

  return { items, status, error, hasMore, total, pending, loadingMore, loadMore, updateItem, prependItem };
}
