import path from 'node:path';

export function cleanTitle(filename: string): string {
  const raw = filename.replace(/\.[^.]+$/, '');
  const cleaned = raw
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || filename;
}

/** Stable, allocation-light key stored in SQLite: case-insensitive and numeric-aware. */
export function naturalSortKey(filename: string): string {
  return filename
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\d+/g, (digits) => digits.length >= 16 ? digits : digits.padStart(16, '0'));
}

export function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}

export function mediaFolder(root: string, relativeFile: string): string {
  const rootName = path.basename(root) || 'media';
  const directory = path.dirname(relativeFile);
  if (!directory || directory === '.') return rootName;
  return `${rootName}/${toPosix(directory)}`;
}

export function fingerprint(size: number, mtimeMs: number): string {
  return `${size}-${Math.trunc(mtimeMs)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function parseNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function shuffle<T>(values: T[], seed: number): T[] {
  const result = [...values];
  let state = (seed >>> 0) || 0x9e3779b9;
  const random = () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}
