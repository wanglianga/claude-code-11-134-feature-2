# 字幕工作台 · Subtitle Workbench

一个纯浏览器运行的字幕编辑工作台：**一边听看片段一边改字、拖动整数毫秒入出点**，
播放高亮、句表与 Canvas 画面始终来自同一套时间规则与同一个已确认修订；
支持本地视频导入、代码生成带时间标记的测试画面、文字/时间编辑、字素级拆分、
相邻合并、撤销重做、IndexedDB 工程恢复，以及导出本题规定的 JSON 字幕包。

本迭代新增**多轨叠字布局**：同一画面可同时出现对白与音效说明——各轨仍遵守
轨内不重叠（跨轨允许时间交叠）；每条字幕框的宽高由当前字体与断行算出，
落在用户给定的横向固定位置与纵向槽（槽有固定像素顶边）上，全部框保持在画幅内
并维持指定垂直间距；短注出现/消失不会让长对白无缘无故跳位。

技术栈：**React 18 + TypeScript（strict）+ Vite 5 + Canvas 2D + HTMLMediaElement + IndexedDB + Vitest**。
无后端、无账号、无外部服务；所有数据只保存在本机浏览器。

---

## 1. 本地启动

要求：Node.js ≥ 20（开发机已验证 Node 22.14.0 / npm 10.9.2）。

```bash
# 1. 安装依赖（国内网络可使用 npmmirror；本仓库 package.json 未写死源）
npm install

# 2. 开发服务器（默认 http://localhost:5173，监听 0.0.0.0）
npm run dev

# 3. 生产构建（先 tsc 类型检查，再 vite build，输出 dist/）
npm run build

# 4. 本地预览生产包（http://localhost:4173）
npm run preview

# 5. 核心逻辑单元测试（Vitest，纯函数，92 个用例）
npm test            # 单次运行
npm run test:watch # 监听模式

# 6. 仅类型检查
npm run typecheck
```

> 依赖安装如遇 npm 家目录权限问题，可加 `npm_config_cache=/tmp/npm-cache`。

## 2. Docker 一键启动（交付物含 Dockerfile / Compose / nginx）

```bash
docker compose up --build
# 打开 http://localhost:8080
```

- 多阶段构建：`node:22-alpine` 内 `npm ci && npm run build`，`nginx:1.27-alpine` 托管 `dist/`。
- Dockerfile 默认使用 `https://registry.npmmirror.com`（可用 build-arg `NPM_REGISTRY` 覆盖）。
- 容器内 nginx 对静态资源与视频/字体文件配置了缓存与 Range 支持，`/` 回退 `index.html`。
- 停止：`docker compose down`。

## 3. 测试账号 / 测试数据

本应用是**纯本地工具，没有登录与账号体系**，因此没有测试账号；数据全部在浏览器 IndexedDB。
两个一键示例覆盖了题目要求的验证夹具：

- **「🧪 规范示例 A/B」**（单轨，5000ms 媒体）：A=`[0,1000)`、B=`[2000,3000)`，用于拖动冲突两路策略复现。
- **「🧱 多轨叠字示例」**（本题验证夹具，12000ms 媒体，首次生成约需 12 秒录制）：

  | 句 | 轨 | 区间 [startMs, endMs) | 偏好槽 | 允许槽 |
  | --- | --- | --- | --- | --- |
  | `cue-dialogue`（10 秒长对白） | 对白 | `[1000, 11000)` | 槽 2 | 0/1/2 |
  | `cue-sfx`（1 秒音效注） | 音效 | `[5000, 6000)` | 槽 0 | 0/1/2 |

  三个合法槽（顶边 700/820/940px，最小垂直间距 12px）。期望行为：**对白全程固定槽 2，
  音效只在中段 `[5000,6000)` 落槽 0，跳位数 0、总偏好代价 0**；在设置里把槽删到只剩一个，
  中段两框同在 → 布局不可行 → 导出被阻止并给出具体活动集合与冲突。

- 也可「🎞️ 生成测试画面」（5000ms 标记视频）或「📁 导入本地视频」（Blob 存 IndexedDB）。
- 自动化验证钩子：`window.__WB__`（`getState / getVisibleCueIds / getStackLayout / seek / drag /
  split / mergeNext / setPlacement / setStack / addTrack / moveCueToTrack / exportPackage /
  verifyPackage / undo ...`），仅供本机验证。

## 4. 本题规则的实现位置与行为约定

### 4.1 时间与可见性（`src/core/time.ts`、`src/hooks/usePlayer.ts`）

- 媒体时间唯一来源：`Math.floor(video.currentTime * 1000)`，由 `requestAnimationFrame` 每帧读取真实 `currentTime`。
- 可见字幕严格满足 `startMs <= tMs && tMs < endMs`：**恰到出点即消失**；多轨下同一时刻可有多条可见
  （`visibleCuesAt` 返回全部，按 `(startMs, endMs, id)` 稳定排序）。
- 入/出点为**整数毫秒**；`start >= 0`、`end > start`、`end <= 媒体时长`；**轨内不得重叠**，相邻端点允许；
  **跨轨允许时间交叠**（`validateAllTracks` 逐轨校验 + 未知轨检查）。
- seek 发起后置「定位中…」徽标，由媒体元素 `seeking/seeked` 事件（配合真实 `currentTime` 校验快速连续 seek）清除；
  **不使用墙钟延迟推算新媒体位置**。

### 4.2 多轨叠字布局（`src/core/stackLayout.ts`、`src/core/stackDoc.ts`、`src/hooks/useLayouts.ts`）

- **框尺寸**：每条字幕的框宽 = 最宽行实测宽度 + 左右内边距，框高 = 行数 × 行高 + 上下内边距；
  断行由 Canvas `measureText` 在字体就绪后实测（字体晚就绪时先回退测量、就绪后自动重测重排）。
- **横向固定位置**：每条字幕由用户给定锚点（左/中/右）+ 逻辑像素偏移；若会把框推出画幅，
  确定性地夹回画幅内（布局结果中标记 `xClamped`）。
- **纵向槽**：槽号 = `settings.stack.slotTops` 下标，槽有**固定像素顶边**；每条字幕有偏好槽与
  允许的整数槽集合；框顶边 = 槽顶边，且 `顶边 + 框高 ≤ 画幅高` 的槽才可用。
- **间距**：横向相交的两个框必须保持 `minGapYPx` 垂直间距（横向不相交则互不约束）。
- **时间分段**：活动集合只在任一句起止边界改变；半开区间下**先移除结束句再加入开始句**
  （`computeSegments`），片段内部活动集合与位置保持不变。
- **实现者选定的策略：保留法（retain）**。两路候选中题目描述的「每片段完整重排」未实现，
  选择保留法的理由：题面首要诉求是「短注消失后整屏文字不无缘无故跳来跳去」，保留法直接
  消灭非必要跳位；其代价（偏好距离可能偏大）在状态面板与导出包中如实展示。
  引擎流程（`layoutRetain`）：
  1. 固定上一片段中仍合法（仍活动、槽仍被允许、框仍落在画幅内、互不冲突）的已有位置；
  2. 新增句按 `(入点, 出点, id)` 稳定顺序补排「偏好代价最小、槽号最小」的可行槽；
  3. 任一新增句无槽可放 → 放开全体，用完整求解器求**偏好距离总和最小**的可行解
     （`solveSegment`，DFS + 代价剪枝，探索上限 40 万节点，超限走贪心兜底——仍保证不碰撞不省略）；
  4. 完整求解仍失败 → 该片段标记不可行，输出**具体活动集合与冲突原因**（`analyzeInfeasible`：
     哪句没有可放槽、哪两句在任何槽组合下都相碰），**不省略字幕、不产出碰撞或出画幅的框**，
     舞台上只显示警告徽标，导出被阻止。
- **平局裁决**：完整求解按字幕 id（身份）排序、槽号升序枚举，同一代价取字典序最小槽向量，
  结果稳定可复算（单测固定：`a`/`b` 同偏好同槽时 `a→槽0、b→槽1`）。
- **位置依据**：每条分配记录 `kept`（跨段保留）/ `placed`（本段新排）/ `resolved`（保留失败全体重排），
  在「叠字布局」面板与导出包中逐句列出。
- **锁定**：用户可锁某条字幕位置——锁仅把生效允许槽缩小为锁定槽（`lockedSlot`），
  仍与全部活动字幕一起合验；两句锁同一槽 → 不可行并报告冲突。
- **失效**：布局是「文档 + 显示参数」的纯函数（`computeStackLayout`），改变字号、框宽（内边距/边距）、
  槽设置或任何时间都会触发全新计算，旧布局自然失效；槽集合临时缩小时只裁剪计算输入，
  不破坏工程中保存的偏好/允许槽（槽恢复后原布局复原，E2E 已验证）。
- **统计**：逐段偏好代价、总偏好代价、跳位数（相邻片段间仍活动但槽位变化的句数），
  面板与导出包均可核对；`verifyStackLayout` 对每个片段复检（活动集合一个不少、槽合法、
  在画幅内、间距满足、代价与跳位数一致）。

### 4.3 断行与显示参数（`src/core/layout.ts`、`src/components/SubtitleCanvas.tsx`）

- 画幅（16:9 / 9:16 / 1:1 / 4:3 / 21:9）、字幕框（边距/内边距/背景/圆角）、字体、字号、最大行数、
  槽位与间距均由用户在右侧面板给定，随工程与导出包保存。
- 断行固定**从左到右贪心尽量装满**；`Intl.Segmenter` 字素粒度切分，**绝不拆开显示字素**；
  ASCII 词默认整词换行，仅当该词自身宽过整行时逐字素拆；显式 `\n` 为硬换行；原文永不删字、缩字。
- 行数 `> maxLines` 时布局标记 `overflow`：Canvas 红框提示、导出校验报告超限并**阻止发布**。
- Canvas backing store 为画幅逻辑分辨率，CSS 盒按 `object-fit: contain` 对齐视频实际矩形；
  同一时刻的全部活动框按叠字布局给出的实际槽位矩形绘制，与导出包 `stackLayout.segments` 同源。

### 4.4 拆分 / 合并 / 来源关系（`src/core/cues.ts`）

- 拆分必须同时满足：拆分时刻为**严格内部整数毫秒**；文本边界为**严格内部字素边界**；
  两个子句保留来源关系，并**继承原句的轨与放置参数**。
- 合并只接受**同轨、时间端点严格相等且轨内连续**的两句，合并文本为 `` `${a.text}\n${b.text}` ``，
  合并句继承前句的轨与放置参数。

### 4.5 整句拖动与冲突策略（`src/core/drag.ts`、`src/components/Timeline.tsx`）

- 时间轴按轨分泳道渲染；拖动规划**只在同轨子集上进行**（轨内不重叠；跨轨交叠互不影响），
  提交时与其他轨合并并做 `validateAllTracks` 防御校验。
- 默认提交策略仍为**夹紧（clamp）**，联动推送（cascade）完整实现并可在预演对话框切换；
  两路都先产出完整预演，用户确认后才原子提交（单个撤销步）。
- 规范样例数值不变：夹紧 A→[1000,2000)/B 不变；联动 A→[2500,3500)/B→[3500,4500)。

### 4.6 撤销 / 恢复 / 导出一致性（`src/state/useProjectStore.ts`、`src/storage/idb.ts`、`src/core/migrate.ts`）

- 每次原子提交产生递增 `revision`；连续编辑通过 coalesceKey 合并为一步撤销；Ctrl/Cmd+Z、
  Ctrl+Shift+Z / Ctrl+Y、按钮均可撤销重做；Ctrl+S 立即保存。
- 文档（含全部轨、字幕、放置参数、显示参数、修订号）与媒体 Blob 存 IndexedDB；
  旧版本（单轨、无放置参数）文档恢复时经 `migrateDoc` 自动迁移为当前结构。
- 导出的 JSON 包绑定**点击导出瞬间捕获的文档修订快照**；导出前做轨道校验 + 行数超限校验 +
  叠字布局可行性校验，`validation.publishable=false` 时阻止下载并列出具体原因。

### 4.7 JSON 字幕包结构（`format: "cc-subtitle-workbench/package"`, `schemaVersion: 2`）

```jsonc
{
  "format": "cc-subtitle-workbench/package",
  "schemaVersion": 2,
  "revisionId": "rev-1",
  "revision": 1,
  "exportedAt": "2026-12-02T00:00:00.000Z",
  "media": { "name": "...webm", "durationMs": 12000, "kind": "sample", "mime": "video/webm" },
  "tracks": [ { "id": "track-dialogue", "name": "对白", "color": "#4f8cff" },
              { "id": "track-sfx", "name": "音效", "color": "#ffb020" } ],
  "display": {
    "aspect": "16:9", "frame": { "width": 1920, "height": 1080 },
    "fontFamilyId": "noto-sans-sc", "fontString": "...", "fontSize": 46,
    "maxLines": 2, "lineHeightRatio": 1.4,
    "box": { "marginXRatio": 0.06, "paddingX": 28, "paddingY": 14, /* ... */ },
    "stack": { "slotTops": [700, 820, 940], "minGapYPx": 12 }
  },
  "measurement": { "engine": "canvas2d-measureText", "fontReady": true, "note": "..." },
  "timingRule": {
    "unit": "integer-ms",
    "visibleCondition": "startMs <= floor(currentTime*1000) < endMs",
    "trackCount": 2,
    "intraTrackOverlapAllowed": false,
    "crossTrackOverlapAllowed": true,
    "adjacentEndpointsAllowed": true
  },
  "cues": [
    {
      "id": "cue-dialogue", "trackId": "track-dialogue",
      "startMs": 1000, "endMs": 11000, "durationMs": 10000,
      "text": "长对白：……",
      "source": { "kind": "original" },
      "placement": { "xAnchor": "center", "xOffsetPx": 0,
                     "preferredSlot": 2, "allowedSlots": [0, 1, 2], "lockedSlot": null },
      "layout": { "lineCount": 1, "maxLines": 2, "overflow": false,
                  "lines": [ { "text": "长对白：……", "widthPx": 1334 } ] }
    }
  ],
  "stackLayout": {
    "strategy": "retain",
    "ok": true, "totalCost": 0, "jumpCount": 0,
    "segments": [
      { "startMs": 1000, "endMs": 5000, "activeCueIds": ["cue-dialogue"], "ok": true, "cost": 0,
        "assignments": [ { "cueId": "cue-dialogue", "slot": 2, "reason": "placed", "cost": 0,
                           "rect": { "x": 265, "y": 940, "w": 1390, "h": 92 } } ] },
      { "startMs": 5000, "endMs": 6000, "activeCueIds": ["cue-dialogue", "cue-sfx"], "ok": true, "cost": 0,
        "assignments": [ { "cueId": "cue-dialogue", "slot": 2, "reason": "kept", "cost": 0, "rect": { "...": "..." } },
                         { "cueId": "cue-sfx", "slot": 0, "reason": "placed", "cost": 0, "rect": { "...": "..." } } ] },
      { "startMs": 6000, "endMs": 11000, "activeCueIds": ["cue-dialogue"], "ok": true, "cost": 0,
        "assignments": [ { "cueId": "cue-dialogue", "slot": 2, "reason": "kept", "cost": 0, "rect": { "...": "..." } } ] }
    ]
  },
  "validation": { "trackIssues": [], "overflowCueIds": [], "layoutFailures": [],
                  "layoutVerifyIssues": [], "publishable": true }
}
```

- **预览与导出包保留完整时间分段和实际槽位**（每片段的活动集合、槽号、矩形、位置依据、代价）。
- `verifyPackageSegments(pkg)`（导出模块内，页面 `__WB__.verifyPackage` 也可调用）**重读逐片段检查**：
  由包内字幕时间重算分段并比对活动集合，逐分配核对槽号合法、框在画幅内、间距满足、
  框尺寸与断行数据自洽、代价与跳位数一致——而不是只截取一个无冲突画面。

## 5. 目录结构

```
src/
  core/            纯领域逻辑（与 React/DOM 解耦，可单测）
    types.ts       类型、默认显示参数、轨/槽/放置参数、字体选项、画幅尺寸
    time.ts        currentTime→ms、可见性、轨/多轨校验、坐标换算、时间码
    grapheme.ts    Intl.Segmenter 字素切分与边界拆分
    layout.ts      贪心断行 + ASCII 词超长逐字素拆 + 超限标记
    stackLayout.ts 叠字引擎：时间分段、完整求解器、保留法、冲突分析、逐片段复检
    stackDoc.ts    文档→引擎桥接：框宽高/横向位置计算、computeStackLayout
    drag.ts        clamp / cascade 两路拖动规划与预演（同轨子集）
    cues.ts        入出点编辑、拆分、合并、删除、新增、跨轨移动、轨管理
    exportPackage.ts  JSON 字幕包 v2 构建 + verifyPackageSegments 重读检查
    migrate.ts     旧版本持久化文档迁移
    sample.ts      5000ms A/B 规范示例、12000ms 多轨叠字示例、空白工程
    testPattern.ts Canvas 时间标记画面绘制 + MediaRecorder 生成 + Canvas 测量器
    uid.ts
  state/useProjectStore.ts  文档状态、撤销/重做（合并）、Toast、IDB 自动保存
  hooks/usePlayer.ts        video ref、rAF 时间同步、seek 定位状态机、播放控制
  hooks/useLayouts.ts       字体就绪 + 断行布局 + 叠字布局 memo
  lib/layouts.ts            共享测量器 + 按文档计算断行（预览/导出同路径）
  storage/idb.ts            IndexedDB kv / blobs 存储
  components/       Header / WelcomeOverlay / PlayerStage / SubtitleCanvas /
                    Transport / Timeline / CueList / CueEditor / SettingsPanel /
                    TrackBar / LayoutStatusPanel / DragPreviewDialog / SplitDialog / ToastStack
  App.tsx          接线、快捷键、导出快照、window.__WB__ 验证钩子
  main.tsx         入口（引入内置 Noto Sans SC 400/700）
  styles.css
test/              Vitest：time / grapheme / layout / stack / drag / cues / export（92 用例）
e2e/browser-check.mjs  真实浏览器 Playwright 验证脚本（可选，见下）
Dockerfile / docker-compose.yml / nginx.conf / .dockerignore
```

## 6. 验证方式与实际执行结论

> 以下结论均为本工作区中**实际执行**的结果（环境：Debian 12 容器，Node 22.14.0）。

### 6.1 自动化单元测试

```bash
npm test
```

实际结果：**7 个测试文件、92 个用例全部通过**，覆盖：

- `floorCurrentTimeMs` 取整与非法值；`start<=t<end` 边界可见性；多轨同时活动集合；
  轨内重叠/跨轨交叠/未知轨校验。
- 组合字符 `é`、emoji ZWJ 字素完整性与严格边界拆分、无损拼回。
- 贪心断行装满、硬换行、ASCII 词整词换行/逐字素拆、组合簇不拆、超 maxLines 标记 overflow。
- **叠字布局（`test/stack.test.ts`，25 用例）**：
  - 时间分段：相邻端点先移除后加入、跨轨交叠分段、空隙空片段；
  - 完整求解器：偏好距离总和最小、平局按字幕身份与槽号稳定裁决（`a→槽0、b→槽1`）、
    横向不相交可同槽、垂直间距不足算冲突、槽顶边+框超画幅不可用；
  - **保留法规范场景（10s 对白 + 1s 音效 + 三槽）**：逐边界核活动集合（三段）、
    对白全程槽 2 不跳位、音效中段槽 0、垂直间距 148px ≥ 12px、总代价 0、跳位数 0、逐片段复检通过；
  - 保留失败回退：保留位置挡住新增句 → 放开全体求可行解（`resolved`），
    并用对照用例固定「完整重排会跳回偏好槽（跳位 2 次）而保留法不跳回（跳位 1 次）」的两路语义差异；
  - **只剩一个槽且两框同在 → 不可行**：给出具体活动集合与冲突、不产出任何框、前后单句片段仍可行；
  - 锁定：锁仅缩小允许槽、两句锁同槽不可行、`normalizePlacement` 锁校验；
  - 失效：改字号/框内边距/时间后重算结果不同（旧布局失效）；
  - 旧版本文档迁移与非法放置参数规范化。
- 规范样例两路拖动数值（夹紧/联动）、媒体末端溢出整次拒绝、只向后、联动链规则。
- 拆分双约束与来源关系；合并同轨相邻/连续性/换行连接原文；跨轨移动与轨管理。
- 导出包 v2：schema、修订快照解耦、超限/重叠/布局不可行 `publishable=false`、
  叠字分段与实际槽位在包内、`verifyPackageSegments` 重读逐片段检查（含 JSON 往返）。

### 6.2 类型检查与构建

```bash
npm run typecheck   # tsc -b，strict + noUnusedLocals，实际通过（exit 0）
npm run build       # tsc -b && vite build，实际成功：dist/ 产出 index.html、
                    # assets/index-*.js（约 242 kB / gzip 82 kB）、CSS 与 Noto Sans SC 子集字体
```

### 6.3 真实浏览器验证（Playwright + Chromium headless-shell）

在独立目录安装 `playwright@1.49.1` 与 chromium-headless-shell 131（本容器缺少的系统运行库
libatk/libdrm/libgbm/libxkbcommon 等 12 个 deb 包从 deb.debian.org 逐个下载、
`dpkg-deb -x` 解压到 `/tmp/chrome-libs` 并以 `LD_LIBRARY_PATH` 注入；
headless-shell 二进制从 Playwright 官方 CDN 下载），对 `npm run preview`（http://127.0.0.1:4173）
运行仓库内 `e2e/browser-check.mjs`（该脚本不进入项目 dependencies）。

**实际运行记录（2026-12-02，Debian 12 容器 / Node 22.14 / Chromium 131 headless-shell）：
仓库脚本 `e2e/browser-check.mjs` 一次跑通 `73/73 PASS、退出码 0`**，截图与导出包保存在
`/tmp/wb-e2e/shots-v2/`（13 张过程截图 + `export-package.json` + `stack-package.json`）。覆盖结论：

- 既有单轨能力全部回归：恰到出点消失、快速跳句无残留、暂停拖时间、真实鼠标拖动两路策略
  （夹紧 A[1000,2000)、联动 A[2500,3500)/B[3500,4500)）、字素拆分、合并、导出、IndexedDB 恢复。
- **多轨叠字**：载入叠字示例（双轨两句、三槽）；逐边界核活动集合三段正确；
  保留法对白全程槽 2、音效中段槽 0，跳位数 0、总代价 0；位置依据（新排/保留）逐句正确；
  中段两框落槽固定顶边（700/940）且垂直间距 148px ≥ 12px；t=5500 双轨同时可见、
  Canvas 同时绘制两个框（非透明像素 153808）；时间轴两泳道、句表按轨两组。
- **锁定**：锁对白到槽 2 布局不变；两句都锁槽 2 → 不可行并给出具体活动集合与冲突、
  舞台出现警告徽标且不绘制字幕框、导出 `publishable=false`；解锁后恢复。
- **单槽两框同在 → 无法发布**：删到只剩一个槽后中段不可行、导出校验 `publishable=false`
  且含冲突说明、布局面板展示失败原因；恢复三槽后布局重新可行（偏好/允许槽未被破坏）。
- **导出叠字包**：双轨、3 个时间分段、实际槽位与位置依据齐全、`jumpCount=0`，
  `__WB__.verifyPackage(pkg)` 重读逐片段检查返回空。

运行方式（在项目外或安装可选依赖后）：

```bash
# 终端 A
npm run preview
# 终端 B（可选 E2E 依赖；脚本不进入项目 dependencies）
mkdir -p /tmp/wb-e2e && cd /tmp/wb-e2e && npm i playwright@1.49.1
npx playwright install chromium-headless-shell   # 若镜像无此构件，用官方 CDN（默认）
node /workspace/134-feature-2/e2e/browser-check.mjs
# 若 Chromium 缺系统库且无 root，可参考 6.3 上文解压 deb + LD_LIBRARY_PATH 的方式，
# 或直接在有完整桌面库的环境 / Docker 中运行。
```

### 6.4 人工验收清单（题目点名的易错点）

1. **短注不挤长对白**：载入「叠字示例」，播放经过 5000ms（音效出现）与 6000ms（音效消失），
   底部长对白纹丝不动；布局面板跳位数为 0。
2. **逐边界活动集合**：在 4999/5000/5999/6000ms 分别暂停，5000–5999 间音效才出现，6000 整消失。
3. **单槽无法发布**：设置里删掉两个槽 → 中段两框同在 → 舞台警告徽标、布局面板列出
   活动集合与冲突、导出被阻止；加回槽后恢复。
4. **锁定**：编辑器里锁定对白到某槽 → 句表出现 🔒 徽标，布局仍与全部活动字幕合验；
   把音效也锁到同一槽 → 不可行并报告冲突。
5. **槽位参考线**：设置里勾选「画面显示槽位参考线」，画面出现各槽顶边虚线与槽号。
6. **横向固定位置**：把音效改为左对齐 + 偏移 100px，框移到画面左侧；与对白横向不相交时
   即使同槽也可共存（可配合允许槽验证）。
7. **改字号失效重排**：调大字号 → 框变高，布局立即重算；若槽装不下则报告不可行。
8. **导出重读**：导出 JSON 后检查 `stackLayout.segments` 每片段的活动集合与槽位，
   与页面「叠字布局」面板一致。

---

## 7. 已知边界（如实说明）

- 叠字布局只实现**保留法**一路引擎（题目允许二选一）；「每片段完整重排」未实现，
  两路语义差异由单元测试对照固定（完整重排短注离开会跳回偏好槽、跳位更多）。
- 完整求解器为 DFS + 剪枝（探索上限 40 万节点），极端规模（活动句数 × 槽数乘积巨大）
  超限时退化为贪心兜底：仍保证不碰撞、不省略，但偏好代价未必最小（结果中 `degraded` 标记）。
- 横向位置超出画幅时确定性地夹回（标记 `xClamped`），不视为不可行。
- 不适配所有字幕标准（SRT/ASS/VTT 导入导出不在范围）；只产出本题规定的 `cc-subtitle-workbench/package` JSON。
- 代码生成测试画面依赖浏览器 `Canvas.captureStream` + `MediaRecorder`；叠字示例媒体 12000ms，
  首次生成需约 12 秒实时录制（之后 Blob 存 IndexedDB 复用）。
- 跨字体/跨机器的断行像素不保证一致；包内保存导出时实测宽度与字体信息，重读后按当前字体重新测量。
- Docker 镜像在无 Docker 守护进程的交付环境中未实际构建；Dockerfile/compose 按标准多阶段写法提供，可在任意带 Docker 的环境一键构建。
