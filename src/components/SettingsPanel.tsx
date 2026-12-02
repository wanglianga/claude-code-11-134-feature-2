import type { AspectRatioId, DisplaySettings, StackSettings } from '../core/types';
import { FONT_OPTIONS, FRAME_SIZES } from '../core/types';

interface SettingsPanelProps {
  settings: DisplaySettings;
  onChange: (patch: Partial<DisplaySettings>, coalesceKey?: string) => void;
  onBoxChange: (patch: Partial<DisplaySettings['box']>, coalesceKey?: string) => void;
  onStackChange: (patch: Partial<StackSettings>) => void;
  /** 滑块连续拖动结束：结束合并，使整次拖动只占一条撤销记录 */
  onCoalesceEnd: () => void;
  fontReady: boolean;
  showGuides: boolean;
  onToggleGuides: (show: boolean) => void;
}

const ASPECTS: AspectRatioId[] = ['16:9', '9:16', '1:1', '4:3', '21:9'];

function RangeRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  testId: string;
  onChange: (v: number) => void;
  onCommitEnd?: () => void;
}) {
  return (
    <label className="range-row">
      <span className="range-label">
        {props.label}
        <output>
          {props.value}
          {props.unit ?? ''}
        </output>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        data-testid={props.testId}
        onChange={(e) => props.onChange(Number(e.target.value))}
        onPointerUp={props.onCommitEnd}
        onKeyUp={props.onCommitEnd}
        onBlur={props.onCommitEnd}
      />
    </label>
  );
}

/** 画幅 / 字幕框 / 字体 / 叠字槽位：全部由用户给定，随工程与导出包保存。 */
export function SettingsPanel({
  settings,
  onChange,
  onBoxChange,
  onStackChange,
  onCoalesceEnd,
  fontReady,
  showGuides,
  onToggleGuides,
}: SettingsPanelProps) {
  const box = settings.box;
  const stack = settings.stack;
  const frame = FRAME_SIZES[settings.aspect] ?? FRAME_SIZES['16:9'];

  const setSlotTop = (index: number, top: number) => {
    if (!Number.isFinite(top)) return;
    const next = stack.slotTops.map((t, i) => (i === index ? Math.round(top) : t));
    onStackChange({ slotTops: next });
  };
  const removeSlot = (index: number) => {
    if (stack.slotTops.length <= 1) return;
    onStackChange({ slotTops: stack.slotTops.filter((_, i) => i !== index) });
  };
  const addSlot = () => {
    const last = stack.slotTops[stack.slotTops.length - 1] ?? 0;
    const candidate = Math.min(frame.height - 1, last + 120);
    onStackChange({ slotTops: [...stack.slotTops, candidate].sort((a, b) => a - b) });
  };

  return (
    <div className="panel settings-panel" data-testid="settings-panel">
      <h3>画幅与字幕样式</h3>

      <label className="select-row">
        <span className="field-label">画幅（Canvas 逻辑坐标系）</span>
        <select
          data-testid="select-aspect"
          value={settings.aspect}
          onChange={(e) => onChange({ aspect: e.target.value as AspectRatioId })}
        >
          {ASPECTS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>

      <label className="select-row">
        <span className="field-label">字体（字体就绪后实际测量）</span>
        <select
          data-testid="select-font"
          value={settings.fontFamilyId}
          onChange={(e) => onChange({ fontFamilyId: e.target.value })}
        >
          {FONT_OPTIONS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <span className={`font-status ${fontReady ? 'ready' : 'loading'}`} data-testid="font-status">
          {fontReady ? '● 字体已就绪，已实测' : '○ 字体加载中，暂用回退测量…'}
        </span>
      </label>

      <RangeRow
        label="字号（逻辑像素，1080 高坐标系）"
        value={settings.fontSize}
        min={20}
        max={120}
        unit="px"
        testId="range-fontsize"
        onChange={(v) => onChange({ fontSize: v }, 'settings:fontSize')}
        onCommitEnd={onCoalesceEnd}
      />

      <label className="select-row">
        <span className="field-label">最大行数（超限只报告并阻止发布）</span>
        <select
          data-testid="select-maxlines"
          value={settings.maxLines}
          onChange={(e) => onChange({ maxLines: Number(e.target.value) })}
        >
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n} 行
            </option>
          ))}
        </select>
      </label>

      <div className="settings-divider">字幕框</div>

      <RangeRow
        label="左右边距（占画幅宽）"
        value={Math.round(box.marginXRatio * 100)}
        min={0}
        max={40}
        unit="%"
        testId="range-margin-x"
        onChange={(v) => onBoxChange({ marginXRatio: v / 100 }, 'box:marginX')}
        onCommitEnd={onCoalesceEnd}
      />
      <RangeRow
        label="框内左右内边距"
        value={box.paddingX}
        min={0}
        max={80}
        unit="px"
        testId="range-padding-x"
        onChange={(v) => onBoxChange({ paddingX: v }, 'box:padX')}
        onCommitEnd={onCoalesceEnd}
      />
      <RangeRow
        label="框背景不透明度"
        value={Math.round(box.bgOpacity * 100)}
        min={0}
        max={100}
        unit="%"
        testId="range-bg-opacity"
        onChange={(v) => onBoxChange({ bgOpacity: v / 100 }, 'box:bgOp')}
        onCommitEnd={onCoalesceEnd}
      />

      <div className="color-row">
        <label className="color-field">
          框背景
          <input type="color" value={box.background} data-testid="color-box-bg" onChange={(e) => onBoxChange({ background: e.target.value })} />
        </label>
        <label className="color-field">
          文字颜色
          <input type="color" value={settings.box.color} data-testid="color-text" onChange={(e) => onBoxChange({ color: e.target.value })} />
        </label>
        <label className="check-field">
          <input
            type="checkbox"
            checked={box.shadow}
            data-testid="check-shadow"
            onChange={(e) => onBoxChange({ shadow: e.target.checked })}
          />
          文字阴影
        </label>
      </div>

      <div className="settings-divider">多轨叠字布局（保留法）</div>

      <div className="slot-editor" data-testid="slot-editor">
        <span className="field-label">纵向槽（槽号 = 下标，顶边为固定逻辑像素，画幅高 {frame.height}px）</span>
        {stack.slotTops.map((top, i) => (
          <div className="slot-row" key={i} data-testid="slot-row">
            <span className="slot-index">槽 {i}</span>
            <input
              type="number"
              className="slot-top-input"
              data-testid={`slot-top-${i}`}
              value={top}
              min={0}
              max={frame.height - 1}
              step={1}
              onChange={(e) => setSlotTop(i, Number(e.target.value))}
            />
            <span className="slot-unit">px 顶边</span>
            <button
              type="button"
              className="icon-btn icon-btn-xs icon-btn-danger"
              data-testid={`slot-remove-${i}`}
              disabled={stack.slotTops.length <= 1}
              title={stack.slotTops.length <= 1 ? '至少保留一个槽' : '删除该槽'}
              onClick={() => removeSlot(i)}
            >
              ✕
            </button>
          </div>
        ))}
        <div className="slot-actions">
          <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-add-slot" onClick={addSlot}>
            ＋ 添加槽
          </button>
          <label className="check-field">
            <input type="checkbox" data-testid="check-show-guides" checked={showGuides} onChange={(e) => onToggleGuides(e.target.checked)} />
            画面显示槽位参考线
          </label>
        </div>
      </div>

      <RangeRow
        label="框间最小垂直间距"
        value={stack.minGapYPx}
        min={0}
        max={120}
        unit="px"
        testId="range-min-gap-y"
        onChange={(v) => onStackChange({ minGapYPx: v })}
        onCommitEnd={onCoalesceEnd}
      />

      <p className="settings-note">
        断行由 Canvas 在字体就绪后实测：固定从左到右尽量装满，不拆字素；ASCII 词仅在自身宽过整行时逐字素拆。
        叠字布局采用「保留法」：跨片段保留仍合法的位置、只补排新增句，失败再放开全体求可行解；
        找不到完整位置时报告具体活动集合与冲突并阻止发布，不省略字幕、不把框挤出画幅。
      </p>
    </div>
  );
}
