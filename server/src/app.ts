import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { AppConfig } from './config.js';
import { MediaDatabase, type FeedFilters } from './db.js';
import { FeedService, parseFeedScope } from './feed.js';
import { HlsManager, HLS_PROFILES, type HlsProfile } from './hls.js';
import { LibraryScanner } from './scanner.js';
import { toMediaDto, type MediaRow } from './types.js';
import { clamp } from './utils.js';

const MIME_TYPES: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mts: 'video/mp2t', m2ts: 'video/mp2t',
  ts: 'video/mp2t', '3gp': 'video/3gpp', mpg: 'video/mpeg', mpeg: 'video/mpeg', ogv: 'video/ogg', vob: 'video/dvd', rmvb: 'application/vnd.rn-realmedia-vbr',
};

export interface ApplicationServices {
  db: MediaDatabase;
  scanner: LibraryScanner;
  feed: FeedService;
  hls: HlsManager;
  app: express.Express;
}

function positiveId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function fail(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

function parseHlsProfile(value: unknown): HlsProfile | null {
  return value === '1080' || value === '720' || value === '480' ? value : null;
}

function rowOr404(db: MediaDatabase, req: Request, res: Response): MediaRow | null {
  const id = positiveId(String(req.params.id));
  if (!id) {
    fail(res, 400, 'INVALID_ID', '视频编号不正确');
    return null;
  }
  const row = db.getById(id);
  if (!row || row.missing) {
    fail(res, 404, 'NOT_FOUND', '这个视频已经不在片库中');
    return null;
  }
  return row;
}

export function createApplication(config: AppConfig): ApplicationServices {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.cacheDir, { recursive: true });
  const db = new MediaDatabase(config.dataDir);
  const scanner = new LibraryScanner(db, config);
  const feed = new FeedService(db);
  const hls = new HlsManager(config);
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.use('/api', express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'pianke', time: Date.now() });
  });

  app.get('/api/stats', (_req, res) => {
    res.json({
      library: db.stats(),
      scan: scanner.getState(),
      roots: config.mediaDirs.map((directory) => path.basename(directory) || 'media'),
    });
  });

  app.get('/api/folders', (_req, res) => {
    res.json({ folders: db.folders() });
  });

  app.get('/api/library/folders', (req, res) => {
    const limit = clamp(Math.trunc(Number(req.query.limit) || 30), 1, 60);
    const offset = clamp(Math.trunc(Number(req.query.offset) || 0), 0, 10_000_000);
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const total = db.libraryFolderCount(query);
    const items = db.libraryFolders(query, limit, offset);
    res.json({ total, offset, limit, hasMore: offset + items.length < total, items });
  });

  app.get('/api/library/videos', (req, res) => {
    const limit = clamp(Math.trunc(Number(req.query.limit) || 40), 1, 60);
    const offset = clamp(Math.trunc(Number(req.query.offset) || 0), 0, 10_000_000);
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const sortValue = req.query.sort;
    const sort = sortValue === 'name' || sortValue === 'oldest' ? sortValue : 'recent';
    const total = db.libraryVideoCount(query);
    const rows = db.libraryVideos(query, limit, offset, sort);
    res.json({
      total,
      offset,
      limit,
      sort,
      hasMore: offset + rows.length < total,
      items: rows.map(toMediaDto),
    });
  });

  app.get('/api/folders/videos', (req, res) => {
    const folder = typeof req.query.folder === 'string' ? req.query.folder.slice(0, 500) : '';
    if (!folder) {
      fail(res, 400, 'INVALID_FOLDER', '没有指定文件夹');
      return;
    }
    const limit = clamp(Math.trunc(Number(req.query.limit) || 48), 1, 100);
    const offset = clamp(Math.trunc(Number(req.query.offset) || 0), 0, 10_000_000);
    const summary = db.folderSummary(folder);
    const rows = db.folderVideos(folder, limit, offset);
    res.json({
      folder,
      ...summary,
      offset,
      limit,
      hasMore: offset + rows.length < summary.total,
      items: rows.map(toMediaDto),
    });
  });

  app.post('/api/scan', (_req, res) => {
    void scanner.scan().catch(() => undefined);
    res.status(202).json({ scan: scanner.getState() });
  });

  app.get('/api/feed', (req, res) => {
    const limit = clamp(Math.trunc(Number(req.query.limit) || 8), 1, 20);
    const session = typeof req.query.session === 'string' ? req.query.session : '';
    const page = clamp(Math.trunc(Number(req.query.page) || 1), 1, 1_000_000);
    if (session) {
      const next = feed.next(session, page, limit);
      if (!next) {
        fail(res, 410, 'FEED_EXPIRED', '这一轮已经过期，请重新开始');
        return;
      }
      res.json(next);
      return;
    }
    const filters: FeedFilters = {
      scope: parseFeedScope(req.query.scope),
      query: typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '',
      folder: typeof req.query.folder === 'string' ? req.query.folder.slice(0, 500) : '',
    };
    const rawSeed = Number(req.query.seed);
    const seed = Number.isFinite(rawSeed) && rawSeed > 0 ? rawSeed : undefined;
    res.json(feed.create(filters, limit, seed));
  });

  app.get('/api/media/:id', (req, res) => {
    const row = rowOr404(db, req, res);
    if (row) res.json({ item: toMediaDto(row) });
  });

  app.patch('/api/media/:id', (req, res) => {
    const row = rowOr404(db, req, res);
    if (!row) return;
    const { favorite, watched } = req.body as { favorite?: unknown; watched?: unknown };
    let updated = row;
    if (typeof favorite === 'boolean') updated = db.updateFavorite(row.id, favorite) ?? updated;
    if (typeof watched === 'boolean') updated = db.updateWatched(row.id, watched) ?? updated;
    res.json({ item: toMediaDto(updated) });
  });

  app.post('/api/media/:id/view', (req, res) => {
    const row = rowOr404(db, req, res);
    if (!row) return;
    res.json({ item: toMediaDto(db.markViewed(row.id) ?? row) });
  });

  app.patch('/api/media/:id/progress', (req, res) => {
    const row = rowOr404(db, req, res);
    if (!row) return;
    const position = (req.body as { position?: unknown }).position;
    if (typeof position !== 'number' || !Number.isFinite(position) || position < 0) {
      fail(res, 400, 'INVALID_POSITION', '播放位置不正确');
      return;
    }
    res.json({ item: toMediaDto(db.updateProgress(row.id, position) ?? row) });
  });

  app.get('/api/media/:id/thumbnail', (req, res) => {
    const row = rowOr404(db, req, res);
    if (!row) return;
    if (row.thumbnailStatus !== 'ready' && row.thumbnailStatus !== 'error') {
      res.setHeader('Retry-After', '2');
      fail(res, 404, 'THUMBNAIL_PENDING', '封面正在生成');
      return;
    }
    if (row.thumbnailStatus !== 'ready') {
      fail(res, 404, 'THUMBNAIL_UNAVAILABLE', '这个视频暂时没有封面');
      return;
    }
    const thumbnail = db.thumbnailPath(row);
    if (!fs.existsSync(thumbnail)) {
      fail(res, 404, 'THUMBNAIL_UNAVAILABLE', '这个视频暂时没有封面');
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(thumbnail, { dotfiles: 'allow' });
  });

  app.get('/api/media/:id/stream', (req, res, next) => {
    const row = rowOr404(db, req, res);
    if (!row) return;
    if (!fs.existsSync(row.path)) {
      fail(res, 404, 'FILE_MISSING', '原片已经不在媒体目录中');
      return;
    }
    const mime = MIME_TYPES[row.ext] ?? 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.setHeader('Accept-Ranges', 'bytes');
    res.sendFile(row.path, { acceptRanges: true, dotfiles: 'allow', cacheControl: false }, (error) => {
      if (error && !res.headersSent) next(error);
    });
  });

  app.post('/api/media/:id/hls', (req, res) => {
    const row = rowOr404(db, req, res);
    if (!row) return;
    const body = req.body as { profile?: unknown; start?: unknown };
    const profile = parseHlsProfile(body.profile) ?? '1080';
    const start = typeof body.start === 'number' && Number.isFinite(body.start) ? body.start : 0;
    if (row.metadataStatus !== 'ready') {
      fail(res, 409, 'METADATA_PENDING', '视频还在分析中，请稍后再试');
      return;
    }
    const lease = hls.acquire(row, profile, start);
    res.status(201).json({ ...lease, height: HLS_PROFILES[profile].height });
  });

  app.delete('/api/hls/:jobId', async (req, res) => {
    await hls.release(req.params.jobId);
    res.status(204).end();
  });

  app.get('/api/hls/:jobId/index.m3u8', async (req, res) => {
    try {
      await hls.waitUntilReady(req.params.jobId);
      const file = hls.playlistFile(req.params.jobId);
      if (!file) {
        fail(res, 404, 'PLAYLIST_MISSING', '播放列表尚未准备好');
        return;
      }
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(file, { dotfiles: 'allow' });
    } catch (error) {
      if (!res.headersSent) fail(res, 422, 'TRANSCODE_FAILED', error instanceof Error ? error.message : '暂时无法转码这个视频');
    }
  });

  app.get('/api/hls/:jobId/:segment', (req, res) => {
    const file = hls.segmentFile(req.params.jobId, req.params.segment);
    if (!file) {
      fail(res, 404, 'SEGMENT_MISSING', '转码片段尚未准备好');
      return;
    }
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(file, { dotfiles: 'allow' });
  });

  app.use('/api', (_req, res) => fail(res, 404, 'API_NOT_FOUND', '接口不存在'));

  if (fs.existsSync(config.webDir)) {
    app.use(express.static(config.webDir, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || !req.headers.accept?.includes('text/html')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.webDir, 'index.html'));
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    const message = error instanceof Error ? error.message : '服务器内部错误';
    fail(res, 500, 'INTERNAL_ERROR', message);
  });

  return { db, scanner, feed, hls, app };
}
