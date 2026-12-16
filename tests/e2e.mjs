// 화면 흐름 + 두 브라우저 교차 확인 (Playwright, 휴대폰 크기)
//   1) Firebase 에뮬레이터 실행:  npx firebase emulators:start --only auth,firestore --project demo-noodle
//   2) 정적 서버 실행:            python3 -m http.server 5173
//   3) node tests/e2e.mjs        (스크린샷: tests/shots/)
import { createRequire } from 'module';
import fs from 'fs';
import assert from 'assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const URL0 = 'http://localhost:5173/?emu=1';
const SHOTS = new URL('./shots/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const PROJECT = 'demo-noodle';
await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0;
const ok = (name) => { pass++; console.log('  ✓', name); };
const visible = (page, id) => page.$eval(id, el => el.classList.contains('on'));
async function shot(page, name) { await sleep(450); await page.screenshot({ path: SHOTS + name + '.png' }); }
async function newUser() {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  [pageerror]', e.message));
  await page.goto(URL0);
  await page.waitForTimeout(1200);
  return { ctx, page };
}
// 젓가락 드래그: 천천히 여러 번 당긴 뒤, 마지막에 빠르게 당겨 끊음
async function play(page, ramenName, strokes) {
  if (await visible(page, '#s-result')) { await page.click('[data-act="pick"]'); await sleep(400); }
  if (await visible(page, '#s-rank')) { await page.click('[data-act="rank-back"]'); await sleep(400); }
  await page.click(`.card:has-text("${ramenName}")`);
  await page.click('[data-act="start"]');
  await page.waitForTimeout(700);
  assert.ok(await visible(page, '#s-play'));
  const m = page.mouse;
  for (let s = 0; s < strokes; s++) {
    await m.move(195, 720); await m.down();
    for (let y = 720; y > 260; y -= 20) { await m.move(195, y); await sleep(30); }
    await m.up(); await sleep(200);
  }
  // 빠르게 당겨서 끊기
  for (let k = 0; k < 6 && await visible(page, '#s-play'); k++) {
    await m.move(195, 730); await m.down();
    for (let y = 730; y > 60; y -= 90) { await m.move(195, y); await sleep(8); }
    await m.up();
    await sleep(150);
  }
  // 코인 업데이트 후: 끊기면 부활 팝업이 먼저 뜸 → 결과 보기
  await page.waitForSelector('#s-result.on, #m-revive.on', { timeout: 40000 });
  if (await page.$('#m-revive.on')) { await page.click('[data-act="revive-no"]'); }
  await page.waitForSelector('#s-result.on', { timeout: 40000 });
  return Number(await page.textContent('#res-cm'));
}
async function rankRows(page) {
  await page.waitForFunction(() => !document.querySelector('#rk-list .rk-dots'));
  return page.$$eval('#rk-list .rk-row', rows => rows.map(r => [r.querySelector('.rk-rank').textContent.trim() || r.querySelector('.rk-rank svg').getAttribute('aria-label'), r.querySelector('.rk-name').textContent, r.querySelector('.rk-cm').textContent.replace(/\s+/g, ' ').trim(), r.classList.contains('me')]));
}

// ---------- 사용자 A: 온보딩 끝까지 → 닉네임 ----------
const A = await newUser();
assert.ok(await visible(A.page, '#s-onboard')); ok('1. 처음 실행하면 온보딩');
await shot(A.page, '01-onboarding');
await A.page.click('#ob-next'); await sleep(400); await A.page.click('#ob-next'); await sleep(400);
assert.equal(await A.page.textContent('#ob-next'), '시작하기');
await A.page.click('#ob-next'); await sleep(600);
assert.ok(await visible(A.page, '#s-nick')); ok('2. 온보딩 완료 → 닉네임 설정 화면');
assert.ok(await A.page.$eval('#nk-go', b => b.disabled));
await shot(A.page, '02-nickname-empty');
await A.page.fill('#nk-input', 'a');
assert.equal(await A.page.textContent('#nk-hint'), '2~10글자로 입력해주세요.');
assert.ok(await A.page.$eval('#nk-go', b => b.disabled));
await A.page.fill('#nk-input', '라면 왕!');
assert.equal(await A.page.textContent('#nk-hint'), '한글, 영문, 숫자, 밑줄(_)만 쓸 수 있어요.');
await A.page.fill('#nk-input', '  면발장인  ');
assert.ok(!(await A.page.$eval('#nk-go', b => b.disabled)));
await shot(A.page, '03-nickname-filled');
await A.page.click('#nk-go');
await A.page.waitForSelector('#s-select.on');
ok('4. 닉네임 등록 → 라면 선택 화면 (앞뒤 공백 제거)');
assert.ok(await A.page.$('#s-select .topbar [data-act="rank"]'));
await shot(A.page, '04-select-with-trophy');
ok('6. 라면 선택 우측 상단 트로피 버튼');

// ---------- 사용자 B: 건너뛰기 → 닉네임 (중복 확인) ----------
const B = await newUser();
await B.page.click('[data-act="skip"]'); await sleep(600);
assert.ok(await visible(B.page, '#s-nick')); ok('3. 건너뛰기 → 닉네임 설정 화면');
await B.page.fill('#nk-input', '면발장인');
await B.page.click('#nk-go');
await B.page.waitForFunction(() => document.querySelector('#nk-hint').textContent === '이미 사용 중인 닉네임이에요!');
await shot(B.page, '05-nickname-taken');
ok('중복 닉네임 → "이미 사용 중인 닉네임이에요!"');
await B.page.fill('#nk-input', '시발라면');
assert.equal(await B.page.textContent('#nk-hint'), '사용할 수 없는 닉네임이에요.');
await B.page.fill('#nk-input', 'Ramen_Kim');
await B.page.click('#nk-go');
await B.page.waitForSelector('#s-select.on');

// ---------- 플레이 ----------
const a1 = await play(A.page, '기본라면', 3);
await shot(A.page, '06-result-A');
const b1 = await play(B.page, '기본라면', 5);
console.log(`    A 기본라면 ${a1} cm, B 기본라면 ${b1} cm`);
const b2 = await play(B.page, '사골라면', 2);
console.log(`    B 사골라면 ${b2} cm`);
await sleep(1500);

// ---------- 두 번째 실행 (A 새로고침) ----------
await A.page.reload(); await sleep(1500);
assert.ok(await visible(A.page, '#s-select')); ok('5. 두 번째 실행부터 바로 라면 선택');
await A.page.click('.card:has-text("기본라면")');
await A.page.click('[data-act="rank"]');
assert.ok(await visible(A.page, '#s-rank')); ok('7. 트로피 → 전체 랭킹 화면');
const rA = await rankRows(A.page);
await B.page.click('[data-act="pick"]'); await sleep(400);
await B.page.click('.card:has-text("기본라면")');
await B.page.click('[data-act="rank"]');
const rB = await rankRows(B.page);
console.log('    A가 본 기본라면 랭킹:', JSON.stringify(rA));
console.log('    B가 본 기본라면 랭킹:', JSON.stringify(rB));
const strip = r => r.map(x => x.slice(0, 3));
assert.deepEqual(strip(rA), strip(rB));
assert.equal(rA.length, 2);
const hi = Math.max(a1, b1), lo = Math.min(a1, b1);
assert.deepEqual(rA.map(x => x[2]), [hi.toFixed(1) + ' cm', lo.toFixed(1) + ' cm']);
assert.ok(rA.find(x => x[1] === '면발장인')[3] && !rA.find(x => x[1] === 'Ramen_Kim')[3]);
assert.ok(rB.find(x => x[1] === 'Ramen_Kim')[3]);
ok('9. 서로 다른 두 브라우저에서 같은 랭킹 (내 행 강조)');
await shot(A.page, '07-rank-A-basic');
await shot(B.page, '08-rank-B-basic');

// 탭 전환: 사골라면에는 B만, 매운 볶음면은 기록 없음
await A.page.click('[data-rk="sagol"]');
const rs = await rankRows(A.page);
assert.equal(rs.length, 1); assert.equal(rs[0][1], 'Ramen_Kim');
assert.match(await A.page.textContent('#rk-me'), /아직 도전 기록이 없어요!/);
await shot(A.page, '09-rank-A-sagol');
await A.page.click('[data-rk="bulldak"]');
await A.page.waitForFunction(() => document.querySelector('#rk-list').textContent.includes('첫 번째 면발 장인'));
assert.match(await A.page.textContent('#rk-list'), /아직 기록이 없어요!\s*첫 번째 면발 장인이 되어보세요 🍜/);
await shot(A.page, '10-rank-empty');
ok('8. 라면별 순위 분리 + 기록 없음 안내');

// ---------- 최고 기록 갱신 / 중복 없음 ----------
await A.page.click('[data-act="rank-back"]');
let a2 = 0;
for (let i = 0; i < 4 && a2 <= hi; i++) a2 = Math.max(a2, await play(A.page, '기본라면', 7 + i * 2));
console.log(`    A 재도전 최고 ${a2} cm`);
await sleep(1500);
await A.page.click('[data-act="pick"]'); await sleep(400);
await A.page.click('.card:has-text("기본라면")');
await A.page.click('[data-act="rank"]');
const rA2 = await rankRows(A.page);
console.log('    갱신 후 랭킹:', JSON.stringify(rA2));
assert.equal(rA2.filter(x => x[1] === '면발장인').length, 1);
assert.equal(rA2.length, 2);
const bestA = Math.max(a1, a2);
assert.equal(rA2.find(x => x[1] === '면발장인')[2], bestA.toFixed(1) + ' cm');
ok('10·11. 최고 기록 갱신 반영, 한 사용자 한 줄');

// ---------- 닉네임 변경 ----------
const meBefore = (await A.page.textContent('#rk-me')).replace(/\s+/g, ' ');
await A.page.click('[data-act="nick-edit"]');
assert.ok(await visible(A.page, '#s-nick'));
assert.equal(await A.page.inputValue('#nk-input'), '면발장인');
await shot(A.page, '11-nickname-edit');
await A.page.fill('#nk-input', 'ramen_kim');
await A.page.click('#nk-go');
await A.page.waitForFunction(() => document.querySelector('#nk-hint').textContent === '이미 사용 중인 닉네임이에요!');
await A.page.fill('#nk-input', '국수왕');
await A.page.click('#nk-go');
await A.page.waitForSelector('#s-rank.on');
const rA3 = await rankRows(A.page);
const meAfter = (await A.page.textContent('#rk-me')).replace(/\s+/g, ' ');
console.log('    변경 전:', meBefore, '/ 변경 후:', meAfter);
assert.equal(meBefore.replace('면발장인', '국수왕'), meAfter);
assert.deepEqual(rA3.map(x => x[2]), rA2.map(x => x[2]));
await B.page.click('[data-rk="sagol"]'); await B.page.click('[data-rk="basic"]');
await B.page.waitForFunction(() => document.querySelector('#rk-list').textContent.includes('국수왕'));
const rB3 = await rankRows(B.page);
assert.ok(rB3.some(x => x[1] === '국수왕') && !rB3.some(x => x[1] === '면발장인'));
await shot(A.page, '12-rank-after-rename');
ok('13. 닉네임 변경 후에도 같은 기록·순위 (상대 브라우저에도 반영)');

// ---------- TOP 10 밖 내 순위 ----------
// 다른 사용자 10명이 A보다 높은 기록을 등록 (서버 규칙을 통과하는 실제 제출)
const vm = await import('vm');
const SRC = fs.readFileSync(new URL('../js/online.js', import.meta.url), 'utf8');
for (let i = 0; i < 10; i++) {
  const store = new Map();
  const win = { NG: { FIREBASE: {} }, localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } };
  const ctx = vm.createContext({ window: win, location: { search: '?emu=1', hostname: '127.0.0.1' }, fetch, URLSearchParams, AbortController, setTimeout, clearTimeout, Date, Math, JSON, Promise });
  vm.runInContext(SRC, ctx);
  const O = win.NG.Online;
  assert.equal((await O.saveNickname('장인' + i)).ok, true);
  O.beginPlay('basic'); await sleep(1500);
  assert.equal((await O.finishPlay('basic', bestA + 1 + i, 4400)).submitted, true);
}
await A.page.click('[data-rk="sagol"]'); await A.page.click('[data-rk="basic"]');
await A.page.waitForFunction(() => document.querySelectorAll('#rk-list .rk-row').length === 10 && /\d+위/.test(document.querySelector('#rk-me').textContent) && !document.querySelector('#rk-list').textContent.includes('국수왕'));
const rA4 = await rankRows(A.page);
assert.equal(rA4.length, 10);
assert.ok(!rA4.some(x => x[1] === '국수왕'));
const me4 = (await A.page.textContent('#rk-me')).replace(/\s+/g, ' ');
console.log('    TOP 10 밖:', me4);
const expectRank = 10 + (b1 > bestA ? 1 : 0) + 1;
assert.match(me4, new RegExp(`${expectRank}위\\s*\\|\\s*국수왕\\s*\\|\\s*${bestA.toFixed(1)} cm`));
await shot(A.page, '13-rank-outside-top10');
ok('12. TOP 10 밖에서도 내 순위 표시');

// ---------- 개인 기록 유지 ----------
await A.page.click('[data-act="rank-back"]');
const bestCard = await A.page.textContent('.card:has-text("기본라면") .best b');
assert.equal(bestCard, bestA.toFixed(1) + ' cm');
ok('14. 개인 최고 기록 유지');

// ---------- 기존 사용자(로컬 기록만 있음) ----------
const ctxC = await browser.newContext(phone);
await ctxC.addInitScript(() => {
  if (!localStorage.getItem('noodle.best.v1')) {
    localStorage.setItem('noodle.best.v1', JSON.stringify({ basic: 77.7, jjajang: 12.3 }));
    localStorage.setItem('noodle.onboarded.v1', '1');
  }
});
const C = await ctxC.newPage();
await C.goto(URL0); await sleep(1200);
assert.ok(await visible(C, '#s-nick'));
assert.match(await C.textContent('#nk-note'), /내 최고 기록은 그대로 남아 있어요/);
await shot(C, '14-nickname-legacy-user');
await C.fill('#nk-input', '옛날유저');
await C.click('#nk-go');
await C.waitForSelector('#s-select.on');
assert.equal(await C.textContent('.card:has-text("기본라면") .best b'), '77.7 cm');
assert.equal(await C.textContent('.card:has-text("짜장라면") .best b'), '12.3 cm');
ok('기존 사용자: 닉네임 설정 화면으로 안내, 로컬 기록 유지');

// ---------- 네트워크 오류 ----------
await C.click('[data-act="rank"]');
await rankRows(C);
await ctxC.setOffline(true);
await C.click('[data-act="rank-back"]');
await C.click('[data-act="rank"]');
await C.waitForFunction(() => document.querySelector('#rk-list').textContent.includes('랭킹을 불러오지 못했어요'));
assert.ok(await C.$('[data-act="rank-retry"]'));
await shot(C, '15-rank-offline');
await C.click('[data-act="rank-back"]');
await play(C, '기본라면', 2);
ok('오프라인: 오류 안내 + 새로고침 버튼, 게임은 정상 플레이');
await ctxC.setOffline(false);
await C.click('[data-act="pick"]'); await C.click('[data-act="rank"]');
await C.click('[data-act="rank-retry"]').catch(() => {});
await rankRows(C);
ok('연결 복구 후 새로고침으로 다시 불러오기');

await browser.close();
console.log(`\n${pass}개 확인 통과`);
