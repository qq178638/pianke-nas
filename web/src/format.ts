export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds)) return '--:--';
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}` : `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function formatLongDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 分钟';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return `${Math.max(1, minutes)} 分钟`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatSizeLabel(bytes: number): string {
  return formatBytes(bytes);
}

export function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat('zh-CN', {
    year: sameYear ? undefined : 'numeric', month: 'short', day: 'numeric',
  }).format(date);
}

export function resolutionLabel(width: number | null, height: number | null): string {
  if (!width || !height) return '分析画面中';
  const short = Math.min(width, height);
  if (short >= 4320) return '8K';
  if (short >= 2160) return '4K';
  if (short >= 1440) return '2K';
  if (short >= 1080) return '1080P';
  if (short >= 720) return '720P';
  return `${short}P`;
}

export function codecLabel(codec: string | null): string {
  if (!codec) return '';
  const names: Record<string, string> = { h264: 'H.264', hevc: 'HEVC', h265: 'H.265', vp9: 'VP9', av1: 'AV1', aac: 'AAC', mp3: 'MP3', opus: 'Opus', ac3: 'AC3' };
  return names[codec.toLowerCase()] ?? codec.toUpperCase();
}

export function folderInitial(folder: string): string {
  const name = folder.split('/').pop()?.trim() || folder;
  const first = Array.from(name)[0];
  return first ? first.toUpperCase() : '片';
}
