/**
 * 旧版本持久化文档迁移（纯函数，可单测）。
 * 叠字布局版本之前的文档缺少 tracks / cue.trackId / cue.placement / settings.stack，
 * 且 box 带 align/topRatio/bottomRatio（已被槽位布局取代）。迁移后文档满足当前类型。
 */
import type { Cue, CuePlacement, DisplaySettings, ProjectDoc, StackSettings, Track } from './types';
import { DEFAULT_SETTINGS, defaultPlacement, normalizePlacement } from './types';

interface RawObject {
  [key: string]: unknown;
}

function asObject(v: unknown): RawObject {
  return v && typeof v === 'object' ? (v as RawObject) : {};
}

/** 迁移任意历史版本文档为当前结构；已是当前结构时原样返回（引用不变）。 */
export function migrateDoc(raw: ProjectDoc): ProjectDoc {
  const doc = raw as ProjectDoc & RawObject;
  const settings = asObject(doc.settings) as DisplaySettings & RawObject;
  const box = asObject(settings.box);
  const stackRaw = asObject(settings.stack);

  const stack: StackSettings = {
    slotTops:
      Array.isArray(stackRaw.slotTops) && stackRaw.slotTops.length > 0
        ? (stackRaw.slotTops as number[]).filter((n) => Number.isFinite(n)).map((n) => Math.round(n))
        : [...DEFAULT_SETTINGS.stack.slotTops],
    minGapYPx: Number.isFinite(stackRaw.minGapYPx) ? Math.round(stackRaw.minGapYPx as number) : DEFAULT_SETTINGS.stack.minGapYPx,
  };
  if (stack.slotTops.length === 0) stack.slotTops = [...DEFAULT_SETTINGS.stack.slotTops];
  stack.slotTops = [...stack.slotTops].sort((a, b) => a - b);

  const tracks: Track[] =
    Array.isArray(doc.tracks) && doc.tracks.length > 0
      ? doc.tracks.map((t, i) => ({
          id: typeof t?.id === 'string' && t.id ? t.id : `track-${i + 1}`,
          name: typeof t?.name === 'string' && t.name ? t.name : `轨 ${i + 1}`,
          color: typeof t?.color === 'string' && t.color ? t.color : '#4f8cff',
        }))
      : [{ id: 'track-dialogue', name: '对白', color: '#4f8cff' }];

  const slotCount = stack.slotTops.length;
  const trackIds = new Set(tracks.map((t) => t.id));
  const cues: Cue[] = (Array.isArray(doc.cues) ? doc.cues : []).map((c) => {
    const rawCue = c as Cue & RawObject;
    const placementRaw = asObject(rawCue.placement) as Partial<CuePlacement>;
    const placement = normalizePlacement(
      {
        xAnchor: placementRaw.xAnchor ?? 'center',
        xOffsetPx: Number.isFinite(placementRaw.xOffsetPx) ? (placementRaw.xOffsetPx as number) : 0,
        preferredSlot: Number.isFinite(placementRaw.preferredSlot)
          ? (placementRaw.preferredSlot as number)
          : defaultPlacement(slotCount).preferredSlot,
        allowedSlots: Array.isArray(placementRaw.allowedSlots) ? (placementRaw.allowedSlots as number[]) : [],
        lockedSlot: Number.isInteger(placementRaw.lockedSlot) ? (placementRaw.lockedSlot as number) : null,
      },
      slotCount,
    );
    return {
      ...rawCue,
      trackId: typeof rawCue.trackId === 'string' && trackIds.has(rawCue.trackId) ? rawCue.trackId : tracks[0].id,
      placement,
    };
  });

  const migratedSettings: DisplaySettings = {
    aspect: settings.aspect ?? DEFAULT_SETTINGS.aspect,
    fontFamilyId: settings.fontFamilyId ?? DEFAULT_SETTINGS.fontFamilyId,
    fontSize: Number.isFinite(settings.fontSize) ? settings.fontSize : DEFAULT_SETTINGS.fontSize,
    maxLines: Number.isFinite(settings.maxLines) ? settings.maxLines : DEFAULT_SETTINGS.maxLines,
    lineHeightRatio: Number.isFinite(settings.lineHeightRatio) ? settings.lineHeightRatio : DEFAULT_SETTINGS.lineHeightRatio,
    box: {
      marginXRatio: Number.isFinite(box.marginXRatio) ? (box.marginXRatio as number) : DEFAULT_SETTINGS.box.marginXRatio,
      paddingX: Number.isFinite(box.paddingX) ? (box.paddingX as number) : DEFAULT_SETTINGS.box.paddingX,
      paddingY: Number.isFinite(box.paddingY) ? (box.paddingY as number) : DEFAULT_SETTINGS.box.paddingY,
      background: typeof box.background === 'string' ? box.background : DEFAULT_SETTINGS.box.background,
      bgOpacity: Number.isFinite(box.bgOpacity) ? (box.bgOpacity as number) : DEFAULT_SETTINGS.box.bgOpacity,
      radius: Number.isFinite(box.radius) ? (box.radius as number) : DEFAULT_SETTINGS.box.radius,
      color: typeof box.color === 'string' ? box.color : DEFAULT_SETTINGS.box.color,
      shadow: typeof box.shadow === 'boolean' ? box.shadow : DEFAULT_SETTINGS.box.shadow,
    },
    stack,
  };

  return { ...doc, tracks, cues, settings: migratedSettings };
}
