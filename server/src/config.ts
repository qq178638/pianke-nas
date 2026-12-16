import path from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  mediaDirs: string[];
  dataDir: string;
  cacheDir: string;
  webDir: string;
  scanIntervalMinutes: number;
  cacheMaxGb: number;
  hlsConcurrency: number;
  hlsPreset: string;
  hlsCrf: number;
  ffmpegPath: string;
  ffprobePath: string;
  metadataConcurrency: number;
}

function numberFromEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const serverRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const projectRoot = path.resolve(serverRoot, '..');
  const rawMedia = env.MEDIA_DIRS || env.MEDIA_DIR || '/media';
  const mediaDirs = rawMedia
    .split(env.MEDIA_DIRS ? path.delimiter : /[;,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => path.resolve(entry));

  return {
    host: env.HOST || '0.0.0.0',
    port: numberFromEnv(env.PORT, 8686, 1, 65535),
    mediaDirs: [...new Set(mediaDirs)],
    dataDir: path.resolve(env.DATA_DIR || '/data'),
    cacheDir: path.resolve(env.CACHE_DIR || '/cache'),
    webDir: path.resolve(env.WEB_DIR || path.join(projectRoot, 'web', 'dist')),
    scanIntervalMinutes: numberFromEnv(env.SCAN_INTERVAL_MINUTES, 60, 0, 10080),
    cacheMaxGb: numberFromEnv(env.CACHE_MAX_GB, 20, 1, 10000),
    hlsConcurrency: numberFromEnv(env.HLS_CONCURRENCY, 1, 1, 8),
    hlsPreset: env.HLS_PRESET || 'veryfast',
    hlsCrf: numberFromEnv(env.HLS_CRF, 22, 16, 35),
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    ffprobePath: env.FFPROBE_PATH || 'ffprobe',
    metadataConcurrency: numberFromEnv(env.METADATA_CONCURRENCY, 2, 1, 4),
  };
}
