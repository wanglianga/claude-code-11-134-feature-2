/** 题目规范样例工程与多轨叠字示例工程。 */
import type { ProjectDoc, Track } from './types';
import { DEFAULT_SETTINGS, defaultPlacement } from './types';

export const SAMPLE_MEDIA_DURATION_MS = 5000;
export const SAMPLE_BLOB_KEY = 'media:sample-pattern-5000';

/** 多轨叠字示例：媒体 12000ms，10 秒对白 + 其间 1 秒音效注，三个合法槽。 */
export const STACK_SAMPLE_DURATION_MS = 12000;
export const STACK_SAMPLE_BLOB_KEY = 'media:stack-sample-12000';

export const DIALOGUE_TRACK: Track = { id: 'track-dialogue', name: '对白', color: '#4f8cff' };
export const SFX_TRACK: Track = { id: 'track-sfx', name: '音效', color: '#ffb020' };

function baseDoc(id: string, name: string, tracks: Track[]): Omit<ProjectDoc, 'media' | 'cues'> {
  return {
    id,
    name,
    tracks,
    settings: {
      ...DEFAULT_SETTINGS,
      box: { ...DEFAULT_SETTINGS.box },
      stack: { ...DEFAULT_SETTINGS.stack, slotTops: [...DEFAULT_SETTINGS.stack.slotTops] },
    },
    revision: 1,
    updatedAt: Date.now(),
  };
}

/** 规范样例 A/B：媒体长 5000ms，单轨（对白），A=[0,1000)、B=[2000,3000)。 */
export function createSampleDoc(): ProjectDoc {
  const slotCount = DEFAULT_SETTINGS.stack.slotTops.length;
  return {
    ...baseDoc('project-sample-ab-5000', '规范示例 · A/B 拖动 5000ms', [{ ...DIALOGUE_TRACK }]),
    media: {
      name: '代码生成时间标记画面-5000ms.webm',
      durationMs: SAMPLE_MEDIA_DURATION_MS,
      kind: 'sample',
      blobKey: SAMPLE_BLOB_KEY,
      mime: 'video/webm',
      width: 1280,
      height: 720,
    },
    cues: [
      {
        id: 'cue-A',
        trackId: DIALOGUE_TRACK.id,
        startMs: 0,
        endMs: 1000,
        text: 'A 句：从零毫秒开始',
        source: { kind: 'original' },
        placement: defaultPlacement(slotCount),
      },
      {
        id: 'cue-B',
        trackId: DIALOGUE_TRACK.id,
        startMs: 2000,
        endMs: 3000,
        text: 'B 句：两秒位置的标记',
        source: { kind: 'original' },
        placement: defaultPlacement(slotCount),
      },
    ],
  };
}

/**
 * 多轨叠字示例（本题验证夹具）：
 *  - 媒体 12000ms；对白轨一句 [1000,11000) 的 10 秒长对白；
 *  - 音效轨一句 [5000,6000) 的 1 秒音效注（跨轨交叠允许）；
 *  - 三个合法槽（顶边 700/820/940，默认设置），对白偏好槽 2、音效偏好槽 0。
 * 期望布局（保留法）：对白全程固定槽 2，音效在 [5000,6000) 落槽 0，
 * 跳位数 0、偏好代价 0；把槽删到只剩一个时两框同在 → 不可行 → 阻止发布。
 */
export function createStackSampleDoc(): ProjectDoc {
  const slotCount = DEFAULT_SETTINGS.stack.slotTops.length;
  const all = Array.from({ length: slotCount }, (_, i) => i);
  return {
    ...baseDoc('project-stack-sample-12000', '多轨叠字示例 · 10s 对白 + 1s 音效', [
      { ...DIALOGUE_TRACK },
      { ...SFX_TRACK },
    ]),
    media: {
      name: '代码生成时间标记画面-12000ms.webm',
      durationMs: STACK_SAMPLE_DURATION_MS,
      kind: 'sample',
      blobKey: STACK_SAMPLE_BLOB_KEY,
      mime: 'video/webm',
      width: 1280,
      height: 720,
    },
    cues: [
      {
        id: 'cue-dialogue',
        trackId: DIALOGUE_TRACK.id,
        startMs: 1000,
        endMs: 11000,
        text: '长对白：这段对白持续十秒，短音效出现与消失都不应让它移动。',
        source: { kind: 'original' },
        placement: { xAnchor: 'center', xOffsetPx: 0, preferredSlot: 2, allowedSlots: all, lockedSlot: null },
      },
      {
        id: 'cue-sfx',
        trackId: SFX_TRACK.id,
        startMs: 5000,
        endMs: 6000,
        text: '音效：砰！',
        source: { kind: 'original' },
        placement: { xAnchor: 'center', xOffsetPx: 0, preferredSlot: 0, allowedSlots: all, lockedSlot: null },
      },
    ],
  };
}

/** 空白工程（导入视频后使用）：默认一条对白轨。 */
export function createEmptyDoc(name = '未命名工程'): ProjectDoc {
  return {
    ...baseDoc(
      `project-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      name,
      [{ ...DIALOGUE_TRACK }],
    ),
    media: null,
    cues: [],
  };
}
