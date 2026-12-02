import { useEffect, useState } from 'react';
import type { Cue, CuePlacement, Track } from '../core/types';
import { segmentGraphemes } from '../core/grapheme';

interface MsInputProps {
  value: number;
  label: string;
  testId: string;
  onCommit: (value: number) => string | null;
}

/** 整数毫秒输入：本地草稿，失焦/回车提交；失败回退并显示错误。 */
function MsInput({ value, label, testId, onCommit }: MsInputProps) {
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(String(value));
    setError(null);
  }, [value]);

  const commit = () => {
    const n = Number(draft);
    if (!/^-?\d+$/.test(draft.trim()) || !Number.isInteger(n)) {
      setError('必须是整数毫秒');
      setDraft(String(value));
      return;
    }
    const err = onCommit(n);
    if (err) {
      setError(err);
      setDraft(String(value));
    } else {
      setError(null);
    }
  };

  return (
    <label className="ms-input">
      <span className="ms-input-label">{label}</span>
      <input
        type="number"
        step={1}
        min={0}
        className={error ? 'invalid' : ''}
        value={draft}
        data-testid={testId}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(String(value));
            setError(null);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {error && <span className="field-error" data-testid={`${testId}-error`}>{error}</span>}
    </label>
  );
}

interface CueEditorProps {
  cue: Cue | null;
  tracks: Track[];
  slotTops: number[];
  timeMs: number;
  hasAdjacentNext: boolean;
  onTextChange: (cueId: string, text: string) => void;
  onTextBlur: () => void;
  onTimeCommit: (cueId: string, patch: { startMs?: number; endMs?: number }) => string | null;
  onSetEdgeFromTime: (cueId: string, edge: 'start' | 'end') => void;
  onSplit: (cueId: string) => void;
  onMergeNext: (cueId: string) => void;
  onPlacementChange: (cueId: string, patch: Partial<CuePlacement>) => void;
  onMoveTrack: (cueId: string, trackId: string) => string | null;
}

export function CueEditor({
  cue,
  tracks,
  slotTops,
  timeMs,
  hasAdjacentNext,
  onTextChange,
  onTextBlur,
  onTimeCommit,
  onSetEdgeFromTime,
  onSplit,
  onMergeNext,
  onPlacementChange,
  onMoveTrack,
}: CueEditorProps) {
  const [trackError, setTrackError] = useState<string | null>(null);

  if (!cue) {
    return (
      <div className="panel cue-editor-empty" data-testid="cue-editor-empty">
        <h3>字幕编辑</h3>
        <p className="muted">在句表或时间轴中选择一条字幕，即可编辑原文、整数毫秒入出点与叠字放置参数。</p>
      </div>
    );
  }

  const graphemeCount = segmentGraphemes(cue.text).length;
  const p = cue.placement;
  const locked = p.lockedSlot != null;

  const toggleAllowed = (slot: number) => {
    const has = p.allowedSlots.includes(slot);
    let next = has ? p.allowedSlots.filter((s) => s !== slot) : [...p.allowedSlots, slot].sort((a, b) => a - b);
    if (next.length === 0) next = [slot]; // 允许集合不能为空
    onPlacementChange(cue.id, { allowedSlots: next });
  };

  return (
    <div className="panel cue-editor" data-testid="cue-editor" data-cue-id={cue.id}>
      <h3>
        字幕编辑
        <span className="cue-id-tag" title="字幕 id">{cue.id.slice(0, 10)}</span>
      </h3>

      <label className="text-field">
        <span className="field-label">原文（换行即硬断行；合并以换行连接原文）</span>
        <textarea
          data-testid="cue-textarea"
          rows={4}
          value={cue.text}
          onChange={(e) => onTextChange(cue.id, e.target.value)}
          onBlur={onTextBlur}
          placeholder="输入字幕文字…"
        />
        <span className="field-meta">{graphemeCount} 个字素 · {cue.text.length} 个码元 · 组合字符按一个字素处理</span>
      </label>

      <div className="time-row">
        <MsInput
          label="入点 start (ms，含)"
          testId="input-start"
          value={cue.startMs}
          onCommit={(v) => onTimeCommit(cue.id, { startMs: v })}
        />
        <span className="time-duration">时长 {cue.endMs - cue.startMs}ms</span>
        <MsInput
          label="出点 end (ms，不含)"
          testId="input-end"
          value={cue.endMs}
          onCommit={(v) => onTimeCommit(cue.id, { endMs: v })}
        />
      </div>

      <div className="edge-now-row">
        <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-set-start-now" onClick={() => onSetEdgeFromTime(cue.id, 'start')}>
          入点 = 当前 {timeMs}ms
        </button>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-set-end-now" onClick={() => onSetEdgeFromTime(cue.id, 'end')}>
          出点 = 当前 {timeMs}ms
        </button>
      </div>

      <div className="settings-divider">叠字放置</div>

      <label className="select-row">
        <span className="field-label">所属轨（轨内不重叠，跨轨可交叠）</span>
        <select
          data-testid="select-cue-track"
          value={cue.trackId}
          onChange={(e) => {
            const err = onMoveTrack(cue.id, e.target.value);
            setTrackError(err);
          }}
        >
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        {trackError && (
          <span className="field-error" data-testid="move-track-error">
            {trackError}
          </span>
        )}
      </label>

      <div className="placement-row">
        <label className="select-row">
          <span className="field-label">横向固定位置</span>
          <select
            data-testid="select-x-anchor"
            value={p.xAnchor}
            onChange={(e) => onPlacementChange(cue.id, { xAnchor: e.target.value as CuePlacement['xAnchor'] })}
          >
            <option value="left">左对齐</option>
            <option value="center">居中</option>
            <option value="right">右对齐</option>
          </select>
        </label>
        <MsInput
          label="横向偏移 (px)"
          testId="input-x-offset"
          value={p.xOffsetPx}
          onCommit={(v) => {
            onPlacementChange(cue.id, { xOffsetPx: v });
            return null;
          }}
        />
      </div>

      <div className="placement-row">
        <label className="select-row">
          <span className="field-label">偏好纵向槽</span>
          <select
            data-testid="select-preferred-slot"
            value={p.preferredSlot}
            onChange={(e) => onPlacementChange(cue.id, { preferredSlot: Number(e.target.value) })}
          >
            {slotTops.map((top, i) => (
              <option key={i} value={i}>
                槽 {i}（顶边 {top}px）
              </option>
            ))}
            {p.preferredSlot >= slotTops.length && (
              <option value={p.preferredSlot}>槽 {p.preferredSlot}（当前槽数外，恢复后生效）</option>
            )}
          </select>
        </label>
      </div>

      <div className="slot-check-row" data-testid="allowed-slots">
        <span className="field-label">允许的纵向槽集合</span>
        <div className="slot-checks">
          {slotTops.map((top, i) => (
            <label key={i} className={`slot-check ${p.allowedSlots.includes(i) ? 'on' : ''}`}>
              <input
                type="checkbox"
                data-testid={`allowed-slot-${i}`}
                checked={p.allowedSlots.includes(i)}
                onChange={() => toggleAllowed(i)}
              />
              槽 {i} <em>({top}px)</em>
            </label>
          ))}
        </div>
      </div>

      <div className="lock-row">
        <label className="check-field">
          <input
            type="checkbox"
            data-testid="check-lock-slot"
            checked={locked}
            onChange={(e) => {
              if (e.target.checked) {
                const slot = p.allowedSlots.includes(p.preferredSlot) ? p.preferredSlot : p.allowedSlots[0];
                onPlacementChange(cue.id, { lockedSlot: slot });
              } else {
                onPlacementChange(cue.id, { lockedSlot: null });
              }
            }}
          />
          锁定位置（锁仅缩小允许槽为单槽，仍与全部活动字幕合验）
        </label>
        {locked && (
          <select
            data-testid="select-locked-slot"
            value={p.lockedSlot ?? 0}
            onChange={(e) => onPlacementChange(cue.id, { lockedSlot: Number(e.target.value) })}
          >
            {p.allowedSlots.map((s) => (
              <option key={s} value={s}>
                槽 {s}{slotTops[s] !== undefined ? `（顶边 ${slotTops[s]}px）` : '（当前槽数外）'}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="edit-actions">
        <button type="button" className="btn btn-secondary" data-testid="btn-split-editor" onClick={() => onSplit(cue.id)}>
          ✂ 拆分（指定内部时刻 + 字素边界）
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="btn-merge-editor"
          onClick={() => onMergeNext(cue.id)}
          disabled={!hasAdjacentNext}
          title={hasAdjacentNext ? '与同轨时间相邻的下一句合并' : '仅当同轨存在端点相等且连续的下一句时可合并'}
        >
          ⇲ 与相邻下一句合并
        </button>
      </div>

      {cue.source.kind !== 'original' && (
        <div className="source-detail" data-testid="source-detail">
          来源关系：
          {cue.source.kind === 'split' && (
            <span>
              由句 <code>{cue.source.parentId}</code> 在 {cue.source.splitTimeMs}ms、字素边界 {cue.source.graphemeIndex} 拆分（根句 <code>{cue.source.rootId}</code>）
            </span>
          )}
          {cue.source.kind === 'merge' && <span>由 {cue.source.childIds.map((id) => <code key={id}>{id}</code>).join('、')} 合并，原文以换行连接</span>}
        </div>
      )}
    </div>
  );
}
