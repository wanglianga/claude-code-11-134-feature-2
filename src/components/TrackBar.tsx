import { useState } from 'react';
import type { Track } from '../core/types';

interface TrackBarProps {
  tracks: Track[];
  cueCountByTrack: Map<string, number>;
  /** 当前新建字幕落入的轨 */
  activeTrackId: string | null;
  onSelectTrack: (trackId: string) => void;
  onAddTrack: () => void;
  onRenameTrack: (trackId: string, name: string) => string | null;
  onDeleteTrack: (trackId: string) => string | null;
}

/** 字幕轨管理条：选择/新增/重命名/删除轨（删除仅限空轨，至少保留一轨）。 */
export function TrackBar({ tracks, cueCountByTrack, activeTrackId, onSelectTrack, onAddTrack, onRenameTrack, onDeleteTrack }: TrackBarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const commitRename = (trackId: string) => {
    const err = onRenameTrack(trackId, draft);
    if (err) {
      setError(err);
      return;
    }
    setEditingId(null);
    setError(null);
  };

  return (
    <div className="track-bar" data-testid="track-bar">
      <div className="track-bar-list">
        {tracks.map((t) => {
          const count = cueCountByTrack.get(t.id) ?? 0;
          const active = t.id === activeTrackId;
          return (
            <div
              key={t.id}
              className={`track-item ${active ? 'active' : ''}`}
              data-testid="track-item"
              data-track-id={t.id}
              style={{ borderColor: t.color }}
              onClick={() => onSelectTrack(t.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSelectTrack(t.id);
              }}
              title={`${t.name} · ${count} 句（点击设为新建字幕的默认轨）`}
            >
              <span className="track-chip" style={{ background: t.color }} />
              {editingId === t.id ? (
                <input
                  className="track-rename-input"
                  data-testid="track-rename-input"
                  value={draft}
                  autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => commitRename(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(t.id);
                    if (e.key === 'Escape') {
                      setEditingId(null);
                      setError(null);
                    }
                  }}
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <span className="track-item-name" onDoubleClick={() => { setEditingId(t.id); setDraft(t.name); }}>
                  {t.name}
                </span>
              )}
              <span className="track-item-count">{count}</span>
              <button
                type="button"
                className="icon-btn icon-btn-xs"
                title="重命名轨"
                data-testid="btn-rename-track"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingId(t.id);
                  setDraft(t.name);
                }}
              >
                ✎
              </button>
              <button
                type="button"
                className="icon-btn icon-btn-xs icon-btn-danger"
                title={count > 0 ? `轨上还有 ${count} 条字幕，不能删除` : tracks.length <= 1 ? '至少保留一条轨' : '删除该空轨'}
                data-testid="btn-delete-track"
                disabled={count > 0 || tracks.length <= 1}
                onClick={(e) => {
                  e.stopPropagation();
                  const err = onDeleteTrack(t.id);
                  if (err) setError(err);
                  else setError(null);
                }}
              >
                ✕
              </button>
            </div>
          );
        })}
        <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-add-track" onClick={onAddTrack}>
          ＋ 新增轨
        </button>
      </div>
      {error && (
        <div className="field-error" data-testid="track-bar-error">
          {error}
        </div>
      )}
    </div>
  );
}
