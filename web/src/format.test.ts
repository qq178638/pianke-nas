import { describe, expect, it } from 'vitest';
import { codecLabel, formatDuration, formatLongDuration, resolutionLabel } from './format';

describe('media formatting', () => {
  it('formats short and long playback positions', () => {
    expect(formatDuration(0)).toBe('--:--');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(formatLongDuration(7500)).toBe('2 小时 5 分钟');
  });

  it('translates portrait dimensions and codec names', () => {
    expect(resolutionLabel(1080, 1920)).toBe('1080P');
    expect(resolutionLabel(3840, 2160)).toBe('4K');
    expect(codecLabel('hevc')).toBe('HEVC');
    expect(codecLabel('h264')).toBe('H.264');
  });
});
