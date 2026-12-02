import { describe, expect, it } from 'vitest';
import {
  splitCue,
  mergeCues,
  editCueTimes,
  deleteCue,
  findMergePair,
  createCueAt,
  moveCueToTrack,
  addTrack,
  renameTrack,
  deleteTrack,
} from '../src/core/cues';
import type { Cue, Track } from '../src/core/types';
import { defaultPlacement } from '../src/core/types';

const T1 = 'track-dialogue';
const T2 = 'track-sfx';

function mkCue(id: string, startMs: number, endMs: number, text: string, trackId = T1): Cue {
  return { id, trackId, startMs, endMs, text, source: { kind: 'original' }, placement: defaultPlacement(3) };
}

const cues: Cue[] = [mkCue('A', 0, 1000, '你好世界'), mkCue('B', 2000, 3000, '第二句')];

describe('拆分（严格内部时刻 + 字素边界 + 来源关系）', () => {
  it('在 500ms 与字素边界 2 拆分：时间与文本都正确，子句带来源并继承轨与放置参数', () => {
    const r = splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 2 });
    expect(r.ok).toBe(true);
    const [left, right] = r.children!;
    expect([left.startMs, left.endMs]).toEqual([0, 500]);
    expect([right.startMs, right.endMs]).toEqual([500, 1000]);
    expect(left.text).toBe('你好');
    expect(right.text).toBe('世界');
    expect(left.source).toMatchObject({ kind: 'split', parentId: 'A', rootId: 'A', splitTimeMs: 500, graphemeIndex: 2 });
    expect(right.source).toMatchObject({ kind: 'split', parentId: 'A', rootId: 'A' });
    expect(left.trackId).toBe(T1);
    expect(right.trackId).toBe(T1);
    expect(left.placement).toEqual(cues[0].placement);
    // 拆分后两子句时间相邻、不重叠，且总数 +1
    expect(r.cues).toHaveLength(3);
    const sorted = [...r.cues!].sort((x, y) => x.startMs - y.startMs);
    expect(sorted[0].endMs).toBe(sorted[1].startMs);
  });

  it('组合字符文本在字素边界拆分时不拆开组合簇', () => {
    const combo: Cue[] = [mkCue('C', 0, 1000, 'café')];
    // 字素 c/a/f/é 共 4 个；在索引 3 拆分 → 左 'caf'，右 'é'(e+U+0301)
    const r = splitCue(combo, { cueId: 'C', splitMs: 300, graphemeIndex: 3 });
    expect(r.ok).toBe(true);
    expect(r.children![0].text).toBe('caf');
    expect(r.children![1].text).toBe('é');
    expect(r.children![1].text.normalize('NFC')).toBe('é');
  });

  it('拒绝非严格内部时刻', () => {
    expect(splitCue(cues, { cueId: 'A', splitMs: 0, graphemeIndex: 2 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 1000, graphemeIndex: 2 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 1500, graphemeIndex: 2 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 500.5, graphemeIndex: 2 }).ok).toBe(false);
  });

  it('拒绝非严格内部字素边界', () => {
    expect(splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 0 }).ok).toBe(false);
    expect(splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 4 }).ok).toBe(false); // 共 4 字
    expect(splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 1.5 }).ok).toBe(false);
  });
});

describe('合并（只接受同轨时间相邻，换行连接原文）', () => {
  it('合并相邻的拆分句：文本以 \\n 连接两段原文，时间跨度正确', () => {
    const split = splitCue(cues, { cueId: 'A', splitMs: 500, graphemeIndex: 2 });
    const [l, r] = split.children!;
    const mr = mergeCues(split.cues!, l.id, r.id);
    expect(mr.ok).toBe(true);
    const merged = mr.cues!.find((c) => c.text.includes('\n'))!;
    expect(merged.text).toBe('你好\n世界');
    expect([merged.startMs, merged.endMs]).toEqual([0, 1000]);
    expect(merged.source.kind).toBe('merge');
    expect(merged.trackId).toBe(T1);
    if (merged.source.kind === 'merge') expect(merged.source.childIds).toEqual([l.id, r.id]);
    expect(mr.cues).toHaveLength(2); // 合并句 + B
  });

  it('规范 A/B 时间不相邻（中间有空隙）→ 拒绝合并', () => {
    const res = mergeCues(cues, 'A', 'B');
    expect(res.ok).toBe(false);
    expect(res.error).toContain('时间相邻');
  });

  it('跨轨两句即使端点相等也拒绝合并', () => {
    const cross: Cue[] = [mkCue('D', 0, 1000, '对白'), mkCue('S', 1000, 2000, '音效', T2)];
    const r = mergeCues(cross, 'D', 'S');
    expect(r.ok).toBe(false);
    expect(r.error).toContain('同一轨');
  });

  it('findMergePair 优先返回同轨与下一句的相邻对（不受他轨句干扰）', () => {
    const three: Cue[] = [
      mkCue('1', 0, 1000, '一'),
      mkCue('2', 1000, 2000, '二'),
      mkCue('3', 2000, 3000, '三'),
      mkCue('S', 1000, 2000, '音效', T2), // 与 2 同时间但在另一轨
    ];
    expect(findMergePair(three, '1')).toEqual({ earlier: three[0], later: three[1] });
    expect(findMergePair(three, '2')).toEqual({ earlier: three[1], later: three[2] });
    expect(findMergePair(three, '3')).toEqual({ earlier: three[1], later: three[2] });
    expect(findMergePair(three, 'S')).toBeNull();
  });

  it('合并非连续 id（即使时间端点看似相接）被连续性校验拒绝', () => {
    const three: Cue[] = [mkCue('1', 0, 1000, '一'), mkCue('2', 1000, 2000, '二'), mkCue('3', 2000, 3000, '三')];
    const r = mergeCues(three, '1', '3');
    expect(r.ok).toBe(false);
    expect(r.error).toContain('相邻');
  });

  it('合并保留含已有换行的原文（再合并用换行连接）', () => {
    const adjacent: Cue[] = [
      { ...mkCue('M1', 0, 1000, '行A1\n行A2'), source: { kind: 'merge', childIds: ['x', 'y'] } },
      mkCue('M2', 1000, 2000, '行B1'),
    ];
    const r = mergeCues(adjacent, 'M1', 'M2');
    expect(r.ok).toBe(true);
    expect(r.cues![0].text).toBe('行A1\n行A2\n行B1');
  });
});

describe('入出点编辑与删除', () => {
  it('合法时间编辑成功并保留其他字段', () => {
    const r = editCueTimes(cues, 'B', { startMs: 1500, endMs: 2500 }, 5000);
    expect(r.ok).toBe(true);
    const b = r.cues!.find((c) => c.id === 'B')!;
    expect([b.startMs, b.endMs]).toEqual([1500, 2500]);
    expect(b.text).toBe('第二句');
  });

  it('编辑造成同轨重叠 → 拒绝且不返回新轨', () => {
    const r = editCueTimes(cues, 'B', { startMs: 500, endMs: 2500 }, 5000); // 与 A[0,1000) 重叠
    expect(r.ok).toBe(false);
    expect(r.error).toContain('重叠');
  });

  it('跨轨同时间区间不算重叠（跨轨可交叠）', () => {
    const multi: Cue[] = [mkCue('D', 0, 2000, '对白'), mkCue('S', 500, 800, '音效', T2)];
    const r = editCueTimes(multi, 'S', { startMs: 1000, endMs: 1500 }, 5000); // 完全落在 D 内但不同轨
    expect(r.ok).toBe(true);
  });

  it('出点超出媒体末端 → 拒绝', () => {
    const r = editCueTimes(cues, 'B', { endMs: 5001 }, 5000);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('超出媒体末端');
  });

  it('end<=start 与非整数被拒绝', () => {
    expect(editCueTimes(cues, 'A', { endMs: 0 }, 5000).ok).toBe(false);
    expect(editCueTimes(cues, 'A', { startMs: 1.2 }, 5000).ok).toBe(false);
  });

  it('删除返回过滤后的轨', () => {
    expect(deleteCue(cues, 'A').cues).toHaveLength(1);
    expect(deleteCue(cues, 'nope').ok).toBe(false);
  });

  it('createCueAt 生成合法的 1000ms 默认句并夹紧到媒体末端，携带轨与放置参数', () => {
    const c = createCueAt(4800, 5000, T2, defaultPlacement(3));
    expect(c.startMs).toBe(4000);
    expect(c.endMs).toBe(5000);
    expect(c.endMs > c.startMs).toBe(true);
    expect(c.trackId).toBe(T2);
    expect(c.placement.allowedSlots).toEqual([0, 1, 2]);
    const c2 = createCueAt(100, 5000, T1, defaultPlacement(3));
    expect([c2.startMs, c2.endMs]).toEqual([100, 1100]);
  });
});

describe('跨轨移动与轨管理', () => {
  it('移动到空轨成功；与目标轨已有句重叠时拒绝', () => {
    const multi: Cue[] = [mkCue('D', 0, 2000, '对白'), mkCue('S', 5000, 6000, '音效', T2)];
    const ok = moveCueToTrack(multi, 'D', T2, 12000);
    expect(ok.ok).toBe(true);
    expect(ok.cues!.find((c) => c.id === 'D')!.trackId).toBe(T2);

    const conflict: Cue[] = [mkCue('D', 0, 2000, '对白'), mkCue('S', 1000, 3000, '音效', T2)];
    const bad = moveCueToTrack(conflict, 'D', T2, 12000);
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('重叠');
  });

  it('新增/重命名/删除轨（删除仅限空轨且至少保留一轨）', () => {
    const tracks: Track[] = [{ id: T1, name: '对白', color: '#4f8cff' }];
    const added = addTrack(tracks, '音效');
    expect(added.tracks).toHaveLength(2);
    expect(added.track.name).toBe('音效');

    expect(renameTrack(added.tracks, added.track.id, '  ').ok).toBe(false);
    const renamed = renameTrack(added.tracks, added.track.id, '音效轨');
    expect(renamed.ok).toBe(true);
    expect(renamed.tracks![1].name).toBe('音效轨');

    // 空轨可删
    expect(deleteTrack(renamed.tracks!, [], added.track.id).ok).toBe(true);
    // 只剩一轨不可删
    expect(deleteTrack(tracks, [], T1).ok).toBe(false);
    // 有字幕的轨不可删
    expect(deleteTrack(added.tracks, [mkCue('D', 0, 1000, 'x', added.track.id)], added.track.id).ok).toBe(false);
  });
});
