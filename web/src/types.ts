export type FeedScope = 'discover' | 'unwatched' | 'favorites' | 'continue' | 'recent';
export type HlsProfile = '1080' | '720' | '480';
export type FitMode = 'smart' | 'contain' | 'cover';
export type PlaybackRate = 0.75 | 1 | 1.25 | 1.5 | 2;
export const PLAYBACK_RATES: PlaybackRate[] = [0.75, 1, 1.25, 1.5, 2];

export interface MediaItem {
  id: number;
  title: string;
  filename: string;
  folder: string;
  ext: string;
  size: number;
  mtimeMs: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  isPortrait: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
  bitrate: number | null;
  fps: number | null;
  metadataStatus: 'pending' | 'processing' | 'ready' | 'error';
  thumbnailStatus: 'pending' | 'ready' | 'error';
  thumbnailUrl: string | null;
  favorite: boolean;
  watched: boolean;
  watchSeconds: number;
  progress: number;
  playCount: number;
  lastViewedAt: number | null;
  discoveredAt: number;
}

export interface FeedPage {
  session: string;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  items: MediaItem[];
  pending: number;
}

export interface ScanState {
  running: boolean;
  phase: 'idle' | 'walking' | 'analyzing';
  scanned: number;
  total: number | null;
  added: number;
  updated: number;
  missing: number;
  pendingMetadata: number;
  startedAt: number | null;
  finishedAt: number | null;
  lastError: string | null;
}

export interface LibraryStats {
  totalCount: number;
  readyCount: number;
  totalDuration: number;
  watchedCount: number;
  favoriteCount: number;
  missingCount: number;
  inProgressCount: number;
}

export interface StatsResponse {
  library: LibraryStats;
  scan: ScanState;
  roots: string[];
}

export interface FolderInfo {
  name: string;
  count: number;
}

export interface Preferences {
  autoNext: boolean;
  quality: HlsProfile;
  fit: FitMode;
  playbackRate: PlaybackRate;
}

export interface FolderVideosPage {
  folder: string;
  total: number;
  totalDuration: number;
  watchedCount: number;
  pendingCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  items: MediaItem[];
  session?: string;
  partialSummary?: boolean;
}

export type LibrarySort = 'recent' | 'oldest' | 'name';

export interface LibraryVideosPage {
  total: number;
  offset: number;
  limit: number;
  sort: LibrarySort;
  hasMore: boolean;
  items: MediaItem[];
}

export interface LibraryFolderSummary {
  name: string;
  count: number;
  readyCount: number;
  pendingCount: number;
  totalDuration: number;
  latestMtimeMs: number;
}

export interface LibraryFoldersPage {
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  items: LibraryFolderSummary[];
}
