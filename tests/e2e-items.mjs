// 코인·아이템 화면 테스트 (Playwright, 휴대폰 크기) — 요청서 '10. 테스트 및 검수' 20개 항목
//   1) Firebase 에뮬레이터:  npx firebase emulators:start --only auth,firestore --project demo-noodle
//   2) 정적 서버:            python3 -m http.server 5173
//   3) node tests/e2e-items.mjs   (스크린샷: tests/shots/items-*.png)
import { createRequire } from 'module';
import fs from 'fs';
import assert from 'assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const URL0 = 'http://localhost:5173/?emu=1';
const SHOTS = new URL('./shots/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const PROJECT = 'demo-noodle';
const DB = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0;
const ok = (name) => { pass++; console.log('  ✓', name); };
async function shot(page, name) { await sleep(350); await page.screenshot({ path: SHOTS + 'items-' + name + '.png' }); }
// 관리자 권한(에뮬레이터)으로 서버 값 읽기·쓰기 — 실제 서버에서는 콘솔만 가능
const admin = (method, path, body) => fetch(DB + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
const wallet = async uid => { const d = await admin('GET', `/wallets/${uid}`); const f = d.fields || {}; return { coins: Number(f.coins?.integerValue), earned: Number(f.earned?.integerValue), spent: Number(f.spent?.integerValue) }; };
const txs = async uid => { const d = await admin('GET', `/wallets/${uid}/tx?pageSize=100`); return (d.documents || []).map(x => ({ id: x.name.split('/').pop(), type: x.fields.type.stringValue, item: x.fields.item.stringValue, amount: Number(x.fields.amount.integerValue) })); };
// 테스트용으로 코인 충전 (관리자). lastTx 를 바꾸지 않고 coins 만 바꿈
const setCoins = (uid, coins) => admin('PATCH', `/wallets/${uid}?updateMask.fieldPaths=coins`, { fields: { coins: { integerValue: String(coins) } } });

async function newUser(name) {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  [pageerror]', e.message));
  await page.goto(URL0); await sleep(1200);
  await page.click('[data-act="skip"]'); await sleep(500);
  await page.fill('#nk-input', name);
  await page.click('#nk-go');
  await page.waitForSelector('#s-select.on');
  await page.waitForFunction(() => NG.Online.coins() !== null);
  return { ctx, page, uid: await page.evaluate(() => NG.Online.uid) };
}
const coinsShown = page => page.$eval('#play-coins [data-coins]', e => Number(e.textContent.replace(/,/g, '')));
const st = page => page.evaluate(() => ({ limit: NG.game.limit, state: NG.game.state, len: NG.game.length, remain: NG.game.limit - NG.game.elapsed, tension: NG.game.tension, shieldT: NG.game.shieldT, phase: NG.game.phase }));
async function start(page, ramen) {
  await page.click(`.card:has-text("${ramen}")`);
  await page.click('[data-act="start"]');
  await page.waitForSelector('#s-play.on'); await sleep(700);
}
// 천천히 한 번 당기기
async function slowStroke(page) {
  const m = page.mouse;
  await m.move(195, 620); await m.down();
  for (let y = 620; y > 220; y -= 16) { await m.move(195, y); await sleep(34); }
  await m.up(); await sleep(150);
}
// 아주 빠르게 당기기: 한 프레임 안에 화면 절반 이상을 휙 당김 (테스트 브라우저는 그리기가 느려 실제 손가락 속도를 흉내 냄)
async function fastStroke(page) {
  await page.evaluate(() => {
    const el = document.querySelector('#touch');
    const ev = (type, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: 195, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true }));
    ev('pointerdown', 700);
    for (let y = 700; y >= 160; y -= 60) ev('pointermove', y);
    ev('pointerup', 160);
  });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}
async function tapItem(page, id) { await page.click(`#ibar .item[data-item="${id}"]`, { force: true }); }

// ================= 사용자 U: 환영 코인 100 =================
const U = await newUser('아이템왕');
const P = U.page;
assert.equal(await P.$eval('#s-select [data-coins]', e => e.textContent), '100');
assert.equal((await wallet(U.uid)).coins, 100);
await shot(P, '01-select-coins');
ok('신규 사용자 환영 코인 100, 라면 선택 상단에 표시');

await start(P, '기본라면');
// 1~3
assert.equal(await coinsShown(P), 100);
const box = await P.$eval('#play-coins', e => { const r = e.getBoundingClientRect(); return { right: innerWidth - r.right, top: r.top, left: r.left }; });
const scoreBox = await P.$eval('.score-num small', e => e.getBoundingClientRect().right + 40);
assert.ok(box.right < 30 && box.top < 40 && box.left > scoreBox, '오른쪽 상단, 점수와 겹치지 않음');
ok('1. 게임 화면 오른쪽 상단에 보유 코인 표시 (cm·타이머와 겹치지 않음)');
const items = await P.$$eval('#ibar .item', bs => bs.map(b => { const r = b.getBoundingClientRect(); return { id: b.dataset.item, top: Math.round(r.top), nm: b.querySelector('.nm').textContent, pr: b.querySelector('.pr').textContent.trim() }; }));
assert.deepEqual(items.map(i => i.id), ['time', 'shield', 'revive']);
assert.ok(items.every(i => i.top === items[0].top));
ok('2. 하단에 아이템 3개 나란히 표시');
assert.deepEqual(items.map(i => [i.nm, i.pr]), [['+10초', '100'], ['무적 3초', '150'], ['부활', '200']]);
ok('3. 가격 표시: 시간 추가 100 / 무적 150 / 부활 200');
// 그릇이 아이템 칸 위에 있는지 (3D 장면의 그릇 아래 끝을 화면 좌표로)
const bowlBottom = await P.evaluate(() => {
  const s = NG.stage, v = new THREE.Vector3(0, -0.05, 0.9).project(s.camera);
  return (1 - (v.y + 1) / 2) * innerHeight;
});
assert.ok(bowlBottom < items[0].top, `그릇 아래 ${bowlBottom} < 아이템 ${items[0].top}`);
ok('20. 아이템 칸이 라면 그릇을 가리지 않음');
// 코인 부족 표시
assert.ok(await P.$eval('#ibar .item[data-item="shield"]', b => b.classList.contains('poor')));
assert.ok(await P.$eval('#ibar .item[data-item="revive"]', b => b.classList.contains('locked')));

// 시간 추가: 첫 당김 후 남은 시간 확인 → 구매
await slowStroke(P);
const before = await st(P);
await tapItem(P, 'time');
await P.waitForFunction(() => NG.game.used.time);
const after = await st(P);
assert.equal(before.limit, 30); assert.equal(after.limit, 40);
assert.ok(after.remain > before.remain + 7, `${before.remain} → ${after.remain}`);
assert.equal(after.len.toFixed(3), before.len.toFixed(3));
assert.equal(after.state, 'playing');
await sleep(700);
await shot(P, '02-time-added');
assert.equal(await coinsShown(P), 0);
assert.equal((await wallet(U.uid)).coins, 0);
ok('4. 시간 추가 구매 → 100코인 차감 (화면·서버)');
ok('5. 남은 시간 +10초, 길이·진행 상태 유지');
assert.ok(await P.$eval('#ibar .item[data-item="time"]', b => b.classList.contains('used') && getComputedStyle(b.querySelector('.done')).display !== 'none'));
await tapItem(P, 'time'); await sleep(300);
assert.equal((await wallet(U.uid)).coins, 0);
// 코인 부족: 무적 누르면 안내, 차감 없음
await tapItem(P, 'shield'); await sleep(250);
assert.equal(await P.textContent('#toast'), '코인이 부족해요!');
await shot(P, '03-not-enough');
assert.equal(await P.evaluate(() => NG.game.used.shield), false);
ok('14. 코인 부족 시 구매 차단 + "코인이 부족해요!" (마이너스 없음)');

// 끊기 → 부활 팝업 (코인 부족 상태)
for (let i = 0; i < 25 && !(await P.$('#m-revive.on')); i++) { await fastStroke(P); }
await P.waitForSelector('#m-revive.on', { timeout: 6000 });
assert.equal(await P.textContent('#rv-title'), '면발이 끊어졌어요!');
assert.equal(await P.textContent('#m-revive .m-sub'), '한 번 더 도전할까요?');
await shot(P, '04-revive-popup-poor');
await P.click('[data-act="revive"]'); await sleep(200);
assert.equal(await P.textContent('#rv-msg'), '코인이 부족해요!');
assert.equal(await P.evaluate(() => NG.game.state), 'down');
await P.click('[data-act="revive-no"]');
await P.waitForSelector('#s-result.on');
ok('9. 면발이 끊어지면 부활 팝업 (코인 부족 시 부활 불가 → 결과 보기)');
await P.waitForSelector('#res-coin.show', { timeout: 12000 });
await shot(P, '05-result-reward');
assert.equal((await wallet(U.uid)).coins, 10);
ok('16. 게임 완료 보상 +10코인 (결과 화면 표시)');

// ================= 코인 충전 (테스트용 관리자 지급) =================
await setCoins(U.uid, 1000);
await P.reload(); await sleep(1500);
await P.waitForFunction(() => NG.Online.coins() === 1000);
assert.equal(await P.$eval('#s-select [data-coins]', e => e.textContent), '1,000');
ok('15. 다시 실행해도 보유 코인 유지 (서버 값)');

await start(P, '기본라면');
await slowStroke(P);
// 무적
// 무적 시간을 게임 시계(타이머와 같은 시계)로 측정
await P.evaluate(() => { window.sh = {}; const f = () => { const g = NG.game; if (g.shieldT > 0 && window.sh.a === undefined) window.sh.a = g.elapsed + g.shieldT - 3; if (g.used.shield && g.shieldT === 0 && window.sh.b === undefined) window.sh.b = g.elapsed; requestAnimationFrame(f); }; requestAnimationFrame(f); });
await tapItem(P, 'shield');
await P.waitForFunction(() => NG.game.shieldT > 0);
await sleep(150);
assert.ok(await P.$eval('#shield-badge', e => e.classList.contains('on')));
await shot(P, '06-shield');
assert.equal((await wallet(U.uid)).coins, 850);
ok('6. 무적 면발 구매 → 150코인 차감');
const remainA = (await st(P)).remain;
let maxT = 0, snapped = false, lenA = (await st(P)).len;
while (await P.evaluate(() => NG.game.shieldT > 0.15)) {
  await fastStroke(P);
  const s = await st(P);
  maxT = Math.max(maxT, s.tension);
  if (s.state !== 'playing') { snapped = true; break; }
}
const lenB = (await st(P)).len;
assert.equal(snapped, false);
assert.ok(maxT < 100);
assert.ok(lenB > lenA + 5, `${lenA} → ${lenB}`);
ok('8. 무적 중에는 아무리 빨리 당겨도 끊어지지 않고 길이는 늘어남');
await P.waitForFunction(() => NG.game.shieldT === 0);
await sleep(200);
const dur = await P.evaluate(() => window.sh.b - window.sh.a);
assert.ok(Math.abs(dur - 3) < 0.15, `무적 ${dur}s`);
const sAfter = await st(P);
assert.ok(sAfter.tension <= 12.5, '종료 시 긴장도 ' + sAfter.tension);
// 무적 3초 동안 게임 타이머(elapsed)도 3초 흘렀음 = 타이머가 멈추지 않음 (위 dur 측정)
assert.ok(sAfter.remain < remainA, '타이머 감소');
assert.ok(!(await P.$eval('#shield-badge', e => e.classList.contains('on'))));
ok('7. 무적 약 3초 유지, 끝나면 긴장도 안전 수준, 타이머는 계속 감소');

// 부활
for (let i = 0; i < 25 && !(await P.$('#m-revive.on')); i++) await fastStroke(P);
await P.waitForSelector('#m-revive.on', { timeout: 6000 });
const lenSnap = await P.evaluate(() => NG.game.length);
assert.equal(await P.textContent('#rv-cm'), (Math.floor(lenSnap * 10) / 10).toFixed(1));
await shot(P, '07-revive-popup');
await P.click('[data-act="revive"]');
await P.waitForFunction(() => NG.game.state === 'reviving' || NG.game.state === 'playing');
assert.equal((await wallet(U.uid)).coins, 650);
ok('10. 부활 구매 → 200코인 차감');
await sleep(500);
await shot(P, '08-reconnecting');
await P.waitForFunction(() => NG.game.state === 'playing');
const rv = await st(P);
assert.equal(rv.len.toFixed(3), lenSnap.toFixed(3));
assert.equal(rv.phase, 'revive');
assert.equal(rv.limit, 5);   // 남은 시간이 아니라 새 5초
assert.ok(rv.remain > 3 && rv.remain <= 5, 'remain ' + rv.remain);
ok('11. 부활 후 기존 면발 길이 그대로 유지');
await slowStroke(P);
const lenR = (await st(P)).len;
assert.ok(lenR > lenSnap);
await P.waitForSelector('#s-result.on', { timeout: 9000 });
assert.equal(await P.textContent('#res-title'), '시간 종료!');
const finalCm = Number(await P.textContent('#res-cm'));
assert.ok(finalCm >= Math.floor(lenSnap * 10) / 10);
ok('12. 부활 후 새 5초 동안 추가 플레이 후 종료');
await shot(P, '09-result-after-revive');

// 한 판 1회 제한: 새 판에서 다시 활성화, 부활 두 번 불가
await sleep(1500);
const tx1 = await txs(U.uid);
const buys = tx1.filter(t => t.type === 'buy');
assert.equal(buys.filter(t => t.item === 'shield').length, 1);
assert.equal(buys.filter(t => t.item === 'revive').length, 1);
await P.click('[data-act="retry"]');
await P.waitForSelector('#s-play.on'); await sleep(700);
assert.ok(!(await P.$eval('#ibar .item[data-item="time"]', b => b.classList.contains('used'))));
assert.ok(!(await P.$eval('#ibar .item[data-item="shield"]', b => b.classList.contains('used'))));
await slowStroke(P);
await tapItem(P, 'time'); await P.waitForFunction(() => NG.game.used.time);
// 부활 → 다시 끊기면 바로 결과
for (let i = 0; i < 25 && !(await P.$('#m-revive.on')); i++) await fastStroke(P);
await P.waitForSelector('#m-revive.on', { timeout: 6000 });
await P.click('[data-act="revive"]');
await P.waitForFunction(() => NG.game.state === 'playing');
for (let i = 0; i < 25 && !(await P.$('#s-result.on')); i++) await fastStroke(P);
await P.waitForSelector('#s-result.on', { timeout: 8000 });
assert.equal(await P.$('#m-revive.on'), null);
assert.equal(await P.textContent('#res-title'), '면발이 끊어졌어요!');
ok('13. 아이템별 한 판 1회 (사용 완료 표시, 새 판에서 초기화, 두 번째 부활 불가)');

// 17. 거래 기록
await sleep(2500);
const tx2 = await txs(U.uid);
const kinds = tx2.map(t => t.type + ':' + (t.item || t.amount)).sort();
assert.ok(kinds.includes('welcome:100') && kinds.filter(k => k === 'buy:time').length === 2 && kinds.filter(k => k === 'buy:revive').length === 2 && kinds.includes('buy:shield'));
const w = await wallet(U.uid);
assert.equal(w.spent, 100 + 150 + 200 + 100 + 200);
assert.equal(w.coins, 1000 - 150 - 200 - 100 - 200 + 10 * tx2.filter(t => t.type === 'play' && t.id !== tx1.find(x => x.type === 'play')?.id).length);
ok('17. 아이템 구매·코인 획득 기록이 서버에 저장 (wallets/{uid}/tx)');

// 18. 랭킹: 아이템 사용 기록도 등록 + 표시
await P.click('[data-act="pick"]'); await sleep(400);
await P.click('.card:has-text("기본라면")');
await P.click('[data-act="rank"]');
await P.waitForFunction(() => !document.querySelector('#rk-list .rk-dots'));
const row = await P.$eval('#rk-list .rk-row.me', r => ({ name: r.querySelector('.rk-name').textContent, icons: r.querySelectorAll('.rk-items svg').length }));
assert.equal(row.name, '아이템왕');
assert.ok(row.icons >= 1);
const entry = await admin('GET', `/leaderboards/basic/entries/${U.uid}`);
assert.ok((entry.fields.items.arrayValue.values || []).length >= 1);
await shot(P, '10-rank-with-items');
ok('18. 아이템을 쓴 최고 기록도 랭킹에 등록 (사용 아이템 저장·작은 표시)');

// 19. 다른 사용자 영향 없음
const V = await newUser('옆사람');
assert.equal(await V.page.evaluate(() => NG.Online.coins()), 100);
assert.equal((await wallet(V.uid)).coins, 100);
const vt = await txs(V.uid);
assert.deepEqual(vt.map(t => t.id), ['welcome']);
assert.equal((await wallet(U.uid)).coins, w.coins);
ok('19. 다른 사용자의 코인·기록에는 영향 없음');

// 코인 충전 팝업 (광고 미연결 상태)
await V.page.click('[data-act="coins"]'); await sleep(500);
assert.ok(await V.page.$eval('#ad-btn', b => b.disabled));
await shot(V.page, '11-charge-popup');
ok('코인 충전 팝업: 광고 미연결 시 가짜 광고 없이 "준비 중" 표시');

console.log(`\n${pass}개 확인 통과`);
await browser.close();
