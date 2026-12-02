import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDoc } from '../core/types';
import { DEFAULT_SETTINGS, FRAME_SIZES } from '../core/types';
import type { PlayerController } from '../hooks/usePlayer';
import type { CueLayout } from '../core/types';
import type { StackLayoutCompute } from '../core/stackDoc';
import { SubtitleCanvas, type ActiveBox } from './SubtitleCanvas';

interface PlayerStageProps {
  player: PlayerController;
  doc: ProjectDoc | null;
  layouts: Record<string, CueLayout>;
  stack: StackLayoutCompute | null;
  mediaUrl: string | null;
  showGuides: boolean;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 计算 object-fit:contain 下视频画面在舞台内的实际矩形。 */
export function containRect(stageW: number, stageH: number, videoW: number, videoH: number): Rect {
  if (stageW <= 0 || stageH <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  if (videoW <= 0 || videoH <= 0) return { x: 0, y: 0, width: stageW, height: stageH };
  const scale = Math.min(stageW / videoW, stageH / videoH);
  const width = videoW * scale;
  const height = videoH * scale;
  return { x: (stageW - width) / 2, y: (stageH - height) / 2, width, height };
}

export function PlayerStage({ player, doc, layouts, stack, mediaUrl, showGuides }: PlayerStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });

  const settings = doc?.settings ?? DEFAULT_SETTINGS;
  const frame = FRAME_SIZES[settings.aspect] ?? FRAME_SIZES['16:9'];

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setStageSize({ width: r.width, height: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const v = player.videoRef.current;
    if (!v) return;
    const onMeta = () => setVideoSize({ width: v.videoWidth || 0, height: v.videoHeight || 0 });
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('resize', onMeta);
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('resize', onMeta);
    };
  }, [player.videoRef]);

  // 新媒体 URL 载入后显式 load，确保 src 切换生效
  useEffect(() => {
    const v = player.videoRef.current;
    if (v && mediaUrl) v.load();
  }, [mediaUrl, player.videoRef]);

  const cssRect = useMemo(
    () => containRect(stageSize.width, stageSize.height, videoSize.width, videoSize.height),
    [stageSize, videoSize],
  );

  // 当前时刻所在片段（片段内部活动集合与位置恒定）
  const currentSegment = useMemo(() => {
    if (!stack) return null;
    const t = player.timeMs;
    return stack.result.segments.find((s) => s.startMs <= t && t < s.endMs) ?? null;
  }, [stack, player.timeMs]);

  const boxes: ActiveBox[] = useMemo(() => {
    if (!currentSegment || !currentSegment.ok) return [];
    return currentSegment.assignments.map((a) => ({
      cueId: a.cueId,
      layout: layouts[a.cueId],
      assignment: a,
    }));
  }, [currentSegment, layouts]);

  return (
    <div className="stage-shell">
      <div
        className="stage"
        ref={stageRef}
        data-testid="stage"
        style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
      >
        <video
          ref={player.videoRef}
          className="stage-video"
          src={mediaUrl ?? undefined}
          playsInline
          preload="metadata"
          data-testid="video-element"
        />
        <SubtitleCanvas frame={frame} settings={settings} boxes={boxes} showGuides={showGuides} cssRect={cssRect} />

        {player.seeking && (
          <div className="seeking-badge" data-testid="seeking-badge" role="status">
            <span className="spinner" /> 定位中…
          </div>
        )}

        {currentSegment && !currentSegment.ok && (
          <div className="layout-failure-badge" data-testid="layout-failure-badge" role="alert">
            ⚠ 当前片段叠字布局不可行（{currentSegment.activeCueIds.length} 句同时在屏）——详见「叠字布局」面板，未绘制任何字幕框
          </div>
        )}

        {!mediaUrl && (
          <div className="stage-empty" data-testid="stage-empty">
            <div className="stage-empty-icon">🎬</div>
            <p>尚未载入视频</p>
            <p className="muted">从右上角「导入本地视频」，或「生成 5 秒测试画面」开始</p>
          </div>
        )}

        {mediaUrl && !player.hasMedia && (
          <div className="stage-loading">媒体加载中…</div>
        )}
      </div>
    </div>
  );
}
