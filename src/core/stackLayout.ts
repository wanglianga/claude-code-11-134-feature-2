/**
 * 多轨叠字布局引擎（纯函数，与 React/DOM 解耦，可单测）。
 *
 * 规则（严格按题目）：
 *  - 每条字幕的文本框宽高由当前字体与断行结果算出（CueLayout + 框内边距）；
 *  - 横向位置由用户给定（锚点 + 偏移，固定）；纵向落在「槽」上，槽有固定像素顶边；
 *  - 每条字幕有偏好纵向槽与允许的整数槽集合；锁定仅把允许集合缩小为锁定槽；
 *  - 所有框必须落在画幅内，横向相交的框之间保持指定垂直间距；
 *  - 时间只在任一句起止边界改变活动集合：半开区间下先移除结束句再加入开始句，
 *    片段内部活动集合与位置保持不变。
 *
 * 实现者选定的布局策略为「保留法」（另一路「每片段完整重排」未实现，见 README）：
 *  1. 固定上一片段中仍然合法（仍活动、槽仍被允许、框仍落在画幅内、互不冲突）的已有位置；
 *  2. 按（入点, 出点, id）稳定顺序为新增句选择「偏好代价最小、槽号最小」的可行槽；
 *  3. 任一新增句无槽可放 → 放开全体，用完整求解器求「偏好距离总和最小」的可行解；
 *  4. 完整求解仍失败 → 该片段标记不可行，输出具体活动集合与冲突，不产出任何框
 *     （不把文字挤出画幅，也不省略字幕——失败就是失败，由上层阻止发布）。
 *
 * 平局裁决：完整求解按字幕 id（身份）排序、槽号升序枚举，
 * 同一代价下取字典序最小的槽向量，结果稳定可复算。
 */

export interface FrameLike {
  width: number;
  height: number;
}

/** 一条字幕参与叠字布局的几何与槽位输入（框宽高已由断行算出） */
export interface StackCueGeom {
  cueId: string;
  /** 文本预览（失败报告用） */
  textPreview: string;
  /** 框宽（逻辑像素）：最宽行 + 左右内边距 */
  width: number;
  /** 框高（逻辑像素）：行数 × 行高 + 上下内边距 */
  height: number;
  /** 横向固定位置算出的框左缘（已夹取到画幅内） */
  x: number;
  /** 横向位置是否被画幅夹取过 */
  xClamped: boolean;
  /** 偏好纵向槽（槽号） */
  preferredSlot: number;
  /** 生效的允许槽集合（已应用锁定缩小，升序） */
  allowedSlots: number[];
}

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AssignReason =
  | 'kept' // 跨相邻片段保留的未变合法位置
  | 'placed' // 本片段新增，按偏好代价最小 + 槽号最小补排
  | 'resolved'; // 保留失败，放开全体后由完整求解器重排

export interface SlotAssignment {
  cueId: string;
  slot: number;
  rect: BoxRect;
  reason: AssignReason;
  /** 本句偏好代价 |slot - preferredSlot| */
  cost: number;
}

export interface LayoutFailure {
  segmentIndex: number;
  /** 具体活动集合（字幕身份 + 文本预览） */
  active: Array<{ cueId: string; textPreview: string }>;
  /** 具体冲突 / 不可行原因 */
  reasons: string[];
}

export interface SegmentLayout {
  index: number;
  /** 片段区间 [startMs, endMs)：活动集合在内部恒定 */
  startMs: number;
  endMs: number;
  /** 半开区间活动集合：先移除在 startMs 结束的句，再加入在 startMs 开始的句 */
  activeCueIds: string[];
  ok: boolean;
  assignments: SlotAssignment[];
  /** 本段偏好代价总和 */
  cost: number;
  failure?: LayoutFailure;
}

export interface StackLayoutResult {
  /** 实现者选定的策略：保留法 */
  strategy: 'retain';
  segments: SegmentLayout[];
  ok: boolean;
  /** 全部片段偏好代价总和 */
  totalCost: number;
  /** 相邻片段间仍活动的句中槽位发生变化的次数（跳位数） */
  jumpCount: number;
  failures: LayoutFailure[];
}

export interface StackInput {
  /** 各槽顶边固定像素位置（槽号 = 下标） */
  slotTops: number[];
  frame: FrameLike;
  minGapYPx: number;
}

/* ------------------------------------------------------------------ */
/* 时间分段                                                            */
/* ------------------------------------------------------------------ */

export interface TimeSegment {
  startMs: number;
  endMs: number;
  /** 按 (startMs, endMs, id) 稳定排序的活动字幕 id */
  activeCueIds: string[];
}

/**
 * 由全部字幕的起止边界切分时间轴。
 * 活动集合只在边界变化：半开区间 [start, end) 下，边界时刻 t 先移除
 * 「endMs === t」的句（t < endMs 不成立），再加入「startMs === t」的句。
 */
export function computeSegments(cues: ReadonlyArray<{ id: string; startMs: number; endMs: number }>): TimeSegment[] {
  const bounds = new Set<number>();
  for (const c of cues) {
    bounds.add(c.startMs);
    bounds.add(c.endMs);
  }
  const sorted = [...bounds].sort((a, b) => a - b);
  const segments: TimeSegment[] = [];
  for (let i = 0; i + 1 < sorted.length; i += 1) {
    const t = sorted[i];
    const t2 = sorted[i + 1];
    const active = cues
      .filter((c) => c.startMs <= t && t < c.endMs)
      .map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs }))
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id))
      .map((c) => c.id);
    segments.push({ startMs: t, endMs: t2, activeCueIds: active });
  }
  return segments;
}

/* ------------------------------------------------------------------ */
/* 几何与冲突                                                          */
/* ------------------------------------------------------------------ */

/** 槽 s 能否容纳某框：槽顶边非负且 顶边 + 框高 不超过画幅高。 */
export function slotFits(geom: Pick<StackCueGeom, 'height'>, slotTop: number, frameHeight: number): boolean {
  return slotTop >= 0 && slotTop + geom.height <= frameHeight;
}

/** 两个已放置框是否相碰：横向相交且垂直方向（含指定间距）相交。 */
export function boxesCollide(a: BoxRect, b: BoxRect, minGapYPx: number): boolean {
  const xOverlap = a.x < b.x + b.w && b.x < a.x + a.w;
  if (!xOverlap) return false;
  return a.y < b.y + b.h + minGapYPx && b.y < a.y + a.h + minGapYPx;
}

function rectFor(geom: StackCueGeom, slotTop: number): BoxRect {
  return { x: geom.x, y: slotTop, w: geom.width, h: geom.height };
}

/** 某句在某槽的生效可行性：槽被允许且框落在画幅内。 */
function slotUsable(geom: StackCueGeom, slot: number, input: StackInput): boolean {
  if (!geom.allowedSlots.includes(slot)) return false;
  const top = input.slotTops[slot];
  if (top === undefined) return false;
  return slotFits(geom, top, input.frame.height);
}

/** 某句在某槽是否与一组已放置框冲突。 */
function conflictsWithPlaced(
  geom: StackCueGeom,
  slot: number,
  placed: Array<{ geom: StackCueGeom; slot: number }>,
  input: StackInput,
): boolean {
  const rect = rectFor(geom, input.slotTops[slot]);
  return placed.some((p) => boxesCollide(rect, rectFor(p.geom, input.slotTops[p.slot]), input.minGapYPx));
}

/* ------------------------------------------------------------------ */
/* 完整求解器：偏好距离总和最小，平局按字幕身份与槽号稳定裁决          */
/* ------------------------------------------------------------------ */

export interface SolveResult {
  ok: boolean;
  /** cueId → slot（ok 时覆盖全部活动字幕，一个不少） */
  slots: Map<string, number>;
  cost: number;
  /** 探索节点数超上限时走了贪心兜底（结果仍可行，代价未必最小） */
  degraded: boolean;
}

const DFS_NODE_CAP = 400_000;

/**
 * 完整求解一个片段：为全部活动字幕分配槽，使偏好距离总和最小。
 * 字幕按 id 排序（身份稳定裁决），每句按槽号升序尝试；
 * 同一代价下先被枚举到的（字典序最小槽向量）胜出。
 */
export function solveSegment(geoms: StackCueGeom[], input: StackInput): SolveResult {
  const ordered = [...geoms].sort((a, b) => a.cueId.localeCompare(b.cueId));
  if (ordered.length === 0) return { ok: true, slots: new Map(), cost: 0, degraded: false };

  // 任一句没有可用槽 → 直接不可行
  for (const g of ordered) {
    if (!g.allowedSlots.some((s) => slotUsable(g, s, input))) {
      return { ok: false, slots: new Map(), cost: 0, degraded: false };
    }
  }

  const holder: { best: Array<{ geom: StackCueGeom; slot: number }> | null; bestCost: number } = {
    best: null,
    bestCost: Number.POSITIVE_INFINITY,
  };
  let nodes = 0;
  let capped = false;

  const dfs = (idx: number, placed: Array<{ geom: StackCueGeom; slot: number }>, cost: number): void => {
    if (capped) return;
    nodes += 1;
    if (nodes > DFS_NODE_CAP) {
      capped = true;
      return;
    }
    // 已有同代价或更优解：平局按先枚举到者（id 序 × 槽号升序），无需继续
    if (holder.best && cost >= holder.bestCost) return;
    if (idx === ordered.length) {
      holder.best = placed.map((p) => ({ ...p }));
      holder.bestCost = cost;
      return;
    }
    const g = ordered[idx];
    for (const slot of g.allowedSlots) {
      if (!slotUsable(g, slot, input)) continue;
      if (conflictsWithPlaced(g, slot, placed, input)) continue;
      placed.push({ geom: g, slot });
      dfs(idx + 1, placed, cost + Math.abs(slot - g.preferredSlot));
      placed.pop();
      if (capped) return;
    }
  };
  dfs(0, [], 0);

  const best = holder.best;
  if (best) {
    const slots = new Map<string, number>();
    for (const p of best) slots.set(p.geom.cueId, p.slot);
    return { ok: true, slots, cost: holder.bestCost, degraded: capped };
  }

  if (capped) {
    // 探索超上限的极端情形：贪心兜底（仍保证不碰撞、不省略），代价未必最小
    const placed: Array<{ geom: StackCueGeom; slot: number }> = [];
    let cost = 0;
    for (const g of ordered) {
      let chosen = -1;
      let chosenCost = Number.POSITIVE_INFINITY;
      for (const slot of g.allowedSlots) {
        if (!slotUsable(g, slot, input)) continue;
        if (conflictsWithPlaced(g, slot, placed, input)) continue;
        const c = Math.abs(slot - g.preferredSlot);
        if (c < chosenCost || (c === chosenCost && slot < chosen)) {
          chosen = slot;
          chosenCost = c;
        }
      }
      if (chosen < 0) return { ok: false, slots: new Map(), cost: 0, degraded: true };
      placed.push({ geom: g, slot: chosen });
      cost += chosenCost;
    }
    const slots = new Map<string, number>();
    for (const p of placed) slots.set(p.geom.cueId, p.slot);
    return { ok: true, slots, cost, degraded: true };
  }

  return { ok: false, slots: new Map(), cost: 0, degraded: false };
}

/* ------------------------------------------------------------------ */
/* 不可行分析：具体活动集合与冲突                                      */
/* ------------------------------------------------------------------ */

export function analyzeInfeasible(geoms: StackCueGeom[], input: StackInput): string[] {
  const reasons: string[] = [];
  const label = (g: StackCueGeom) => `「${g.textPreview || g.cueId}」`;

  for (const g of geoms) {
    const usable = g.allowedSlots.filter((s) => slotUsable(g, s, input));
    if (usable.length === 0) {
      reasons.push(
        `${label(g)}框高 ${Math.round(g.height)}px，允许槽 [${g.allowedSlots.join(', ')}] 中没有任何槽能让框落在画幅内（槽顶边 + 框高超出画幅高 ${input.frame.height}px）`,
      );
    }
  }

  const ordered = [...geoms].sort((a, b) => a.cueId.localeCompare(b.cueId));
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const a = ordered[i];
      const b = ordered[j];
      let anyCompatible = false;
      for (const sa of a.allowedSlots) {
        if (!slotUsable(a, sa, input)) continue;
        for (const sb of b.allowedSlots) {
          if (!slotUsable(b, sb, input)) continue;
          const ra = rectFor(a, input.slotTops[sa]);
          const rb = rectFor(b, input.slotTops[sb]);
          if (!boxesCollide(ra, rb, input.minGapYPx)) {
            anyCompatible = true;
            break;
          }
        }
        if (anyCompatible) break;
      }
      if (!anyCompatible) {
        reasons.push(
          `${label(a)}与${label(b)}在各自允许槽（[${a.allowedSlots.join(', ')}] 与 [${b.allowedSlots.join(', ')}]）的任何组合下都会相碰：横向相交且垂直方向无法保持 ${input.minGapYPx}px 间距`,
        );
      }
    }
  }

  if (reasons.length === 0) {
    reasons.push(
      `活动集合 {${ordered.map((g) => label(g)).join(', ')}} 在允许槽内不存在完整可行分配（多句联合冲突），未省略任何字幕、未把框挤出画幅`,
    );
  }
  return reasons;
}

/* ------------------------------------------------------------------ */
/* 保留法引擎                                                          */
/* ------------------------------------------------------------------ */

/** 新排顺序：按 (入点, 出点, id) 稳定排序（需调用方提供时间）。 */
export interface RetainCue extends StackCueGeom {
  startMs: number;
  endMs: number;
}

function toAssignment(
  geom: StackCueGeom,
  slot: number,
  reason: AssignReason,
  input: StackInput,
): SlotAssignment {
  return {
    cueId: geom.cueId,
    slot,
    rect: rectFor(geom, input.slotTops[slot]),
    reason,
    cost: Math.abs(slot - geom.preferredSlot),
  };
}

/**
 * 保留法逐片段布局：
 * 固定未变且仍合法的已有位置 → 补排新增项 → 失败则放开全体求可行解。
 */
export function layoutRetain(cues: RetainCue[], input: StackInput): StackLayoutResult {
  const fullInput: StackInput = input;
  const segments = computeSegments(cues.map((c) => ({ id: c.cueId, startMs: c.startMs, endMs: c.endMs })));
  const byId = new Map(cues.map((c) => [c.cueId, c]));

  const result: StackLayoutResult = {
    strategy: 'retain',
    segments: [],
    ok: true,
    totalCost: 0,
    jumpCount: 0,
    failures: [],
  };

  /** 上一可行片段的槽位（cueId → slot） */
  let prevSlots = new Map<string, number>();
  let prevAssignments = new Map<string, SlotAssignment>();

  segments.forEach((seg, segIndex) => {
    const active = seg.activeCueIds.map((id) => byId.get(id)!);

    if (active.length === 0) {
      const empty: SegmentLayout = {
        index: segIndex,
        startMs: seg.startMs,
        endMs: seg.endMs,
        activeCueIds: [],
        ok: true,
        assignments: [],
        cost: 0,
      };
      result.segments.push(empty);
      prevSlots = new Map();
      prevAssignments = new Map();
      return;
    }

    // 1. 固定未变且仍合法的已有位置
    const kept = new Map<string, number>();
    for (const g of active) {
      const prevSlot = prevSlots.get(g.cueId);
      if (prevSlot == null) continue;
      if (!slotUsable(g, prevSlot, fullInput)) continue; // 允许集合/锁定/框尺寸已变化 → 不再合法
      kept.set(g.cueId, prevSlot);
    }
    // 保留集合内部防御性校验（同一次布局内几何不变，理论仍一致）
    const keptList = [...kept.entries()].map(([id, slot]) => ({ geom: byId.get(id)!, slot }));
    let keptConsistent = true;
    for (let i = 0; i < keptList.length && keptConsistent; i += 1) {
      for (let j = i + 1; j < keptList.length; j += 1) {
        if (
          boxesCollide(
            rectFor(keptList[i].geom, input.slotTops[keptList[i].slot]),
            rectFor(keptList[j].geom, input.slotTops[keptList[j].slot]),
            input.minGapYPx,
          )
        ) {
          keptConsistent = false;
          break;
        }
      }
    }
    if (!keptConsistent) kept.clear();

    // 2. 补排新增项（稳定顺序；偏好代价最小、槽号最小）
    const newcomers = active
      .filter((g) => !kept.has(g.cueId))
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.cueId.localeCompare(b.cueId));
    const placed: Array<{ geom: StackCueGeom; slot: number }> = keptList.filter((k) => kept.has(k.geom.cueId));
    const placedSlots = new Map<string, number>(kept);
    let placeFailed = false;
    for (const g of newcomers) {
      let chosen = -1;
      let chosenCost = Number.POSITIVE_INFINITY;
      for (const slot of g.allowedSlots) {
        if (!slotUsable(g, slot, fullInput)) continue;
        if (conflictsWithPlaced(g, slot, placed, fullInput)) continue;
        const c = Math.abs(slot - g.preferredSlot);
        if (c < chosenCost || (c === chosenCost && slot < chosen)) {
          chosen = slot;
          chosenCost = c;
        }
      }
      if (chosen < 0) {
        placeFailed = true;
        break;
      }
      placed.push({ geom: g, slot: chosen });
      placedSlots.set(g.cueId, chosen);
    }

    let assignments: SlotAssignment[];
    if (!placeFailed) {
      assignments = active.map((g) => {
        const slot = placedSlots.get(g.cueId)!;
        return toAssignment(g, slot, kept.has(g.cueId) ? 'kept' : 'placed', fullInput);
      });
    } else {
      // 3. 保留失败 → 放开全体求可行解（偏好距离总和最小）
      const solved = solveSegment(active, fullInput);
      if (!solved.ok) {
        const failure: LayoutFailure = {
          segmentIndex: segIndex,
          active: active.map((g) => ({ cueId: g.cueId, textPreview: g.textPreview })),
          reasons: analyzeInfeasible(active, fullInput),
        };
        result.segments.push({
          index: segIndex,
          startMs: seg.startMs,
          endMs: seg.endMs,
          activeCueIds: seg.activeCueIds,
          ok: false,
          assignments: [],
          cost: 0,
          failure,
        });
        result.ok = false;
        result.failures.push(failure);
        prevSlots = new Map();
        prevAssignments = new Map();
        return;
      }
      assignments = active.map((g) => toAssignment(g, solved.slots.get(g.cueId)!, 'resolved', fullInput));
    }

    // 跳位数：与上一可行片段相比仍活动但槽位变化的句数
    for (const a of assignments) {
      const prev = prevAssignments.get(a.cueId);
      if (prev && prev.slot !== a.slot) result.jumpCount += 1;
    }

    const cost = assignments.reduce((sum, a) => sum + a.cost, 0);
    result.totalCost += cost;
    result.segments.push({
      index: segIndex,
      startMs: seg.startMs,
      endMs: seg.endMs,
      activeCueIds: seg.activeCueIds,
      ok: true,
      assignments,
      cost,
    });

    prevSlots = new Map(assignments.map((a) => [a.cueId, a.slot]));
    prevAssignments = new Map(assignments.map((a) => [a.cueId, a]));
  });

  return result;
}

/* ------------------------------------------------------------------ */
/* 逐片段复检（导出/重读时防御性校验）                                  */
/* ------------------------------------------------------------------ */

/**
 * 复检一份布局结果：每个片段的活动集合一个不少、槽在允许集合内、
 * 框落在画幅内、横向相交的框保持指定垂直间距、代价与跳位数一致。
 * 「重读逐片段检查」，而不是只截取一个无冲突画面。
 */
export function verifyStackLayout(cues: RetainCue[], input: StackInput, result: StackLayoutResult): string[] {
  const issues: string[] = [];
  const byId = new Map(cues.map((c) => [c.cueId, c]));
  const expectedSegments = computeSegments(cues.map((c) => ({ id: c.cueId, startMs: c.startMs, endMs: c.endMs })));

  if (result.segments.length !== expectedSegments.length) {
    issues.push(`片段数不一致：期望 ${expectedSegments.length}，实际 ${result.segments.length}`);
    return issues;
  }

  let jumps = 0;
  let totalCost = 0;
  let prevAssignments = new Map<string, SlotAssignment>();

  result.segments.forEach((seg, i) => {
    const exp = expectedSegments[i];
    const tag = `片段 ${i} [${seg.startMs},${seg.endMs})`;
    if (seg.startMs !== exp.startMs || seg.endMs !== exp.endMs) {
      issues.push(`${tag} 边界不一致（期望 [${exp.startMs},${exp.endMs})）`);
    }
    const expActive = [...exp.activeCueIds].sort();
    const gotActive = [...seg.activeCueIds].sort();
    if (expActive.join('|') !== gotActive.join('|')) {
      issues.push(`${tag} 活动集合不一致：期望 {${expActive.join(',')}}，实际 {${gotActive.join(',')}}`);
    }
    if (!seg.ok) {
      if (!seg.failure) issues.push(`${tag} 标记不可行但缺少冲突说明`);
      prevAssignments = new Map();
      return;
    }
    // 一个不少：分配必须恰好覆盖活动集合
    const assignedIds = seg.assignments.map((a) => a.cueId).sort();
    if (assignedIds.join('|') !== gotActive.join('|')) {
      issues.push(`${tag} 分配未覆盖全部活动字幕（活动 {${gotActive.join(',')}}，分配 {${assignedIds.join(',')}}）`);
    }
    for (const a of seg.assignments) {
      const g = byId.get(a.cueId);
      if (!g) {
        issues.push(`${tag} 分配了未知字幕 ${a.cueId}`);
        continue;
      }
      if (!g.allowedSlots.includes(a.slot)) {
        issues.push(`${tag} 「${g.textPreview || a.cueId}」落在未被允许的槽 ${a.slot}`);
      }
      const top = input.slotTops[a.slot];
      if (top === undefined) {
        issues.push(`${tag} 「${g.textPreview || a.cueId}」落在不存在的槽 ${a.slot}`);
        continue;
      }
      if (a.rect.y !== top) issues.push(`${tag} 「${g.textPreview || a.cueId}」框顶边 ${a.rect.y} ≠ 槽 ${a.slot} 顶边 ${top}`);
      if (a.rect.x < 0 || a.rect.x + a.rect.w > input.frame.width) {
        issues.push(`${tag} 「${g.textPreview || a.cueId}」横向超出画幅`);
      }
      if (a.rect.y < 0 || a.rect.y + a.rect.h > input.frame.height) {
        issues.push(`${tag} 「${g.textPreview || a.cueId}」纵向超出画幅（顶 ${a.rect.y} + 高 ${a.rect.h} > ${input.frame.height}）`);
      }
      const expectCost = Math.abs(a.slot - g.preferredSlot);
      if (a.cost !== expectCost) issues.push(`${tag} 「${g.textPreview || a.cueId}」代价记录错误`);
    }
    for (let x = 0; x < seg.assignments.length; x += 1) {
      for (let y = x + 1; y < seg.assignments.length; y += 1) {
        const ra = seg.assignments[x].rect;
        const rb = seg.assignments[y].rect;
        if (boxesCollide(ra, rb, input.minGapYPx)) {
          issues.push(
            `${tag} 「${seg.assignments[x].cueId}」与「${seg.assignments[y].cueId}」相碰（横向相交且垂直间距不足 ${input.minGapYPx}px）`,
          );
        }
      }
    }
    const segCost = seg.assignments.reduce((s, a) => s + a.cost, 0);
    if (segCost !== seg.cost) issues.push(`${tag} 代价合计不一致`);
    totalCost += segCost;
    for (const a of seg.assignments) {
      const prev = prevAssignments.get(a.cueId);
      if (prev && prev.slot !== a.slot) jumps += 1;
    }
    prevAssignments = new Map(seg.assignments.map((a) => [a.cueId, a]));
  });

  if (totalCost !== result.totalCost) issues.push(`总偏好代价不一致：记录 ${result.totalCost}，复算 ${totalCost}`);
  if (jumps !== result.jumpCount) issues.push(`跳位数不一致：记录 ${result.jumpCount}，复算 ${jumps}`);
  const expectOk = result.segments.every((s) => s.ok);
  if (result.ok !== expectOk) issues.push(`整体可行性标记不一致`);
  return issues;
}
