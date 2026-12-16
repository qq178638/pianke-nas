import type { FeedPage, FeedScope, FolderInfo, FolderVideosPage, HlsProfile, LibraryFoldersPage, LibrarySort, LibraryVideosPage, MediaItem, StatsResponse } from './types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code = 'UNKNOWN') {
    super(message);
  }
}

const runtimeServer = typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('server') || '');
export const API_BASE = runtimeServer.replace(/\/+$/, '');

export function resolveServerUrl(value: string | null | undefined): string {
  if (!value) return '';
  if (/^(https?:|blob:|data:)/i.test(value) || !value.startsWith('/')) return value;
  return `${API_BASE}${value}`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url.startsWith('/') ? `${API_BASE}${url}` : url, {
      ...init,
      headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
    });
  } catch {
    throw new ApiError('连接不到片刻，请确认 NAS 在同一局域网且容器正在运行', 0, 'NETWORK');
  }
  if (response.status === 204) return undefined as T;
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Keep the HTTP status as the useful error information.
  }
  if (!response.ok) {
    const body = payload as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(body?.error?.message || `请求失败（${response.status}）`, response.status, body?.error?.code);
  }
  return payload as T;
}

export interface FeedRequest {
  scope: FeedScope;
  q: string;
  folder: string;
  page?: number;
  session?: string;
  seed?: number;
  limit?: number;
}

export function getFeed(params: FeedRequest, signal?: AbortSignal): Promise<FeedPage> {
  const search = new URLSearchParams({ scope: params.scope, limit: String(params.limit ?? 8) });
  if (params.q) search.set('q', params.q);
  if (params.folder) search.set('folder', params.folder);
  if (params.session) {
    search.set('session', params.session);
    search.set('page', String(params.page ?? 1));
  } else if (params.seed) {
    search.set('seed', String(params.seed));
  }
  return request<FeedPage>(`/api/feed?${search}`, { signal });
}

export async function getStats(): Promise<StatsResponse> {
  return request<StatsResponse>('/api/stats');
}

export async function getFolders(): Promise<FolderInfo[]> {
  return (await request<{ folders: FolderInfo[] }>('/api/folders')).folders;
}

export function getLibraryVideos(options: { q: string; offset: number; limit: number; sort: LibrarySort }, signal?: AbortSignal): Promise<LibraryVideosPage> {
  const search = new URLSearchParams({ offset: String(options.offset), limit: String(options.limit), sort: options.sort });
  if (options.q) search.set('q', options.q);
  return request<LibraryVideosPage>(`/api/library/videos?${search}`, { signal });
}

export function getLibraryFolders(options: { q: string; offset: number; limit: number }, signal?: AbortSignal): Promise<LibraryFoldersPage> {
  const search = new URLSearchParams({ offset: String(options.offset), limit: String(options.limit) });
  if (options.q) search.set('q', options.q);
  return request<LibraryFoldersPage>(`/api/library/folders?${search}`, { signal });
}

export async function searchFolders(q: string, limit = 20, offset = 0, signal?: AbortSignal): Promise<LibraryFoldersPage> {
  try {
    return await getLibraryFolders({ q, offset, limit }, signal);
  } catch (reason) {
    if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
    // 1.0.1–1.0.3 NAS images only expose the unpaginated folder list.
    const all = await getFolders();
    const needle = q.trim().toLocaleLowerCase();
    const matched = all
      .filter((folder) => !needle || folder.name.toLocaleLowerCase().includes(needle))
      .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
    const items = matched.slice(offset, offset + limit).map((folder) => ({
      name: folder.name, count: folder.count, readyCount: folder.count, pendingCount: 0, totalDuration: 0, latestMtimeMs: 0,
    }));
    return { total: matched.length, offset, limit, hasMore: offset + items.length < matched.length, items };
  }
}

export async function getFolderVideos(folder: string, offset = 0, limit = 48, signal?: AbortSignal, session?: string): Promise<FolderVideosPage> {
  const search = new URLSearchParams({ folder, offset: String(offset), limit: String(limit) });
  if (!session) {
    try {
      return await request<FolderVideosPage>(`/api/folders/videos?${search}`, { signal });
    } catch (reason) {
      // Older NAS images do not have the summary endpoint; their regular feed API is enough to browse a folder.
      if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
    }
  }
  const pageSize = 20;
  let seed = 0x811c9dc5;
  for (const character of folder) seed = Math.imul(seed ^ character.codePointAt(0)!, 0x01000193) >>> 0;
  const feed = session
    ? await getFeed({ scope: 'recent', q: '', folder, session, page: Math.floor(offset / pageSize) + 1, limit: pageSize }, signal)
    : await getFeed({ scope: 'recent', q: '', folder, seed: seed || 1, limit: pageSize }, signal);
  return {
    folder,
    total: feed.total,
    totalDuration: feed.items.reduce((sum, item) => sum + (item.duration ?? 0), 0),
    watchedCount: feed.items.filter((item) => item.watched).length,
    pendingCount: feed.pending ?? 0,
    offset,
    limit: pageSize,
    hasMore: feed.hasMore,
    items: feed.items,
    session: feed.session,
    partialSummary: true,
  };
}

export async function startScan(): Promise<void> {
  await request('/api/scan', { method: 'POST' });
}

export async function setFavorite(id: number, favorite: boolean): Promise<MediaItem> {
  return (await request<{ item: MediaItem }>(`/api/media/${id}`, { method: 'PATCH', body: JSON.stringify({ favorite }) })).item;
}

export async function setWatched(id: number, watched: boolean): Promise<MediaItem> {
  return (await request<{ item: MediaItem }>(`/api/media/${id}`, { method: 'PATCH', body: JSON.stringify({ watched }) })).item;
}

export async function registerView(id: number): Promise<MediaItem> {
  return (await request<{ item: MediaItem }>(`/api/media/${id}/view`, { method: 'POST' })).item;
}

export async function saveProgress(id: number, position: number, keepalive = false): Promise<MediaItem> {
  return (await request<{ item: MediaItem }>(`/api/media/${id}/progress`, {
    method: 'PATCH', body: JSON.stringify({ position: Math.max(0, position) }), keepalive,
  })).item;
}

export interface HlsLease {
  jobId: string;
  playlistUrl: string;
  offset: number;
  profile: HlsProfile;
  status: string;
}

export async function acquireHls(id: number, profile: HlsProfile, start: number, signal?: AbortSignal): Promise<HlsLease> {
  return request<HlsLease>(`/api/media/${id}/hls`, {
    method: 'POST', body: JSON.stringify({ profile, start: Math.max(0, Math.floor(start)) }), signal,
  });
}

export async function releaseHls(jobId: string): Promise<void> {
  await request<void>(`/api/hls/${jobId}`, { method: 'DELETE', keepalive: true }).catch(() => undefined);
}
