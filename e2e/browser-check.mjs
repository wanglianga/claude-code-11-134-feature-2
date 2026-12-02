// 真实浏览器端到端验证脚本（可选开发依赖，不属于应用运行时，也不进入 Docker 构建）。
//
// 用法：
//   终端 A：npm run preview            （默认 http://127.0.0.1:4173）
//   终端 B（在任意独立目录安装 playwright，避免污染本工程依赖）：
//     mkdir -p /tmp/wb-e2e && cd /tmp/wb-e2e && npm init -y && npm i playwright@1.49.1
//     npx playwright install chromium   # 国内可设 PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright
//     cp /workspace/134/e2e/browser-check.mjs ./browser-check.mjs
//     node browser-check.mjs
//
// 环境变量：WB_URL（默认 http://127.0.0.1:4173）、WB_SHOT_DIR（默认 /tmp/wb-e2e/shots）、
// CHROME_BIN（指定 chromium/headless_shell；不设则用 Playwright 安装的浏览器）。
// 无 root 的 Debian 容器若缺系统库，可 apt-get download <pkg> + dpkg-deb -x 解压后用
// LD_LIBRARY_PATH 注入（本任务交付验证即采用该方式）。
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.WB_URL || 'http://127.0.0.1:4173';
const SHOT_DIR = process.env.WB_SHOT_DIR || '/tmp/wb-e2e/shots';
fs.mkdirSync(SHOT_DIR, { recursive: true });

const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: !!cond, extra: String(extra) });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ::  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const launchOpts = {
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'],
};
if (process.env.CHROME_BIN) launchOpts.executablePath = process.env.CHROME_BIN;
const browser = await chromium.launch(launchOpts);
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

const wbCall = (fn, ...args) => page.evaluate(({ fn, args }) => window.__WB__[fn](...args), { fn, args });
const state = async () => page.evaluate(() => window.__WB__.getState());
const visibleId = async () => page.evaluate(() => window.__WB__.getVisibleCueId());

async function waitSettledTime(targetMs, timeout = 6000) {
  await page.waitForFunction(
    (target) => {
      const s = window.__WB__.getState();
      return Math.abs(s.timeMs - target) <= 3 || s.seeking === false;
    },
    targetMs,
    { timeout },
  );
  await sleep(250);
}

async function loadSampleFresh() {
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=welcome-overlay]', { timeout: 15000 });
  await page.click('[data-testid=welcome-sample]');
  await page.waitForFunction(
    () => { const s = window.__WB__?.getState(); return s && s.cues.length === 2 && s.durationMs > 4000; },
    null, { timeout: 90000 },
  );
  await page.waitForFunction(() => window.__WB__.getState().fontReady === true, null, { timeout: 15000 });
  await sleep(500);
}

// 明确构造组合字符文本：c a f e + U+0301（一个字素簇） 世 界 => 6 字素
const COMBO_TEXT = 'cafe\u0301世界';
const COMBO_LEFT = 'cafe\u0301';

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=welcome-overlay]', { timeout: 15000 });
  check('欢迎页渲染', await page.locator('[data-testid=welcome-overlay]').isVisible());

  await page.click('[data-testid=welcome-sample]');
  await page.waitForFunction(
    () => { const s = window.__WB__?.getState(); return s && s.cues.length === 2 && s.durationMs > 4000; },
    null, { timeout: 90000 },
  );
  let st = await state();
  check('示例 A/B 时间数值',
    st.cues.map((c) => [c.id, c.startMs, c.endMs]).join('|') === 'cue-A,0,1000|cue-B,2000,3000',
    JSON.stringify(st.cues));
  await page.waitForFunction(() => window.__WB__.getState().fontReady === true, null, { timeout: 15000 });
  st = await state();
  check('字体就绪状态', st.fontReady === true);

  await sleep(800);
  await page.screenshot({ path: `${SHOT_DIR}/01-sample-t0.png` });

  const canvasInk = async () => page.evaluate(() => {
    const c = document.querySelector('[data-testid=subtitle-canvas]');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let ink = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 10) ink++;
    return ink;
  });
  const inkAt0 = await canvasInk();
  check('t=0 Canvas 绘制字幕（非透明像素>500）', inkAt0 > 500, `ink=${inkAt0}`);

  await wbCall('seek', 990); await waitSettledTime(990);
  check('t=990 显示 A', (await visibleId()) === 'cue-A', `vis=${await visibleId()}`);

  await wbCall('seek', 1000);
  await page.waitForSelector('[data-testid=seeking-badge]', { state: 'detached', timeout: 6000 }).catch(() => {});
  await sleep(400);
  st = await state();
  const visAt1000 = await visibleId();
  check('恰到出点 t=1000：A 消失（start<=t<end）',
    st.timeMs >= 1000 ? visAt1000 === null : visAt1000 === 'cue-A',
    `timeMs=${st.timeMs} vis=${visAt1000}`);
  const activeRowAt1000 = await page.locator('[data-testid=cue-row].active').getAttribute('data-cue-id').catch(() => null);
  check('出点后句表无高亮残留', activeRowAt1000 === visAt1000, `row=${activeRowAt1000} vis=${visAt1000}`);
  const inkAt1000 = await canvasInk();
  check('出点后 Canvas 清空（无字幕像素）', inkAt1000 < 200, `ink=${inkAt1000}`);
  await page.screenshot({ path: `${SHOT_DIR}/02-at-end-boundary.png` });

  await wbCall('seek', 2005); await waitSettledTime(2005);
  check('t=2005 显示 B', (await visibleId()) === 'cue-B');
  const rowB = await page.locator('[data-testid=cue-row].active').getAttribute('data-cue-id');
  check('句表高亮与画面一致（B）', rowB === 'cue-B', `row=${rowB}`);
  await page.screenshot({ path: `${SHOT_DIR}/03-b-at-2005.png` });

  await wbCall('seek', 3005); await waitSettledTime(3005);
  check('t=3005 B 已出', (await visibleId()) === null);

  await wbCall('seek', 500);
  await wbCall('seek', 2500);
  await page.waitForFunction(() => {
    const s = window.__WB__.getState();
    return s.timeMs >= 2400 && !s.seeking;
  }, null, { timeout: 8000 });
  await sleep(300);
  check('快速跳句后稳定在 B（无 A 残留）', (await visibleId()) === 'cue-B', `time=${(await state()).timeMs}`);
  check('seek 完成后定位标记消失', (await page.locator('[data-testid=seeking-badge]').count()) === 0);

  st = await state();
  if (st.playing) { await wbCall('togglePlay'); await sleep(300); }
  check('测试前置：播放器已暂停', (await state()).playing === false);

  const track = page.locator('[data-testid=track]');
  const tb = await track.boundingBox();
  const dur = (await state()).durationMs;
  const xFor = (ms) => tb.x + (ms / dur) * tb.width;
  const yMid = tb.y + tb.height / 2;
  await page.mouse.move(xFor(400), yMid);
  await page.mouse.down();
  for (const m of [800, 1400, 2000, 2500]) { await page.mouse.move(xFor(m), yMid, { steps: 3 }); await sleep(40); }
  await page.mouse.up();
  await sleep(500);
  check('暂停中拖时间到 2500 → 画面/高亮为 B', (await visibleId()) === 'cue-B', `vis=${await visibleId()} time=${(await state()).timeMs}`);

  await wbCall('seek', 0); await waitSettledTime(0);
  await wbCall('togglePlay');
  await sleep(1600);
  st = await state();
  check('播放时 currentTime 真实前进（>1200ms）', st.timeMs > 1200, `time=${st.timeMs}`);
  await page.screenshot({ path: `${SHOT_DIR}/04-playing-a.png` });
  await wbCall('togglePlay');
  await sleep(200);

  // 真实鼠标拖 A → 夹紧预演 → 确认
  await wbCall('seek', 0); await waitSettledTime(0);
  const ab = await page.locator('[data-testid=cue-block][data-cue-id=cue-A]').boundingBox();
  const grabX = ab.x + ab.width / 2, grabY = ab.y + ab.height / 2;
  const targetX = xFor(3000);
  await page.mouse.move(grabX, grabY); await page.mouse.down();
  for (const frac of [0.15, 0.35, 0.55, 0.75, 1]) {
    await page.mouse.move(grabX + (targetX - grabX) * frac, grabY, { steps: 4 });
    await sleep(60);
  }
  await sleep(300); await page.mouse.up();
  await page.waitForSelector('[data-testid=drag-dialog]', { timeout: 5000 });
  check('松开后弹出拖动预演确认框', await page.locator('[data-testid=drag-dialog]').isVisible());
  const clampA = await page.locator(`[data-testid=new-time-cue-A]`).textContent();
  check('默认夹紧预演 A 为 1000–2000', clampA.trim() === '1000–2000', `got="${clampA}"`);
  check('夹紧预演仅 1 条受影响句（B 不动）', (await page.locator('[data-testid=preview-row]').count()) === 1);
  await page.screenshot({ path: `${SHOT_DIR}/05-clamp-dialog.png` });
  await page.click('[data-testid=drag-confirm]');
  await page.waitForSelector('[data-testid=drag-dialog]', { state: 'detached', timeout: 5000 });
  st = await state();
  check('夹紧提交后 A=[1000,2000) B=[2000,3000)',
    st.cues[0].id === 'cue-A' && st.cues[0].startMs === 1000 && st.cues[0].endMs === 2000 &&
    st.cues[1].startMs === 2000 && st.cues[1].endMs === 3000,
    JSON.stringify(st.cues.map((c) => [c.id, c.startMs, c.endMs])));
  check('提交后修订号 +1', st.revision === 2, `rev=${st.revision}`);
  // 真实撤销按钮
  await page.click('[data-testid=btn-undo]');
  await sleep(300);
  st = await state();
  check('顶栏撤销按钮回到原始 A=[0,1000)', st.cues[0].startMs === 0 && st.revision === 1, `rev=${st.revision} a0=${st.cues[0].startMs}`);

  // API 精确核验两路规范数值（各自重载干净示例）
  await loadSampleFresh();
  const r1 = await page.evaluate(() => window.__WB__.drag('cue-A', 2500, 'clamp'));
  check('API 夹紧精确结果 A[1000,2000) B 不变',
    r1.ok && r1.cues[0].startMs === 1000 && r1.cues[0].endMs === 2000 &&
    r1.cues[1].startMs === 2000 && r1.cues[1].endMs === 3000, JSON.stringify(r1.cues));

  await loadSampleFresh();
  const r2 = await page.evaluate(() => window.__WB__.drag('cue-A', 2500, 'cascade'));
  check('API 联动精确结果 A[2500,3500) B[3500,4500)',
    r2.ok && r2.cues[0].startMs === 2500 && r2.cues[0].endMs === 3500 &&
    r2.cues[1].startMs === 3500 && r2.cues[1].endMs === 4500, JSON.stringify(r2.cues));
  await page.evaluate(() => window.__WB__.undo());
  await sleep(300);
  check('API 撤销后回到原始 A/B', (await state()).cues[0].startMs === 0);

  // 真实 UI 拖动 + 切换联动 + 确认（校验预览与提交一致、不变量）
  const tb2 = await page.locator('[data-testid=track]').boundingBox();
  const xFor2 = (ms) => tb2.x + (ms / dur) * tb2.width;
  const ab2 = await page.locator('[data-testid=cue-block][data-cue-id=cue-A]').boundingBox();
  const g2x = ab2.x + ab2.width / 2, g2y = ab2.y + ab2.height / 2;
  const tX = xFor2(3000);
  await page.mouse.move(g2x, g2y); await page.mouse.down();
  for (const frac of [0.2, 0.5, 0.8, 1]) {
    await page.mouse.move(g2x + (tX - g2x) * frac, g2y, { steps: 4 }); await sleep(50);
  }
  await page.mouse.up();
  await page.waitForSelector('[data-testid=drag-dialog]', { timeout: 5000 });
  await page.click('[data-testid=strategy-cascade]');
  await sleep(200);
  const previewCascade = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid=preview-row]')].map((tr) => ({
      id: tr.getAttribute('data-cue-id'),
      nt: tr.querySelector(`[data-testid="new-time-${tr.getAttribute('data-cue-id')}"]`)?.textContent.trim(),
    })));
  check('联动预览列出 2 条受影响句', previewCascade.length === 2, JSON.stringify(previewCascade));
  const parse = (s) => s.split('–').map(Number);
  const aPrev = parse(previewCascade.find((p) => p.id === 'cue-A').nt);
  const bPrev = parse(previewCascade.find((p) => p.id === 'cue-B').nt);
  check('联动预览保持时长/相邻/不超末端',
    aPrev[1] - aPrev[0] === 1000 && bPrev[1] - bPrev[0] === 1000 && aPrev[1] === bPrev[0] && bPrev[1] <= 5000,
    JSON.stringify(previewCascade));
  await page.screenshot({ path: `${SHOT_DIR}/06-cascade-dialog.png` });
  await page.click('[data-testid=drag-confirm]');
  await page.waitForSelector('[data-testid=drag-dialog]', { state: 'detached' });
  st = await state();
  const aNow = st.cues.find((c) => c.id === 'cue-A');
  const bNow = st.cues.find((c) => c.id === 'cue-B');
  check('联动提交结果与预览表一致',
    aNow.startMs === aPrev[0] && aNow.endMs === aPrev[1] && bNow.startMs === bPrev[0] && bNow.endMs === bPrev[1],
    `preview=${JSON.stringify(previewCascade)} now=${JSON.stringify([[aNow.startMs, aNow.endMs], [bNow.startMs, bNow.endMs]])}`);

  // 组合字符拆分：重载干净示例（A 回到 [0,1000)），用显式转义文本
  await loadSampleFresh();
  await page.evaluate((t) => window.__WB__.setText('cue-A', t), COMBO_TEXT);
  await sleep(200);
  await page.evaluate(() => window.__WB__.openSplit('cue-A'));
  await page.waitForSelector('[data-testid=split-dialog]', { timeout: 5000 });
  const chipCount = await page.locator('[data-testid=grapheme-chip]').count();
  check('拆分对话框字素芯片数=6（c a f e+组合记号 世 界）', chipCount === 6, `chips=${chipCount}`);
  await page.click('[data-testid=boundary-gap][data-boundary="4"]');
  await page.fill('[data-testid=split-ms-input]', '500');
  await sleep(150);
  const leftText = await page.locator('[data-testid=split-left-text]').textContent();
  const rightText = await page.locator('[data-testid=split-right-text]').textContent();
  check('拆分预览左段含完整组合簇（cafe+U+0301）', leftText === COMBO_LEFT, `left=${JSON.stringify(leftText)} expected=${JSON.stringify(COMBO_LEFT)}`);
  check('拆分预览右段为世界', rightText === '世界', `right=${JSON.stringify(rightText)}`);
  const confirmDisabled = await page.locator('[data-testid=split-confirm]').isDisabled();
  check('双约束合法时确认按钮可用', confirmDisabled === false);
  await page.screenshot({ path: `${SHOT_DIR}/07-split-dialog.png` });
  await page.click('[data-testid=split-confirm]');
  await page.waitForSelector('[data-testid=split-dialog]', { state: 'detached' });
  st = await state();
  check('拆分后轨为 3 句：两子句在 500ms 相邻且覆盖原 A[0,1000)，B 仍在 [2000,3000)',
    st.cues.length === 3 &&
    st.cues[0].startMs === 0 && st.cues[0].endMs === 500 &&
    st.cues[1].startMs === 500 && st.cues[1].endMs === 1000 &&
    st.cues[2].id === 'cue-B' && st.cues[2].startMs === 2000 && st.cues[2].endMs === 3000,
    JSON.stringify(st.cues.map((c) => [c.id, c.startMs, c.endMs])));
  const splitKids = st.cues.filter((c) => c.text.includes('cafe'));
  check('组合簇未被拆开（子句文本=cafe+U+0301）', splitKids.length === 1 && splitKids[0].text === COMBO_LEFT,
    JSON.stringify(splitKids.map((c) => c.text)));

  // 合并相邻子句（真实按钮）
  const leftKidId = st.cues.find((c) => c.text.includes('cafe'))?.id;
  await page.locator(`[data-testid=cue-row][data-cue-id="${leftKidId}"] [data-testid=btn-merge-row]`).click();
  await sleep(300);
  st = await state();
  const merged = st.cues.find((c) => c.text.includes('\n'));
  check('合并以换行连接两段原文', !!merged && merged.text === `${COMBO_LEFT}\n世界`, JSON.stringify(merged?.text));

  // 导出真实下载
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('[data-testid=btn-export]'),
  ]);
  const dlPath = await download.path();
  const pkg = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
  check('导出包格式与修订绑定',
    pkg.format === 'cc-subtitle-workbench/package' && pkg.schemaVersion === 2 && pkg.revision === st.revision,
    `rev=${pkg.revision} live=${st.revision}`);
  check('导出包含显示参数与测量说明',
    pkg.display.fontSize === 46 && pkg.display.aspect === '16:9' && !!pkg.display.box &&
    pkg.measurement.engine === 'canvas2d-measureText');
  check('导出包句子时间/原文与当前修订一致',
    pkg.cues.length === st.cues.length &&
    pkg.cues.every((c, i) => c.startMs === st.cues[i].startMs && c.endMs === st.cues[i].endMs && c.text === st.cues[i].text),
    `pkg=${pkg.cues.length} live=${st.cues.length}`);
  check('导出包 publishable=true', pkg.validation.publishable === true);
  fs.copyFileSync(dlPath, `${SHOT_DIR}/export-package.json`);
  const apiPkg = await page.evaluate(() => window.__WB__.exportPackage());
  check('API 导出包含断行布局行', Array.isArray(apiPkg.cues[0].layout.lines) && apiPkg.cues[0].layout.lineCount >= 1);

  // IndexedDB 恢复
  await sleep(900);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=welcome-overlay]', { timeout: 15000 });
  await page.waitForSelector('[data-testid=recovery-card]', { timeout: 8000 });
  check('重载后出现 IndexedDB 工程恢复卡片', await page.locator('[data-testid=recovery-card]').isVisible());
  await page.screenshot({ path: `${SHOT_DIR}/08-recovery.png` });
  await page.click('[data-testid=btn-recover]');
  await page.waitForSelector('[data-testid=btn-export]', { timeout: 15000 });
  await page.waitForFunction(() => window.__WB__?.getState().cues.length >= 2, null, { timeout: 10000 });
  st = await state();
  check('恢复后字幕条数/文本与离开前一致', st.cues.length === 2 && st.cues.some((c) => c.text.includes('\n')),
    JSON.stringify(st.cues.map((c) => c.text)));
  await page.waitForFunction(() => window.__WB__.getState().durationMs > 4000, null, { timeout: 15000 });
  check('恢复后媒体 Blob 从 IndexedDB 还原且时长正确', (await state()).durationMs > 4000);
  await page.screenshot({ path: `${SHOT_DIR}/09-recovered-workspace.png` });

  // 恢复后新增一条再用撤销按钮回退（恢复载入会重置撤销栈）
  const revBeforeAdd = (await state()).revision;
  await page.click('[data-testid=btn-add-cue]');
  await sleep(300);
  st = await state();
  check('恢复后新增字幕产生新修订', st.revision === revBeforeAdd + 1 && st.cues.length === 3, `rev=${st.revision}`);
  await page.click('[data-testid=btn-undo]');
  await sleep(300);
  st = await state();
  check('撤销按钮回退新增（条数与修订复原）', st.revision === revBeforeAdd && st.cues.length === 2,
    `rev=${st.revision} n=${st.cues.length}`);

  /* ==================================================================
   * 多轨叠字布局：10s 对白 + 其间 1s 音效注，三个合法槽
   * ================================================================== */
  await page.click('[data-testid=btn-stack-sample]');
  await page.waitForFunction(
    () => { const s = window.__WB__?.getState(); return s && s.cues.length === 2 && s.durationMs > 11000; },
    null, { timeout: 120000 },
  );
  await page.waitForFunction(() => window.__WB__.getState().fontReady === true, null, { timeout: 15000 });
  await sleep(500);
  st = await state();
  check('叠字示例载入：双轨两句（10s 对白 + 1s 音效）',
    st.tracks.length === 2 &&
    st.cues.some((c) => c.id === 'cue-dialogue' && c.startMs === 1000 && c.endMs === 11000 && c.trackId === 'track-dialogue') &&
    st.cues.some((c) => c.id === 'cue-sfx' && c.startMs === 5000 && c.endMs === 6000 && c.trackId === 'track-sfx'),
    JSON.stringify(st.cues.map((c) => [c.id, c.trackId, c.startMs, c.endMs])));
  check('叠字示例三个合法槽', JSON.stringify(st.stack.slotTops) === '[700,820,940]' && st.stack.minGapYPx === 12,
    JSON.stringify(st.stack));

  const stackLayout = async () => page.evaluate(() => window.__WB__.getStackLayout());
  let sl = await stackLayout();
  check('逐边界核活动集合：三段 [1000,5000)/[5000,6000)/[6000,11000)',
    sl.segments.length === 3 &&
    JSON.stringify(sl.segments.map((s) => [s.startMs, s.endMs])) === '[[1000,5000],[5000,6000],[6000,11000]]' &&
    JSON.stringify(sl.segments.map((s) => s.activeCueIds)) ===
      JSON.stringify([['cue-dialogue'], ['cue-dialogue', 'cue-sfx'], ['cue-dialogue']]),
    JSON.stringify(sl.segments.map((s) => [s.startMs, s.endMs, s.activeCueIds])));
  const slotOf = (layout, segIdx, cueId) => layout.segments[segIdx].assignments.find((a) => a.cueId === cueId)?.slot;
  check('保留法：对白全程槽 2、音效中段槽 0，跳位数 0、总偏好代价 0',
    slotOf(sl, 0, 'cue-dialogue') === 2 && slotOf(sl, 1, 'cue-dialogue') === 2 && slotOf(sl, 2, 'cue-dialogue') === 2 &&
    slotOf(sl, 1, 'cue-sfx') === 0 && sl.jumpCount === 0 && sl.totalCost === 0 && sl.ok === true,
    `jumps=${sl.jumpCount} cost=${sl.totalCost}`);
  check('位置依据：首段新排、中段对白保留 + 音效新排、末段保留',
    sl.segments[0].assignments[0].reason === 'placed' &&
    sl.segments[1].assignments.find((a) => a.cueId === 'cue-dialogue').reason === 'kept' &&
    sl.segments[1].assignments.find((a) => a.cueId === 'cue-sfx').reason === 'placed' &&
    sl.segments[2].assignments[0].reason === 'kept');
  check('逐片段复检（引擎自检）无问题', Array.isArray(sl.verifyIssues) && sl.verifyIssues.length === 0,
    JSON.stringify(sl.verifyIssues));
  const seg2d = sl.segments[1].assignments.find((a) => a.cueId === 'cue-dialogue');
  const seg2s = sl.segments[1].assignments.find((a) => a.cueId === 'cue-sfx');
  check('中段两框落在槽固定顶边且保持垂直间距（148px ≥ 12px）',
    seg2d.rect.y === 940 && seg2s.rect.y === 700 &&
    (seg2d.rect.y - (seg2s.rect.y + seg2s.rect.h)) >= 12 &&
    seg2d.rect.y + seg2d.rect.h <= 1080,
    JSON.stringify({ d: seg2d.rect, s: seg2s.rect }));

  // 画面与面板
  await wbCall('seek', 5500);
  await waitSettledTime(5500);
  check('t=5500 双轨同时可见（对白 + 音效）',
    JSON.stringify(await page.evaluate(() => window.__WB__.getVisibleCueIds())) === '["cue-dialogue","cue-sfx"]',
    JSON.stringify(await page.evaluate(() => window.__WB__.getVisibleCueIds())));
  const inkStack = await canvasInk();
  check('t=5500 Canvas 同时绘制两个字幕框（非透明像素>500）', inkStack > 500, `ink=${inkStack}`);
  check('时间轴渲染两条泳道', (await page.locator('[data-testid=track-lane]').count()) === 2);
  check('句表按轨分组渲染两组', (await page.locator('[data-testid=cue-track-group]').count()) === 2);
  check('布局面板显示跳位数 0 与总代价 0',
    (await page.locator('[data-testid=layout-jump-count]').textContent()) === '0' &&
    (await page.locator('[data-testid=layout-total-cost]').textContent()) === '0');
  check('布局面板当前片段列出两句及位置依据',
    (await page.locator('[data-testid=layout-row]').count()) === 2 &&
    (await page.locator('[data-testid=reason-cue-dialogue]').textContent()).includes('保留'));
  await page.screenshot({ path: `${SHOT_DIR}/10-stack-sample-5500.png` });

  // 锁定：锁仅缩小允许槽，仍与全部活动字幕合验
  await page.evaluate(() => window.__WB__.setPlacement('cue-dialogue', { lockedSlot: 2 }));
  await sleep(300);
  sl = await stackLayout();
  check('锁定对白到槽 2：布局仍可行且槽位不变', sl.ok && slotOf(sl, 1, 'cue-dialogue') === 2 && sl.jumpCount === 0);
  check('句表出现锁定徽标', (await page.locator('.lock-badge').count()) >= 1);
  await page.evaluate(() => window.__WB__.setPlacement('cue-sfx', { lockedSlot: 2 }));
  await sleep(300);
  sl = await stackLayout();
  check('两句都锁槽 2 → 与全部活动字幕合验后不可行', sl.ok === false && sl.segments[1].ok === false,
    JSON.stringify(sl.segments[1].failure));
  check('不可行片段给出具体活动集合与冲突原因',
    sl.segments[1].failure &&
    JSON.stringify(sl.segments[1].failure.active.map((a) => a.cueId).sort()) === '["cue-dialogue","cue-sfx"]' &&
    sl.segments[1].failure.reasons.length > 0);
  check('舞台出现布局不可行徽标（不绘制字幕框）', await page.locator('[data-testid=layout-failure-badge]').isVisible());
  let pkgLive = await page.evaluate(() => window.__WB__.exportPackage());
  check('锁定冲突时导出校验 publishable=false', pkgLive.validation.publishable === false &&
    pkgLive.validation.layoutFailures.length > 0);
  await page.screenshot({ path: `${SHOT_DIR}/11-stack-lock-conflict.png` });
  await page.evaluate(() => window.__WB__.setPlacement('cue-sfx', { lockedSlot: null }));
  await sleep(300);
  sl = await stackLayout();
  check('解锁音效后恢复可行（对白仍锁槽 2）', sl.ok === true && sl.jumpCount === 0);
  await page.evaluate(() => window.__WB__.setPlacement('cue-dialogue', { lockedSlot: null }));
  await sleep(200);

  // 只剩一个槽且两框同在 → 无法发布
  await page.evaluate(() => window.__WB__.setStack({ slotTops: [700] }));
  await sleep(300);
  sl = await stackLayout();
  check('只剩一个槽：中段两框同在 → 不可行', sl.ok === false && sl.segments[1].ok === false &&
    sl.segments[0].ok === true && sl.segments[2].ok === true);
  pkgLive = await page.evaluate(() => window.__WB__.exportPackage());
  check('单槽冲突时无法发布（publishable=false 且含冲突说明）',
    pkgLive.validation.publishable === false &&
    pkgLive.validation.layoutFailures[0].active.length === 2 &&
    pkgLive.validation.layoutFailures[0].reasons.length > 0,
    JSON.stringify(pkgLive.validation.layoutFailures[0]?.reasons));
  check('布局面板展示失败片段的冲突原因', await page.locator('[data-testid=layout-failure-reason]').first().isVisible());
  await page.screenshot({ path: `${SHOT_DIR}/12-stack-one-slot-infeasible.png` });
  await page.evaluate(() => window.__WB__.setStack({ slotTops: [700, 820, 940] }));
  await sleep(300);
  sl = await stackLayout();
  check('恢复三槽后布局重新可行', sl.ok === true && sl.jumpCount === 0 && sl.totalCost === 0);

  // 导出叠字包并逐片段重读检查
  const [download2] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('[data-testid=btn-export]'),
  ]);
  const dlPath2 = await download2.path();
  const pkg2 = JSON.parse(fs.readFileSync(dlPath2, 'utf8'));
  check('叠字导出包：双轨 + 分段 + 实际槽位',
    pkg2.tracks.length === 2 &&
    pkg2.stackLayout.segments.length === 3 &&
    pkg2.stackLayout.jumpCount === 0 &&
    pkg2.stackLayout.totalCost === 0 &&
    pkg2.stackLayout.ok === true,
    `segments=${pkg2.stackLayout.segments.length} jumps=${pkg2.stackLayout.jumpCount}`);
  check('叠字导出包每句带 placement 且 publishable=true',
    pkg2.cues.every((c) => c.placement && Array.isArray(c.placement.allowedSlots)) &&
    pkg2.validation.publishable === true);
  const verifyRemote = await page.evaluate((p) => window.__WB__.verifyPackage(p), pkg2);
  check('重读导出包逐片段检查通过（verifyPackage 返回空）',
    Array.isArray(verifyRemote) && verifyRemote.length === 0, JSON.stringify(verifyRemote));
  fs.copyFileSync(dlPath2, `${SHOT_DIR}/stack-package.json`);
  await page.screenshot({ path: `${SHOT_DIR}/13-stack-final.png` });
} catch (err) {
  check('E2E 执行无异常', false, err?.stack || String(err));
  await page.screenshot({ path: `${SHOT_DIR}/error.png` }).catch(() => {});
} finally {
  await sleep(500);
  const realErrors = consoleErrors.filter((e) => !/Failed to load resource|favicon|404|dbus|DBus|bus\.cc|Floss|VizNull|sandbox_linux/i.test(e));
  check('浏览器控制台无未预期错误', realErrors.length === 0, realErrors.slice(0, 5).join(' || '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n==== E2E SUMMARY: ${results.length - failed.length}/${results.length} passed ====`);
  process.exit(failed.length === 0 ? 0 : 1);
}
