/**
 * 文档 → 叠字布局引擎的桥接（纯函数）：
 * 由断行结果与显示参数算出每条字幕的框宽高与横向固定位置，
 * 组装保留法引擎输入；导出包自检与 UI 预览共用同一路径。
 */
import type { Cue, CueLayout, DisplaySettings, FrameSize, ProjectDoc } from './types';
import { FRAME_SIZES, normalizePlacement } from './types';
import { layoutRetain, verifyStackLayout, type RetainCue, type StackLayoutResult } from './stackLayout';

/** 每条字幕的文本框宽高：由当前字体与断行结果算出（最宽行 + 内边距）。 */
export function cueBoxSize(layout: CueLayout, settings: DisplaySettings): { width: number; height: number } {
  return {
    width: layout.maxLineWidth + settings.box.paddingX * 2,
    height: layout.lineCount * layout.lineHeight + settings.box.paddingY * 2,
  };
}

/** 由横向固定位置（锚点 + 偏移）算框左缘；夹取到画幅内并标记。 */
export function cueBoxX(
  placement: Cue['placement'],
  boxWidth: number,
  frameWidth: number,
): { x: number; clamped: boolean } {
  let x: number;
  if (placement.xAnchor === 'left') x = placement.xOffsetPx;
  else if (placement.xAnchor === 'right') x = frameWidth - boxWidth - placement.xOffsetPx;
  else x = (frameWidth - boxWidth) / 2 + placement.xOffsetPx;
  const clamped = Math.max(0, Math.min(x, Math.max(0, frameWidth - boxWidth)));
  return { x: clamped, clamped: clamped !== x };
}

/** 把文档字幕 + 断行布局转成叠字引擎输入（锁定在此应用：允许集合缩小为锁定槽）。 */
export function toRetainCues(doc: ProjectDoc, layouts: Record<string, CueLayout>, frame: FrameSize): RetainCue[] {
  const slotCount = doc.settings.stack.slotTops.length;
  return doc.cues.map((cue) => {
    const layout = layouts[cue.id];
    const placement = normalizePlacement(cue.placement, slotCount);
    const size = layout
      ? cueBoxSize(layout, doc.settings)
      : { width: doc.settings.box.paddingX * 2, height: doc.settings.box.paddingY * 2 };
    const { x, clamped } = cueBoxX(placement, size.width, frame.width);
    return {
      cueId: cue.id,
      textPreview: cue.text.replace(/\n/g, ' ⏎ ').slice(0, 24),
      width: size.width,
      height: size.height,
      x,
      xClamped: clamped,
      preferredSlot: placement.preferredSlot,
      // 锁仅缩小允许槽：生效允许集合 = 锁定槽（若有），否则用户给定集合
      allowedSlots: placement.lockedSlot != null ? [placement.lockedSlot] : placement.allowedSlots,
      startMs: cue.startMs,
      endMs: cue.endMs,
    };
  });
}

export interface StackLayoutCompute {
  result: StackLayoutResult;
  cues: RetainCue[];
  frame: FrameSize;
  /** 逐片段复检发现的问题（正常应为空；导出前防御性自检） */
  verifyIssues: string[];
}

/**
 * 计算整份文档的多轨叠字布局（保留法）。
 * 这是文档与显示参数的纯函数：改变字号、框宽、槽设置或任何时间都会
 * 产生全新计算，旧布局自然失效。
 */
export function computeStackLayout(doc: ProjectDoc, layouts: Record<string, CueLayout>): StackLayoutCompute {
  const frame = FRAME_SIZES[doc.settings.aspect] ?? FRAME_SIZES['16:9'];
  const input = {
    slotTops: doc.settings.stack.slotTops,
    frame,
    minGapYPx: doc.settings.stack.minGapYPx,
  };
  const cues = toRetainCues(doc, layouts, frame);
  const result = layoutRetain(cues, input);
  const verifyIssues = verifyStackLayout(cues, input, result);
  return { result, cues, frame, verifyIssues };
}
