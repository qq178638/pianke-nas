import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MediaDatabase, type ScannedFile } from '../src/db.js';
import { FeedService } from '../src/feed.js';
import { fingerprint, naturalSortKey } from '../src/utils.js';

let root: string;
let db: MediaDatabase;
let feed: FeedService;

function file(title: string, folder: string, bytes = 100): ScannedFile {
  return {
    path: path.join(root, 'media', folder, `${title}.mp4`), root: path.join(root, 'media'), relPath: `${folder}/${title}.mp4`,
    filename: `${title}.mp4`, sortKey: naturalSortKey(`${title}.mp4`), title, folder, ext: 'mp4', size: bytes, mtimeMs: 1_700_000_000_000 + bytes, fingerprint: fingerprint(bytes, 1_700_000_000_000 + bytes),
  };
}

function markReady(item: ScannedFile, duration = 10): number {
  const id = db.existingFiles().get(item.path)!.id;
  db.setMetadata(id, { duration, width: 1080, height: 1920, rotation: 0, videoCodec: 'h264', audioCodec: 'aac', container: 'mp4', bitrate: 1_000_000, fps: 30, isPortrait: true });
  return id;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pianke-db-'));
  db = new MediaDatabase(path.join(root, 'data'));
  feed = new FeedService(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('media database and feed', () => {
  it('keeps a shuffled feed stable across pages', () => {
    const files = Array.from({ length: 10 }, (_, index) => file(`片段 ${index}`, index % 2 ? '旅行' : '生活', 100 + index));
    db.applyScan(files, [path.join(root, 'media')], Date.now());
    for (const row of db.existingFiles().values()) {
      db.setMetadata(row.id, { duration: 10 + row.id, width: 1920, height: 1080, rotation: 0, videoCodec: 'h264', audioCodec: 'aac', container: 'mp4', bitrate: null, fps: 30, isPortrait: false });
    }
    const first = feed.create({ scope: 'discover', query: '', folder: '' }, 4, 12345);
    const second = feed.next(first.session, 2, 4)!;
    const third = feed.next(first.session, 3, 4)!;
    const ids = [...first.items, ...second.items, ...third.items].map((item) => item.id);
    expect(first.seed).toBe(12345);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
    expect(third.hasMore).toBe(false);
  });

  it('only exposes analyzed videos and appends newly analyzed videos without resetting the feed', () => {
    const first = file('已完成', '旅行', 151);
    const second = file('分析中', '生活', 152);
    db.applyScan([first, second], [path.join(root, 'media')], Date.now());
    const firstId = markReady(first);
    const session = feed.create({ scope: 'discover', query: '', folder: '' }, 1, 11);
    expect(session.items.map((item) => item.id)).toEqual([firstId]);
    expect(session.pending).toBe(1);
    expect(session.hasMore).toBe(true);

    const waiting = feed.next(session.session, 2, 1)!;
    expect(waiting.items).toEqual([]);
    expect(waiting.pending).toBe(1);
    expect(waiting.hasMore).toBe(true);

    const secondId = markReady(second);
    const arrived = feed.next(session.session, 2, 1)!;
    expect(arrived.items.map((item) => item.id)).toEqual([secondId]);
    expect(arrived.pending).toBe(0);
    expect(arrived.hasMore).toBe(false);
  });

  it('moves partial videos to continue watching and completes them at 90 percent', () => {
    const item = file('慢慢看', '旅行', 101);
    db.applyScan([item], [path.join(root, 'media')], Date.now());
    const id = markReady(item, 100);
    expect(feed.create({ scope: 'continue', query: '', folder: '' }, 8).total).toBe(0);
    db.updateProgress(id, 21);
    expect(feed.create({ scope: 'continue', query: '', folder: '' }, 8).items.map((item) => item.id)).toEqual([id]);
    expect(db.updateProgress(id, 90)?.watched).toBe(true);
    expect(feed.create({ scope: 'continue', query: '', folder: '' }, 8).total).toBe(0);
    expect(feed.create({ scope: 'unwatched', query: '', folder: '' }, 8).total).toBe(0);
  });

  it('filters favorites, folders and escaped search text', () => {
    const first = file('海边 100%', '旅行', 201);
    const second = file('夏夜', '生活', 202);
    db.applyScan([first, second], [path.join(root, 'media')], Date.now());
    const favorite = markReady(first);
    markReady(second);
    db.updateFavorite(favorite, true);
    expect(feed.create({ scope: 'favorites', query: '', folder: '' }, 8).items[0].favorite).toBe(true);
    expect(feed.create({ scope: 'discover', query: '', folder: '生活' }, 8).total).toBe(1);
    expect(feed.create({ scope: 'discover', query: '100%', folder: '' }, 8).items[0].id).toBe(favorite);
  });

  it('marks removed files missing and restores them when they return', () => {
    const kept = file('留下', '旅行', 301);
    const removed = file('暂时移走', '旅行', 302);
    db.applyScan([kept, removed], [path.join(root, 'media')], Date.now());
    const result = db.applyScan([kept], [path.join(root, 'media')], Date.now());
    expect(result.missing).toBe(1);
    expect(db.getById(db.existingFiles().get(removed.path)!.id)?.missing).toBe(true);
    db.applyScan([kept, removed], [path.join(root, 'media')], Date.now());
    expect(db.getById(db.existingFiles().get(removed.path)!.id)?.missing).toBe(false);
  });

  it('retries a failed analysis with backoff and stops after three attempts', () => {
    const item = file('暂时读不到', '旅行', 351);
    db.applyScan([item], [path.join(root, 'media')], Date.now());
    const id = db.existingFiles().get(item.path)!.id;
    const now = 2_000_000_000_000;
    db.claimMetadata(id);
    db.recordMetadataFailure(id, 'Invalid data', now + 120_000, now);
    expect(db.getById(id)).toMatchObject({ metadataStatus: 'pending', metadataAttempts: 1, metadataRetryAt: now + 120_000 });
    expect(db.nextPendingMetadata(now)).toBeNull();
    expect(db.nextPendingMetadata(now + 120_000)?.id).toBe(id);
    db.claimMetadata(id);
    db.recordMetadataFailure(id, 'Invalid data', now + 1_020_000, now + 120_000);
    expect(db.getById(id)?.metadataAttempts).toBe(2);
    db.claimMetadata(id);
    db.recordMetadataFailure(id, 'Invalid data', null, now + 1_020_000);
    expect(db.getById(id)).toMatchObject({ metadataStatus: 'error', metadataAttempts: 3, metadataRetryAt: null });
    expect(db.nextMetadataRetryAt()).toBeNull();
  });

  it('sorts videos in a folder by natural filename order', () => {
    const files = [file('clip 10', '旅行', 401), file('clip 2', '旅行', 402), file('alpha 1', '旅行', 403)];
    db.applyScan(files, [path.join(root, 'media')], Date.now());
    for (const item of files) markReady(item);
    expect(db.folderVideos('旅行', 20, 0).map((row) => row.title)).toEqual(['alpha 1', 'clip 2', 'clip 10']);
  });

  it('migrates an existing v2 database by backfilling stored sort keys once', () => {
    const files = [file('clip 10', '旅行', 451), file('clip 2', '旅行', 452)];
    db.applyScan(files, [path.join(root, 'media')], Date.now());
    for (const item of files) markReady(item);
    db.db.exec('DROP INDEX idx_media_folder_sort; ALTER TABLE media DROP COLUMN sort_key; PRAGMA user_version = 2;');
    db.close();
    db = new MediaDatabase(path.join(root, 'data'));
    expect(db.folderVideos('旅行', 20, 0).map((row) => row.title)).toEqual(['clip 2', 'clip 10']);
    expect((db.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(3);
    const keys = db.db.prepare('SELECT sort_key FROM media ORDER BY id').all() as unknown as Array<{ sort_key: string }>;
    expect(keys.every((row) => row.sort_key.length > 0)).toBe(true);
  });
});
