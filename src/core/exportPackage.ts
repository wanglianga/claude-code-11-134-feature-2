/**
 * 本题规定的 JSON 字幕包（schemaVersion 2：多轨叠字）。
 * 文字、整数毫秒时间、断行、叠字分段与槽位绑定同一个已确认修订：
 * 导出函数只接收调用时刻捕获的文档快照与据此实测的布局，
 * 导出期间用户继续编辑产生的新修订不会进入该包。
 *
 * 包内保留完整时间分段与每个片段的实际槽位/矩形/位置依据，
 * verifyPackageSegments 可脱离应用「重读逐片段检查」，
 * 而不是只截取一个无冲突画面。
 */
import type { Cue, CueLayout, ProjectDoc } from './types';
import { FRAME_SIZES } from './types';
import { describeMeasurement } from './layout';
import { validateAllTracks } from './time';
import { computeStackLayout } from './stackDoc';
import type { AssignReason, LayoutFailure, SegmentLayout } from './stackLayout';

export const PACKAGE_FORMAT = 'cc-subtitle-workbench/package';
export const PACKAGE_SCHEMA_VERSION = 2;

export interface ExportCue {
  id: string;
  trackId: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  /** 原文（合并句保留 '\n' 硬换行；拆分句保留字素切分后的原文片段） */
  text: string;
  source: Cue['source'];
  /** 用户给定的叠字放置参数（横向固定位置、偏好/允许槽、锁定槽） */
  placement: Cue['placement'];
  layout: {
    lineCount: number;
    maxLines: number;
    overflow: boolean;
    lines: Array<{ text: string; widthPx: number }>;
  };
}

export interface ExportAssignment {
  cueId: string;
  slot: number;
  reason: AssignReason;
  cost: number;
  rect: { x: number; y: number; w: number; h: number };
}

export interface ExportSegment {
  startMs: number;
  endMs: number;
  activeCueIds: string[];
  ok: boolean;
  cost: number;
  assignments: ExportAssignment[];
  failure?: LayoutFailure;
}

export interface SubtitlePackage {
  format: typeof PACKAGE_FORMAT;
  schemaVersion: number;
  revisionId: string;
  revision: number;
  exportedAt: string;
  media: ProjectDoc['media'];
  tracks: ProjectDoc['tracks'];
  display: {
    aspect: string;
    frame: { width: number; height: number };
    fontFamilyId: string;
    fontString: string;
    fontSize: number;
    maxLines: number;
    lineHeightRatio: number;
    box: ProjectDoc['settings']['box'];
    stack: ProjectDoc['settings']['stack'];
  };
  measurement: ReturnType<typeof describeMeasurement>;
  timingRule: {
    unit: 'integer-ms';
    visibleCondition: 'startMs <= floor(currentTime*1000) < endMs';
    trackCount: number;
    intraTrackOverlapAllowed: false;
    crossTrackOverlapAllowed: true;
    adjacentEndpointsAllowed: true;
  };
  cues: ExportCue[];
  /** 多轨叠字布局：完整时间分段 + 每片段实际槽位与位置依据 */
  stackLayout: {
    strategy: 'retain';
    ok: boolean;
    totalCost: number;
    jumpCount: number;
    segments: ExportSegment[];
  };
  validation: {
    trackIssues: ReturnType<typeof validateAllTracks>;
    overflowCueIds: string[];
    layoutFailures: LayoutFailure[];
    /** 导出前对布局结果逐片段自检发现的问题（正常为空） */
    layoutVerifyIssues: string[];
    publishable: boolean;
  };
}

export interface BuildPackageInput {
  doc: ProjectDoc;
  layouts: Record<string, CueLayout>;
  fontReady: boolean;
  exportedAt?: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toExportSegment(seg: SegmentLayout): ExportSegment {
  return {
    startMs: seg.startMs,
    endMs: seg.endMs,
    activeCueIds: [...seg.activeCueIds],
    ok: seg.ok,
    cost: seg.cost,
    assignments: seg.assignments.map((a) => ({
      cueId: a.cueId,
      slot: a.slot,
      reason: a.reason,
      cost: a.cost,
      rect: { x: round2(a.rect.x), y: round2(a.rect.y), w: round2(a.rect.w), h: round2(a.rect.h) },
    })),
    ...(seg.failure ? { failure: seg.failure } : {}),
  };
}

export function buildExportPackage(input: BuildPackageInput): SubtitlePackage {
  const { doc, layouts, fontReady } = input;
  const frameSize = FRAME_SIZES[doc.settings.aspect] ?? FRAME_SIZES['16:9'];

  const trackIssues = validateAllTracks(doc.tracks, doc.cues, doc.media?.durationMs ?? 0);
  const overflowCueIds = doc.cues.filter((c) => layouts[c.id]?.overflow).map((c) => c.id);

  // 叠字布局：与预览同一路径计算，并逐片段自检
  const stack = computeStackLayout(doc, layouts);
  const layoutFailures = stack.result.failures;
  const publishable =
    trackIssues.length === 0 && overflowCueIds.length === 0 && stack.result.ok && stack.verifyIssues.length === 0;

  const pkg: SubtitlePackage = {
    format: PACKAGE_FORMAT,
    schemaVersion: PACKAGE_SCHEMA_VERSION,
    revisionId: `rev-${doc.revision}`,
    revision: doc.revision,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    media: doc.media ? { ...doc.media } : null,
    tracks: doc.tracks.map((t) => ({ ...t })),
    display: {
      aspect: doc.settings.aspect,
      frame: frameSize,
      fontFamilyId: doc.settings.fontFamilyId,
      fontString: layouts[doc.cues[0]?.id ?? '']?.fontString ?? '',
      fontSize: doc.settings.fontSize,
      maxLines: doc.settings.maxLines,
      lineHeightRatio: doc.settings.lineHeightRatio,
      box: { ...doc.settings.box },
      stack: { ...doc.settings.stack, slotTops: [...doc.settings.stack.slotTops] },
    },
    measurement: describeMeasurement(doc.settings, fontReady),
    timingRule: {
      unit: 'integer-ms',
      visibleCondition: 'startMs <= floor(currentTime*1000) < endMs',
      trackCount: doc.tracks.length,
      intraTrackOverlapAllowed: false,
      crossTrackOverlapAllowed: true,
      adjacentEndpointsAllowed: true,
    },
    cues: doc.cues.map((cue) => {
      const layout = layouts[cue.id];
      return {
        id: cue.id,
        trackId: cue.trackId,
        startMs: cue.startMs,
        endMs: cue.endMs,
        durationMs: cue.endMs - cue.startMs,
        text: cue.text,
        source: cue.source,
        placement: { ...cue.placement, allowedSlots: [...cue.placement.allowedSlots] },
        layout: {
          lineCount: layout?.lineCount ?? 0,
          maxLines: doc.settings.maxLines,
          overflow: layout?.overflow ?? false,
          lines: (layout?.lines ?? []).map((l) => ({ text: l.text, widthPx: round2(l.width) })),
        },
      };
    }),
    stackLayout: {
      strategy: stack.result.strategy,
      ok: stack.result.ok,
      totalCost: stack.result.totalCost,
      jumpCount: stack.result.jumpCount,
      segments: stack.result.segments.map(toExportSegment),
    },
    validation: {
      trackIssues,
      overflowCueIds,
      layoutFailures,
      layoutVerifyIssues: stack.verifyIssues,
      publishable,
    },
  };
  return pkg;
}

/**
 * 重读字幕包并逐片段检查（不依赖应用状态）：
 * 活动集合由包内字幕时间重算并与分段记录比对；每个分配核对槽号合法、
 * 框落在画幅内、横向相交的框保持指定垂直间距；代价与跳位数复算一致。
 * 容差 0.02px 吸收包内两位小数宽度的舍入。
 */
export function verifyPackageSegments(pkg: SubtitlePackage): string[] {
  const issues: string[] = [];
  const EPS = 0.02;
  const frame = pkg.display.frame;
  const slotTops = pkg.display.stack.slotTops;
  const gap = pkg.display.stack.minGapYPx;
  const cueById = new Map(pkg.cues.map((c) => [c.id, c]));

  // 由包内字幕时间重算期望分段
  const bounds = new Set<number>();
  for (const c of pkg.cues) {
    bounds.add(c.startMs);
    bounds.add(c.endMs);
  }
  const sorted = [...bounds].sort((a, b) => a - b);
  const expected: Array<{ startMs: number; endMs: number; active: string[] }> = [];
  for (let i = 0; i + 1 < sorted.length; i += 1) {
    const t = sorted[i];
    const active = pkg.cues
      .filter((c) => c.startMs <= t && t < c.endMs)
      .map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs }))
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id))
      .map((c) => c.id);
    expected.push({ startMs: t, endMs: sorted[i + 1], active });
  }

  if (pkg.stackLayout.segments.length !== expected.length) {
    issues.push(`分段数不一致：按字幕时间重算为 ${expected.length}，包内记录 ${pkg.stackLayout.segments.length}`);
    return issues;
  }

  let totalCost = 0;
  let jumps = 0;
  let prevSlots = new Map<string, number>();

  pkg.stackLayout.segments.forEach((seg, i) => {
    const exp = expected[i];
    const tag = `片段 ${i} [${seg.startMs},${seg.endMs})`;
    if (seg.startMs !== exp.startMs || seg.endMs !== exp.endMs) {
      issues.push(`${tag} 边界与字幕时间重算结果 [${exp.startMs},${exp.endMs}) 不一致`);
    }
    const gotActive = [...seg.activeCueIds].sort();
    const expActive = [...exp.active].sort();
    if (gotActive.join('|') !== expActive.join('|')) {
      issues.push(`${tag} 活动集合不一致：记录 {${gotActive.join(',')}}，重算 {${expActive.join(',')}}`);
    }
    if (!seg.ok) {
      if (!seg.failure || seg.failure.reasons.length === 0) issues.push(`${tag} 不可行但缺少具体冲突说明`);
      prevSlots = new Map();
      return;
    }
    const assignedIds = seg.assignments.map((a) => a.cueId).sort();
    if (assignedIds.join('|') !== gotActive.join('|')) {
      issues.push(`${tag} 分配未覆盖全部活动字幕（活动 {${gotActive.join(',')}}，分配 {${assignedIds.join(',')}}）`);
    }
    for (const a of seg.assignments) {
      const cue = cueById.get(a.cueId);
      if (!cue) {
        issues.push(`${tag} 分配了包内不存在的字幕 ${a.cueId}`);
        continue;
      }
      const effAllowed = cue.placement.lockedSlot != null ? [cue.placement.lockedSlot] : cue.placement.allowedSlots;
      if (!effAllowed.includes(a.slot)) {
        issues.push(`${tag} 「${cue.text.slice(0, 12) || a.cueId}」落在未被允许的槽 ${a.slot}（生效允许 [${effAllowed.join(', ')}]）`);
      }
      const top = slotTops[a.slot];
      if (top === undefined) {
        issues.push(`${tag} 「${a.cueId}」落在不存在的槽 ${a.slot}`);
        continue;
      }
      if (Math.abs(a.rect.y - top) > EPS) issues.push(`${tag} 「${a.cueId}」框顶边 ${a.rect.y} ≠ 槽 ${a.slot} 顶边 ${top}`);
      if (a.rect.x < -EPS || a.rect.x + a.rect.w > frame.width + EPS) {
        issues.push(`${tag} 「${a.cueId}」横向超出画幅（x=${a.rect.x}, w=${a.rect.w}, 画幅宽 ${frame.width}）`);
      }
      if (a.rect.y < -EPS || a.rect.y + a.rect.h > frame.height + EPS) {
        issues.push(`${tag} 「${a.cueId}」纵向超出画幅（y=${a.rect.y}, h=${a.rect.h}, 画幅高 ${frame.height}）`);
      }
      // 框尺寸与包内断行数据自洽
      const maxLineWidth = cue.layout.lines.reduce((m, l) => Math.max(m, l.widthPx), 0);
      const expectW = maxLineWidth + pkg.display.box.paddingX * 2;
      const lineHeight = Math.round(pkg.display.fontSize * pkg.display.lineHeightRatio);
      const expectH = cue.layout.lineCount * lineHeight + pkg.display.box.paddingY * 2;
      if (Math.abs(a.rect.w - expectW) > EPS + 0.01 || Math.abs(a.rect.h - expectH) > EPS + 0.01) {
        issues.push(`${tag} 「${a.cueId}」框尺寸 ${a.rect.w}×${a.rect.h} 与断行数据 ${expectW}×${expectH} 不一致`);
      }
      const expectCost = Math.abs(a.slot - cue.placement.preferredSlot);
      if (a.cost !== expectCost) issues.push(`${tag} 「${a.cueId}」代价记录 ${a.cost} ≠ 复算 ${expectCost}`);
    }
    for (let x = 0; x < seg.assignments.length; x += 1) {
      for (let y = x + 1; y < seg.assignments.length; y += 1) {
        const ra = seg.assignments[x].rect;
        const rb = seg.assignments[y].rect;
        const xOverlap = ra.x < rb.x + rb.w - EPS && rb.x < ra.x + ra.w - EPS;
        const yOverlap = ra.y < rb.y + rb.h + gap - EPS && rb.y < ra.y + ra.h + gap - EPS;
        if (xOverlap && yOverlap) {
          issues.push(
            `${tag} 「${seg.assignments[x].cueId}」与「${seg.assignments[y].cueId}」相碰（横向相交且垂直间距不足 ${gap}px）`,
          );
        }
      }
    }
    const segCost = seg.assignments.reduce((s, a) => s + a.cost, 0);
    if (segCost !== seg.cost) issues.push(`${tag} 代价合计 ${seg.cost} ≠ 复算 ${segCost}`);
    totalCost += segCost;
    for (const a of seg.assignments) {
      const prev = prevSlots.get(a.cueId);
      if (prev !== undefined && prev !== a.slot) jumps += 1;
    }
    prevSlots = new Map(seg.assignments.map((a) => [a.cueId, a.slot]));
  });

  if (totalCost !== pkg.stackLayout.totalCost) {
    issues.push(`总偏好代价不一致：记录 ${pkg.stackLayout.totalCost}，复算 ${totalCost}`);
  }
  if (jumps !== pkg.stackLayout.jumpCount) {
    issues.push(`跳位数不一致：记录 ${pkg.stackLayout.jumpCount}，复算 ${jumps}`);
  }
  const expectOk = pkg.stackLayout.segments.every((s) => s.ok);
  if (pkg.stackLayout.ok !== expectOk) issues.push(`整体可行性标记不一致`);
  return issues;
}

/** 触发浏览器下载 JSON 包。 */
export function downloadPackage(pkg: SubtitlePackage, filename?: string): void {
  const json = JSON.stringify(pkg, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? `subtitle-package-rev${pkg.revision}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
