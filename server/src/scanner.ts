import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AppConfig } from './config.js';
import { MediaDatabase, type ProbeResult, type ScannedFile } from './db.js';
import { VIDEO_EXTENSIONS, type MediaRow, type ScanState } from './types.js';
import { cleanTitle, errorMessage, fingerprint, mediaFolder, naturalSortKey, parseNumber, toPosix } from './utils.js';

const execFileAsync = promisify(execFile);
const IGNORED_DIRECTORIES = new Set(['@eadir', '#recycle', '#snapshot', '.trash', '$recycle.bin', 'system volume information']);
const MAX_METADATA_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [2 * 60_000, 15 * 60_000];

interface ThumbnailJob {
  id: number;
  path: string;
  duration: number | null;
  fingerprint: string;
  version: number;
  title: string;
}

interface ProbeOutput {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    duration?: string;
    disposition?: { attached_pic?: number };
    tags?: { rotate?: string | number };
    side_data_list?: Array<{ rotation?: number }>;
  }>;
  format?: { duration?: string; bit_rate?: string; format_name?: string };
}

function parseFrameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [numerator, denominator] = value.split('/').map(Number);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return null;
  const fps = numerator / denominator;
  return fps > 0 && fps < 1000 ? Math.round(fps * 100) / 100 : null;
}

export function parseProbe(output: ProbeOutput): ProbeResult {
  const streams = output.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
    ?? streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  if (!video) throw new Error('文件中没有可播放的视频轨道');
  const rawWidth = video.width ?? null;
  const rawHeight = video.height ?? null;
  const rotationValue = video.side_data_list?.find((item) => typeof item.rotation === 'number')?.rotation
    ?? parseNumber(video.tags?.rotate) ?? 0;
  const rotation = ((Math.round(rotationValue) % 360) + 360) % 360;
  const width = rawWidth && rawHeight && (rotation === 90 || rotation === 270) ? rawHeight : rawWidth;
  const height = rawWidth && rawHeight && (rotation === 90 || rotation === 270) ? rawWidth : rawHeight;
  const duration = parseNumber(output.format?.duration) ?? parseNumber(video.duration);
  const bitrate = parseNumber(output.format?.bit_rate);
  return {
    duration,
    width,
    height,
    rotation,
    videoCodec: video.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    container: output.format?.format_name?.split(',')[0] ?? null,
    bitrate: bitrate ? Math.round(bitrate) : null,
    fps: parseFrameRate(video.avg_frame_rate) ?? parseFrameRate(video.r_frame_rate),
    isPortrait: Boolean(width && height && height > width),
  };
}

export class LibraryScanner {
  private state: ScanState = MediaDatabase.emptyScanState();
  private scanPromise: Promise<ScanState> | null = null;
  private metadataPromise: Promise<void> | null = null;
  private readonly thumbnailQueue: ThumbnailJob[] = [];
  private readonly thumbnailKeys = new Set<string>();
  private thumbnailWorkers = 0;
  private retryTimer: NodeJS.Timeout | null = null;

  constructor(private readonly db: MediaDatabase, private readonly config: AppConfig) {
    db.resetInterruptedMetadata();
    this.state.pendingMetadata = db.countPendingMetadata();
    for (const row of db.pendingThumbnails()) this.queueThumbnail(row);
  }

  getState(): ScanState {
    return { ...this.state };
  }

  scan(): Promise<ScanState> {
    if (!this.scanPromise) {
      this.scanPromise = this.performScan().finally(() => { this.scanPromise = null; });
    }
    return this.scanPromise;
  }

  startMetadataDrain(): void {
    if (this.metadataPromise) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.metadataPromise = this.drainMetadata().finally(() => {
      this.metadataPromise = null;
      this.state.pendingMetadata = this.db.countPendingMetadata();
      if (this.db.nextPendingMetadata()) this.startMetadataDrain();
    });
  }

  private async performScan(): Promise<ScanState> {
    const startedAt = Date.now();
    this.state = { ...this.state, running: true, phase: 'walking', scanned: 0, total: null, added: 0, updated: 0, missing: 0, startedAt, finishedAt: null, lastError: null };
    try {
      const existing = this.db.existingFiles();
      const present = new Set<string>();
      const scannedRoots: string[] = [];
      let batch: ScannedFile[] = [];
      let added = 0;
      let updated = 0;
      let lastFlush = Date.now();
      const flushBatch = () => {
        if (batch.length === 0) return;
        const result = this.db.applyScanBatch(batch.splice(0), existing, Date.now());
        added += result.added;
        updated += result.updated;
        this.state.added = added;
        this.state.updated = updated;
        this.state.pendingMetadata = result.pendingMetadata;
        lastFlush = Date.now();
        if (result.pendingMetadata > 0) this.startMetadataDrain();
      };
      for (const rawRoot of this.config.mediaDirs) {
        const root = path.resolve(rawRoot);
        let rootStat: fs.Stats;
        try {
          rootStat = await fsp.stat(root);
        } catch {
          continue;
        }
        if (!rootStat.isDirectory()) continue;
        scannedRoots.push(root);
        await this.walk(root, root, (file) => {
          present.add(file.path);
          batch.push(file);
          this.state.scanned = present.size;
          if (batch.length >= 80 || Date.now() - lastFlush >= 900) flushBatch();
        }, () => { if (Date.now() - lastFlush >= 900) flushBatch(); });
        flushBatch();
      }
      flushBatch();
      const rootSet = new Set(scannedRoots);
      const absent = [...existing]
        .filter(([filePath, old]) => !present.has(filePath) && !old.missing
          && [...rootSet].some((root) => filePath.startsWith(`${root}${path.sep}`)))
        .map(([filePath]) => filePath);
      const missing = this.db.markMissing(absent, Date.now());
      const pendingMetadata = this.db.countPendingMetadata();
      this.state = {
        ...this.state,
        running: false,
        phase: pendingMetadata > 0 || this.metadataPromise ? 'analyzing' : 'idle',
        scanned: present.size,
        total: present.size,
        added,
        updated,
        missing,
        pendingMetadata,
        finishedAt: Date.now(),
      };
      if (pendingMetadata > 0 || this.db.nextPendingMetadata()) this.startMetadataDrain();
      return this.getState();
    } catch (error) {
      this.state = { ...this.state, running: false, phase: 'idle', finishedAt: Date.now(), lastError: errorMessage(error) };
      if (this.db.nextPendingMetadata()) this.startMetadataDrain();
      throw error;
    }
  }

  private async walk(root: string, directory: string, onFile: (file: ScannedFile) => void, onTick: () => void): Promise<void> {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      onTick();
      if (entry.name.startsWith('.') || IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await this.walk(root, absolute, onFile, onTick);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!VIDEO_EXTENSIONS.has(ext)) continue;
      try {
        const stat = await fsp.stat(absolute);
        if (!stat.isFile() || stat.size === 0) continue;
        const relPath = toPosix(path.relative(root, absolute));
        onFile({
          path: absolute,
          root,
          relPath,
          filename: entry.name,
          sortKey: naturalSortKey(entry.name),
          title: cleanTitle(entry.name),
          folder: mediaFolder(root, relPath),
          ext: ext.slice(1),
          size: stat.size,
          mtimeMs: Math.trunc(stat.mtimeMs),
          fingerprint: fingerprint(stat.size, stat.mtimeMs),
        });
        if (this.state.scanned % 40 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      } catch {
        // A file can disappear during a scan; the next scan will reconcile it.
      }
    }
  }

  private async drainMetadata(): Promise<void> {
    if (!this.state.running) this.state.phase = 'analyzing';
    while (true) {
      const batch: MediaRow[] = [];
      for (let index = 0; index < this.config.metadataConcurrency; index += 1) {
        const row = this.db.nextPendingMetadata();
        if (!row) break;
        // Claim immediately so parallel probes never select the same file.
        this.db.claimMetadata(row.id);
        batch.push(row);
      }
      if (batch.length === 0) {
        const nextRetryAt = this.db.nextMetadataRetryAt();
        if (nextRetryAt !== null) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.state.pendingMetadata = this.db.countPendingMetadata();
            if (this.db.nextPendingMetadata()) this.startMetadataDrain();
          }, Math.max(250, nextRetryAt - Date.now()));
          this.retryTimer.unref();
        }
        break;
      }
      await Promise.all(batch.map((row) => this.analyze(row)));
      this.state.pendingMetadata = this.db.countPendingMetadata();
    }
    if (!this.state.running && this.db.nextPendingMetadata() === null && this.db.nextMetadataRetryAt() === null) this.state.phase = 'idle';
  }

  private async analyze(row: MediaRow): Promise<void> {
    try {
      if (!fs.existsSync(row.path)) throw new Error('文件已不存在');
      const { stdout } = await execFileAsync(this.config.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', row.path,
      ], { maxBuffer: 8 * 1024 * 1024, windowsHide: true, timeout: 45_000, killSignal: 'SIGKILL' });
      const probe = parseProbe(JSON.parse(stdout) as ProbeOutput);
      const current = this.db.getById(row.id);
      if (!current || current.missing || current.fingerprint !== row.fingerprint) {
        // A periodic scan changed this row while ffprobe ran; it is pending again under the new fingerprint.
        return;
      }
      this.db.setMetadata(row.id, probe);
      const ready = this.db.getById(row.id);
      if (ready) this.queueThumbnail(ready);
    } catch (error) {
      const message = errorMessage(error);
      const current = this.db.getById(row.id);
      const attempts = current?.metadataAttempts ?? MAX_METADATA_ATTEMPTS;
      const retryAt = attempts < MAX_METADATA_ATTEMPTS ? Date.now() + RETRY_DELAYS_MS[attempts - 1] : null;
      this.db.recordMetadataFailure(row.id, message, retryAt);
      if (retryAt !== null) {
        const waitSeconds = Math.round((retryAt - Date.now()) / 1000);
        console.warn(`[片刻] 暂时无法分析视频 ${row.filename}（第 ${attempts}/${MAX_METADATA_ATTEMPTS} 次），${waitSeconds} 秒后自动重试：${message}`);
      } else {
        console.warn(`[片刻] 放弃分析视频 ${row.filename}（已尝试 ${attempts} 次）：${message}`);
      }
    }
  }

  private queueThumbnail(row: MediaRow): void {
    const key = `${row.id}:${row.fingerprint}:${row.thumbnailVersion}`;
    if (this.thumbnailKeys.has(key)) return;
    this.thumbnailKeys.add(key);
    this.thumbnailQueue.push({
      id: row.id, path: row.path, duration: row.duration, fingerprint: row.fingerprint,
      version: row.thumbnailVersion, title: row.filename,
    });
    this.pumpThumbnails();
  }

  private pumpThumbnails(): void {
    // Cover extraction never blocks metadata analysis or playback. One decode keeps NAS load predictable.
    while (this.thumbnailWorkers < 1 && this.thumbnailQueue.length > 0) {
      const job = this.thumbnailQueue.shift()!;
      this.thumbnailWorkers += 1;
      void this.createThumbnail(job).finally(() => {
        this.thumbnailWorkers -= 1;
        this.thumbnailKeys.delete(`${job.id}:${job.fingerprint}:${job.version}`);
        this.pumpThumbnails();
      });
    }
  }

  private async createThumbnail(job: ThumbnailJob): Promise<void> {
    const isCurrent = () => {
      const row = this.db.getById(job.id);
      return Boolean(row && !row.missing && row.fingerprint === job.fingerprint && row.thumbnailVersion === job.version);
    };
    if (!isCurrent()) return;
    const output = this.db.thumbnailPath({ id: job.id, thumbnailVersion: job.version });
    const temporary = `${output}.tmp.jpg`;
    const durationValue = job.duration ?? 0;
    const positions = [Math.min(10, Math.max(0.3, durationValue * 0.12)), 0];
    for (const position of positions) {
      try {
        await new Promise<void>((resolve, reject) => {
          const process = spawn(this.config.ffmpegPath, [
            '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
            '-ss', String(position), '-i', job.path, '-frames:v', '1',
            '-vf', "scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease",
            '-q:v', '4', temporary,
          ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
          let stderr = '';
          process.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString().slice(0, 2000); });
          const timeout = setTimeout(() => {
            process.kill('SIGKILL');
            reject(new Error('FFmpeg 生成封面超时'));
          }, 30_000);
          process.once('error', (error) => { clearTimeout(timeout); reject(error); });
          process.once('exit', (code) => {
            clearTimeout(timeout);
            if (code === 0) resolve(); else reject(new Error(stderr || `ffmpeg exited ${code}`));
          });
        });
        const stat = await fsp.stat(temporary);
        if (stat.size > 0 && isCurrent()) {
          await fsp.rename(temporary, output);
          this.db.setThumbnailStatus(job.id, 'ready');
          return;
        }
        await fsp.rm(temporary, { force: true }).catch(() => undefined);
        if (!isCurrent()) return;
      } catch {
        await fsp.rm(temporary, { force: true }).catch(() => undefined);
        if (!isCurrent()) return;
      }
    }
    if (isCurrent()) this.db.setThumbnailStatus(job.id, 'error');
  }
}
