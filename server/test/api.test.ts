import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApplication, type ApplicationServices } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { fingerprint } from '../src/utils.js';

let root: string;
let services: ApplicationServices;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pianke-api-'));
  const media = path.join(root, 'media');
  fs.mkdirSync(media, { recursive: true });
  const config: AppConfig = {
    host: '127.0.0.1', port: 0, mediaDirs: [media], dataDir: path.join(root, 'data'), cacheDir: path.join(root, 'cache'), webDir: path.join(root, 'web'),
    scanIntervalMinutes: 0, cacheMaxGb: 1, hlsConcurrency: 1, hlsPreset: 'ultrafast', hlsCrf: 28, ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe', metadataConcurrency: 1,
  };
  services = createApplication(config);
  const mediaPath = path.join(media, '海边.mp4');
  fs.writeFileSync(mediaPath, Buffer.from(Array.from({ length: 2048 }, (_, index) => index % 251)));
  const stat = fs.statSync(mediaPath);
  services.db.applyScan([{ path: mediaPath, root: media, relPath: '海边.mp4', filename: '海边.mp4', sortKey: '海边.mp4', title: '海边', folder: 'media', ext: 'mp4', size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs), fingerprint: fingerprint(stat.size, stat.mtimeMs) }], [media], Date.now());
  const id = services.db.existingFiles().get(mediaPath)!.id;
  services.db.setMetadata(id, { duration: 20, width: 1080, height: 1920, rotation: 0, videoCodec: 'h264', audioCodec: 'aac', container: 'mp4', bitrate: 1000, fps: 30, isPortrait: true });
});

afterEach(() => {
  services.hls.shutdown();
  services.db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('HTTP API', () => {
  it('serves a byte range from the original file', async () => {
    const response = await request(services.app).get('/api/media/1/stream').set('Range', 'bytes=10-109').expect(206);
    expect(response.headers['content-type']).toContain('video/mp4');
    expect(response.headers['content-range']).toBe('bytes 10-109/2048');
    expect(Buffer.from(response.body).length).toBe(100);
  });

  it('persists favorite, progress and watched state through the API', async () => {
    await request(services.app).patch('/api/media/1').send({ favorite: true }).expect(200);
    const partial = await request(services.app).patch('/api/media/1/progress').send({ position: 8 }).expect(200);
    expect(partial.body.item).toMatchObject({ favorite: true, watched: false, watchSeconds: 8, progress: 0.4 });
    const feed = await request(services.app).get('/api/feed?scope=continue&limit=8').expect(200);
    expect(feed.body.items).toHaveLength(1);
    const complete = await request(services.app).patch('/api/media/1/progress').send({ position: 19 }).expect(200);
    expect(complete.body.item.watched).toBe(true);
  });

  it('returns stable feed pages and validates malformed requests', async () => {
    const first = await request(services.app).get('/api/feed?scope=discover&limit=1&seed=9').expect(200);
    const next = await request(services.app).get(`/api/feed?session=${first.body.session}&page=2&limit=1`).expect(200);
    expect(first.body.seed).toBe(9);
    expect(next.body.session).toBe(first.body.session);
    await request(services.app).patch('/api/media/1/progress').send({ position: -1 }).expect(400);
    await request(services.app).get('/api/media/999').expect(404);
    await request(services.app).get('/api/feed?session=expired&page=2').expect(410);
  });

  it('returns only analyzed videos for a folder profile', async () => {
    const folder = await request(services.app).get('/api/folders/videos?folder=media&limit=20').expect(200);
    expect(folder.body).toMatchObject({ folder: 'media', total: 1, pendingCount: 0 });
    expect(folder.body.items).toHaveLength(1);
    expect(folder.body.items[0]).toMatchObject({ id: 1, title: '海边' });
    await request(services.app).get('/api/folders/videos').expect(400);
  });

  it('lists library files with a bounded page instead of returning every folder', async () => {
    const first = await request(services.app).get('/api/library/videos?limit=1&offset=0&sort=recent').expect(200);
    expect(first.body).toMatchObject({ total: 1, limit: 1, offset: 0, hasMore: false });
    expect(first.body.items[0]).toMatchObject({ id: 1, title: '海边', metadataStatus: 'ready' });
    const search = await request(services.app).get('/api/library/videos?q=不存在').expect(200);
    expect(search.body).toMatchObject({ total: 0, items: [] });
  });

  it('paginates and searches folders without expanding their files', async () => {
    const page = await request(services.app).get('/api/library/folders?limit=30&offset=0').expect(200);
    expect(page.body).toMatchObject({ total: 1, hasMore: false });
    expect(page.body.items[0]).toMatchObject({ name: 'media', count: 1, readyCount: 1, pendingCount: 0 });
    const found = await request(services.app).get('/api/library/folders?q=med').expect(200);
    expect(found.body.total).toBe(1);
    const missing = await request(services.app).get('/api/library/folders?q=不存在').expect(200);
    expect(missing.body).toMatchObject({ total: 0, items: [] });
  });
});
