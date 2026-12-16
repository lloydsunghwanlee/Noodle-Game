// 온라인 랭킹 통합 테스트 — Firebase 에뮬레이터(auth 9099, firestore 8080)에서 실행
//   npx firebase emulators:exec --only auth,firestore --project demo-noodle "node tests/online.test.mjs"
// js/online.js 를 사용자별로 따로 띄워(브라우저 2개처럼) 실제 흐름과 부정 제출을 검사합니다.
import fs from 'fs';
import vm from 'vm';
import assert from 'assert/strict';

const SRC = fs.readFileSync(new URL('../js/online.js', import.meta.url), 'utf8');
const CFG = fs.readFileSync(new URL('../js/config.js', import.meta.url), 'utf8');
const PROJECT = 'demo-noodle';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;

function client() {
  const store = new Map();
  const win = {
    NG: { FIREBASE: {} },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  };
  const ctx = vm.createContext({ location: { search: '?emu=1', hostname: '127.0.0.1' }, fetch, URLSearchParams, AbortController, setTimeout, clearTimeout, console, Date, Math, JSON, Promise });
  Object.assign(ctx, win); ctx.window = ctx;
  vm.runInContext(CFG, ctx);
  vm.runInContext(SRC, ctx);
  win.NG = ctx.NG;
  const O = win.NG.Online;
  O._store = store;
  O._auth = () => JSON.parse(store.get('noodle.auth.v1'));
  return O;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function raw(method, path, token, body) {
  const r = await fetch(path.startsWith('http') ? path : FS + path, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const DB = `projects/${PROJECT}/databases/(default)/documents`;
const commit = (token, writes) => raw('POST', `http://127.0.0.1:8080/v1/${DB}:commit`, token, { writes });
const TS = (...p) => p.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' }));
const I = n => ({ integerValue: String(n) }), S = s => ({ stringValue: s }), B = b => ({ booleanValue: b });

const J = x => JSON.parse(JSON.stringify(x ?? null));
const same = (a, b, m) => assert.deepEqual(J(a), J(b), m);
let pass = 0;
async function t(name, fn) { await fn(); pass++; console.log('  ✓', name); }

// 에뮬레이터 데이터 초기화
await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

const A = client(), Bc = client(), C = client();

await t('닉네임 형식 검사 (클라이언트)', async () => {
  assert.equal(A.checkName(' 면발장인 ').ok, true);
  assert.equal(A.checkName(' 면발장인 ').name, '면발장인');
  assert.equal(A.checkName('a').ok, false);
  assert.equal(A.checkName('12345678901').ok, false);
  assert.equal(A.checkName('라면 왕').ok, false);
  assert.equal(A.checkName('ramen!').ok, false);
  assert.equal(A.checkName('시1발').ok, false);
  assert.equal(A.checkName('Noodle_King9').ok, false); // 12자
  assert.equal(A.checkName('Noodle_K9').ok, true);
});

await t('A, B 서로 다른 닉네임 등록', async () => {
  same(await A.saveNickname('면발장인'), { ok: true });
  same(await Bc.saveNickname('Ramen_Kim'), { ok: true });
  assert.notEqual(A.uid, Bc.uid);
});

await t('이미 사용 중인 닉네임은 거부 (대소문자 무시)', async () => {
  const r = await C.saveNickname('ramen_kim');
  assert.equal(r.ok, false); assert.equal(r.reason, 'taken'); assert.equal(r.msg, '이미 사용 중인 닉네임이에요!');
  const r2 = await C.saveNickname('면발장인');
  assert.equal(r2.reason, 'taken');
  same(await C.saveNickname('씨엔'), { ok: true });
});

await t('규칙: 금칙어·잘못된 형식 닉네임은 서버에서도 거부', async () => {
  const D = client();
  await D.saveNickname('정상이름'); // 계정 생성
  const a = D._auth();
  for (const bad of ['시발', 'a', '공백 있음', 'ADMIN_kim', '열한글자닉네임입니다요']) {
    const r = await commit(a.idToken, [
      { update: { name: `${DB}/users/${a.uid}`, fields: { nickname: S(bad), nicknameKey: S(bad.toLowerCase()) } }, updateMask: { fieldPaths: ['nickname', 'nicknameKey'] } },
      { update: { name: `${DB}/nicknames/${bad.toLowerCase()}`, fields: { uid: S(a.uid) } }, currentDocument: { exists: false } },
      { delete: `${DB}/nicknames/정상이름` },
    ]);
    assert.equal(r.status, 403, bad);
  }
});

await t('플레이 → 최고 기록 등록 → 양쪽에서 같은 랭킹', async () => {
  A.beginPlay('basic'); await sleep(1500);
  assert.equal((await A.finishPlay('basic', 42.3, 4400)).submitted, true);
  Bc.beginPlay('basic'); await sleep(1500);
  assert.equal((await Bc.finishPlay('basic', 55.1, 4400)).submitted, true);
  const ta = await A.top10('basic'), tb = await Bc.top10('basic');
  same(ta, tb);
  same(ta.map(x => [x.rank, x.nickname, x.cm]), [[1, 'Ramen_Kim', 55.1], [2, '면발장인', 42.3]]);
  same(await A.top10('sagol'), []);
});

await t('낮은 기록은 등록하지 않고, 높은 기록은 갱신 (중복 항목 없음)', async () => {
  A.beginPlay('basic'); await sleep(1200);
  assert.equal((await A.finishPlay('basic', 30.0, 4400)).submitted, false);
  await sleep(1100);
  A.beginPlay('basic'); await sleep(1500);
  assert.equal((await A.finishPlay('basic', 60.2, 4400)).submitted, true);
  const top = await Bc.top10('basic');
  same(top.map(x => [x.rank, x.nickname, x.cm]), [[1, '면발장인', 60.2], [2, 'Ramen_Kim', 55.1]]);
  assert.equal(top.filter(x => x.uid === A.uid).length, 1);
});

await t('라면별 랭킹 분리', async () => {
  await sleep(1100);
  Bc.beginPlay('bulldak'); await sleep(1500);
  assert.equal((await Bc.finishPlay('bulldak', 12.4, 4400)).submitted, true);
  same((await A.top10('bulldak')).map(x => x.nickname), ['Ramen_Kim']);
  assert.equal((await A.myRank('bulldak')), null);
  same((await Bc.myRank('bulldak')), { rank: 1, nickname: 'Ramen_Kim', cm: 12.4, uid: Bc.uid, items: [] });
});

await t('동점이면 먼저 달성한 사람이 위', async () => {
  await sleep(1100);
  C.beginPlay('sagol'); await sleep(1500);
  assert.equal((await C.finishPlay('sagol', 20.0, 4400)).submitted, true);
  await sleep(1100);
  A.beginPlay('sagol'); await sleep(1500);
  assert.equal((await A.finishPlay('sagol', 20.0, 4400)).submitted, true);
  same((await Bc.top10('sagol')).map(x => [x.rank, x.nickname]), [[1, '씨엔'], [2, '면발장인']]);
  assert.equal((await A.myRank('sagol')).rank, 2);
});

await t('TOP 10 밖에서도 내 순위 확인 (12명)', async () => {
  const many = [];
  for (let i = 0; i < 11; i++) {
    const u = client();
    assert.equal((await u.saveNickname('player' + i)).ok, true);
    many.push(u);
  }
  await Promise.all(many.map(async (u, i) => { u.beginPlay('spicy'); await sleep(1500); assert.equal((await u.finishPlay('spicy', 30 + i, 4400)).submitted, true); }));
  await sleep(1100);
  C.beginPlay('spicy'); await sleep(1500);
  assert.equal((await C.finishPlay('spicy', 10.5, 4400)).submitted, true);
  const top = await C.top10('spicy');
  assert.equal(top.length, 10);
  assert.equal(top[0].nickname, 'player10');
  assert.ok(!top.some(x => x.uid === C.uid));
  same(await C.myRank('spicy'), { rank: 12, nickname: '씨엔', cm: 10.5, uid: C.uid, items: [] });
});

await t('닉네임 변경: uid·기록·순위 유지, 이전 닉네임 반납', async () => {
  const before = await A.myRank('basic');
  same(await A.saveNickname('국수왕'), { ok: true });
  const after = await A.myRank('basic');
  assert.equal(after.uid, before.uid); assert.equal(after.rank, before.rank); assert.equal(after.cm, before.cm);
  assert.equal(after.nickname, '국수왕');
  assert.equal((await Bc.top10('basic'))[0].nickname, '국수왕');
  assert.equal((await Bc.top10('sagol'))[1].nickname, '국수왕');
  // 이전 닉네임은 다른 사람이 쓸 수 있음, 남이 쓰는 닉네임으로는 변경 불가
  assert.equal((await A.saveNickname('ramen_KIM')).reason, 'taken');
  same(await client().saveNickname('면발장인'), { ok: true });
});

// ---------- 부정 제출 ----------
await t('남의 기록·닉네임 수정 불가', async () => {
  const a = A._auth();
  const r = await commit(a.idToken, [{ update: { name: `${DB}/leaderboards/basic/entries/${Bc.uid}`, fields: { nickname: S('hack') } }, updateMask: { fieldPaths: ['nickname'] } }]);
  assert.equal(r.status, 403);
  const r2 = await commit(a.idToken, [{ update: { name: `${DB}/users/${Bc.uid}`, fields: { nickname: S('hack') } }, updateMask: { fieldPaths: ['nickname'] } }]);
  assert.equal(r2.status, 403);
  const r3 = await commit(a.idToken, [{ delete: `${DB}/nicknames/ramen_kim` }]);
  assert.equal(r3.status, 403);
  const r4 = await commit(null, [{ update: { name: `${DB}/leaderboards/basic/entries/x`, fields: { bestMm: I(1) } } }]);
  assert.equal(r4.status, 403);
});

async function startSession(a, ramen, playId) {
  return commit(a.idToken, [{ update: { name: `${DB}/sessions/${a.uid}`, fields: { ramen: S(ramen), playId: S(playId), used: B(false) } }, updateTransforms: TS('startedAt') }]);
}
async function submit(a, ramen, playId, mm, dur, extra = {}) {
  return commit(a.idToken, [
    { update: { name: `${DB}/leaderboards/${ramen}/entries/${a.uid}`, fields: Object.assign({ uid: S(a.uid), ramen: S(ramen), nickname: S(extra.nickname || 'Ramen_Kim'), bestMm: I(mm), playId: S(playId), durationMs: I(dur) }, extra.fields || {}) }, updateTransforms: TS('achievedAt') },
    { update: { name: `${DB}/sessions/${a.uid}`, fields: { used: B(true) } }, updateMask: { fieldPaths: ['used'] } },
  ]);
}

await t('세션 없이, 또는 다른 라면 세션으로 제출 불가', async () => {
  const b = Bc._auth();
  await sleep(1100);
  assert.equal((await startSession(b, 'basic', 'playid-0001')).status, 200);
  await sleep(1000);
  assert.equal((await submit(b, 'jjajang', 'playid-0001', 100, 1000)).status, 403);
  assert.equal((await submit(b, 'basic', 'other-play-id', 600, 1000)).status, 403);
});

await t('비정상적으로 큰 기록 / 30초 초과 / 시간 대비 너무 빠른 기록 거부', async () => {
  const b = Bc._auth();
  assert.equal((await submit(b, 'basic', 'playid-0001', 99999, 30000)).status, 403);
  assert.equal((await submit(b, 'basic', 'playid-0001', 600, 31000)).status, 403);
  // 1초 플레이로 60cm: 상한 45cm + 10cm/s × 1s = 55cm 초과
  assert.equal((await submit(b, 'basic', 'playid-0001', 600, 1000)).status, 403);
  // 서버 경과 시간(~1초)보다 훨씬 긴 플레이 시간 주장
  assert.equal((await submit(b, 'basic', 'playid-0001', 600, 20000)).status, 403);
  // 정상 범위는 통과
  assert.equal((await submit(b, 'basic', 'playid-0001', 570, 4000)).status, 200);
});

await t('한 판으로 두 번 제출 불가, 기존 기록보다 낮은 값으로 덮어쓰기 불가', async () => {
  const b = Bc._auth();
  assert.equal((await submit(b, 'basic', 'playid-0001', 610, 3000)).status, 403);
  await sleep(1100);
  assert.equal((await startSession(b, 'basic', 'playid-0002')).status, 200);
  await sleep(1200);
  assert.equal((await submit(b, 'basic', 'playid-0002', 100, 1000)).status, 403);
});

await t('너무 잦은 판 시작(1초 이내) 거부', async () => {
  const b = Bc._auth();
  await sleep(1100);
  assert.equal((await startSession(b, 'basic', 'playid-0003')).status, 200);
  assert.equal((await startSession(b, 'basic', 'playid-0004')).status, 403);
});

await t('다른 사람 닉네임으로 위장한 기록, 임의 필드 추가 거부', async () => {
  const b = Bc._auth();
  await sleep(1100);
  assert.equal((await startSession(b, 'basic', 'playid-0005')).status, 200);
  await sleep(1500);
  assert.equal((await submit(b, 'basic', 'playid-0005', 600, 4400, { nickname: '국수왕' })).status, 403);
  { // 달성 날짜를 과거로 조작 (서버 시각 대신 임의 값)
    const r = await commit(b.idToken, [
      { update: { name: `${DB}/leaderboards/basic/entries/${b.uid}`, fields: { uid: S(b.uid), ramen: S('basic'), nickname: S('Ramen_Kim'), bestMm: I(600), playId: S('playid-0005'), durationMs: I(4400), achievedAt: { timestampValue: '2020-01-01T00:00:00Z' } } } },
      { update: { name: `${DB}/sessions/${b.uid}`, fields: { used: B(true) } }, updateMask: { fieldPaths: ['used'] } },
    ]);
    assert.equal(r.status, 403);
  }
  assert.equal((await submit(b, 'basic', 'playid-0005', 600, 4400, { fields: { verified: B(true) } })).status, 403);
  assert.equal((await submit(b, 'basic', 'playid-0005', 600, 4400)).status, 200);
});

await t('사용자 문서·세션은 본인만 읽기 가능, 랭킹은 누구나 읽기', async () => {
  const a = A._auth();
  assert.equal((await raw('GET', `/users/${Bc.uid}`, a.idToken)).status, 403);
  assert.equal((await raw('GET', `/sessions/${Bc.uid}`, a.idToken)).status, 403);
  assert.equal((await raw('GET', `/users/${A.uid}`, a.idToken)).status, 200);
  assert.equal((await raw('GET', `/leaderboards/basic/entries/${Bc.uid}`)).status, 200);
});

await t('사용자 정보: 가입 날짜·마지막 플레이 날짜 저장', async () => {
  const a = A._auth();
  const d = (await raw('GET', `/users/${A.uid}`, a.idToken)).body.fields;
  assert.ok(d.createdAt.timestampValue && d.lastPlayedAt.timestampValue);
  assert.ok(d.lastPlayedAt.timestampValue > d.createdAt.timestampValue);
});


// ---------- 코인·아이템 ----------
const getW = async (O) => { const a = O._auth(); const r = await raw('GET', `/wallets/${a.uid}`, a.idToken); return r.status === 200 ? Object.fromEntries(Object.entries(r.body.fields).map(([k, v]) => [k, v.integerValue !== undefined ? Number(v.integerValue) : (v.stringValue ?? v.timestampValue)])) : null; };
const kday = () => Math.floor((Date.now() + 32400000) / 86400000);
// 지갑 직접 변경 (부정 요청 시험용)
function walletWrite(a, w, txId, tx) {
  const wf = {}; for (const k of ['coins', 'earned', 'spent', 'day', 'dayPlay', 'dayAd']) wf[k] = I(w[k]);
  wf.lastTx = S(txId);
  const tf = { type: S(tx.type), item: S(tx.item || ''), amount: I(tx.amount), playId: S(tx.playId || ''), ramen: S(tx.ramen || '') };
  const writes = [{ update: { name: `${DB}/wallets/${a.uid}`, fields: wf }, updateMask: { fieldPaths: Object.keys(wf) }, updateTransforms: TS('updatedAt') }];
  if (!tx.skipTx) writes.push({ update: { name: `${DB}/wallets/${a.uid}/tx/${txId}`, fields: tf }, updateTransforms: TS('at') });
  return commit(a.idToken, writes);
}
const P = { time: 100, shield: 150, revive: 200 };
const W = client(), X = client();

await t('신규 사용자: 닉네임 설정 후 환영 코인 100 (1회만)', async () => {
  same(await W.saveNickname('코인왕'), { ok: true });
  const r = await W.loadWallet();
  assert.equal(r.ok, true); assert.equal(r.welcomed, true);
  assert.equal(W.coins(), 100);
  const r2 = await W.loadWallet();
  assert.equal(r2.welcomed, false); assert.equal(W.coins(), 100);
  const w = await getW(W);
  assert.equal(w.coins, 100); assert.equal(w.earned, 100); assert.equal(w.spent, 0);
  const h = await W.history();
  same(h.map(x => [x.id, x.type, x.amount]), [['welcome', 'welcome', 100]]);
});

await t('기존 사용자(코인 업데이트 전 가입)도 첫 접속 때 100코인', async () => {
  // A 는 위에서 닉네임·기록을 가진 사용자, 지갑은 아직 없음
  assert.equal(await getW(A), null);
  assert.equal((await A.loadWallet()).welcomed, true);
  assert.equal(A.coins(), 100);
});

await t('규칙: 닉네임 없는 계정·금액 조작한 지갑 만들기 거부', async () => {
  const a = X._auth ? null : null;
  // 닉네임 없이 익명 계정만 있는 경우
  const su = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"returnSecureToken":true}' }).then(r => r.json());
  const n = { uid: su.localId, idToken: su.idToken };
  const mk = (who, coins) => commit(who.idToken, [
    { update: { name: `${DB}/wallets/${who.uid}`, fields: { coins: I(coins), earned: I(coins), spent: I(0), lastTx: S('welcome'), day: I(kday()), dayPlay: I(0), dayAd: I(0) } }, updateTransforms: TS('createdAt', 'updatedAt') },
    { update: { name: `${DB}/wallets/${who.uid}/tx/welcome`, fields: { type: S('welcome'), item: S(''), amount: I(coins), playId: S(''), ramen: S('') } }, updateTransforms: TS('at') },
  ]);
  assert.equal((await mk(n, 100)).status, 403);
  same(await X.saveNickname('엑스맨'), { ok: true });
  assert.equal((await mk(X._auth(), 99999)).status, 403);
  assert.equal((await mk(X._auth(), 100)).status, 200);
  // 두 번째 환영 선물 불가
  assert.equal((await mk(X._auth(), 100)).status, 403);
});

await t('남의 지갑·거래 기록은 읽기·쓰기 불가', async () => {
  const x = X._auth();
  assert.equal((await raw('GET', `/wallets/${W.uid}`, x.idToken)).status, 403);
  assert.equal((await raw('GET', `/wallets/${W.uid}/tx/welcome`, x.idToken)).status, 403);
  assert.equal((await walletWrite(Object.assign({}, x, { uid: W.uid }), { coins: 0, earned: 100, spent: 100, day: kday(), dayPlay: 0, dayAd: 0 }, 'zz_time', { type: 'buy', item: 'time', amount: 100 })).status, 403);
  assert.equal((await getW(W)).coins, 100);
});

await t('판 진행 중 시간 추가 구매: 100 차감, 같은 판 재구매 불가, 코인 부족 시 차단', async () => {
  W.beginPlay('basic'); await sleep(1300);
  same(await W.buyItem('time'), { ok: true });
  assert.equal(W.coins(), 0);
  assert.equal((await getW(W)).coins, 0);
  // 코인 부족
  const r = await W.buyItem('shield');
  assert.equal(r.ok, false); assert.equal(r.reason, 'coins');
  assert.equal((await getW(W)).coins, 0);
});

await t('규칙: 마이너스 코인·거래 기록 없는 차감·가격 조작·같은 판 중복 구매 거부', async () => {
  const x = X._auth();
  X.beginPlay('basic'); await sleep(1300);
  const sess = (await raw('GET', `/sessions/${x.uid}`, x.idToken)).body.fields;
  const pid = sess.playId.stringValue;
  const base = await getW(X); // 100
  // 가격보다 적게 차감
  assert.equal((await walletWrite(x, { ...base, coins: base.coins - 1, spent: 1 }, pid + '_shield', { type: 'buy', item: 'shield', amount: 1, playId: pid, ramen: 'basic' })).status, 403);
  // 잔액보다 큰 구매(마이너스)
  assert.equal((await walletWrite(x, { ...base, coins: -50, spent: 150 }, pid + '_shield', { type: 'buy', item: 'shield', amount: 150, playId: pid, ramen: 'basic' })).status, 403);
  // 거래 기록 없이 코인만 변경
  assert.equal((await walletWrite(x, { ...base, coins: 5000 }, 'free', { type: 'play', amount: 4900, skipTx: true })).status, 403);
  // 지금 판이 아닌 판 id로 구매
  assert.equal((await walletWrite(x, { ...base, coins: 0, spent: 100 }, 'oldplay123_time', { type: 'buy', item: 'time', amount: 100, playId: 'oldplay123', ramen: 'basic' })).status, 403);
  // 정상 구매 → 같은 거래 다시 보내기(중복 결제) 거부
  assert.equal((await walletWrite(x, { ...base, coins: 0, spent: 100 }, pid + '_time', { type: 'buy', item: 'time', amount: 100, playId: pid, ramen: 'basic' })).status, 200);
  assert.equal((await walletWrite(x, { ...base, coins: -100, spent: 200 }, pid + '_time', { type: 'buy', item: 'time', amount: 100, playId: pid, ramen: 'basic' })).status, 403);
  assert.equal((await getW(X)).coins, 0);
  // 거래 기록 수정·삭제 불가
  assert.equal((await commit(x.idToken, [{ delete: `${DB}/wallets/${x.uid}/tx/${pid}_time` }])).status, 403);
});

await t('게임 완료 보상 10코인 (5초 이상), 같은 판 두 번 불가, 너무 짧은 판은 없음', async () => {
  // W 의 판(시간 추가 사용)은 이미 진행 중 → 5초 후 종료
  await sleep(4200);
  const r = await W.finishPlay('basic', 50.5, 5000, { items: ['time'], reward: true });
  assert.equal(r.reward, 10); assert.equal(r.submitted, true);
  assert.equal(W.coins(), 10);
  const w = await getW(W);
  assert.equal(w.coins, 10); assert.equal(w.earned, 110); assert.equal(w.spent, 100); assert.equal(w.dayPlay, 10);
  // 짧은 판(1.3초): 보상 없음
  await sleep(1100);
  W.beginPlay('basic'); await sleep(1300);
  assert.equal((await W.finishPlay('basic', 1, 1000, { reward: true })).reward, 0);
  assert.equal((await getW(W)).coins, 10);
});

await t('아이템 사용 기록이 랭킹 데이터에 저장, 아이템 미사용 기록은 별도 보관', async () => {
  const a = W._auth();
  const e = (await raw('GET', `/leaderboards/basic/entries/${a.uid}`)).body.fields;
  same(e.items.arrayValue.values.map(v => v.stringValue), ['time']);
  // 바로 앞의 짧은 판(아이템 없음, 1.0cm)은 아이템 미사용 기록으로만 남음
  assert.equal(Number((await raw('GET', `/leaderboards/basic/pure/${a.uid}`)).body.fields.bestMm.integerValue), 10);
  const top = await W.top10('basic');
  same(top.find(x => x.uid === a.uid).items, ['time']);
  // 아이템 없이 더 낮은 기록 → 전체 최고는 그대로, 아이템 미사용 최고만 등록
  await sleep(1100);
  W.beginPlay('basic'); await sleep(1500);
  assert.equal((await W.finishPlay('basic', 20.0, 1400, { items: [] })).submitted, true);
  assert.equal(Number((await raw('GET', `/leaderboards/basic/entries/${a.uid}`)).body.fields.bestMm.integerValue), 505);
  const pe = (await raw('GET', `/leaderboards/basic/pure/${a.uid}`)).body.fields;
  assert.equal(Number(pe.bestMm.integerValue), 200);
  same(pe.items.arrayValue.values || [], []);
});

await t('규칙: 기록의 아이템 목록은 실제 구매와 일치해야 하고, 시간 추가가 있어야 40초 기록 가능', async () => {
  const x = X._auth();
  // X 의 판: 위에서 시간 추가를 정상 구매함 (세션 유지 중)
  const pid = (await raw('GET', `/sessions/${x.uid}`, x.idToken)).body.fields.playId.stringValue;
  await sleep(1500);
  const arr = l => ({ arrayValue: l.length ? { values: l.map(S) } : {} });
  const sub = (items, dur, mm = 300) => submit(x, 'basic', pid, mm, dur, { nickname: '엑스맨', fields: { items: arr(items) } });
  assert.equal((await sub([], 3000)).status, 403);                 // 산 아이템 숨김
  assert.equal((await sub(['time', 'shield'], 3000)).status, 403); // 안 산 아이템 주장
  assert.equal((await sub(['time'], 3000)).status, 200);
  // 시간 추가 없이 30초 넘는 기록 거부 (다른 사용자 Bc)
  const b = Bc._auth();
  await sleep(1100);
  assert.equal((await startSession(b, 'jjajang', 'playid-0100')).status, 200);
  await sleep(1200);
  assert.equal((await submit(b, 'jjajang', 'playid-0100', 100, 36000, { fields: { items: arr([]) } })).status, 403);
});

await t('규칙: 하루 게임 보상 한도·광고 보상(관리자 설정 전 차단, 하루 5회)', async () => {
  const x = X._auth();
  const w = await getW(X);
  // 하루 한도 초과 주장
  await sleep(1100);
  X.beginPlay('sagol'); await sleep(5600);
  const pid = (await raw('GET', `/sessions/${x.uid}`, x.idToken)).body.fields.playId.stringValue;
  assert.equal((await walletWrite(x, { ...w, coins: w.coins + 10, earned: w.earned + 10, day: kday(), dayPlay: 210, dayAd: 0 }, pid + '_play', { type: 'play', amount: 10, playId: pid, ramen: 'sagol' })).status, 403);
  // 보상 금액 조작
  assert.equal((await walletWrite(x, { ...w, coins: w.coins + 1000, earned: w.earned + 1000, day: kday(), dayPlay: 1000, dayAd: 0 }, pid + '_play', { type: 'play', amount: 1000, playId: pid, ramen: 'sagol' })).status, 403);
  // 광고: 설정 전에는 불가
  const r0 = await X.claimAdReward();
  assert.equal(r0.ok, false);
  // 관리자가 콘솔에서 켬 (에뮬레이터 관리자 권한)
  await fetch(`http://127.0.0.1:8080/v1/${DB}/config/economy`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: { adsEnabled: B(true) } }) });
  const before = X.coins();
  for (let i = 0; i < 5; i++) assert.equal((await X.claimAdReward()).ok, true, 'ad ' + i);
  assert.equal(X.coins(), before + 250);
  assert.equal(X.adsLeft(), 0);
  // 6번째: 기기 한도 + 서버 한도 모두 차단
  assert.equal((await X.claimAdReward()).ok, false);
  const w2 = await getW(X);
  assert.equal((await walletWrite(x, { ...w2, coins: w2.coins + 50, earned: w2.earned + 50, dayAd: 6 }, 'ad_hack000001', { type: 'ad', amount: 50 })).status, 403);
  assert.equal((await getW(X)).coins, before + 250);
});

await t('같은 판 같은 아이템 중복 터치·재요청 시 한 번만 차감', async () => {
  await sleep(1100);
  X.beginPlay('basic'); await sleep(1300);
  const before = X.coins();
  same(await X.buyItem('shield'), { ok: true });
  const after = X.coins();
  assert.equal(after, before - 150);
  // 같은 판 같은 아이템 재요청(중복 터치/재전송) → 서버 잔액 그대로
  await X.buyItem('shield'); // 잔액이 남아 있어도 같은 판 같은 아이템은 두 번 차감되지 않음
  assert.equal((await getW(X)).coins, after);
  const h = await X.history();
  assert.equal(h.filter(x => x.type === 'buy' && x.item === 'shield').length, 1);
});

console.log(`\n${pass}개 테스트 통과`);
