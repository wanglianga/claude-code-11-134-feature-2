import type { Cue } from '../core/types';
import type { StackLayoutCompute } from '../core/stackDoc';
import type { AssignReason } from '../core/stackLayout';

interface LayoutStatusPanelProps {
  stack: StackLayoutCompute;
  cues: Cue[];
  timeMs: number;
}

const REASON_LABEL: Record<AssignReason, string> = {
  kept: '保留上段位置',
  placed: '本段新排（偏好代价最小）',
  resolved: '保留失败·全体重排',
};

/**
 * 叠字布局状态面板：逐片段列出活动集合、每句的实际槽位与位置依据、
 * 偏好代价与跳位数；不可行片段给出具体活动集合与冲突原因。
 */
export function LayoutStatusPanel({ stack, cues, timeMs }: LayoutStatusPanelProps) {
  const { result } = stack;
  const cueById = new Map(cues.map((c) => [c.id, c]));
  const current = result.segments.find((s) => s.startMs <= timeMs && timeMs < s.endMs) ?? null;

  return (
    <section className="panel layout-status" data-testid="layout-status">
      <h3>
        叠字布局（保留法）
        <span className={`layout-ok-tag ${result.ok ? 'ok' : 'bad'}`} data-testid="layout-ok-tag">
          {result.ok ? '全部片段可行' : `${result.failures.length} 个片段不可行`}
        </span>
      </h3>
      <p className="layout-strategy-note">
        策略：跨片段保留仍合法的位置，新增句按「偏好代价最小、槽号最小」补排；保留失败则放开全体求
        「偏好距离总和最小」的可行解（平局按字幕身份与槽号稳定裁决）。
      </p>
      <p className="layout-totals" data-testid="layout-totals">
        共 {result.segments.length} 个时间分段 · 总偏好代价 <strong data-testid="layout-total-cost">{result.totalCost}</strong> · 跳位数{' '}
        <strong data-testid="layout-jump-count">{result.jumpCount}</strong>
      </p>

      {current && (
        <div className="layout-current" data-testid="layout-current">
          <div className="layout-current-head">
            当前片段 [{current.startMs}, {current.endMs}) · 活动 {current.activeCueIds.length} 句 · 段代价 {current.cost}
          </div>
          {current.ok ? (
            <table className="layout-table">
              <thead>
                <tr>
                  <th>字幕</th>
                  <th>槽</th>
                  <th>框位置</th>
                  <th>代价</th>
                  <th>位置依据</th>
                </tr>
              </thead>
              <tbody>
                {current.assignments.map((a) => {
                  const cue = cueById.get(a.cueId);
                  return (
                    <tr key={a.cueId} data-testid="layout-row" data-cue-id={a.cueId}>
                      <td className="preview-text">{(cue?.text ?? a.cueId).replace(/\n/g, ' ⏎ ').slice(0, 14) || a.cueId}</td>
                      <td className="mono" data-testid={`slot-${a.cueId}`}>{a.slot}</td>
                      <td className="mono">
                        ({Math.round(a.rect.x)}, {Math.round(a.rect.y)}) {Math.round(a.rect.w)}×{Math.round(a.rect.h)}
                      </td>
                      <td className="mono">{a.cost}</td>
                      <td data-testid={`reason-${a.cueId}`}>{REASON_LABEL[a.reason]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="layout-failure" data-testid="layout-failure">
              <strong>本片段找不到完整位置（未省略字幕、未把框挤出画幅）：</strong>
              <ul>
                {current.failure?.reasons.map((r, i) => (
                  <li key={i} data-testid="layout-failure-reason">{r}</li>
                ))}
              </ul>
              <div className="layout-failure-active">
                活动集合：
                {current.failure?.active.map((a) => (
                  <span key={a.cueId} className="tag tag-warn" data-testid="layout-failure-active">
                    {a.textPreview || a.cueId}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <details className="layout-all" data-testid="layout-all">
        <summary>全部时间分段（{result.segments.length}）</summary>
        <table className="layout-table">
          <thead>
            <tr>
              <th>片段</th>
              <th>区间 [起, 止)</th>
              <th>活动集合</th>
              <th>槽位分配</th>
              <th>代价</th>
            </tr>
          </thead>
          <tbody>
            {result.segments.map((seg) => (
              <tr key={seg.index} className={seg.ok ? '' : 'row-invalid'} data-testid="layout-segment-row" data-segment-index={seg.index}>
                <td className="mono">#{seg.index}</td>
                <td className="mono">
                  {seg.startMs}–{seg.endMs}
                </td>
                <td>{seg.activeCueIds.length === 0 ? <span className="muted">（空）</span> : seg.activeCueIds.length + ' 句'}</td>
                <td className="mono" data-testid={`segment-slots-${seg.index}`}>
                  {seg.ok
                    ? seg.assignments.map((a) => `${(cueById.get(a.cueId)?.text ?? a.cueId).slice(0, 6) || a.cueId}→槽${a.slot}`).join('；')
                    : '不可行'}
                </td>
                <td className="mono">{seg.cost}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
