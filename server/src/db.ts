import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { FeedScope, MediaRow, ScanState } from './types.js';
import { naturalSortKey, shuffle } from './utils.js';

const MEDIA_COLUMNS = `
  id, path, root, rel_path, filename, title, folder, ext, size, mtime_ms, duration, width, height,
  rotation, video_codec, audio_codec, container, bitrate, fps, is_portrait, fingerprint,
  metadata_status, thumbnail_status, thumbnail_version, metadata_error, missing, favorite, watched,
  metadata_attempts, metadata_retry_at, watch_seconds, play_count, last_viewed_at, discovered_at, updated_at
`;

interface MediaRecord {
  [key: string]: unknown;
  id: number;
  path: string;
  root: string;
  rel_path: string;
  filename: string;
  title: string;
  folder: string;
  ext: string;
  size: number;
  mtime_ms: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  rotation: number;
  video_codec: string | null;
  audio_codec: string | null;
  container: string | null;
  bitrate: number | null;
  fps: number | null;
  is_portrait: number;
  fingerprint: string;
  metadata_status: string;
  thumbnail_status: string;
  thumbnail_version: number;
  metadata_error: string | null;
  metadata_attempts: number;
  metadata_retry_at: number | null;
  missing: number;
  favorite: number;
  watched: number;
  watch_seconds: number;
  play_count: number;
  last_viewed_at: number | null;
  discovered_at: number;
  updated_at: number;
}

function mapRecord(record: MediaRecord): MediaRow {
  return {
    id: record.id,
    path: record.path,
    root: record.root,
    relPath: record.rel_path,
    filename: record.filename,
    title: record.title,
    folder: record.folder,
    ext: record.ext,
    size: record.size,
    mtimeMs: record.mtime_ms,
    duration: record.duration,
    width: record.width,
    height: record.height,
    rotation: record.rotation,
    videoCodec: record.video_codec,
    audioCodec: record.audio_codec,
    container: record.container,
    bitrate: record.bitrate,
    fps: record.fps,
    isPortrait: Boolean(record.is_portrait),
    fingerprint: record.fingerprint,
    metadataStatus: record.metadata_status as MediaRow['metadataStatus'],
    thumbnailStatus: record.thumbnail_status as MediaRow['thumbnailStatus'],
    thumbnailVersion: record.thumbnail_version,
    metadataError: record.metadata_error,
    metadataAttempts: record.metadata_attempts,
    metadataRetryAt: record.metadata_retry_at,
    missing: Boolean(record.missing),
    favorite: Boolean(record.favorite),
    watched: Boolean(record.watched),
    watchSeconds: record.watch_seconds,
    playCount: record.play_count,
    lastViewedAt: record.last_viewed_at,
    discoveredAt: record.discovered_at,
    updatedAt: record.updated_at,
  };
}

export interface ScannedFile {
  path: string;
  root: string;
  relPath: string;
  filename: string;
  sortKey: string;
  title: string;
  folder: string;
  ext: string;
  size: number;
  mtimeMs: number;
  fingerprint: string;
}

export interface ExistingFile {
  id: number;
  size: number;
  mtimeMs: number;
  missing: boolean;
}

export interface ProbeResult {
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
}

export interface FeedFilters {
  scope: FeedScope;
  query: string;
  folder: string;
}

export class MediaDatabase {
  readonly db: DatabaseSync;
  private readonly thumbnailDir: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.thumbnailDir = path.join(dataDir, 'thumbnails');
    fs.mkdirSync(this.thumbnailDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'pianke.sqlite'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (version < 1) {
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS media (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        root TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        filename TEXT NOT NULL,
        sort_key TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        folder TEXT NOT NULL,
        ext TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        duration REAL,
        width INTEGER,
        height INTEGER,
        rotation INTEGER NOT NULL DEFAULT 0,
        video_codec TEXT,
        audio_codec TEXT,
        container TEXT,
        bitrate INTEGER,
        fps REAL,
        is_portrait INTEGER NOT NULL DEFAULT 0,
        fingerprint TEXT NOT NULL,
        metadata_status TEXT NOT NULL DEFAULT 'pending',
        thumbnail_status TEXT NOT NULL DEFAULT 'pending',
        thumbnail_version INTEGER NOT NULL DEFAULT 0,
        metadata_error TEXT,
        metadata_attempts INTEGER NOT NULL DEFAULT 0,
        metadata_retry_at INTEGER,
        missing INTEGER NOT NULL DEFAULT 0,
        favorite INTEGER NOT NULL DEFAULT 0,
        watched INTEGER NOT NULL DEFAULT 0,
        watch_seconds REAL NOT NULL DEFAULT 0,
        play_count INTEGER NOT NULL DEFAULT 0,
        last_viewed_at INTEGER,
        discovered_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_folder ON media(folder);
      CREATE INDEX IF NOT EXISTS idx_media_folder_sort ON media(folder, metadata_status, missing, sort_key, id);
      CREATE INDEX IF NOT EXISTS idx_media_missing_watched ON media(missing, watched);
      CREATE INDEX IF NOT EXISTS idx_media_metadata ON media(metadata_status);
      CREATE INDEX IF NOT EXISTS idx_media_last_viewed ON media(last_viewed_at DESC);
      PRAGMA user_version = 3;
      `);
      return;
    }
    if (version < 2) {
      this.db.exec(`
        ALTER TABLE media ADD COLUMN metadata_attempts INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE media ADD COLUMN metadata_retry_at INTEGER;
        -- Files that failed in 1.0.x deserve an automatic pass with the new retry policy.
        UPDATE media SET metadata_status = 'pending', metadata_error = NULL, metadata_attempts = 0,
          metadata_retry_at = NULL, thumbnail_status = 'pending' WHERE metadata_status = 'error';
        PRAGMA user_version = 2;
      `);
    }
    if (version < 3) {
      const columns = this.db.prepare('PRAGMA table_info(media)').all() as unknown as Array<{ name: string }>;
      if (!columns.some((column) => column.name === 'sort_key')) {
        this.db.exec("ALTER TABLE media ADD COLUMN sort_key TEXT NOT NULL DEFAULT ''");
      }
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const rows = this.db.prepare('SELECT id, filename FROM media ORDER BY id').all() as unknown as Array<{ id: number; filename: string }>;
        const update = this.db.prepare('UPDATE media SET sort_key = ? WHERE id = ?');
        for (const row of rows) update.run(naturalSortKey(row.filename), row.id);
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_media_folder_sort ON media(folder, metadata_status, missing, sort_key, id); PRAGMA user_version = 3; COMMIT;');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  thumbnailPath(row: Pick<MediaRow, 'id' | 'thumbnailVersion'>): string {
    return path.join(this.thumbnailDir, `${row.id}-${row.thumbnailVersion}.jpg`);
  }

  getById(id: number): MediaRow | null {
    const record = this.db.prepare(`SELECT ${MEDIA_COLUMNS} FROM media WHERE id = ?`).get(id) as MediaRecord | undefined;
    return record ? mapRecord(record) : null;
  }

  getByIds(ids: number[]): MediaRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const records = this.db.prepare(`SELECT ${MEDIA_COLUMNS} FROM media WHERE id IN (${placeholders}) AND missing = 0`).all(...ids) as unknown as MediaRecord[];
    const byId = new Map(records.map((record) => [record.id, mapRecord(record)]));
    return ids.map((id) => byId.get(id)).filter((row): row is MediaRow => Boolean(row));
  }

  existingFiles(): Map<string, ExistingFile> {
    const rows = this.db.prepare('SELECT id, path, size, mtime_ms, missing FROM media').all() as unknown as Array<{
      id: number; path: string; size: number; mtime_ms: number; missing: number;
    }>;
    return new Map(rows.map((row) => [row.path, { id: row.id, size: row.size, mtimeMs: row.mtime_ms, missing: Boolean(row.missing) }]));
  }

  applyScanBatch(files: ScannedFile[], existing: Map<string, ExistingFile>, now = Date.now()): { added: number; updated: number; pendingMetadata: number } {
    let added = 0;
    let updated = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const insert = this.db.prepare(`
        INSERT INTO media (path, root, rel_path, filename, sort_key, title, folder, ext, size, mtime_ms, fingerprint, discovered_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const update = this.db.prepare(`
        UPDATE media SET root = ?, rel_path = ?, filename = ?, sort_key = ?, title = ?, folder = ?, ext = ?, size = ?, mtime_ms = ?,
          fingerprint = ?, missing = 0, metadata_status = 'pending', thumbnail_status = 'pending', thumbnail_version = thumbnail_version + 1,
          duration = NULL, width = NULL, height = NULL, rotation = 0, video_codec = NULL, audio_codec = NULL, container = NULL,
          bitrate = NULL, fps = NULL, is_portrait = 0, metadata_error = NULL, metadata_attempts = 0, metadata_retry_at = NULL,
          watched = 0, watch_seconds = 0, updated_at = ?
        WHERE path = ?
      `);
      const restore = this.db.prepare(`
        UPDATE media SET missing = 0, root = ?, rel_path = ?, folder = ?, updated_at = ?,
          metadata_status = CASE WHEN metadata_status = 'error' THEN 'pending' ELSE metadata_status END,
          thumbnail_status = CASE WHEN metadata_status = 'error' THEN 'pending' ELSE thumbnail_status END,
          metadata_attempts = CASE WHEN metadata_status = 'error' THEN 0 ELSE metadata_attempts END,
          metadata_retry_at = CASE WHEN metadata_status = 'error' THEN NULL ELSE metadata_retry_at END,
          metadata_error = CASE WHEN metadata_status = 'error' THEN NULL ELSE metadata_error END
        WHERE path = ?
      `);
      for (const file of files) {
        const old = existing.get(file.path);
        if (!old) {
          const result = insert.run(file.path, file.root, file.relPath, file.filename, file.sortKey, file.title, file.folder, file.ext, file.size, file.mtimeMs, file.fingerprint, now, now);
          existing.set(file.path, { id: Number(result.lastInsertRowid), size: file.size, mtimeMs: file.mtimeMs, missing: false });
          added += 1;
        } else if (old.size !== file.size || Math.trunc(old.mtimeMs) !== Math.trunc(file.mtimeMs)) {
          update.run(file.root, file.relPath, file.filename, file.sortKey, file.title, file.folder, file.ext, file.size, file.mtimeMs, file.fingerprint, now, file.path);
          existing.set(file.path, { ...old, size: file.size, mtimeMs: file.mtimeMs, missing: false });
          updated += 1;
        } else if (old.missing) {
          restore.run(file.root, file.relPath, file.folder, now, file.path);
          existing.set(file.path, { ...old, missing: false });
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { added, updated, pendingMetadata: this.countPendingMetadata() };
  }

  markMissing(paths: string[], now = Date.now()): number {
    if (paths.length === 0) return 0;
    const update = this.db.prepare('UPDATE media SET missing = 1, updated_at = ? WHERE path = ? AND missing = 0');
    let missing = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const filePath of paths) missing += Number(update.run(now, filePath).changes);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return missing;
  }

  applyScan(files: ScannedFile[], scannedRoots: string[], startedAt: number): { added: number; updated: number; missing: number; pendingMetadata: number } {
    const existing = this.existingFiles();
    const present = new Set(files.map((file) => file.path));
    const now = Date.now();
    const result = this.applyScanBatch(files, existing, now);
    const rootSet = new Set(scannedRoots);
    const absent = [...existing]
      .filter(([filePath, old]) => !present.has(filePath) && !old.missing
        && [...rootSet].some((candidate) => filePath.startsWith(`${candidate}${path.sep}`)))
      .map(([filePath]) => filePath);
    const missing = this.markMissing(absent, now);
    void startedAt;
    return { added: result.added, updated: result.updated, missing, pendingMetadata: this.countPendingMetadata() };
  }

  countPendingMetadata(): number {
    return (this.db.prepare("SELECT COUNT(*) AS count FROM media WHERE missing = 0 AND metadata_status = 'pending'").get() as { count: number }).count;
  }

  resetInterruptedMetadata(): void {
    this.db.prepare("UPDATE media SET metadata_status = 'pending', metadata_error = NULL, metadata_attempts = MAX(0, metadata_attempts - 1) WHERE metadata_status = 'processing'").run();
  }

  nextPendingMetadata(now = Date.now()): MediaRow | null {
    const record = this.db.prepare(`SELECT ${MEDIA_COLUMNS} FROM media WHERE missing = 0 AND metadata_status = 'pending' AND (metadata_retry_at IS NULL OR metadata_retry_at <= ?) ORDER BY updated_at ASC, id ASC LIMIT 1`).get(now) as MediaRecord | undefined;
    return record ? mapRecord(record) : null;
  }

  nextMetadataRetryAt(): number | null {
    const result = this.db.prepare("SELECT MIN(metadata_retry_at) AS retryAt FROM media WHERE missing = 0 AND metadata_status = 'pending' AND metadata_retry_at IS NOT NULL").get() as { retryAt: number | null };
    return result.retryAt;
  }

  claimMetadata(id: number): void {
    this.db.prepare("UPDATE media SET metadata_status = 'processing', metadata_error = NULL, metadata_retry_at = NULL, metadata_attempts = metadata_attempts + 1 WHERE id = ? AND metadata_status = 'pending'").run(id);
  }

  pendingThumbnails(): MediaRow[] {
    const records = this.db.prepare(`
      SELECT ${MEDIA_COLUMNS} FROM media
      WHERE missing = 0 AND metadata_status = 'ready' AND thumbnail_status = 'pending'
      ORDER BY updated_at ASC, id ASC
    `).all() as unknown as MediaRecord[];
    return records.map(mapRecord);
  }

  setMetadata(id: number, probe: ProbeResult, now = Date.now()): void {
    this.db.prepare(`
      UPDATE media SET duration = ?, width = ?, height = ?, rotation = ?, video_codec = ?, audio_codec = ?, container = ?, bitrate = ?, fps = ?,
        is_portrait = ?, metadata_status = 'ready', metadata_error = NULL, metadata_attempts = 0, metadata_retry_at = NULL, updated_at = ? WHERE id = ?
    `).run(probe.duration, probe.width, probe.height, probe.rotation, probe.videoCodec, probe.audioCodec, probe.container, probe.bitrate, probe.fps, probe.isPortrait ? 1 : 0, now, id);
  }

  recordMetadataFailure(id: number, message: string, retryAt: number | null, now = Date.now()): void {
    const willRetry = retryAt !== null;
    this.db.prepare(`
      UPDATE media SET metadata_status = ?, thumbnail_status = ?, metadata_error = ?, metadata_retry_at = ?, updated_at = ? WHERE id = ?
    `).run(willRetry ? 'pending' : 'error', willRetry ? 'pending' : 'error', message.slice(0, 500), retryAt, now, id);
  }

  setThumbnailStatus(id: number, status: 'ready' | 'error', now = Date.now()): void {
    this.db.prepare('UPDATE media SET thumbnail_status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
  }

  updateFavorite(id: number, favorite: boolean): MediaRow | null {
    this.db.prepare('UPDATE media SET favorite = ?, updated_at = ? WHERE id = ?').run(favorite ? 1 : 0, Date.now(), id);
    return this.getById(id);
  }

  updateWatched(id: number, watched: boolean): MediaRow | null {
    const now = Date.now();
    const row = this.getById(id);
    if (!row) return null;
    if (watched) {
      this.db.prepare('UPDATE media SET watched = 1, watch_seconds = ?, last_viewed_at = ?, updated_at = ? WHERE id = ?').run(row.duration ?? row.watchSeconds, now, now, id);
    } else {
      this.db.prepare('UPDATE media SET watched = 0, watch_seconds = 0, updated_at = ? WHERE id = ?').run(now, id);
    }
    return this.getById(id);
  }

  markViewed(id: number): MediaRow | null {
    const now = Date.now();
    this.db.prepare('UPDATE media SET play_count = play_count + 1, last_viewed_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
    return this.getById(id);
  }

  updateProgress(id: number, position: number): MediaRow | null {
    const row = this.getById(id);
    if (!row) return null;
    const now = Date.now();
    const duration = row.duration ?? 0;
    const clamped = Math.max(0, duration > 0 ? Math.min(position, duration) : position);
    const complete = duration > 0 && clamped >= Math.min(duration * 0.9, duration - 1.5);
    const watched = row.watched || complete;
    this.db.prepare(`
      UPDATE media SET watch_seconds = ?, watched = ?, last_viewed_at = ?, updated_at = ? WHERE id = ?
    `).run(clamped, watched ? 1 : 0, now, now, id);
    return this.getById(id);
  }

  stats(): Record<string, number> {
    const row = this.db.prepare(`
      SELECT
        COUNT(*) AS totalCount,
        COALESCE(SUM(CASE WHEN missing = 0 AND metadata_status = 'ready' THEN 1 ELSE 0 END), 0) AS readyCount,
        COALESCE(SUM(CASE WHEN missing = 0 THEN duration ELSE 0 END), 0) AS totalDuration,
        COALESCE(SUM(CASE WHEN missing = 0 AND watched = 1 THEN 1 ELSE 0 END), 0) AS watchedCount,
        COALESCE(SUM(CASE WHEN missing = 0 AND favorite = 1 THEN 1 ELSE 0 END), 0) AS favoriteCount,
        COALESCE(SUM(CASE WHEN missing = 1 THEN 1 ELSE 0 END), 0) AS missingCount,
        COALESCE(SUM(CASE WHEN missing = 0 AND watched = 0 AND watch_seconds >= 3 AND duration > 15 THEN 1 ELSE 0 END), 0) AS inProgressCount
      FROM media
    `).get() as Record<string, number>;
    return row;
  }

  folders(): Array<{ name: string; count: number }> {
    return this.db.prepare(`
      SELECT folder AS name, COUNT(*) AS count FROM media WHERE missing = 0 GROUP BY folder ORDER BY folder COLLATE NOCASE ASC
    `).all() as unknown as Array<{ name: string; count: number }>;
  }

  libraryFolderCount(query: string): number {
    if (!query) {
      return (this.db.prepare('SELECT COUNT(DISTINCT folder) AS count FROM media WHERE missing = 0').get() as { count: number }).count;
    }
    const pattern = `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    return (this.db.prepare("SELECT COUNT(DISTINCT folder) AS count FROM media WHERE missing = 0 AND folder LIKE ? ESCAPE '\\'").get(pattern) as { count: number }).count;
  }

  libraryFolders(query: string, limit: number, offset: number): Array<{
    name: string; count: number; readyCount: number; pendingCount: number; totalDuration: number; latestMtimeMs: number;
  }> {
    const filter = query ? "AND folder LIKE ? ESCAPE '\\'" : '';
    const pattern = `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    const records = this.db.prepare(`
      SELECT folder AS name, COUNT(*) AS count,
        COALESCE(SUM(CASE WHEN metadata_status = 'ready' THEN 1 ELSE 0 END), 0) AS readyCount,
        COALESCE(SUM(CASE WHEN metadata_status IN ('pending', 'processing') THEN 1 ELSE 0 END), 0) AS pendingCount,
        COALESCE(SUM(CASE WHEN metadata_status = 'ready' THEN duration ELSE 0 END), 0) AS totalDuration,
        MAX(mtime_ms) AS latestMtimeMs
      FROM media WHERE missing = 0 ${filter}
      GROUP BY folder ORDER BY folder COLLATE NOCASE ASC LIMIT ? OFFSET ?
    `).all(...(query ? [pattern, limit, offset] : [limit, offset])) as unknown as Array<{
      name: string; count: number; readyCount: number; pendingCount: number; totalDuration: number; latestMtimeMs: number;
    }>;
    return records;
  }

  folderSummary(folder: string): { total: number; totalDuration: number; watchedCount: number; pendingCount: number } {
    return this.db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN missing = 0 AND metadata_status = 'ready' THEN 1 ELSE 0 END), 0) AS total,
        COALESCE(SUM(CASE WHEN missing = 0 AND metadata_status = 'ready' THEN duration ELSE 0 END), 0) AS totalDuration,
        COALESCE(SUM(CASE WHEN missing = 0 AND metadata_status = 'ready' AND watched = 1 THEN 1 ELSE 0 END), 0) AS watchedCount,
        COALESCE(SUM(CASE WHEN missing = 0 AND metadata_status IN ('pending', 'processing') THEN 1 ELSE 0 END), 0) AS pendingCount
      FROM media WHERE folder = ?
    `).get(folder) as { total: number; totalDuration: number; watchedCount: number; pendingCount: number };
  }

  folderVideos(folder: string, limit: number, offset: number): MediaRow[] {
    const records = this.db.prepare(`
      SELECT ${MEDIA_COLUMNS} FROM media
      WHERE missing = 0 AND metadata_status = 'ready' AND folder = ?
      ORDER BY sort_key ASC, filename COLLATE NOCASE ASC, id ASC LIMIT ? OFFSET ?
    `).all(folder, limit, offset) as unknown as MediaRecord[];
    return records.map(mapRecord);
  }

  libraryVideoCount(query: string): number {
    const where = ['missing = 0'];
    const params: SQLInputValue[] = [];
    if (query) {
      where.push("(title LIKE ? ESCAPE '\\' OR filename LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\')");
      const pattern = `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      params.push(pattern, pattern, pattern);
    }
    return (this.db.prepare(`SELECT COUNT(*) AS count FROM media WHERE ${where.join(' AND ')}`).get(...params) as { count: number }).count;
  }

  libraryVideos(query: string, limit: number, offset: number, sort: 'recent' | 'name' | 'oldest'): MediaRow[] {
    const where = ['missing = 0'];
    const params: SQLInputValue[] = [];
    if (query) {
      where.push("(title LIKE ? ESCAPE '\\' OR filename LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\')");
      const pattern = `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      params.push(pattern, pattern, pattern);
    }
    const order = sort === 'name' ? 'title COLLATE NOCASE ASC, id ASC'
      : sort === 'oldest' ? 'mtime_ms ASC, id ASC' : 'mtime_ms DESC, id DESC';
    const records = this.db.prepare(`
      SELECT ${MEDIA_COLUMNS} FROM media WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as unknown as MediaRecord[];
    return records.map(mapRecord);
  }

  feedIds(filters: FeedFilters, seed: number): number[] {
    const where = ['missing = 0', "metadata_status = 'ready'"];
    const params: SQLInputValue[] = [];
    if (filters.folder) {
      where.push('folder = ?');
      params.push(filters.folder);
    }
    if (filters.query) {
      where.push("(title LIKE ? ESCAPE '\\' OR filename LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\')");
      const pattern = `%${filters.query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      params.push(pattern, pattern, pattern);
    }
    const base = where.join(' AND ');
    const getAll = (sql: string, extra: SQLInputValue[] = []) => {
      return (this.db.prepare(sql).all(...params, ...extra) as unknown as Array<{ id: number }>).map((row) => row.id);
    };
    const orderBy = filters.scope === 'recent' ? 'mtime_ms DESC, id DESC' : 'id ASC';
    if (filters.scope === 'discover') {
      const fresh = getAll(`SELECT id FROM media WHERE ${base} AND watched = 0 ORDER BY ${orderBy}`);
      const seen = getAll(`SELECT id FROM media WHERE ${base} AND watched = 1 ORDER BY ${orderBy}`);
      return [...shuffle(fresh, seed), ...shuffle(seen, seed ^ 0x5bd1e995)];
    }
    if (filters.scope === 'continue') {
      return getAll(`SELECT id FROM media WHERE ${base} AND watched = 0 AND watch_seconds >= 3 AND duration > 15 AND watch_seconds < duration * 0.9 ORDER BY COALESCE(last_viewed_at, 0) DESC, id DESC`);
    }
    if (filters.scope === 'favorites') where.push('favorite = 1');
    if (filters.scope === 'unwatched') where.push('watched = 0');
    const filteredBase = where.join(' AND ');
    const ids = getAll(`SELECT id FROM media WHERE ${filteredBase} ORDER BY ${orderBy}`);
    return filters.scope === 'recent' ? ids : shuffle(ids, seed);
  }

  countPendingForFeed(filters: FeedFilters): number {
    // New files start unwatched and unfavorited, so these two personal-view scopes have no pending entries.
    if (filters.scope === 'favorites' || filters.scope === 'continue') return 0;
    const where = ['missing = 0', "metadata_status IN ('pending', 'processing')"];
    const params: SQLInputValue[] = [];
    if (filters.folder) {
      where.push('folder = ?');
      params.push(filters.folder);
    }
    if (filters.query) {
      where.push("(title LIKE ? ESCAPE '\\' OR filename LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\')");
      const pattern = `%${filters.query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      params.push(pattern, pattern, pattern);
    }
    return (this.db.prepare(`SELECT COUNT(*) AS count FROM media WHERE ${where.join(' AND ')}`).get(...params) as { count: number }).count;
  }

  /* Kept separate from feed construction so scan state never needs to live in SQLite. */
  static emptyScanState(): ScanState {
    return {
      running: false, phase: 'idle', scanned: 0, total: null, added: 0, updated: 0, missing: 0,
      pendingMetadata: 0, startedAt: null, finishedAt: null, lastError: null,
    };
  }
}
