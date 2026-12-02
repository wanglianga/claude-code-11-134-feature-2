import { useEffect, useRef } from 'react';
import type { Cue, Track } from '../core/types';
import { formatMs, sortCuesByStart } from '../core/time';

interface CueListProps {
  tracks: Track[];
  cues: Cue[];
  timeMs: number;
  visibleIds: Set<string>;
  selectedId: string | null;
  onSelect: (cueId: string, seek: boolean) => void;
  onSplit: (cueId: string) => void;
  onMergeNext: (cueId: string) => void;
  onDelete: (cueId: string) => void;
}

function sourceLabel(cue: Cue): string | null {
  if (cue.source.kind === 'split') return `拆分自 ${cue.source.parentId.slice(-6)}`;
  if (cue.source.kind === 'merge') return `合并 ${cue.source.childIds.length} 句`;
  return null;
}

export function CueList({ tracks, cues, timeMs, visibleIds, selectedId, onSelect, onSplit, onMergeNext, onDelete }: CueListProps) {
  const activeRowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [visibleIds]);

  if (cues.length === 0) {
    return (
      <div className="cue-list-empty" data-testid="cue-list-empty">
        还没有字幕。点击「＋ 新增字幕」，或载入规范示例 / 多轨叠字示例。
      </div>
    );
  }

  return (
    <div className="cue-list" data-testid="cue-list">
      {tracks.map((track) => {
        const own = sortCuesByStart(cues.filter((c) => c.trackId === track.id));
        if (own.length === 0) return null;
        return (
          <div className="cue-track-group" key={track.id} data-testid="cue-track-group" data-track-id={track.id}>
            <div className="cue-track-header" style={{ borderLeftColor: track.color }}>
              <span className="track-chip" style={{ background: track.color }} />
              <span className="track-name">{track.name}</span>
              <span className="track-count">{own.length} 句</span>
              <span className="track-time-hint">当前 {formatMs(timeMs)}</span>
            </div>
            <div className="cue-list-header">
              <span className="col-index">#</span>
              <span className="col-time">入–出 (ms)</span>
              <span className="col-text">原文</span>
              <span className="col-actions">操作</span>
            </div>
            {own.map((cue, i) => {
              const isActive = visibleIds.has(cue.id);
              const isSelected = cue.id === selectedId;
              const src = sourceLabel(cue);
              return (
                <div
                  key={cue.id}
                  ref={isActive ? activeRowRef : undefined}
                  className={['cue-row', isActive ? 'active' : '', isSelected ? 'selected' : ''].join(' ')}
                  data-testid="cue-row"
                  data-cue-id={cue.id}
                  onClick={() => onSelect(cue.id, true)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onSelect(cue.id, true);
                  }}
                >
                  <span className="col-index">{i + 1}</span>
                  <span className="col-time mono">
                    <span className={isActive ? 'time-live' : ''}>{cue.startMs}</span>
                    <span className="time-arrow">→</span>
                    <span className={isActive ? 'time-live' : ''}>{cue.endMs}</span>
                    <span className="time-ms-label">ms</span>
                  </span>
                  <span className="col-text">
                    <span className="cue-text-preview">{cue.text || <em className="muted">（空文本）</em>}</span>
                    {src && <span className="source-badge" title="来源关系已保存在工程与导出包中">{src}</span>}
                    {cue.placement.lockedSlot != null && (
                      <span className="lock-badge" title={`位置已锁定到槽 ${cue.placement.lockedSlot}（锁仅缩小允许槽）`}>
                        🔒槽{cue.placement.lockedSlot}
                      </span>
                    )}
                    {isActive && <span className="live-dot" title="当前画面正在显示" />}
                  </span>
                  <span className="col-actions" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="icon-btn" title="在严格字素边界拆分" onClick={() => onSplit(cue.id)} data-testid="btn-split-row">
                      ✂ 拆分
                    </button>
                    <button type="button" className="icon-btn" title="与同轨时间相邻的下一句合并（换行连接原文）" onClick={() => onMergeNext(cue.id)} data-testid="btn-merge-row">
                      ⇲ 合并下句
                    </button>
                    <button type="button" className="icon-btn icon-btn-danger" title="删除（可撤销）" onClick={() => onDelete(cue.id)} data-testid="btn-delete-row">
                      🗑
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
