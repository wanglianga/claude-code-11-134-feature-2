import { describe, expect, it } from 'vitest';
import {
  computeSegments,
  solveSegment,
  layoutRetain,
  verifyStackLayout,
  boxesCollide,
  slotFits,
  type RetainCue,
} from '../src/core/stackLayout';
import { computeStackLayout } from '../src/core/stackDoc';
import { layoutCue } from '../src/core/layout';
import { createStackSampleDoc } from '../src/core/sample';
import { migrateDoc } from '../src/core/migrate';
import { normalizePlacement, defaultPlacement } from '../src/core/types';
import type { CueLayout, ProjectDoc } from '../src/core/types';

const FRAME = { width: 1920, height: 1080 };
const SLOTS = [700, 820, 940];
const GAP = 12;

function input(slotTops = SLOTS, minGapYPx = GAP, frame = FRAME) {
  return { slotTops, frame, minGapYPx };
}

let seq = 0;
function geom(
  cueId: string,
  startMs: number,
  endMs: number,
  opts: Partial<RetainCue> = {},
): RetainCue {
  seq += 1;
  return {
    cueId,
    textPreview: cueId,
    width: 400,
    height: 92,
    x: 760, // 居中于 1920：(1920-400)/2
    xClamped: false,
    preferredSlot: 0,
    allowedSlots: [0, 1, 2],
    startMs,
    endMs,
    ...opts,
  };
}

/* ------------------------------------------------------------------ */
/* 时间分段：半开区间，先移除结束句再加入开始句                         */
/* ------------------------------------------------------------------ */

describe('时间分段（活动集合只在起止边界变化）', () => {
  it('相邻端点：边界处先移除结束句再加入开始句', () => {
    const segs = computeSegments([
      { id: 'A', startMs: 0, endMs: 1000 },
      { id: 'B', startMs: 1000, endMs: 2000 },
    ]);
    expect(segs.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 1000],
      [1000, 2000],
    ]);
    expect(segs[0].activeCueIds).toEqual(['A']);
    expect(segs[1].activeCueIds).toEqual(['B']); // t=1000：A 已出、B 恰入
  });

  it('跨轨交叠产生三个片段；空隙产生空活动集合片段', () => {
    const overlap = computeSegments([
      { id: 'A', startMs: 0, endMs: 2000 },
      { id: 'B', startMs: 1000, endMs: 3000 },
    ]);
    expect(overlap.map((s) => s.activeCueIds)).toEqual([['A'], ['A', 'B'], ['B']]);

    const gap = computeSegments([
      { id: 'A', startMs: 0, endMs: 1000 },
      { id: 'B', startMs: 2000, endMs: 3000 },
    ]);
    expect(gap.map((s) => s.activeCueIds)).toEqual([['A'], [], ['B']]);
  });
});

/* ------------------------------------------------------------------ */
/* 完整求解器：偏好距离总和最小 + 平局稳定裁决                          */
/* ------------------------------------------------------------------ */

describe('完整求解器（偏好距离总和最小）', () => {
  it('两句同偏好同槽时总代价最小，平局按字幕身份与槽号稳定裁决', () => {
    const a = geom('a', 0, 1000, { preferredSlot: 1 });
    const b = geom('b', 0, 1000, { preferredSlot: 1 });
    const r = solveSegment([b, a], input()); // 传入顺序不影响结果
    expect(r.ok).toBe(true);
    expect(r.cost).toBe(1); // 一个留在槽 1，另一个去相邻槽
    // 平局裁决：id 字典序靠前者 ('a') 先按槽号升序分配 → a@0、b@1
    expect(r.slots.get('a')).toBe(0);
    expect(r.slots.get('b')).toBe(1);
    // 复算稳定：再算一遍结果一致
    const r2 = solveSegment([a, b], input());
    expect(r2.slots.get('a')).toBe(0);
    expect(r2.slots.get('b')).toBe(1);
  });

  it('偏好槽不可用时取代价最小且槽号最小者', () => {
    const a = geom('a', 0, 1000, { preferredSlot: 1, allowedSlots: [0, 2] });
    const r = solveSegment([a], input());
    expect(r.ok).toBe(true);
    expect(r.slots.get('a')).toBe(0); // |0-1|=|2-1|=1，槽号小者胜
    expect(r.cost).toBe(1);
  });

  it('横向不相交的框可同槽共存', () => {
    const a = geom('a', 0, 1000, { x: 0, preferredSlot: 0 });
    const b = geom('b', 0, 1000, { x: 1000, preferredSlot: 0 });
    const r = solveSegment([a, b], input());
    expect(r.ok).toBe(true);
    expect(r.slots.get('a')).toBe(0);
    expect(r.slots.get('b')).toBe(0);
    expect(r.cost).toBe(0);
  });

  it('垂直间距不足时相邻槽也算冲突', () => {
    // 槽距 120，框高 92：间距 120-92=28 >= 12 → 可行；gap 调到 40 → 28 < 40 → 冲突
    const a = geom('a', 0, 1000, { allowedSlots: [0, 1], preferredSlot: 0 });
    const b = geom('b', 0, 1000, { allowedSlots: [0, 1], preferredSlot: 1 });
    expect(solveSegment([a, b], input([700, 820], 12)).ok).toBe(true);
    const tight = solveSegment([a, b], input([700, 820], 40));
    expect(tight.ok).toBe(false);
  });

  it('框顶边 + 框高超出画幅的槽不可用；全部不可用则不可行', () => {
    expect(slotFits({ height: 200 }, 900, 1080)).toBe(false); // 900+200=1100 > 1080
    expect(slotFits({ height: 200 }, 880, 1080)).toBe(true); // 880+200=1080 恰好
    const tall = geom('tall', 0, 1000, { height: 200, allowedSlots: [0, 1, 2] });
    const r = solveSegment([tall], input([900, 960, 1020]));
    expect(r.ok).toBe(false); // 三个槽顶边 + 200 都超 1080
  });
});

/* ------------------------------------------------------------------ */
/* 保留法：10 秒对白 + 其间 1 秒音效注，三个合法槽                      */
/* ------------------------------------------------------------------ */

describe('保留法规范场景：10s 对白 + 1s 音效 + 三槽', () => {
  const D = geom('cue-dialogue', 1000, 11000, { preferredSlot: 2 });
  const S = geom('cue-sfx', 5000, 6000, { preferredSlot: 0 });
  const result = layoutRetain([D, S], input());

  it('逐边界核活动集合：三段，音效只在中段加入', () => {
    expect(result.segments.map((s) => [s.startMs, s.endMs])).toEqual([
      [1000, 5000],
      [5000, 6000],
      [6000, 11000],
    ]);
    expect(result.segments.map((s) => s.activeCueIds)).toEqual([
      ['cue-dialogue'],
      ['cue-dialogue', 'cue-sfx'],
      ['cue-dialogue'],
    ]);
    expect(result.ok).toBe(true);
  });

  it('对白全程固定槽 2（短注出现与消失都不让它跳位），音效落槽 0', () => {
    const [s1, s2, s3] = result.segments;
    expect(s1.assignments).toEqual([
      expect.objectContaining({ cueId: 'cue-dialogue', slot: 2, reason: 'placed', cost: 0 }),
    ]);
    expect(s2.assignments).toEqual([
      expect.objectContaining({ cueId: 'cue-dialogue', slot: 2, reason: 'kept', cost: 0 }),
      expect.objectContaining({ cueId: 'cue-sfx', slot: 0, reason: 'placed', cost: 0 }),
    ]);
    expect(s3.assignments).toEqual([
      expect.objectContaining({ cueId: 'cue-dialogue', slot: 2, reason: 'kept', cost: 0 }),
    ]);
  });

  it('逐边界核间距：中段两框横向相交但垂直间距 148px ≥ 12px，不相碰', () => {
    const seg2 = result.segments[1];
    const d = seg2.assignments.find((a) => a.cueId === 'cue-dialogue')!;
    const s = seg2.assignments.find((a) => a.cueId === 'cue-sfx')!;
    expect(d.rect.y).toBe(940); // 槽 2 固定顶边
    expect(s.rect.y).toBe(700); // 槽 0 固定顶边
    const verticalGap = d.rect.y - (s.rect.y + s.rect.h);
    expect(verticalGap).toBe(148);
    expect(verticalGap).toBeGreaterThanOrEqual(GAP);
    expect(boxesCollide(d.rect, s.rect, GAP)).toBe(false);
    // 各框都在画幅内
    for (const seg of result.segments) {
      for (const a of seg.assignments) {
        expect(a.rect.y).toBeGreaterThanOrEqual(0);
        expect(a.rect.y + a.rect.h).toBeLessThanOrEqual(FRAME.height);
        expect(a.rect.x).toBeGreaterThanOrEqual(0);
        expect(a.rect.x + a.rect.w).toBeLessThanOrEqual(FRAME.width);
      }
    }
  });

  it('偏好代价总和 0、跳位数 0；逐片段复检通过', () => {
    expect(result.totalCost).toBe(0);
    expect(result.jumpCount).toBe(0);
    expect(result.segments.map((s) => s.cost)).toEqual([0, 0, 0]);
    expect(verifyStackLayout([D, S], input(), result)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 保留法回退：保留挡住新增 → 放开全体求可行解                          */
/* ------------------------------------------------------------------ */

describe('保留法回退与跳位权衡', () => {
  it('保留位置挡住新增句时放开全体求可行解（位置依据 resolved）', () => {
    // A[0,3000) 偏好槽 0；B[1000,2000) 只允许槽 0。
    // 段1 A@0；段2 保留 A@0 则 B 无槽 → 放开全体：A@1、B@0（代价 1）。
    const A = geom('a', 0, 3000, { preferredSlot: 0, allowedSlots: [0, 1] });
    const B = geom('b', 1000, 2000, { preferredSlot: 0, allowedSlots: [0] });
    const r = layoutRetain([A, B], input([700, 820, 940]));
    expect(r.ok).toBe(true);
    const seg2 = r.segments[1];
    expect(seg2.assignments).toEqual([
      expect.objectContaining({ cueId: 'a', slot: 1, reason: 'resolved', cost: 1 }),
      expect.objectContaining({ cueId: 'b', slot: 0, reason: 'resolved', cost: 0 }),
    ]);
    // 段3：A 仍活动，保留槽 1（保留法不追求回到偏好槽 —— 跳位少但偏好距离较大）
    expect(r.segments[2].assignments).toEqual([
      expect.objectContaining({ cueId: 'a', slot: 1, reason: 'kept', cost: 1 }),
    ]);
    expect(r.jumpCount).toBe(1); // 仅段1→段2 A 从 0 到 1 一次跳位
    expect(r.totalCost).toBe(2);
    expect(verifyStackLayout([A, B], input(), r)).toEqual([]);
  });

  it('对照：完整重排语义下短注离开会回到偏好槽（本实现选保留法，不回去）', () => {
    // 同一夹具用完整求解逐段独立求解：A 在段3会回到槽 0（代价小但跳位多）
    const A = geom('a', 0, 3000, { preferredSlot: 0, allowedSlots: [0, 1] });
    const B = geom('b', 1000, 2000, { preferredSlot: 0, allowedSlots: [0] });
    const inp = input();
    const seg1 = solveSegment([A], inp);
    const seg2 = solveSegment([A, B], inp);
    const seg3 = solveSegment([A], inp);
    expect(seg1.slots.get('a')).toBe(0);
    expect(seg2.slots.get('a')).toBe(1);
    expect(seg3.slots.get('a')).toBe(0); // 完整重排会跳回 → 跳位 2 次
    // 而保留法（上一用例）段3 停在槽 1：跳位 1 次。两路语义差异被测试固定。
  });
});

/* ------------------------------------------------------------------ */
/* 不可行：一个槽 + 两框同在                                             */
/* ------------------------------------------------------------------ */

describe('不可行场景（不省略字幕、不产出碰撞框）', () => {
  it('只剩一个槽且两框同在 → 该片段不可行，给出具体活动集合与冲突', () => {
    const D = geom('cue-dialogue', 1000, 11000, { preferredSlot: 0, allowedSlots: [0] });
    const S = geom('cue-sfx', 5000, 6000, { preferredSlot: 0, allowedSlots: [0] });
    const r = layoutRetain([D, S], input([700]));
    expect(r.ok).toBe(false);
    const bad = r.segments[1];
    expect(bad.ok).toBe(false);
    expect(bad.assignments).toHaveLength(0); // 不产出任何框（不把文字挤出画幅）
    expect(bad.failure).toBeDefined();
    // 具体活动集合
    expect(bad.failure!.active.map((a) => a.cueId).sort()).toEqual(['cue-dialogue', 'cue-sfx']);
    // 具体冲突：两句在各自允许槽的任何组合下都相碰
    expect(bad.failure!.reasons.some((x) => x.includes('任何组合'))).toBe(true);
    expect(bad.failure!.reasons[0]).toContain('cue-dialogue');
    // 前后单句片段仍可行；失败片段不影响其他片段布局
    expect(r.segments[0].ok).toBe(true);
    expect(r.segments[2].ok).toBe(true);
    expect(r.failures).toHaveLength(1);
    // 复检也确认结构自洽
    expect(verifyStackLayout([D, S], input([700]), r)).toEqual([]);
  });

  it('框高超过画幅能容纳的槽 → 不可行并说明框高与画幅', () => {
    const tall = geom('tall', 0, 1000, { height: 300, allowedSlots: [0, 1] });
    const r = layoutRetain([tall], input([900, 1000]));
    expect(r.ok).toBe(false);
    expect(r.failures[0].reasons[0]).toContain('300');
    expect(r.failures[0].reasons[0]).toContain('画幅');
  });
});

/* ------------------------------------------------------------------ */
/* 锁定：锁仅缩小允许槽，仍与全部活动字幕合验                           */
/* ------------------------------------------------------------------ */

describe('锁定位置', () => {
  it('锁定槽 = 允许集合缩小为单槽；锁定句与其他活动句一起合验', () => {
    const D = geom('cue-dialogue', 1000, 11000, { preferredSlot: 2, allowedSlots: [2] }); // 锁定槽 2 的生效形态
    const S = geom('cue-sfx', 5000, 6000, { preferredSlot: 0, allowedSlots: [0, 1, 2] });
    const r = layoutRetain([D, S], input());
    expect(r.ok).toBe(true);
    const seg2 = r.segments[1];
    expect(seg2.assignments.find((a) => a.cueId === 'cue-dialogue')!.slot).toBe(2);
    expect(seg2.assignments.find((a) => a.cueId === 'cue-sfx')!.slot).toBe(0);
  });

  it('两句都锁同一槽 → 与全部活动字幕合验后不可行', () => {
    const D = geom('cue-dialogue', 1000, 11000, { allowedSlots: [1] });
    const S = geom('cue-sfx', 5000, 6000, { allowedSlots: [1] });
    const r = layoutRetain([D, S], input());
    expect(r.ok).toBe(false);
    expect(r.failures[0].active.map((a) => a.cueId).sort()).toEqual(['cue-dialogue', 'cue-sfx']);
  });

  it('normalizePlacement：锁定槽不在允许集合时锁被丢弃；允许集合为空时重置为全部槽', () => {
    const dropped = normalizePlacement(
      { xAnchor: 'center', xOffsetPx: 0, preferredSlot: 1, allowedSlots: [0, 2], lockedSlot: 1 },
      3,
    );
    expect(dropped.lockedSlot).toBeNull();
    const reset = normalizePlacement(
      { xAnchor: 'center', xOffsetPx: 0, preferredSlot: 9, allowedSlots: [], lockedSlot: null },
      3,
    );
    expect(reset.allowedSlots).toEqual([0, 1, 2]);
    expect(reset.preferredSlot).toBe(2); // 裁剪到合法槽号
    const kept = normalizePlacement(
      { xAnchor: 'left', xOffsetPx: 30, preferredSlot: 1, allowedSlots: [0, 1], lockedSlot: 1 },
      3,
    );
    expect(kept.lockedSlot).toBe(1);
    expect(kept.xAnchor).toBe('left');
  });
});

/* ------------------------------------------------------------------ */
/* 失效与文档级计算：改字号/框宽/时间后旧布局失效                       */
/* ------------------------------------------------------------------ */

function layoutsFor(doc: ProjectDoc, charWidth = 12): Record<string, CueLayout> {
  const measurer = { measure: (t: string) => t.length * charWidth };
  const out: Record<string, CueLayout> = {};
  for (const cue of doc.cues) {
    out[cue.id] = layoutCue(cue.id, cue.text, doc.settings, 1920, measurer, true);
  }
  return out;
}

describe('文档级叠字计算（computeStackLayout）', () => {
  it('叠字示例：三槽、跳位 0、代价 0、逐片段复检通过', () => {
    const doc = createStackSampleDoc();
    const stack = computeStackLayout(doc, layoutsFor(doc));
    expect(stack.result.ok).toBe(true);
    expect(stack.result.jumpCount).toBe(0);
    expect(stack.result.totalCost).toBe(0);
    expect(stack.verifyIssues).toEqual([]);
    const seg2 = stack.result.segments[1];
    expect(seg2.activeCueIds).toEqual(['cue-dialogue', 'cue-sfx']);
  });

  it('改变字号 → 框高变化 → 旧布局失效（重算结果不同）', () => {
    const doc = createStackSampleDoc();
    const before = computeStackLayout(doc, layoutsFor(doc));
    const hBefore = before.result.segments[0].assignments[0].rect.h;

    const bigger: ProjectDoc = { ...doc, settings: { ...doc.settings, fontSize: 90 } };
    const after = computeStackLayout(bigger, layoutsFor(bigger));
    const hAfter = after.result.segments[0].assignments[0].rect.h;
    expect(hAfter).toBeGreaterThan(hBefore); // 行高随字号变大 → 框变高 → 布局重算
  });

  it('改变框宽（内边距）→ 框尺寸变化 → 重算结果不同', () => {
    const doc = createStackSampleDoc();
    const before = computeStackLayout(doc, layoutsFor(doc));
    const wBefore = before.result.segments[0].assignments[0].rect.w;
    const wider: ProjectDoc = {
      ...doc,
      settings: { ...doc.settings, box: { ...doc.settings.box, paddingX: 120 } },
    };
    const after = computeStackLayout(wider, layoutsFor(wider));
    expect(after.result.segments[0].assignments[0].rect.w).toBeGreaterThan(wBefore);
  });

  it('改变时间 → 分段结构变化 → 旧布局失效', () => {
    const doc = createStackSampleDoc();
    const before = computeStackLayout(doc, layoutsFor(doc));
    expect(before.result.segments).toHaveLength(3);
    const moved: ProjectDoc = {
      ...doc,
      cues: doc.cues.map((c) => (c.id === 'cue-sfx' ? { ...c, endMs: 7000 } : c)),
    };
    const after = computeStackLayout(moved, layoutsFor(moved));
    expect(after.result.segments.map((s) => [s.startMs, s.endMs])).toEqual([
      [1000, 5000],
      [5000, 7000],
      [7000, 11000],
    ]);
  });

  it('只剩一个槽且两框同在 → computeStackLayout 不可行、复检自洽', () => {
    const doc = createStackSampleDoc();
    const oneSlot: ProjectDoc = {
      ...doc,
      settings: { ...doc.settings, stack: { ...doc.settings.stack, slotTops: [700] } },
    };
    const stack = computeStackLayout(oneSlot, layoutsFor(oneSlot));
    expect(stack.result.ok).toBe(false);
    expect(stack.result.failures[0].active.map((a) => a.cueId).sort()).toEqual(['cue-dialogue', 'cue-sfx']);
    expect(stack.verifyIssues).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 旧版本文档迁移                                                       */
/* ------------------------------------------------------------------ */

describe('旧版本文档迁移（migrateDoc）', () => {
  it('缺 tracks/placement/stack 的旧文档迁移为当前结构', () => {
    const oldDoc = {
      id: 'p1',
      name: '旧工程',
      media: null,
      settings: {
        aspect: '16:9',
        fontFamilyId: 'noto-sans-sc',
        fontSize: 46,
        maxLines: 2,
        lineHeightRatio: 1.4,
        box: {
          marginXRatio: 0.06,
          bottomRatio: 0.06,
          topRatio: 0.08,
          align: 'bottom',
          paddingX: 28,
          paddingY: 14,
          background: '#000000',
          bgOpacity: 0.55,
          radius: 16,
          color: '#ffffff',
          shadow: true,
        },
      },
      cues: [
        { id: 'cue-A', startMs: 0, endMs: 1000, text: 'A', source: { kind: 'original' } },
        { id: 'cue-B', startMs: 2000, endMs: 3000, text: 'B', source: { kind: 'original' } },
      ],
      revision: 7,
      updatedAt: 123,
    } as unknown as ProjectDoc;

    const migrated = migrateDoc(oldDoc);
    expect(migrated.tracks).toHaveLength(1);
    expect(migrated.cues.every((c) => c.trackId === migrated.tracks[0].id)).toBe(true);
    expect(migrated.cues.every((c) => c.placement.allowedSlots.length === 3)).toBe(true);
    expect(migrated.settings.stack.slotTops).toEqual([700, 820, 940]);
    expect(migrated.settings.stack.minGapYPx).toBe(12);
    expect(migrated.revision).toBe(7);
    // 迁移后的文档可以直接计算叠字布局
    const stack = computeStackLayout(migrated, layoutsFor(migrated));
    expect(stack.result.ok).toBe(true);
  });

  it('放置参数非法值被规范化（槽号裁剪、锁校验）', () => {
    const doc = createStackSampleDoc();
    const raw: ProjectDoc = {
      ...doc,
      cues: doc.cues.map((c) => ({
        ...c,
        placement: { xAnchor: 'weird', xOffsetPx: Number.NaN, preferredSlot: 99, allowedSlots: [99], lockedSlot: 5 } as never,
      })),
    };
    const migrated = migrateDoc(raw);
    for (const c of migrated.cues) {
      expect(c.placement.xAnchor).toBe('center');
      expect(c.placement.xOffsetPx).toBe(0);
      expect(c.placement.preferredSlot).toBeLessThan(3);
      expect(c.placement.allowedSlots).toEqual([0, 1, 2]);
      expect(c.placement.lockedSlot).toBeNull();
    }
    void defaultPlacement;
  });
});
