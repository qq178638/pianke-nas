import { describe, expect, it } from 'vitest';
import { parseProbe } from '../src/scanner.js';

describe('ffprobe parsing', () => {
  it('uses display dimensions after phone rotation and reads audio and frame rate', () => {
    const result = parseProbe({
      format: { duration: '12.5', bit_rate: '4200000', format_name: 'mov,mp4,m4a,3gp' },
      streams: [
        { codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, avg_frame_rate: '30000/1001', side_data_list: [{ rotation: -90 }] },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
    });
    expect(result).toMatchObject({ width: 1080, height: 1920, rotation: 270, isPortrait: true, duration: 12.5, videoCodec: 'hevc', audioCodec: 'aac' });
    expect(result.fps).toBeCloseTo(29.97, 2);
  });

  it('rejects files with no video track', () => {
    expect(() => parseProbe({ streams: [{ codec_type: 'audio', codec_name: 'aac' }] })).toThrow('没有可播放的视频轨道');
  });
});
