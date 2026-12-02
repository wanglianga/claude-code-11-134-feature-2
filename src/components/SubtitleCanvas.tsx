import { useEffect, useRef } from 'react';
import type { CueLayout, DisplaySettings, FrameSize } from '../core/types';
import type { SlotAssignment } from '../core/stackLayout';

/** 一个待绘制的活动字幕框：断行结果 + 叠字布局给出的实际槽位矩形 */
export interface ActiveBox {
  cueId: string;
  layout: CueLayout | undefined;
  assignment: SlotAssignment;
}

interface SubtitleCanvasProps {
  frame: FrameSize;
  settings: DisplaySettings;
  /** 当前片段的全部活动框（由叠字布局给出；失败片段传空数组，不绘制任何字幕） */
  boxes: ActiveBox[];
  /** 是否绘制槽位参考线（槽顶边固定像素位置） */
  showGuides: boolean;
  /** 画布 CSS 盒在舞台中的位置（对齐 object-fit:contain 后的实际视频画面） */
  cssRect: { x: number; y: number; width: number; height: number };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * 字幕叠加 Canvas： backing store 使用用户给定画幅的逻辑坐标系，
 * CSS 尺寸对齐视频实际渲染矩形。同一时刻可能有多轨多条字幕同时活动，
 * 每个框绘制在叠字布局给出的实际槽位（固定像素顶边）上，
 * 与导出 JSON 中的 segments.assignments 同源。
 */
export function SubtitleCanvas({ frame, settings, boxes, showGuides, cssRect }: SubtitleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, frame.width, frame.height);

    // 槽位参考线（固定像素顶边）
    if (showGuides) {
      ctx.save();
      ctx.strokeStyle = 'rgba(79,140,255,0.55)';
      ctx.lineWidth = Math.max(1.5, frame.height / 720);
      ctx.setLineDash([frame.width / 96, frame.width / 128]);
      ctx.font = `600 ${Math.round(frame.height / 54)}px ui-monospace, Consolas, monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(120,170,255,0.9)';
      settings.stack.slotTops.forEach((top, i) => {
        ctx.beginPath();
        ctx.moveTo(0, top);
        ctx.lineTo(frame.width, top);
        ctx.stroke();
        ctx.fillText(`槽 ${i} · 顶边 ${top}px`, frame.width * 0.01, top - frame.height / 270);
      });
      ctx.restore();
    }

    const box = settings.box;
    for (const { layout, assignment } of boxes) {
      if (!layout || layout.lines.length === 0) continue;
      const rect = assignment.rect;
      const lineHeight = layout.lineHeight;

      // 字幕框背景
      ctx.save();
      roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, box.radius);
      ctx.globalAlpha = box.bgOpacity;
      ctx.fillStyle = box.background;
      ctx.fill();
      ctx.restore();

      // 超限红色描边（仅提示，不删字不缩字；发布在导出层被阻止）
      if (layout.overflow) {
        ctx.save();
        roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, box.radius);
        ctx.strokeStyle = '#ff4d4f';
        ctx.lineWidth = Math.max(3, frame.width / 640);
        ctx.stroke();
        ctx.restore();
      }

      // 文字（使用与测量完全相同的 font 字符串）
      ctx.save();
      ctx.font = layout.fontString;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = box.color;
      if (box.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = Math.max(2, frame.height / 220);
        ctx.shadowOffsetY = Math.max(1, frame.height / 260);
      }
      layout.lines.forEach((line, i) => {
        const y = rect.y + box.paddingY + lineHeight * (i + 0.5);
        ctx.fillText(line.text, rect.x + rect.w / 2, y);
      });
      ctx.restore();
    }
  }, [frame, settings, boxes, showGuides]);

  const style: React.CSSProperties =
    cssRect.width > 0 && cssRect.height > 0
      ? { left: cssRect.x, top: cssRect.y, width: cssRect.width, height: cssRect.height }
      : { left: 0, top: 0, width: '100%', height: '100%' };

  return (
    <canvas
      ref={canvasRef}
      className="subtitle-canvas"
      width={frame.width}
      height={frame.height}
      style={style}
      data-testid="subtitle-canvas"
      aria-hidden="true"
    />
  );
}
