/** 字幕结构编辑：整数毫秒入出点、字素边界拆分、相邻合并、删除、跨轨移动。 */
import type { Cue, Ms, ProjectDoc, Track } from './types';
import { sortCuesByStart, validateCueInterval } from './time';
import { segmentGraphemes, splitTextAtGrapheme } from './grapheme';
import { uid } from './uid';
import { TRACK_COLORS } from './types';

export interface OpResult {
  ok: boolean;
  cues?: Cue[];
  error?: string;
}

/** 修改单条字幕的入/出点（整数毫秒），只与同轨其他句做重叠校验（跨轨允许交叠）。 */
export function editCueTimes(
  cues: readonly Cue[],
  cueId: string,
  patch: { startMs?: Ms; endMs?: Ms },
  mediaDurationMs: Ms,
): OpResult {
  const target = cues.find((c) => c.id === cueId);
  if (!target) return { ok: false, error: '未找到要编辑的字幕' };
  const candidate: Cue = {
    ...target,
    startMs: patch.startMs ?? target.startMs,
    endMs: patch.endMs ?? target.endMs,
  };
  const sameTrack = cues.filter((c) => c.trackId === target.trackId);
  const issues = validateCueInterval(candidate, sameTrack, mediaDurationMs);
  if (issues.length > 0) return { ok: false, error: issues[0].message };
  return {
    ok: true,
    cues: cues.map((c) => (c.id === cueId ? candidate : c)),
  };
}

export interface SplitRequest {
  cueId: string;
  /** 严格内部整数毫秒：start < splitMs < end */
  splitMs: Ms;
  /** 严格内部字素边界：0 < graphemeIndex < graphemeCount */
  graphemeIndex: number;
}

/**
 * 拆分一句为两句：
 *  - 时间在严格内部时刻切开 [start,split) / [split,end)；
 *  - 文本在严格内部字素边界切开，组合字符不被拆开；
 *  - 两个子句都保留来源关系（parentId/rootId），并继承原句的轨与放置参数。
 */
export function splitCue(cues: readonly Cue[], req: SplitRequest): OpResult & { children?: [Cue, Cue] } {
  const cue = cues.find((c) => c.id === req.cueId);
  if (!cue) return { ok: false, error: '未找到要拆分的字幕' };

  if (!Number.isInteger(req.splitMs)) return { ok: false, error: '拆分时刻必须是整数毫秒' };
  if (!(cue.startMs < req.splitMs && req.splitMs < cue.endMs)) {
    return { ok: false, error: `拆分时刻必须严格位于 ${cue.startMs}ms 与 ${cue.endMs}ms 之间` };
  }
  const parts = splitTextAtGrapheme(cue.text, req.graphemeIndex);
  if (!parts) {
    const n = segmentGraphemes(cue.text).length;
    return { ok: false, error: `拆分位置必须是严格内部的字素边界（可选 1..${Math.max(0, n - 1)}）` };
  }

  const rootId = cue.source.kind === 'split' ? cue.source.rootId : cue.id;
  const source = {
    kind: 'split' as const,
    parentId: cue.id,
    rootId,
    splitTimeMs: req.splitMs,
    graphemeIndex: req.graphemeIndex,
  };

  const left: Cue = {
    id: uid('cue'),
    trackId: cue.trackId,
    startMs: cue.startMs,
    endMs: req.splitMs,
    text: parts.left,
    source,
    placement: { ...cue.placement, allowedSlots: [...cue.placement.allowedSlots] },
  };
  const right: Cue = {
    id: uid('cue'),
    trackId: cue.trackId,
    startMs: req.splitMs,
    endMs: cue.endMs,
    text: parts.right,
    source,
    placement: { ...cue.placement, allowedSlots: [...cue.placement.allowedSlots] },
  };

  const next = cues.flatMap((c) => (c.id === cue.id ? [left, right] : [c]));
  return { ok: true, cues: sortCuesByStart(next), children: [left, right] };
}

/** 判断同轨内两句是否为时间相邻（前句出点 === 后句入点，且轨内连续）。 */
export function findMergePair(cues: readonly Cue[], cueId: string): { earlier: Cue; later: Cue } | null {
  const cue = cues.find((c) => c.id === cueId);
  if (!cue) return null;
  const ordered = sortCuesByStart(cues.filter((c) => c.trackId === cue.trackId));
  const idx = ordered.findIndex((c) => c.id === cueId);
  if (idx < 0) return null;
  const cur = ordered[idx];
  // 优先与时间上紧随其后的句合并
  const next = ordered[idx + 1];
  if (next && cur.endMs === next.startMs) return { earlier: cur, later: next };
  const prev = ordered[idx - 1];
  if (prev && prev.endMs === cur.startMs) return { earlier: prev, later: cur };
  return null;
}

/**
 * 合并：只接受同轨、时间相邻（端点严格相等且轨内连续）的两句，
 * 以 '\n' 连接两段「原文」（不是断行后的显示行）；合并句继承前句的轨与放置参数。
 */
export function mergeCues(cues: readonly Cue[], earlierId: string, laterId: string): OpResult {
  if (earlierId === laterId) return { ok: false, error: '不能合并同一句' };
  const a = cues.find((c) => c.id === earlierId);
  const b = cues.find((c) => c.id === laterId);
  if (!a || !b) return { ok: false, error: '未找到要合并的字幕' };
  if (a.trackId !== b.trackId) return { ok: false, error: '只能合并同一轨上的两句' };
  const ordered = sortCuesByStart(cues.filter((c) => c.trackId === a.trackId));
  const ai = ordered.findIndex((c) => c.id === a.id);
  const bi = ordered.findIndex((c) => c.id === b.id);
  const [early, late] = ai < bi ? [a, b] : [b, a];
  if (Math.abs(ai - bi) !== 1) {
    return { ok: false, error: '只能合并轨道中相邻的两句（中间不能有其他字幕）' };
  }
  if (early.endMs !== late.startMs) {
    return {
      ok: false,
      error: `只能合并时间相邻句（前句出点 ${early.endMs}ms 必须等于后句入点 ${late.startMs}ms）`,
    };
  }

  const merged: Cue = {
    id: uid('cue'),
    trackId: early.trackId,
    startMs: early.startMs,
    endMs: late.endMs,
    text: `${early.text}\n${late.text}`,
    source: { kind: 'merge', childIds: [early.id, late.id] },
    placement: { ...early.placement, allowedSlots: [...early.placement.allowedSlots] },
  };
  const next = cues.filter((c) => c.id !== early.id && c.id !== late.id).concat(merged);
  return { ok: true, cues: sortCuesByStart(next) };
}

/** 删除一条字幕（可撤销）。 */
export function deleteCue(cues: readonly Cue[], cueId: string): OpResult {
  if (!cues.some((c) => c.id === cueId)) return { ok: false, error: '未找到要删除的字幕' };
  return { ok: true, cues: cues.filter((c) => c.id !== cueId) };
}

/** 新建一条空字幕（默认放在当前播放时刻附近，由 UI 给出合法时间与所属轨）。 */
export function createCueAt(tMs: Ms, mediaDurationMs: Ms, trackId: string, placement: Cue['placement']): Cue {
  const start = Math.max(0, Math.min(Math.round(tMs), Math.max(0, mediaDurationMs - 1000)));
  const end = Math.min(mediaDurationMs > 0 ? mediaDurationMs : start + 1000, start + 1000);
  return {
    id: uid('cue'),
    trackId,
    startMs: start,
    endMs: Math.max(start + 1, end),
    text: '',
    source: { kind: 'original' },
    placement: { ...placement, allowedSlots: [...placement.allowedSlots] },
  };
}

/** 把字幕移动到另一轨：目标轨内不得与其他句重叠（跨轨交叠不受影响）。 */
export function moveCueToTrack(cues: readonly Cue[], cueId: string, trackId: string, mediaDurationMs: Ms): OpResult {
  const target = cues.find((c) => c.id === cueId);
  if (!target) return { ok: false, error: '未找到要移动的字幕' };
  if (target.trackId === trackId) return { ok: true, cues: [...cues] };
  const candidate: Cue = { ...target, trackId };
  const targetTrackCues = cues.filter((c) => c.trackId === trackId);
  const issues = validateCueInterval(candidate, targetTrackCues, mediaDurationMs);
  if (issues.length > 0) return { ok: false, error: `无法移到该轨：${issues[0].message}` };
  return { ok: true, cues: sortCuesByStart(cues.map((c) => (c.id === cueId ? candidate : c))) };
}

/* ------------------------------------------------------------------ */
/* 字幕轨管理                                                           */
/* ------------------------------------------------------------------ */

export interface TrackOpResult {
  ok: boolean;
  tracks?: Track[];
  error?: string;
}

/** 新增一条字幕轨（名称唯一性由 UI 提示，不强制）。 */
export function addTrack(tracks: readonly Track[], name?: string): { tracks: Track[]; track: Track } {
  const track: Track = {
    id: uid('track'),
    name: name?.trim() || `轨 ${tracks.length + 1}`,
    color: TRACK_COLORS[tracks.length % TRACK_COLORS.length],
  };
  return { tracks: [...tracks, track], track };
}

export function renameTrack(tracks: readonly Track[], trackId: string, name: string): TrackOpResult {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: '轨名称不能为空' };
  if (!tracks.some((t) => t.id === trackId)) return { ok: false, error: '未找到要重命名的轨' };
  return { ok: true, tracks: tracks.map((t) => (t.id === trackId ? { ...t, name: trimmed } : t)) };
}

/** 删除字幕轨：仅当轨上没有任何字幕；至少保留一条轨。 */
export function deleteTrack(tracks: readonly Track[], cues: readonly Cue[], trackId: string): TrackOpResult {
  if (tracks.length <= 1) return { ok: false, error: '至少保留一条字幕轨' };
  if (!tracks.some((t) => t.id === trackId)) return { ok: false, error: '未找到要删除的轨' };
  const count = cues.filter((c) => c.trackId === trackId).length;
  if (count > 0) return { ok: false, error: `该轨上还有 ${count} 条字幕，请先删除或移动它们` };
  return { ok: true, tracks: tracks.filter((t) => t.id !== trackId) };
}

/** 给文档打上一个新的已确认修订号。 */
export function bumpRevision(doc: ProjectDoc, patch: Partial<ProjectDoc>): ProjectDoc {
  return { ...doc, ...patch, revision: doc.revision + 1, updatedAt: Date.now() };
}
