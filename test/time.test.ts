import { describe, expect, it } from 'vitest';
import {
  floorCurrentTimeMs,
  isCueVisibleAt,
  visibleCueAt,
  visibleCuesAt,
  validateTrack,
  validateAllTracks,
  pointerXToMs,
  formatMs,
} from '../src/core/time';
import type { Cue } from '../src/core/types';
import { defaultPlacement } from '../src/core/types';

const TRACKS = [
  { id: 'track-dialogue', name: '对白', color: '#4f8cff' },
  { id: 'track-sfx', name: '音效', color: '#ffb020' },
];

function mkCue(id: string, startMs: number, endMs: number, text = id, trackId = 'track-dialogue'): Cue {
  return { id, trackId, startMs, endMs, text, source: { kind: 'original' }, placement: defaultPlacement(3) };
}

const A: Cue = mkCue('A', 0, 1000, 'A');
const B: Cue = mkCue('B', 2000, 3000, 'B');

describe('媒体时间换算（题目权威规则）', () => {
  it('floor(currentTime*1000)：小数向下取整', () => {
    expect(floorCurrentTimeMs(0)).toBe(0);
    expect(floorCurrentTimeMs(0.9999)).toBe(999);
    expect(floorCurrentTimeMs(1.0)).toBe(1000);
    expect(floorCurrentTimeMs(2.0004)).toBe(2000);
    expect(floorCurrentTimeMs(2.999999)).toBe(2999);
    expect(floorCurrentTimeMs(4.999999)).toBe(4999);
  });

  it('非法/负值 currentTime 安全归 0', () => {
    expect(floorCurrentTimeMs(Number.NaN)).toBe(0);
    expect(floorCurrentTimeMs(-0.5)).toBe(0);
    expect(floorCurrentTimeMs(Infinity)).toBe(0);
  });

  it('恰好到出点：start<=t<end，t=end 时句子消失', () => {
    expect(isCueVisibleAt(A, 999)).toBe(true);
    expect(isCueVisibleAt(A, 1000)).toBe(false); // 恰到出点
    expect(isCueVisibleAt(A, 0)).toBe(true);
    expect(isCueVisibleAt(B, 2000)).toBe(true); // 邻接入点
    expect(isCueVisibleAt(B, 3000)).toBe(false);
  });

  it('5000ms 规范轨在关键时刻的可见句', () => {
    const cues = [A, B];
    expect(visibleCueAt(cues, 0)?.id).toBe('A');
    expect(visibleCueAt(cues, 999)?.id).toBe('A');
    expect(visibleCueAt(cues, 1000)).toBeNull(); // A 已出，B 未入
    expect(visibleCueAt(cues, 1500)).toBeNull();
    expect(visibleCueAt(cues, 2000)?.id).toBe('B');
    expect(visibleCueAt(cues, 2999)?.id).toBe('B');
    expect(visibleCueAt(cues, 3000)).toBeNull();
    expect(visibleCueAt(cues, 4999)).toBeNull();
  });

  it('多轨：跨轨同时活动的句全部可见', () => {
    const cues = [mkCue('D', 1000, 11000, '对白'), mkCue('S', 5000, 6000, '音效', 'track-sfx')];
    expect(visibleCuesAt(cues, 5500).map((c) => c.id)).toEqual(['D', 'S']);
    expect(visibleCuesAt(cues, 4999).map((c) => c.id)).toEqual(['D']);
    expect(visibleCuesAt(cues, 6000).map((c) => c.id)).toEqual(['D']);
    expect(visibleCuesAt(cues, 500).map((c) => c.id)).toEqual([]);
  });
});

describe('轨道校验', () => {
  it('允许相邻端点，禁止重叠', () => {
    const adj: Cue[] = [mkCue('1', 0, 1000, 'x'), mkCue('2', 1000, 2000, 'y')];
    expect(validateTrack(adj, 5000)).toHaveLength(0);

    const overlap: Cue[] = [mkCue('1', 0, 1500, 'x'), mkCue('2', 1000, 2000, 'y')];
    const issues = validateTrack(overlap, 5000);
    expect(issues.some((i) => i.code === 'overlap')).toBe(true);
  });

  it('拒绝负入点、end<=start、超出媒体末端、非整数', () => {
    const bad: Cue[] = [
      mkCue('n1', -1, 1000, ''),
      mkCue('n2', 2000, 2000, ''),
      mkCue('n3', 4000, 6000, ''),
      { ...mkCue('n4', 1, 2000, ''), startMs: 1.5 },
    ];
    const codes = validateTrack(bad, 5000).map((i) => i.code);
    expect(codes).toContain('negative-start');
    expect(codes).toContain('end-not-greater');
    expect(codes).toContain('beyond-media');
    expect(codes).toContain('not-integer');
  });
});

describe('多轨校验（轨内不重叠，跨轨可交叠）', () => {
  it('跨轨同时间区间合法，同轨重叠非法', () => {
    const crossTrack: Cue[] = [mkCue('D', 0, 2000, '对白'), mkCue('S', 1000, 3000, '音效', 'track-sfx')];
    expect(validateAllTracks(TRACKS, crossTrack, 5000)).toHaveLength(0);

    const sameTrack: Cue[] = [mkCue('D1', 0, 2000, '一'), mkCue('D2', 1000, 3000, '二')];
    const issues = validateAllTracks(TRACKS, sameTrack, 5000);
    expect(issues.some((i) => i.code === 'overlap')).toBe(true);
  });

  it('引用不存在的轨被报告', () => {
    const cues: Cue[] = [mkCue('X', 0, 1000, 'x', 'track-ghost')];
    const issues = validateAllTracks(TRACKS, cues, 5000);
    expect(issues.some((i) => i.code === 'unknown-track')).toBe(true);
  });
});

describe('时间轴坐标与格式化', () => {
  it('指针 x 映射为整数毫秒并夹紧', () => {
    expect(pointerXToMs(0, 1000, 5000)).toBe(0);
    expect(pointerXToMs(500, 1000, 5000)).toBe(2500);
    expect(pointerXToMs(1000, 1000, 5000)).toBe(5000);
    expect(pointerXToMs(-20, 1000, 5000)).toBe(0);
    expect(pointerXToMs(1200, 1000, 5000)).toBe(5000);
  });

  it('formatMs 输出毫米级时间码', () => {
    expect(formatMs(0)).toBe('00:00.000');
    expect(formatMs(1000)).toBe('00:01.000');
    expect(formatMs(2500)).toBe('00:02.500');
    expect(formatMs(5000)).toBe('00:05.000');
  });
});
