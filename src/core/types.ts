/**
 * 字幕工作台核心领域类型。
 * 所有时间一律使用「整数毫秒」；媒体时间来源固定为
 * Math.floor(HTMLMediaElement.currentTime * 1000)。
 */

export type Ms = number;

/** 画幅（字幕 Canvas 的逻辑坐标系比例） */
export type AspectRatioId = '16:9' | '9:16' | '1:1' | '4:3' | '21:9';

export interface FrameSize {
  width: number;
  height: number;
}

export const FRAME_SIZES: Record<AspectRatioId, FrameSize> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:3': { width: 1440, height: 1080 },
  '21:9': { width: 2520, height: 1080 },
};

/** 字幕框 / 文字显示参数（全部由用户给定，随工程与导出包保存） */
export interface BoxStyle {
  /** 字幕框左右边距占画幅宽度的比例（0..0.45），决定断行可用宽度 */
  marginXRatio: number;
  /** 框内左右内边距（逻辑像素） */
  paddingX: number;
  /** 框内上下内边距（逻辑像素） */
  paddingY: number;
  /** 框背景颜色（hex） */
  background: string;
  /** 框背景不透明度 0..1 */
  bgOpacity: number;
  /** 框圆角（逻辑像素） */
  radius: number;
  /** 文字颜色 */
  color: string;
  /** 是否启用文字阴影（提升可读性） */
  shadow: boolean;
}

export interface DisplaySettings {
  aspect: AspectRatioId;
  /** 对应 FONT_OPTIONS 的 id */
  fontFamilyId: string;
  /** 字号（逻辑像素，坐标系见 FRAME_SIZES） */
  fontSize: number;
  /** 最大显示行数；超过即报超限并阻止发布 */
  maxLines: number;
  /** 行高相对字号的倍数 */
  lineHeightRatio: number;
  box: BoxStyle;
  /** 多轨叠字布局：纵向槽与间距（用户给定，随工程与导出包保存） */
  stack: StackSettings;
}

/**
 * 多轨叠字布局的纵向槽设置。
 * 槽有固定像素顶边（逻辑坐标系），槽号 = slotTops 下标（整数）。
 */
export interface StackSettings {
  /** 各槽顶边的固定逻辑像素位置（升序） */
  slotTops: number[];
  /** 同时显示的框在横向相交时要求保持的最小垂直间距（逻辑像素） */
  minGapYPx: number;
}

/** 字幕轨：轨内区间互不重叠（父任务规则），跨轨允许时间交叠 */
export interface Track {
  id: string;
  name: string;
  /** 时间轴泳道与句表徽标颜色 */
  color: string;
}

export const TRACK_COLORS = ['#4f8cff', '#ffb020', '#3ecf8e', '#f26d6d', '#b678ff', '#22c1c3'];

/** 每条字幕的叠字放置参数（用户给定，随工程与导出包保存） */
export interface CuePlacement {
  /** 横向固定位置：锚点 + 逻辑像素偏移（左锚=框左缘，右锚=框右缘距画幅右缘，居中=框中心偏移） */
  xAnchor: 'left' | 'center' | 'right';
  xOffsetPx: number;
  /** 偏好纵向槽（槽号，整数） */
  preferredSlot: number;
  /** 允许的整数纵向槽集合（升序去重，非空） */
  allowedSlots: number[];
  /** 锁定槽：非空时允许集合被缩小为仅此一槽（锁仅缩小允许槽，仍与全部活动字幕合验） */
  lockedSlot: number | null;
}

/** 新字幕的默认放置参数（横向居中、偏好最底槽、允许全部槽、不锁定） */
export function defaultPlacement(slotCount: number): CuePlacement {
  const n = Math.max(1, Math.floor(slotCount));
  return {
    xAnchor: 'center',
    xOffsetPx: 0,
    preferredSlot: n - 1,
    allowedSlots: Array.from({ length: n }, (_, i) => i),
    lockedSlot: null,
  };
}

/**
 * 编辑时轻量校验（不裁剪到当前槽数）：
 * 允许集合去重排序、非空；锁定槽必须属于允许集合。
 * 越界槽号在此保留——槽集合恢复后用户意图仍然有效；
 * 布局计算时再用 normalizePlacement 裁剪到当前槽数。
 */
export function sanitizePlacement(p: CuePlacement): CuePlacement {
  let allowed = [...new Set(p.allowedSlots.filter((s) => Number.isInteger(s) && s >= 0))].sort((a, b) => a - b);
  if (allowed.length === 0) allowed = [0];
  const lockedSlot = p.lockedSlot != null && allowed.includes(p.lockedSlot) ? p.lockedSlot : null;
  return {
    xAnchor: p.xAnchor === 'left' || p.xAnchor === 'right' ? p.xAnchor : 'center',
    xOffsetPx: Number.isFinite(p.xOffsetPx) ? Math.round(p.xOffsetPx) : 0,
    preferredSlot: Number.isFinite(p.preferredSlot) ? Math.max(0, Math.round(p.preferredSlot)) : 0,
    allowedSlots: allowed,
    lockedSlot,
  };
}

/** 规范化放置参数：槽号裁剪到合法范围、允许集合非空、锁定槽必须属于允许集合。 */
export function normalizePlacement(p: CuePlacement, slotCount: number): CuePlacement {
  const n = Math.max(1, Math.floor(slotCount));
  const inRange = (s: number) => Number.isInteger(s) && s >= 0 && s < n;
  let allowed = [...new Set(p.allowedSlots.filter(inRange))].sort((a, b) => a - b);
  if (allowed.length === 0) allowed = Array.from({ length: n }, (_, i) => i);
  const preferredSlot = Math.min(n - 1, Math.max(0, Math.round(p.preferredSlot)));
  const lockedSlot = p.lockedSlot != null && allowed.includes(p.lockedSlot) ? p.lockedSlot : null;
  return {
    xAnchor: p.xAnchor === 'left' || p.xAnchor === 'right' ? p.xAnchor : 'center',
    xOffsetPx: Number.isFinite(p.xOffsetPx) ? Math.round(p.xOffsetPx) : 0,
    preferredSlot,
    allowedSlots: allowed,
    lockedSlot,
  };
}

/** 字幕来源关系：拆分出的子句保留 parent/root；合并记录两个原文句 */
export type CueSource =
  | { kind: 'original' }
  | {
      kind: 'split';
      parentId: string;
      rootId: string;
      /** 拆分时刻（严格内部整数毫秒） */
      splitTimeMs: Ms;
      /** 拆分所在的字素边界索引（左段字素个数） */
      graphemeIndex: number;
    }
  | { kind: 'merge'; childIds: string[] };

export interface Cue {
  id: string;
  /** 所属字幕轨；轨内区间互不重叠，跨轨允许时间交叠 */
  trackId: string;
  /** 入点（含），整数毫秒，>= 0 */
  startMs: Ms;
  /** 出点（不含），整数毫秒，> startMs */
  endMs: Ms;
  /** 原文；合并句以 '\n' 连接两段原文，绝不丢弃字符 */
  text: string;
  source: CueSource;
  /** 叠字放置参数：横向固定位置、偏好/允许纵向槽、锁定槽 */
  placement: CuePlacement;
}

export type MediaKind = 'generated-pattern' | 'imported' | 'sample';

export interface MediaInfo {
  name: string;
  /** 媒体实际时长（毫秒，来自 loadedmetadata）；未知为 0 */
  durationMs: Ms;
  kind: MediaKind;
  /** IndexedDB media store 中的 blob key */
  blobKey?: string;
  mime?: string;
  width?: number;
  height?: number;
}

/** 一个已恢复/编辑中的工程文档；revision 每完成一次原子提交 +1 */
export interface ProjectDoc {
  id: string;
  name: string;
  media: MediaInfo | null;
  settings: DisplaySettings;
  /** 字幕轨（有序）；每条轨内区间互不重叠，跨轨允许时间交叠 */
  tracks: Track[];
  /** 全部字幕（跨全部轨）；每条引用 tracks 中的 trackId */
  cues: Cue[];
  revision: number;
  updatedAt: number;
}

/** 断行后的一行（文本为字素拼接结果，宽度为实际测量值） */
export interface LayoutLine {
  text: string;
  width: number;
}

export interface CueLayout {
  cueId: string;
  /** 字素数组（Intl.Segmenter grapheme） */
  graphemes: string[];
  lines: LayoutLine[];
  /** 排版可用文本宽度（逻辑像素） */
  contentWidth: number;
  /** 最宽行宽度 */
  maxLineWidth: number;
  lineHeight: number;
  lineCount: number;
  /** lineCount > maxLines */
  overflow: boolean;
  /** 测量时字体是否已就绪（false 表示用回退字体的临时测量） */
  fontReady: boolean;
  /** 实际用于测量的 canvas font 字符串 */
  fontString: string;
}

export const DEFAULT_SETTINGS: DisplaySettings = {
  aspect: '16:9',
  fontFamilyId: 'noto-sans-sc',
  fontSize: 46,
  maxLines: 2,
  lineHeightRatio: 1.4,
  box: {
    marginXRatio: 0.06,
    paddingX: 28,
    paddingY: 14,
    background: '#000000',
    bgOpacity: 0.55,
    radius: 16,
    color: '#ffffff',
    shadow: true,
  },
  stack: {
    slotTops: [700, 820, 940],
    minGapYPx: 12,
  },
};

export interface FontOption {
  id: string;
  label: string;
  /** CSS/canvas font-family 栈 */
  stack: string;
  /** 首选家族名（用于 document.fonts.load 触发加载） */
  primaryFamily: string;
  /** 是否由本工程内置字体提供（@fontsource） */
  bundled: boolean;
}

export const FONT_OPTIONS: FontOption[] = [
  {
    id: 'noto-sans-sc',
    label: '思源黑体 Noto Sans SC（内置）',
    primaryFamily: '"Noto Sans SC"',
    stack:
      '"Noto Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
    bundled: true,
  },
  {
    id: 'system-sans',
    label: '系统黑体（无衬线）',
    primaryFamily: 'system-ui',
    stack: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
    bundled: false,
  },
  {
    id: 'system-serif',
    label: '系统宋体（衬线）',
    primaryFamily: '"Noto Serif CJK SC"',
    stack: '"Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "SimSun", "Times New Roman", serif',
    bundled: false,
  },
  {
    id: 'mono',
    label: '等宽字体',
    primaryFamily: 'Consolas',
    stack: '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", "Noto Sans Mono CJK SC", monospace',
    bundled: false,
  },
];

export function getFontOption(id: string): FontOption {
  return FONT_OPTIONS.find((f) => f.id === id) ?? FONT_OPTIONS[0];
}

/** 生成 canvas/CSS 共用的 font  shorthand（坐标系统逻辑像素） */
export function buildFontString(settings: DisplaySettings, weight = 500): string {
  const font = getFontOption(settings.fontFamilyId);
  return `${weight} ${settings.fontSize}px ${font.stack}`;
}
