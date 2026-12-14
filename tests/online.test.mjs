// 온라인 랭킹 통합 테스트 — Firebase 에뮬레이터(auth 9099, firestore 8080)에서 실행
//   npx firebase emulators:exec --only auth,firestore --project demo-noodle "node tests/online.test.mjs"
// js/online.js 를 사용자별로 따로 띄워(브라우저 2개처럼) 실제 흐름과 부정 제출을 검사합니다.
import fs from 'fs';
import vm from 'vm';
import assert from 'assert/strict';

const SRC = fs.readFileSync(new URL('../js/online.js', import.meta.url), 'utf8');
const PROJECT = 'demo-noodle';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;

function client() {
  const store = new Map();
  const win = {
    NG: { FIREBASE: {} },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  };
  const ctx = vm.createContext({ window: win, location: { search: '?emu=1', hostname: '127.0.0.1' }, fetch, URLSearchParams, AbortController, setTimeout, clearTimeout, console, Date, Math, JSON, Promise });
  vm.runInContext(SRC, ctx);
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
  same((await Bc.myRank('bulldak')), { rank: 1, nickname: 'Ramen_Kim', cm: 12.4, uid: Bc.uid });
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
  same(await C.myRank('spicy'), { rank: 12, nickname: '씨엔', cm: 10.5, uid: C.uid });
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

console.log(`\n${pass}개 테스트 통과`);
