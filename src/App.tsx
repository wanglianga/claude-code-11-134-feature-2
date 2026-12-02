import { useCallback, useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { PlayerStage } from './components/PlayerStage';
import { Transport } from './components/Transport';
import { Timeline } from './components/Timeline';
import { CueList } from './components/CueList';
import { CueEditor } from './components/CueEditor';
import { SettingsPanel } from './components/SettingsPanel';
import { DragPreviewDialog } from './components/DragPreviewDialog';
import { SplitDialog } from './components/SplitDialog';
import { ToastStack } from './components/ToastStack';
import { WelcomeOverlay } from './components/WelcomeOverlay';
import { TrackBar } from './components/TrackBar';
import { LayoutStatusPanel } from './components/LayoutStatusPanel';
import { useProjectStore } from './state/useProjectStore';
import { usePlayer } from './hooks/usePlayer';
import { useLayouts } from './hooks/useLayouts';
import {
  createSampleDoc,
  createEmptyDoc,
  createStackSampleDoc,
  SAMPLE_BLOB_KEY,
  STACK_SAMPLE_BLOB_KEY,
  STACK_SAMPLE_DURATION_MS,
} from './core/sample';
import { generatePatternVideo } from './core/testPattern';
import { loadProjectDoc, loadMediaBlob, saveMediaBlob } from './storage/idb';
import {
  splitCue,
  mergeCues,
  editCueTimes,
  deleteCue,
  findMergePair,
  createCueAt,
  moveCueToTrack,
  addTrack,
  renameTrack,
  deleteTrack,
  type SplitRequest,
} from './core/cues';
import { planDragBundle, assertPlanCommittable, type DragPlanBundle, type DragStrategy } from './core/drag';
import { buildExportPackage, downloadPackage, verifyPackageSegments } from './core/exportPackage';
import { computeLayouts } from './lib/layouts';
import { visibleCuesAt, sortCuesByStart, validateAllTracks } from './core/time';
import { migrateDoc } from './core/migrate';
import { defaultPlacement, sanitizePlacement } from './core/types';
import type { CuePlacement, DisplaySettings, MediaInfo, ProjectDoc, StackSettings } from './core/types';

export default function App() {
  const store = useProjectStore();
  const player = usePlayer();
  const { layouts, fontReady, stack } = useLayouts(store.doc);
  const fontReadyRef = useRef(fontReady);
  fontReadyRef.current = fontReady;
  const stackRef = useRef(stack);
  stackRef.current = stack;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [showGuides, setShowGuides] = useState(false);
  const [dragBundle, setDragBundle] = useState<DragPlanBundle | null>(null);
  const [splitCueId, setSplitCueId] = useState<string | null>(null);
  const [recoveryDoc, setRecoveryDoc] = useState<ProjectDoc | null>(null);
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [exporting, setExporting] = useState(false);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const mediaUrlRef = useRef<string | null>(null);

  const adoptMediaUrl = useCallback((url: string) => {
    if (mediaUrlRef.current && mediaUrlRef.current !== url) URL.revokeObjectURL(mediaUrlRef.current);
    mediaUrlRef.current = url;
    setMediaUrl(url);
  }, []);

  // 启动：读取 IndexedDB 中自动保存的工程用于恢复（旧版本文档先迁移）
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const saved = await loadProjectDoc();
        if (alive && saved) setRecoveryDoc(migrateDoc(saved));
      } catch {
        /* 无存储或读取失败时进入欢迎页 */
      } finally {
        if (alive) setBooting(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const durationMs = player.durationMs || store.doc?.media?.durationMs || 0;

  // 媒体元数据时长回写工程（静默，不产生修订）
  useEffect(() => {
    const d = store.doc;
    if (d && player.durationMs > 0 && d.media && d.media.durationMs !== player.durationMs) {
      store.mutateSilent({ media: { ...d.media, durationMs: player.durationMs } });
    }
  }, [player.durationMs, store]);

  const restoreDocMedia = useCallback(
    async (d: ProjectDoc) => {
      const key = d.media?.blobKey;
      if (!key) {
        setMediaUrl(null);
        return;
      }
      try {
        const blob = await loadMediaBlob(key);
        if (blob) {
          adoptMediaUrl(URL.createObjectURL(blob));
          return;
        }
      } catch {
        /* fallthrough */
      }
      setMediaUrl(null);
      store.toast('工程引用的媒体 Blob 未在 IndexedDB 中找到，请重新导入或生成测试画面', 'error');
    },
    [adoptMediaUrl, store],
  );

  // ---- 工程入口 ----
  const handleRecover = useCallback(async () => {
    if (!recoveryDoc) return;
    setBusy(true);
    setBusyLabel('正在恢复工程与媒体…');
    store.loadDocument(recoveryDoc);
    await restoreDocMedia(recoveryDoc);
    setRecoveryDoc(null);
    setSelectedId(null);
    setBusy(false);
    store.toast(`已恢复工程「${recoveryDoc.name}」（修订 #${recoveryDoc.revision}）`, 'success');
  }, [recoveryDoc, restoreDocMedia, store]);

  const handleDiscardRecovery = useCallback(() => {
    store.loadDocument(createEmptyDoc('未命名工程'));
    setRecoveryDoc(null);
    setMediaUrl(null);
    void store.discardStoredProject();
    store.toast('已新建空白工程', 'info');
  }, [store]);

  const handleImportFile = useCallback(
    async (file: File) => {
      const key = `media:import-${Date.now()}`;
      setBusy(true);
      setBusyLabel(`正在导入 ${file.name}…`);
      try {
        await saveMediaBlob(key, file).catch(() => undefined);
        adoptMediaUrl(URL.createObjectURL(file));
        const media: MediaInfo = {
          name: file.name,
          durationMs: 0,
          kind: 'imported',
          blobKey: key,
          mime: file.type || 'video/*',
        };
        const current = store.docRef.current;
        if (current) {
          store.mutateSilent({ media });
        } else {
          store.loadDocument({ ...createEmptyDoc(file.name.replace(/\.[^.]+$/, '') || '本地视频工程'), media });
        }
        setSelectedId(null);
        store.toast(`已导入本地视频：${file.name}`, 'success');
      } catch (err) {
        store.toast(`导入失败：${(err as Error).message}`, 'error');
      } finally {
        setBusy(false);
        setBusyLabel('');
      }
    },
    [adoptMediaUrl, store],
  );

  const handleGenerate = useCallback(async () => {
    setBusy(true);
    setBusyLabel('正在用 Canvas 录制 5000ms 时间标记画面（约 5 秒）…');
    try {
      const pattern = await generatePatternVideo({
        durationMs: 5000,
        onProgress: (r) => setBusyLabel(`录制时间标记画面 ${Math.round(r * 100)}%`),
      });
      const key = 'media:generated-pattern-5000';
      await saveMediaBlob(key, pattern.blob).catch(() => undefined);
      adoptMediaUrl(pattern.url);
      const media: MediaInfo = {
        name: '代码生成时间标记画面-5000ms.webm',
        durationMs: 5000,
        kind: 'generated-pattern',
        blobKey: key,
        mime: pattern.mime,
        width: pattern.width,
        height: pattern.height,
      };
      const current = store.docRef.current;
      if (current) {
        store.mutateSilent({ media });
      } else {
        store.loadDocument({ ...createEmptyDoc('代码生成测试画面'), media });
      }
      store.toast('代码生成的 5000ms 时间标记画面已载入', 'success');
    } catch (err) {
      store.toast(`生成测试画面失败：${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  }, [adoptMediaUrl, store]);

  /** 载入示例工程的通用流程：生成/复用标记画面 → 载入文档 */
  const loadSampleWithMedia = useCallback(
    async (blobKey: string, durationMsWanted: number, makeDoc: () => ProjectDoc, label: string) => {
      setBusy(true);
      setBusyLabel(`准备${label}（生成/读取 ${durationMsWanted}ms 标记画面）…`);
      try {
        let url: string;
        const cached = await loadMediaBlob(blobKey).catch(() => null);
        if (cached) {
          url = URL.createObjectURL(cached);
        } else {
          const pattern = await generatePatternVideo({
            durationMs: durationMsWanted,
            onProgress: (r) => setBusyLabel(`录制示例画面 ${Math.round(r * 100)}%`),
          });
          url = pattern.url;
          await saveMediaBlob(blobKey, pattern.blob).catch(() => undefined);
        }
        adoptMediaUrl(url);
        store.loadDocument(makeDoc());
        setRecoveryDoc(null);
        setSelectedId(null);
        setDragBundle(null);
        setSplitCueId(null);
        // 新媒体载入后天然从 0 开始，无需在 src 尚未提交时 seek（避免悬空定位态）
      } catch (err) {
        store.toast(`载入示例失败：${(err as Error).message}`, 'error');
      } finally {
        setBusy(false);
        setBusyLabel('');
      }
    },
    [adoptMediaUrl, store],
  );

  const handleLoadSample = useCallback(async () => {
    await loadSampleWithMedia(SAMPLE_BLOB_KEY, 5000, createSampleDoc, '规范示例');
    store.toast('规范示例已载入：A=[0,1000)、B=[2000,3000)；把 A 拖到 2500 可预览两种冲突策略', 'success');
  }, [loadSampleWithMedia, store]);

  const handleLoadStackSample = useCallback(async () => {
    await loadSampleWithMedia(STACK_SAMPLE_BLOB_KEY, STACK_SAMPLE_DURATION_MS, createStackSampleDoc, '多轨叠字示例');
    store.toast('多轨叠字示例已载入：10s 对白（槽 2）+ 1s 音效（槽 0），三槽；把槽删到只剩一个可复现不可行', 'success');
  }, [loadSampleWithMedia, store]);

  const handleNewProject = useCallback(() => {
    const d = createEmptyDoc('未命名工程');
    const current = store.docRef.current;
    if (current?.media) d.media = current.media; // 保留已载入媒体
    store.loadDocument(d);
    setSelectedId(null);
    setDragBundle(null);
    setSplitCueId(null);
    store.toast('已新建空白工程（当前媒体保留）', 'info');
  }, [store]);

  // ---- 字幕编辑 ----
  const handleSelect = useCallback(
    (cueId: string | null, seek = false) => {
      setSelectedId(cueId);
      if (seek && cueId) {
        const cue = store.docRef.current?.cues.find((c) => c.id === cueId);
        if (cue) player.seekTo(cue.startMs);
      }
    },
    [player, store],
  );

  const handleTextChange = useCallback(
    (cueId: string, text: string) => {
      const doc = store.docRef.current;
      if (!doc) return;
      store.commitPatch(
        { cues: doc.cues.map((c) => (c.id === cueId ? { ...c, text } : c)) },
        { coalesceKey: `text:${cueId}` },
      );
    },
    [store],
  );

  const handleTimeCommit = useCallback(
    (cueId: string, patch: { startMs?: number; endMs?: number }): string | null => {
      const doc = store.docRef.current;
      if (!doc) return '工程未加载';
      const limit = player.durationMs || doc.media?.durationMs || 0;
      const r = editCueTimes(doc.cues, cueId, patch, limit);
      if (!r.ok || !r.cues) return r.error ?? '时间不合法';
      store.commitPatch({ cues: r.cues });
      return null;
    },
    [player.durationMs, store],
  );

  const handleSetEdgeNow = useCallback(
    (cueId: string, edge: 'start' | 'end') => {
      const t = player.timeRef.current;
      const err = handleTimeCommit(cueId, edge === 'start' ? { startMs: t } : { endMs: t });
      if (err) store.toast(`无法把${edge === 'start' ? '入点' : '出点'}设为当前 ${t}ms：${err}`, 'error');
      else store.toast(`${edge === 'start' ? '入点' : '出点'}已设为当前播放时间 ${t}ms`, 'success');
    },
    [handleTimeCommit, player.timeRef, store],
  );

  const handleSplitConfirm = useCallback(
    (req: SplitRequest) => {
      const doc = store.docRef.current;
      if (!doc) return;
      const r = splitCue(doc.cues, req);
      if (!r.ok || !r.cues || !r.children) {
        store.toast(r.error ?? '拆分失败', 'error');
        return;
      }
      store.commitPatch({ cues: r.cues });
      setSplitCueId(null);
      setSelectedId(r.children[1].id);
      store.toast(`已在 ${req.splitMs}ms、字素边界 ${req.graphemeIndex} 拆分；两个子句保留来源关系`, 'success');
    },
    [store],
  );

  const handleMergeNext = useCallback(
    (cueId: string) => {
      const doc = store.docRef.current;
      if (!doc) return;
      const pair = findMergePair(doc.cues, cueId);
      if (!pair) {
        store.toast('只能合并同轨、时间相邻且轨内连续的两句（前句出点必须等于后句入点）', 'error');
        return;
      }
      const r = mergeCues(doc.cues, pair.earlier.id, pair.later.id);
      if (!r.ok || !r.cues) {
        store.toast(r.error ?? '合并失败', 'error');
        return;
      }
      store.commitPatch({ cues: r.cues });
      const merged = r.cues.find((c) => c.source.kind === 'merge' && c.source.childIds.includes(pair.earlier.id));
      if (merged) setSelectedId(merged.id);
      store.toast('已合并相邻句：两段原文以换行连接', 'success');
    },
    [store],
  );

  const handleDelete = useCallback(
    (cueId: string) => {
      const doc = store.docRef.current;
      if (!doc) return;
      const r = deleteCue(doc.cues, cueId);
      if (!r.ok || !r.cues) {
        store.toast(r.error ?? '删除失败', 'error');
        return;
      }
      store.commitPatch({ cues: r.cues });
      setSelectedId((cur) => (cur === cueId ? null : cur));
      store.toast('已删除字幕（Ctrl+Z 可撤销）', 'info');
    },
    [store],
  );

  // 新建字幕落入的轨：用户选择的轨若已不存在则回退到第一轨
  const effectiveActiveTrackId =
    store.doc && store.doc.tracks.some((t) => t.id === activeTrackId) ? activeTrackId : (store.doc?.tracks[0]?.id ?? null);

  const handleAddCue = useCallback(() => {
    const doc = store.docRef.current;
    if (!doc || !effectiveActiveTrackId) return;
    const cue = createCueAt(
      player.timeRef.current,
      durationMs,
      effectiveActiveTrackId,
      defaultPlacement(doc.settings.stack.slotTops.length),
    );
    store.commitPatch({ cues: sortCuesByStart([...doc.cues, cue]) });
    setSelectedId(cue.id);
  }, [durationMs, effectiveActiveTrackId, player.timeRef, store]);

  const handleSettingsChange = useCallback(
    (patch: Partial<DisplaySettings>, coalesceKey?: string) => {
      const doc = store.docRef.current;
      if (!doc) return;
      store.commitPatch(
        { settings: { ...doc.settings, ...patch } },
        coalesceKey ? { coalesceKey: `settings:${coalesceKey}` } : undefined,
      );
    },
    [store],
  );

  const handleBoxChange = useCallback(
    (patch: Partial<DisplaySettings['box']>, coalesceKey?: string) => {
      const doc = store.docRef.current;
      if (!doc) return;
      store.commitPatch(
        { settings: { ...doc.settings, box: { ...doc.settings.box, ...patch } } },
        coalesceKey ? { coalesceKey: `box:${coalesceKey}` } : undefined,
      );
    },
    [store],
  );

  /** 叠字槽位设置：只改设置；字幕的偏好/允许槽原样保留（布局计算时按当前槽数裁剪，槽恢复后意图仍有效）。 */
  const handleStackChange = useCallback(
    (patch: Partial<StackSettings>) => {
      const doc = store.docRef.current;
      if (!doc) return;
      const stackNext = { ...doc.settings.stack, ...patch };
      store.commitPatch({ settings: { ...doc.settings, stack: stackNext } });
    },
    [store],
  );

  /** 修改某句的叠字放置参数（横向位置 / 偏好槽 / 允许槽 / 锁定）。 */
  const handlePlacementChange = useCallback(
    (cueId: string, patch: Partial<CuePlacement>) => {
      const doc = store.docRef.current;
      if (!doc) return;
      store.commitPatch({
        cues: doc.cues.map((c) => (c.id === cueId ? { ...c, placement: sanitizePlacement({ ...c.placement, ...patch }) } : c)),
      });
    },
    [store],
  );

  const handleMoveTrack = useCallback(
    (cueId: string, trackId: string): string | null => {
      const doc = store.docRef.current;
      if (!doc) return '工程未加载';
      const limit = player.durationMs || doc.media?.durationMs || 0;
      const r = moveCueToTrack(doc.cues, cueId, trackId, limit);
      if (!r.ok || !r.cues) return r.error ?? '无法移动到该轨';
      store.commitPatch({ cues: r.cues });
      return null;
    },
    [player.durationMs, store],
  );

  // ---- 字幕轨管理 ----
  const handleAddTrack = useCallback(
    (name?: string) => {
      const doc = store.docRef.current;
      if (!doc) return;
      const { tracks, track } = addTrack(doc.tracks, name);
      store.commitPatch({ tracks });
      setActiveTrackId(track.id);
      store.toast(`已新增轨「${track.name}」`, 'success');
    },
    [store],
  );

  const handleRenameTrack = useCallback(
    (trackId: string, name: string): string | null => {
      const doc = store.docRef.current;
      if (!doc) return '工程未加载';
      const r = renameTrack(doc.tracks, trackId, name);
      if (!r.ok || !r.tracks) return r.error ?? '重命名失败';
      store.commitPatch({ tracks: r.tracks });
      return null;
    },
    [store],
  );

  const handleDeleteTrack = useCallback(
    (trackId: string): string | null => {
      const doc = store.docRef.current;
      if (!doc) return '工程未加载';
      const r = deleteTrack(doc.tracks, doc.cues, trackId);
      if (!r.ok || !r.tracks) return r.error ?? '删除失败';
      store.commitPatch({ tracks: r.tracks });
      if (activeTrackId === trackId) setActiveTrackId(r.tracks[0]?.id ?? null);
      return null;
    },
    [activeTrackId, store],
  );

  // ---- 拖动预演确认（原子提交；计划基于同轨子集，提交时合并其他轨） ----
  const handleDragConfirm = useCallback(
    (strategy: DragStrategy) => {
      if (!dragBundle) return;
      const doc = store.docRef.current;
      if (!doc) return;
      const plan = dragBundle[strategy];
      const limit = player.durationMs || dragBundle.mediaDurationMs;
      try {
        assertPlanCommittable(plan, limit);
      } catch (err) {
        store.toast((err as Error).message, 'error');
        return;
      }
      const draggedTrackId = doc.cues.find((c) => c.id === dragBundle.cueId)?.trackId;
      const others = doc.cues.filter((c) => c.trackId !== draggedTrackId);
      const merged = sortCuesByStart([...others, ...plan.resultCues]);
      const issues = validateAllTracks(doc.tracks, merged, limit);
      if (issues.length > 0) {
        store.toast(`提交前校验失败：${issues[0].message}`, 'error');
        return;
      }
      store.commitPatch({ cues: merged });
      store.toast(
        `已按「${strategy === 'clamp' ? '夹紧策略' : '联动推送'}」原子提交：${plan.changes.length} 条字幕位移，其他内容不变`,
        'success',
      );
      setDragBundle(null);
    },
    [dragBundle, player.durationMs, store],
  );

  // ---- 导出：捕获当前已确认修订快照，导出期间继续编辑不影响本包 ----
  const handleExport = useCallback(async () => {
    const doc = store.docRef.current;
    if (!doc) return;
    const liveLayouts = computeLayouts(doc, fontReadyRef.current);
    const livePkg = buildExportPackage({ doc, layouts: liveLayouts, fontReady: fontReadyRef.current });
    if (!livePkg.validation.publishable) {
      const parts: string[] = [];
      if (livePkg.validation.overflowCueIds.length > 0) {
        const texts = livePkg.validation.overflowCueIds.map((id) => {
          const c = doc.cues.find((x) => x.id === id);
          return `「${(c?.text ?? id).replace(/\n/g, ' / ').slice(0, 16)}」`;
        });
        parts.push(`${livePkg.validation.overflowCueIds.length} 条字幕超过最大行数（${texts.join('、')}）`);
      }
      if (livePkg.validation.trackIssues.length > 0) parts.push(livePkg.validation.trackIssues[0].message);
      if (livePkg.validation.layoutFailures.length > 0) {
        const f = livePkg.validation.layoutFailures[0];
        const seg = livePkg.stackLayout.segments[f.segmentIndex];
        parts.push(
          `片段 [${seg?.startMs ?? '?'}, ${seg?.endMs ?? '?'}) 叠字布局不可行：${f.reasons[0] ?? '存在冲突'}`,
        );
      }
      if (livePkg.validation.layoutVerifyIssues.length > 0) parts.push(`布局自检：${livePkg.validation.layoutVerifyIssues[0]}`);
      store.toast(`阻止发布：${parts.join('；')}。请调整后再导出（不会删字或缩字）`, 'error');
      return;
    }
    setExporting(true);
    try {
      const snapshot: ProjectDoc = doc; // 同一已确认修订的不可变快照
      await new Promise((r) => setTimeout(r, 30)); // 让出事件循环；用户可在此期间继续编辑
      await Promise.race([document.fonts.ready, new Promise((r) => window.setTimeout(r, 1500))]);
      const snapLayouts = computeLayouts(snapshot, true);
      const pkg = buildExportPackage({ doc: snapshot, layouts: snapLayouts, fontReady: true });
      if (!pkg.validation.publishable) {
        store.toast('导出快照校验未通过（可能字体测量后行数超限或布局不可行），已取消导出', 'error');
        return;
      }
      downloadPackage(pkg);
      store.toast(
        `已导出 JSON 字幕包：绑定修订 #${snapshot.revision}，${snapshot.cues.length} 条字幕、${pkg.stackLayout.segments.length} 个时间分段与实际槽位`,
        'success',
      );
    } catch (err) {
      store.toast(`导出失败：${(err as Error).message}`, 'error');
    } finally {
      setExporting(false);
    }
  }, [store]);

  // ---- 快捷键 ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const typing = tag === 'TEXTAREA' || tag === 'INPUT' || target?.isContentEditable === true;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void store.flushSave();
        store.toast('工程已立即保存到 IndexedDB', 'success');
        return;
      }
      if (typing) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }
      if (e.code === 'Space' && tag !== 'BUTTON') {
        e.preventDefault();
        void player.togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store, player]);

  // ---- 供真实浏览器自动化验证的调试 API（本地工具，无鉴权） ----
  const apiRef = useRef<Record<string, unknown>>({});
  apiRef.current = {
    getState: () => {
      const d = store.docRef.current;
      return {
        revision: d?.revision ?? null,
        tracks: d?.tracks.map((t) => ({ ...t })) ?? [],
        cues:
          d?.cues.map((c) => ({
            id: c.id,
            trackId: c.trackId,
            startMs: c.startMs,
            endMs: c.endMs,
            text: c.text,
            source: c.source.kind,
            placement: { ...c.placement, allowedSlots: [...c.placement.allowedSlots] },
          })) ?? [],
        stack: d ? { slotTops: [...d.settings.stack.slotTops], minGapYPx: d.settings.stack.minGapYPx } : null,
        timeMs: player.timeRef.current,
        seeking: player.seeking,
        // MediaRecorder 生成的 WebM 可能不写 duration 元数据（v.duration=NaN），
        // 此时回退到工程记录的标称时长（示例/生成画面均为 5000/12000ms）
        durationMs: player.durationRef.current || d?.media?.durationMs || 0,
        playerDurationMs: player.durationRef.current,
        playing: player.playing,
        fontReady: fontReadyRef.current,
        selectedId,
      };
    },
    getVisibleCueId: () => visibleCuesAt(store.docRef.current?.cues ?? [], player.timeRef.current)[0]?.id ?? null,
    getVisibleCueIds: () => visibleCuesAt(store.docRef.current?.cues ?? [], player.timeRef.current).map((c) => c.id),
    getStackLayout: () => {
      const s = stackRef.current;
      if (!s) return null;
      return {
        strategy: s.result.strategy,
        ok: s.result.ok,
        totalCost: s.result.totalCost,
        jumpCount: s.result.jumpCount,
        verifyIssues: s.verifyIssues,
        segments: s.result.segments.map((seg) => ({
          index: seg.index,
          startMs: seg.startMs,
          endMs: seg.endMs,
          activeCueIds: [...seg.activeCueIds],
          ok: seg.ok,
          cost: seg.cost,
          assignments: seg.assignments.map((a) => ({
            cueId: a.cueId,
            slot: a.slot,
            reason: a.reason,
            cost: a.cost,
            rect: { ...a.rect },
          })),
          failure: seg.failure ?? null,
        })),
      };
    },
    seek: (ms: number) => player.seekTo(ms),
    togglePlay: () => void player.togglePlay(),
    loadSample: () => void handleLoadSample(),
    loadStackSample: () => void handleLoadStackSample(),
    generate: () => void handleGenerate(),
    recover: () => void handleRecover(),
    drag: (cueId: string, desired: number, strategy: DragStrategy = 'clamp') => {
      const d = store.docRef.current;
      if (!d) return { ok: false, error: 'no doc' };
      const cue = d.cues.find((c) => c.id === cueId);
      if (!cue) return { ok: false, error: 'no cue' };
      const limit = player.durationRef.current || d.media?.durationMs || 5000;
      const sameTrack = d.cues.filter((c) => c.trackId === cue.trackId);
      const bundle = planDragBundle(sameTrack, cueId, desired, limit);
      const plan = bundle[strategy];
      if (plan.rejected) return { ok: false, reason: plan.reason };
      const others = d.cues.filter((c) => c.trackId !== cue.trackId);
      const merged = sortCuesByStart([...others, ...plan.resultCues]);
      store.commitPatch({ cues: merged });
      return { ok: true, changes: plan.changes, cues: merged.map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs })) };
    },
    split: (cueId: string, splitMs: number, g: number) => {
      const d = store.docRef.current;
      if (!d) return { ok: false, error: 'no doc' };
      const r = splitCue(d.cues, { cueId, splitMs, graphemeIndex: g });
      if (!r.ok || !r.cues) return { ok: false, error: r.error };
      store.commitPatch({ cues: r.cues });
      return { ok: true, cues: r.cues.map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs, text: c.text })) };
    },
    mergeNext: (cueId: string) => {
      const d = store.docRef.current;
      if (!d) return { ok: false, error: 'no doc' };
      const pair = findMergePair(d.cues, cueId);
      if (!pair) return { ok: false, error: 'not adjacent' };
      const r = mergeCues(d.cues, pair.earlier.id, pair.later.id);
      if (!r.ok || !r.cues) return { ok: false, error: r.error };
      store.commitPatch({ cues: r.cues });
      return { ok: true, cues: r.cues.map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs, text: c.text })) };
    },
    setText: (cueId: string, text: string) => handleTextChange(cueId, text),
    commitTime: (cueId: string, patch: { startMs?: number; endMs?: number }) => handleTimeCommit(cueId, patch),
    setPlacement: (cueId: string, patch: Partial<CuePlacement>) => handlePlacementChange(cueId, patch),
    setStack: (patch: Partial<StackSettings>) => handleStackChange(patch),
    addTrack: (name?: string) => handleAddTrack(name),
    moveCueToTrack: (cueId: string, trackId: string) => handleMoveTrack(cueId, trackId),
    exportPackage: () => {
      const d = store.docRef.current;
      if (!d) return null;
      return buildExportPackage({ doc: d, layouts: computeLayouts(d, true), fontReady: true });
    },
    verifyPackage: (pkg: Parameters<typeof verifyPackageSegments>[0]) => verifyPackageSegments(pkg),
    undo: () => store.undo(),
    redo: () => store.redo(),
    setSelected: (id: string | null) => setSelectedId(id),
    openSplit: (id: string) => setSplitCueId(id),
  };
  // 每次渲染后把最新 API 对象挂到 window（方法闭包始终读到最新 ref/state）
  useEffect(() => {
    (window as unknown as { __WB__: unknown }).__WB__ = apiRef.current;
  });

  const selectedCue = store.doc?.cues.find((c) => c.id === selectedId) ?? null;
  const splitDialogCue = store.doc?.cues.find((c) => c.id === splitCueId) ?? null;
  const mergePairForSelected = selectedCue ? findMergePair(store.doc?.cues ?? [], selectedCue.id) : null;
  const visibleIds = new Set(visibleCuesAt(store.doc?.cues ?? [], player.timeMs).map((c) => c.id));
  const cueCountByTrack = new Map<string, number>();
  for (const c of store.doc?.cues ?? []) cueCountByTrack.set(c.trackId, (cueCountByTrack.get(c.trackId) ?? 0) + 1);

  return (
    <div className="app-root">
      {store.doc && (
        <Header
          projectName={store.doc.name}
          revision={store.doc.revision}
          saveState={store.saveState}
          canUndo={store.canUndo}
          canRedo={store.canRedo}
          busy={busy}
          exporting={exporting}
          onImportFile={(f) => void handleImportFile(f)}
          onGenerate={() => void handleGenerate()}
          onLoadSample={() => void handleLoadSample()}
          onLoadStackSample={() => void handleLoadStackSample()}
          onUndo={store.undo}
          onRedo={store.redo}
          onSave={() => void store.flushSave()}
          onExport={() => void handleExport()}
          onNewProject={handleNewProject}
        />
      )}

      <main className="workspace">
        <section className="left-col">
          <PlayerStage player={player} doc={store.doc} layouts={layouts} stack={stack} mediaUrl={mediaUrl} showGuides={showGuides} />
          <Transport player={player} durationMs={durationMs} />
          {store.doc && (
            <Timeline
              doc={store.doc}
              timeMs={player.timeMs}
              visibleIds={visibleIds}
              selectedId={selectedId}
              durationMs={durationMs}
              onSelect={handleSelect}
              onSeek={player.seekTo}
              onRequestDragPreview={setDragBundle}
              onTimeEdit={handleTimeCommit}
              onToast={store.toast}
            />
          )}
          {store.doc && stack && <LayoutStatusPanel stack={stack} cues={store.doc.cues} timeMs={player.timeMs} />}
        </section>

        <aside className="right-col" data-testid="right-panel">
          {store.doc ? (
            <>
              <section className="panel cue-list-panel">
                <div className="panel-title-row">
                  <h2>字幕句表</h2>
                  <button type="button" className="btn btn-secondary btn-sm" data-testid="btn-add-cue" onClick={handleAddCue}>
                    ＋ 新增字幕
                  </button>
                </div>
                <TrackBar
                  tracks={store.doc.tracks}
                  cueCountByTrack={cueCountByTrack}
                  activeTrackId={effectiveActiveTrackId}
                  onSelectTrack={setActiveTrackId}
                  onAddTrack={() => handleAddTrack()}
                  onRenameTrack={handleRenameTrack}
                  onDeleteTrack={handleDeleteTrack}
                />
                <CueList
                  tracks={store.doc.tracks}
                  cues={store.doc.cues}
                  timeMs={player.timeMs}
                  visibleIds={visibleIds}
                  selectedId={selectedId}
                  onSelect={(id, seek) => handleSelect(id, seek)}
                  onSplit={(id) => setSplitCueId(id)}
                  onMergeNext={handleMergeNext}
                  onDelete={handleDelete}
                />
              </section>

              <CueEditor
                cue={selectedCue}
                tracks={store.doc.tracks}
                slotTops={store.doc.settings.stack.slotTops}
                timeMs={player.timeMs}
                hasAdjacentNext={mergePairForSelected ? mergePairForSelected.earlier.id === selectedCue?.id : false}
                onTextChange={handleTextChange}
                onTextBlur={store.endCoalesce}
                onTimeCommit={handleTimeCommit}
                onSetEdgeFromTime={handleSetEdgeNow}
                onSplit={(id) => setSplitCueId(id)}
                onMergeNext={handleMergeNext}
                onPlacementChange={handlePlacementChange}
                onMoveTrack={handleMoveTrack}
              />

              <SettingsPanel
                settings={store.doc.settings}
                onChange={handleSettingsChange}
                onBoxChange={handleBoxChange}
                onStackChange={handleStackChange}
                onCoalesceEnd={store.endCoalesce}
                fontReady={fontReady}
                showGuides={showGuides}
                onToggleGuides={setShowGuides}
              />
              <div className="right-footnote">
                提示：拖动时间轴上的字幕块向后移动 → 松开后在弹窗中对比/确认策略；拖块两侧手柄改入出点；
                所有改动可 Ctrl+Z 撤销并自动保存到 IndexedDB。
              </div>
            </>
          ) : (
            <div className="panel right-placeholder">
              <h2>工作台</h2>
              <p className="muted">请从欢迎页恢复工程、导入视频或载入规范示例。播放器已就绪。</p>
            </div>
          )}
        </aside>
      </main>

      {store.doc === null && !booting && (
        <WelcomeOverlay
          recoveryDoc={recoveryDoc}
          busy={busy}
          busyLabel={busyLabel}
          onRecover={() => void handleRecover()}
          onDiscardRecovery={handleDiscardRecovery}
          onImportFile={(f) => void handleImportFile(f)}
          onGenerate={() => void handleGenerate()}
          onLoadSample={() => void handleLoadSample()}
          onLoadStackSample={() => void handleLoadStackSample()}
        />
      )}

      {busy && (
        <div className="global-busy" data-testid="global-busy">
          <span className="spinner" /> {busyLabel || '处理中…'}
        </div>
      )}

      {dragBundle && (
        <DragPreviewDialog bundle={dragBundle} onCancel={() => setDragBundle(null)} onConfirm={handleDragConfirm} />
      )}

      {splitDialogCue && (
        <SplitDialog
          cue={splitDialogCue}
          defaultSplitMs={
            splitDialogCue.startMs < player.timeMs && player.timeMs < splitDialogCue.endMs
              ? player.timeMs
              : Math.floor((splitDialogCue.startMs + splitDialogCue.endMs) / 2)
          }
          onCancel={() => setSplitCueId(null)}
          onConfirm={handleSplitConfirm}
        />
      )}

      <ToastStack toasts={store.toasts} onDismiss={store.dismissToast} />

      {booting && (
        <div className="boot-overlay" data-testid="boot-splash">
          <span className="spinner" /> 正在加载字幕工作台…
        </div>
      )}
    </div>
  );
}
