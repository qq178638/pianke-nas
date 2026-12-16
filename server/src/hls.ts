import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from './config.js';
import type { MediaRow } from './types.js';
import { errorMessage, sleep } from './utils.js';

export type HlsProfile = '1080' | '720' | '480';
export const HLS_PROFILES: Record<HlsProfile, { height: number; audioKbps: number }> = {
  '1080': { height: 1080, audioKbps: 160 },
  '720': { height: 720, audioKbps: 128 },
  '480': { height: 480, audioKbps: 112 },
};

type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
type HlsMode = 'copy' | 'transcode';

interface HlsJob {
  id: string;
  cacheKey: string;
  mediaId: number;
  mediaTitle: string;
  input: string;
  fingerprint: string;
  profile: HlsProfile;
  mode: HlsMode;
  offset: number;
  dir: string;
  status: JobStatus;
  refs: number;
  process: ChildProcess | null;
  error: string | null;
  stderr: string;
  ready: Promise<void>;
  resolveReady: () => void;
  rejectReady: (error: Error) => void;
  readySettled: boolean;
}

export interface HlsLease {
  jobId: string;
  playlistUrl: string;
  offset: number;
  profile: HlsProfile;
  status: JobStatus;
  mode: HlsMode;
}

export class HlsManager {
  private readonly jobs = new Map<string, HlsJob>();
  private readonly jobsByCacheKey = new Map<string, string>();
  private readonly queue: HlsJob[] = [];
  private running = 0;
  private readonly root: string;
  private readonly maxCacheBytes: number;

  constructor(private readonly config: AppConfig) {
    this.root = path.join(config.cacheDir, 'hls');
    this.maxCacheBytes = config.cacheMaxGb * 1024 * 1024 * 1024;
    fs.mkdirSync(this.root, { recursive: true });
  }

  acquire(media: MediaRow, profile: HlsProfile, requestedStart: number): HlsLease {
    const duration = media.duration ?? requestedStart;
    const offset = Math.max(0, Math.floor(Math.min(requestedStart, Math.max(0, duration - 0.5))));
    const mode = this.modeFor(media, profile);
    const cacheKey = this.cacheKey(media, profile, offset, mode);
    const existingId = this.jobsByCacheKey.get(cacheKey);
    let job = existingId ? this.jobs.get(existingId) : undefined;
    let queued = false;
    if (job && (job.status === 'failed' || job.status === 'cancelled')) {
      this.jobs.delete(job.id);
      this.jobsByCacheKey.delete(cacheKey);
      try { fs.rmSync(job.dir, { recursive: true, force: true }); } catch { /* the exiting process removes its own directory */ }
      job = undefined;
    }
    if (!job) {
      const id = this.newJobId(media.id);
      const dir = path.join(this.root, id);
      fs.mkdirSync(dir, { recursive: true });
      let resolveReady: () => void = () => undefined;
      let rejectReady: (error: Error) => void = () => undefined;
      const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
      job = {
        id, cacheKey, mediaId: media.id, mediaTitle: media.title, input: media.path, fingerprint: media.fingerprint,
        profile, mode, offset, dir, status: 'queued', refs: 0, process: null, error: null,
        stderr: '', ready, resolveReady, rejectReady, readySettled: false,
      };
      this.jobs.set(id, job);
      this.jobsByCacheKey.set(cacheKey, id);
      this.queue.push(job);
      queued = true;
    }
    job.refs += 1;
    if (queued) this.pump();
    return { jobId: job.id, playlistUrl: `/api/hls/${job.id}/index.m3u8`, offset, profile, status: job.status, mode: job.mode };
  }

  async release(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.refs = Math.max(0, job.refs - 1);
    if (job.refs > 0 || job.status === 'completed') return;
    if (job.status === 'queued') {
      job.status = 'cancelled';
      this.reject(job, new Error('播放任务已取消'));
      fs.rmSync(job.dir, { recursive: true, force: true });
      this.jobs.delete(jobId);
      if (this.jobsByCacheKey.get(job.cacheKey) === jobId) this.jobsByCacheKey.delete(job.cacheKey);
      return;
    }
    if (job.status === 'running') {
      job.status = 'cancelled';
      this.kill(job);
      this.reject(job, new Error('播放任务已取消'));
    }
  }

  async waitUntilReady(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) {
      if (this.isSafeJobId(jobId) && fs.existsSync(path.join(this.root, jobId, '.complete'))) return;
      throw new Error('播放任务不存在');
    }
    return job.ready;
  }

  getJob(jobId: string): HlsJob | null {
    return this.jobs.get(jobId) ?? null;
  }

  playlistFile(jobId: string): string | null {
    if (!this.isSafeJobId(jobId)) return null;
    const file = path.join(this.root, jobId, 'index.m3u8');
    return fs.existsSync(file) ? file : null;
  }

  segmentFile(jobId: string, segment: string): string | null {
    if (!this.isSafeJobId(jobId) || !/^seg_\d{6}\.ts$/.test(segment)) return null;
    const file = path.join(this.root, jobId, segment);
    return fs.existsSync(file) ? file : null;
  }

  shutdown(): void {
    for (const job of this.jobs.values()) {
      if (job.process) job.process.kill('SIGTERM');
    }
  }

  private modeFor(media: MediaRow, profile: HlsProfile): HlsMode {
    const shortSide = media.width && media.height ? Math.min(media.width, media.height) : Infinity;
    const audioIsDirect = !media.audioCodec || media.audioCodec === 'aac';
    return media.videoCodec === 'h264' && audioIsDirect && shortSide <= HLS_PROFILES[profile].height ? 'copy' : 'transcode';
  }

  private cacheKey(media: Pick<MediaRow, 'id' | 'fingerprint'>, profile: HlsProfile, offset: number, mode: HlsMode): string {
    return `${media.id}|${media.fingerprint}|${profile}|${offset}|${mode}`;
  }

  private newJobId(mediaId: number): string {
    const hash = createHash('sha1').update(randomUUID()).digest('hex').slice(0, 16);
    return `${mediaId}-${hash}`;
  }

  private isSafeJobId(id: string): boolean {
    return /^\d+-[a-f0-9]{16}$/.test(id);
  }

  private pump(): void {
    while (this.running < this.config.hlsConcurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job || job.status !== 'queued') continue;
      if (job.refs <= 0) {
        job.status = 'cancelled';
        continue;
      }
      this.run(job);
    }
  }

  private run(job: HlsJob): void {
    this.running += 1;
    job.status = 'running';
    const profile = HLS_PROFILES[job.profile];
    const commonInput = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-progress', 'pipe:1', '-nostats',
      ...(job.offset > 0 ? ['-ss', String(job.offset)] : []),
      '-i', job.input,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1',
    ];
    const codecs = job.mode === 'copy'
      ? ['-c:v', 'copy', '-c:a', 'copy']
      : [
          '-c:v', 'libx264', '-preset', this.config.hlsPreset, '-crf', String(this.config.hlsCrf),
          '-pix_fmt', 'yuv420p', '-vf', `scale=w='if(gte(iw,ih),-2,min(iw,${profile.height}))':h='if(gte(iw,ih),min(ih,${profile.height}),-2)'`,
          '-force_key_frames', 'expr:gte(t,n_forced*2)', '-sc_threshold', '0',
          '-c:a', 'aac', '-b:a', `${profile.audioKbps}k`, '-ac', '2', '-ar', '48000',
        ];
    const args = [
      ...commonInput,
      ...codecs,
      '-max_muxing_queue_size', '2048',
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0', '-hls_playlist_type', 'event',
      '-hls_flags', 'independent_segments+temp_file',
      '-hls_segment_filename', path.join(job.dir, 'seg_%06d.ts'),
      '-hls_base_url', `/api/hls/${job.id}/`,
      path.join(job.dir, 'index.m3u8'),
    ];
    let child: ChildProcess;
    try {
      child = spawn(this.config.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      this.fail(job, errorMessage(error));
      return;
    }
    job.process = child;
    child.stderr?.on('data', (chunk: Buffer) => { job.stderr = `${job.stderr}${chunk.toString()}`.slice(-4000); });
    child.stdout?.on('data', () => undefined);
    child.once('error', (error) => this.fail(job, errorMessage(error)));
    child.once('exit', (code, signal) => {
      if (job.process === child) job.process = null;
      if (job.status === 'cancelled') {
        fs.rmSync(job.dir, { recursive: true, force: true });
        if (this.jobs.get(job.id) === job) this.jobs.delete(job.id);
        if (this.jobsByCacheKey.get(job.cacheKey) === job.id) this.jobsByCacheKey.delete(job.cacheKey);
        this.running = Math.max(0, this.running - 1);
        this.pump();
        return;
      }
      if (code === 0 && fs.existsSync(path.join(job.dir, 'index.m3u8'))) {
        job.status = 'completed';
        fs.writeFileSync(path.join(job.dir, '.complete'), String(Date.now()));
        this.resolve(job);
        this.running = Math.max(0, this.running - 1);
        void this.enforceCache();
        this.pump();
      } else {
        this.fail(job, job.stderr.trim() || `FFmpeg 意外退出（代码 ${code ?? '未知'}，信号 ${signal ?? '无'}）`);
      }
    });
    void this.markReadyWhenSegmented(job);
  }

  private async markReadyWhenSegmented(job: HlsJob): Promise<void> {
    const playlist = path.join(job.dir, 'index.m3u8');
    while (job.status === 'running') {
      try {
        const text = await fsp.readFile(playlist, 'utf8');
        if (text.includes('#EXTINF') && fs.existsSync(path.join(job.dir, 'seg_000000.ts'))) {
          this.resolve(job);
          return;
        }
      } catch {
        // The first segment has not been atomically published yet.
      }
      await sleep(120);
    }
  }

  private resolve(job: HlsJob): void {
    if (job.readySettled) return;
    job.readySettled = true;
    job.resolveReady();
  }

  private reject(job: HlsJob, error: Error): void {
    if (job.readySettled) return;
    job.readySettled = true;
    job.rejectReady(error);
    // A later playlist request must still receive the failure.
    job.ready.catch(() => undefined);
    job.error = error.message;
  }

  private fail(job: HlsJob, message: string): void {
    if (job.status === 'failed' || job.status === 'cancelled') return;
    job.status = 'failed';
    job.error = message;
    this.running = Math.max(0, this.running - 1);
    this.reject(job, new Error(message));
    fs.rmSync(job.dir, { recursive: true, force: true });
    this.pump();
  }

  private kill(job: HlsJob): void {
    const child = job.process;
    if (!child) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (job.process === child) child.kill('SIGKILL');
    }, 2500);
    timer.unref();
  }

  private async enforceCache(): Promise<void> {
    try {
      const directories = await fsp.readdir(this.root, { withFileTypes: true });
      const entries: Array<{ dir: string; size: number; modified: number }> = [];
      let total = 0;
      for (const entry of directories) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(this.root, entry.name);
        const files = await fsp.readdir(dir);
        let size = 0;
        let modified = 0;
        for (const file of files) {
          const stat = await fsp.stat(path.join(dir, file));
          size += stat.size;
          modified = Math.max(modified, stat.mtimeMs);
        }
        total += size;
        entries.push({ dir, size, modified });
      }
      if (total <= this.maxCacheBytes) return;
      entries.sort((a, b) => a.modified - b.modified);
      for (const entry of entries) {
        if (total <= this.maxCacheBytes) break;
        const name = path.basename(entry.dir);
        const job = this.jobs.get(name);
        if (job && job.refs > 0) continue;
        if (job && job.status !== 'completed') continue;
        await fsp.rm(entry.dir, { recursive: true, force: true });
        if (job) {
          this.jobs.delete(name);
          if (this.jobsByCacheKey.get(job.cacheKey) === name) this.jobsByCacheKey.delete(job.cacheKey);
        }
        total -= entry.size;
      }
    } catch {
      // Cache cleanup must never interrupt playback.
    }
  }
}

export function safeJobId(value: string): string | null {
  return /^\d+-[a-f0-9]{16}$/.test(value) ? value : null;
}

