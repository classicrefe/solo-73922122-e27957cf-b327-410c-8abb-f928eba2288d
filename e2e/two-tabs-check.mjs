// 双标签页续练记录自检（真实浏览器）：
// 复现并验证修复后的行为——
// 1. 甲乙两页打开同一份谱；甲页换谱并设循环，乙页在旧谱翻页，旧页不能覆盖续练记录；
// 2. 刷新甲页：恢复最近一轮的谱、位置与循环；
// 3. 即使贴回完全相同的 JSON，旧轮次页面也无法覆盖续练记录；
// 4. 换谱校验失败：错误提示，本页谱/位置/循环保留，续练记录保留；
// 5. 升级兼容：旧格式（无 roundId）记录可直接续练。
// 用法：node e2e/two-tabs-check.mjs [baseURL]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'http://localhost:8099';
const SHOT_DIR = new URL('../selfcheck-screenshots/', import.meta.url).pathname;
mkdirSync(SHOT_DIR, { recursive: true });

const steps = [];
function check(name, cond, extra = '') {
  steps.push({ name, ok: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) process.exitCode = 1;
}

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PW_EXECUTABLE || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const pageA = await context.newPage();
const pageB = await context.newPage();
pageA.on('pageerror', (err) => check('甲页无未捕获异常', false, String(err)));
pageB.on('pageerror', (err) => check('乙页无未捕获异常', false, String(err)));

const tid = (page, id) => page.getByTestId(id);
const pos = async (page) =>
  (await tid(page, 'position-label').innerText()).replace(/\s+/g, ' ').trim();
const title = async (page) => (await tid(page, 'score-title').innerText()).trim();
const readStorage = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)), 'jianpu-turner-state-v1');

async function applyJson(page, text) {
  await tid(page, 'btn-open-json').click();
  await page.waitForSelector('[data-testid="json-dialog"]');
  await tid(page, 'json-editor').fill(text);
  await tid(page, 'json-apply').click();
}

const twinkleJson = await pageA.evaluate(
  () =>
    // 示例谱文本从页面按钮拿不到原文，这里直接复用一份合法小星星 JSON
    JSON.stringify({
      title: '小星星（反复与一房二房示例）',
      body: [
        { no: 1, notes: '1 1 5 5 | 6 6 5 -' },
        { no: 2, notes: '4 4 3 3 | 2 2 1 -' },
        {
          type: 'repeat',
          label: '副歌',
          times: 2,
          body: [
            { no: 3, notes: '5 5 4 4 | 3 3 2 -' },
            { no: 4, notes: '5 5 4 4 | 3 3 2 -' },
          ],
          endings: [
            { passes: [1], label: '一房', body: [{ no: 5, notes: '2 2 1 -' }] },
            { passes: [2], label: '二房', body: [{ no: 6, notes: '2 2 1 - | 结束句' }] },
          ],
        },
        { no: 7, notes: '1 1 5 5 | 6 6 5 -' },
      ],
    }),
);

try {
  // ---- 两页打开同一份默认谱 ----
  await pageA.goto(BASE, { waitUntil: 'networkidle' });
  await pageB.goto(BASE, { waitUntil: 'networkidle' });
  await pageA.waitForSelector('[data-testid="stage"]');
  await pageB.waitForSelector('[data-testid="stage"]');
  check('甲页初始为嵌套示例曲 1/16', (await title(pageA)).includes('嵌套反复示例曲') && /1 \/ 16/.test(await pos(pageA)));
  check('乙页初始为同一份谱 1/16', (await title(pageB)).includes('嵌套反复示例曲') && /1 \/ 16/.test(await pos(pageB)));
  check('初始续练记录轮次为 0', (await readStorage(pageA)).roundId === 0);

  // ---- 甲页换谱（小星星），新轮次从第一页开始、循环清空 ----
  await applyJson(pageA, twinkleJson);
  await pageA.waitForSelector('[data-testid="json-dialog"]', { state: 'detached' });
  check('甲页换谱后标题=小星星', (await title(pageA)).includes('小星星'));
  check('甲页换谱后位置 1/9 且无循环', /1 \/ 9/.test(await pos(pageA)) && (await tid(pageA, 'loop-range').count()) === 0, await pos(pageA));
  let saved = await readStorage(pageA);
  check('续练记录更新为轮次 1 的新谱', saved.roundId === 1 && saved.source === twinkleJson && saved.index === 0, `round=${saved.roundId}`);
  await pageA.screenshot({ path: `${SHOT_DIR}12-tab-a-new-round.png` });

  // ---- 甲页在新谱上翻页并设循环 ----
  await tid(pageA, 'btn-next').click(); // #2
  await tid(pageA, 'btn-mark-start').click();
  await tid(pageA, 'btn-next').click(); // #3
  await tid(pageA, 'btn-mark-end').click();
  check('甲页循环 #2↔#3 生效', (await tid(pageA, 'loop-range').innerText()).includes('#2'));
  saved = await readStorage(pageA);
  check('甲页操作写进续练记录（轮次 1，位置 #3）', saved.roundId === 1 && saved.index === 2, `index=${saved.index}`);

  // ---- 乙页仍停在旧谱；在旧谱翻页、设循环，只在本页生效 ----
  check('乙页视图仍是旧谱', (await title(pageB)).includes('嵌套反复示例曲'));
  await tid(pageB, 'btn-next').click();
  await tid(pageB, 'btn-next').click(); // #3
  await tid(pageB, 'btn-mark-start').click();
  await tid(pageB, 'btn-next').click(); // #4
  await tid(pageB, 'btn-mark-end').click();
  check('乙页本地位置 #4 且循环生效', /4 \/ 16/.test(await pos(pageB)) && (await tid(pageB, 'loop-range').count()) === 1, await pos(pageB));
  saved = await readStorage(pageB);
  check('乙页旧轮次操作未覆盖续练记录（仍是轮次1/小星星/#3）',
    saved.roundId === 1 && saved.source === twinkleJson && saved.index === 2,
    `round=${saved.roundId} index=${saved.index}`);
  await pageB.screenshot({ path: `${SHOT_DIR}13-tab-b-stale-local-only.png` });

  // ---- 刷新甲页：恢复最近一轮的谱、位置与循环 ----
  await pageA.reload({ waitUntil: 'networkidle' });
  await pageA.waitForSelector('[data-testid="stage"]');
  check('刷新后甲页恢复小星星', (await title(pageA)).includes('小星星'));
  check('刷新后甲页恢复位置 3/9', /3 \/ 9/.test(await pos(pageA)), await pos(pageA));
  check('刷新后甲页恢复循环区间', (await tid(pageA, 'loop-range').count()) === 1);
  // 恢复后继续操作仍能保存
  await tid(pageA, 'btn-next').click(); // 循环尾 -> 回绕 #2
  check('恢复后翻页按循环回绕到 2/9', /2 \/ 9/.test(await pos(pageA)), await pos(pageA));
  saved = await readStorage(pageA);
  check('恢复后的操作继续写入续练记录', saved.roundId === 1 && saved.index === 1, `index=${saved.index}`);
  await pageA.screenshot({ path: `${SHOT_DIR}14-tab-a-reloaded-resumed.png` });

  // ---- 新开标签页：同样恢复最近一轮 ----
  const pageC = await context.newPage();
  await pageC.goto(BASE, { waitUntil: 'networkidle' });
  await pageC.waitForSelector('[data-testid="stage"]');
  check('新标签页恢复小星星 2/9', (await title(pageC)).includes('小星星') && /2 \/ 9/.test(await pos(pageC)), await pos(pageC));
  check('新标签页恢复循环', (await tid(pageC, 'loop-range').count()) === 1);
  await pageC.close();

  // ---- 相同 JSON 再应用：仍开新一轮，旧轮次页不能覆盖 ----
  const beforeReapply = await readStorage(pageA);
  await applyJson(pageA, twinkleJson);
  await pageA.waitForSelector('[data-testid="json-dialog"]', { state: 'detached' });
  check('相同 JSON 再应用仍开启轮次 2', (await readStorage(pageA)).roundId === 2);
  check('再应用后回到新谱第一页 1/9、无循环', /1 \/ 9/.test(await pos(pageA)) && (await tid(pageA, 'loop-range').count()) === 0);
  // 乙页仍停在旧轮次（本地旧谱），翻一下不能覆盖
  await tid(pageB, 'btn-next').click();
  saved = await readStorage(pageB);
  check('相同 JSON 换谱后，乙页旧轮次仍无法覆盖', saved.roundId === 2 && saved.source === twinkleJson && saved.index === 0,
    `round=${saved.roundId} index=${saved.index}`);
  check('再应用前轮次 1 的记录确实已被取代', beforeReapply.roundId === 1);

  // ---- 换谱校验失败：错误提示，本页谱/位置/循环保留，续练记录保留 ----
  const beforeFail = await readStorage(pageA);
  await tid(pageA, 'btn-open-json').click();
  await pageA.waitForSelector('[data-testid="json-dialog"]');
  await tid(pageA, 'json-editor').fill('{ "body": [!!!非法');
  await tid(pageA, 'json-apply').click();
  await pageA.waitForSelector('[data-testid="json-error"]');
  check('非法换谱显示错误', await tid(pageA, 'json-error').isVisible());
  check('失败后对话框保留、本页仍是小星星 1/9',
    (await tid(pageA, 'json-dialog').count()) === 1 && /1 \/ 9/.test(await pos(pageA)),
    await pos(pageA));
  check('失败后续练记录原样保留', JSON.stringify(await readStorage(pageA)) === JSON.stringify(beforeFail));
  await pageA.screenshot({ path: `${SHOT_DIR}15-invalid-json-record-kept.png` });
  await tid(pageA, 'json-cancel').click();
  await pageA.waitForSelector('[data-testid="json-dialog"]', { state: 'detached' });

  // ---- 升级兼容：写入旧格式（无 roundId）记录后刷新 ----
  await pageA.evaluate((key) => {
    const raw = localStorage.getItem(key);
    const old = JSON.parse(raw);
    delete old.roundId;
    localStorage.setItem(key, JSON.stringify(old));
  }, 'jianpu-turner-state-v1');
  await pageA.reload({ waitUntil: 'networkidle' });
  await pageA.waitForSelector('[data-testid="stage"]');
  check('旧格式记录可直接续练（小星星 1/9）', (await title(pageA)).includes('小星星') && /1 \/ 9/.test(await pos(pageA)), await pos(pageA));
  await tid(pageA, 'btn-next').click();
  saved = await readStorage(pageA);
  check('旧记录按轮次 0 续练，操作后正常保存', saved.roundId === 0 && saved.index === 1, `round=${saved.roundId} index=${saved.index}`);
} catch (err) {
  check('浏览器流程未抛出异常', false, err?.stack?.split('\n').slice(0, 3).join(' | ') || String(err));
  await pageA.screenshot({ path: `${SHOT_DIR}two-tabs-error.png` }).catch(() => {});
} finally {
  await context.close();
  await browser.close();
}

const failed = steps.filter((s) => !s.ok);
console.log(`\n双标签页自检：总计 ${steps.length} 项，失败 ${failed.length} 项。截图：selfcheck-screenshots/12..15`);
process.exit(failed.length ? 1 : 0);
