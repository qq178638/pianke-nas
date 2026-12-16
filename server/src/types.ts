export const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.wmv', '.flv', '.mts', '.m2ts',
  '.ts', '.3gp', '.mpg', '.mpeg', '.ogv', '.vob', '.rmvb',
]);

export type FeedScope = 'discover' | 'unwatched' | 'favorites' | 'continue' | 'recent';
export type MetadataStatus = 'pending' | 'processing' | 'ready' | 'error';
export type ThumbnailStatus = 'pending' | 'ready' | 'error';

export interface MediaRow {
  id: number;
  path: string;
  root: string;
  relPath: string;
  filename: string;
  title: string;
  folder: string;
  ext: string;
  size: number;
  mtimeMs: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  rotation: number;
  videoCodec: string | null;
  audioCodec: string | null;
  container: string | null;
  bitrate: number | null;
  fps: number | null;
  isPortrait: boolean;
  fingerprint: string;
  metadataStatus: MetadataStatus;
  thumbnailStatus: ThumbnailStatus;
  thumbnailVersion: number;
  metadataError: string | null;
  metadataAttempts: number;
  metadataRetryAt: number | null;
  missing: boolean;
  favorite: boolean;
  watched: boolean;
  watchSeconds: number;
  playCount: number;
  lastViewedAt: number | null;
  discoveredAt: number;
  updatedAt: number;
}

export interface MediaDto {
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
  metadataStatus: MetadataStatus;
  thumbnailStatus: ThumbnailStatus;
  thumbnailUrl: string | null;
  favorite: boolean;
  watched: boolean;
  watchSeconds: number;
  progress: number;
  playCount: number;
  lastViewedAt: number | null;
  discoveredAt: number;
}

export function toMediaDto(row: MediaRow): MediaDto {
  const duration = row.duration ?? null;
  const progress = duration && duration > 0 ? Math.min(1, Math.max(0, row.watchSeconds / duration)) : 0;
  const version = row.thumbnailStatus === 'ready' ? `?v=${row.thumbnailVersion}` : '';
  return {
    id: row.id,
    title: row.title,
    filename: row.filename,
    folder: row.folder,
    ext: row.ext,
    size: row.size,
    mtimeMs: row.mtimeMs,
    duration,
    width: row.width,
    height: row.height,
    isPortrait: row.isPortrait,
    videoCodec: row.videoCodec,
    audioCodec: row.audioCodec,
    container: row.container,
    bitrate: row.bitrate,
    fps: row.fps,
    metadataStatus: row.metadataStatus,
    thumbnailStatus: row.thumbnailStatus,
    thumbnailUrl: row.thumbnailStatus === 'ready' ? `/api/media/${row.id}/thumbnail${version}` : null,
    favorite: row.favorite,
    watched: row.watched,
    watchSeconds: row.watchSeconds,
    progress,
    playCount: row.playCount,
    lastViewedAt: row.lastViewedAt,
    discoveredAt: row.discoveredAt,
  };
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
