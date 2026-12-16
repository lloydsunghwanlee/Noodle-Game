/*
 * 온라인 기능 — 익명 인증, 닉네임, 기록 등록, 전체 랭킹
 * ------------------------------------------------------------
 * Firebase(익명 인증 + Cloud Firestore)를 SDK 없이 REST API로 사용합니다.
 * 서버 쪽 검증(권한, 기록 상한, 30초 제한, 반복 제출 제한)은 firestore.rules 가 담당합니다.
 *
 * 데이터 구조
 *   users/{uid}                     닉네임, 가입 날짜, 마지막 플레이 날짜
 *   nicknames/{소문자 닉네임}        { uid }  — 닉네임 중복 방지용
 *   sessions/{uid}                  이번 판 시작 정보(서버 시각) — 기록 검증용
 *   leaderboards/{라면}/entries/{uid} 라면별 최고 기록 1개 (bestMm = 0.1cm 단위 정수)
 */
(function () {
  const NG = window.NG;
  const RAMEN_IDS = ['basic', 'sagol', 'spicy', 'jjajang', 'bulldak'];

  // ---------- 연결 대상 ----------
  const cfg = Object.assign({}, NG.FIREBASE || {});
  let emu = null;
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('emu') && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
      emu = location.hostname;
      cfg.apiKey = 'demo-key'; cfg.projectId = q.get('emu') === '1' ? 'demo-noodle' : q.get('emu');
    }
  } catch (e) {}
  const enabled = !!(cfg.apiKey && cfg.projectId);
  const AUTH = emu ? `http://${emu}:9099/identitytoolkit.googleapis.com/v1` : 'https://identitytoolkit.googleapis.com/v1';
  const TOKEN = emu ? `http://${emu}:9099/securetoken.googleapis.com/v1` : 'https://securetoken.googleapis.com/v1';
  const FS = (emu ? `http://${emu}:8080/v1` : 'https://firestore.googleapis.com/v1');
  const DB = `projects/${cfg.projectId}/databases/(default)/documents`;
  const docName = path => `${DB}/${path}`;

  // ---------- 로컬 저장 ----------
  const K_AUTH = 'noodle.auth.v1', K_PROFILE = 'noodle.profile.v1', K_OBEST = 'noodle.onlineBest.v1';
  const mem = {};
  const ls = {
    get(k) { try { const v = window.localStorage.getItem(k); return v === null ? (mem[k] ?? null) : v; } catch (e) { return mem[k] ?? null; } },
    set(k, v) { mem[k] = v; try { window.localStorage.setItem(k, v); } catch (e) {} },
    del(k) { delete mem[k]; try { window.localStorage.removeItem(k); } catch (e) {} },
  };
  const jget = k => { try { return JSON.parse(ls.get(k) || 'null'); } catch (e) { return null; } };
  const jset = (k, v) => ls.set(k, JSON.stringify(v));

  // ---------- 닉네임 규칙 (서버 규칙과 동일하게 유지) ----------
  const NAME_RE = /^[가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9_]+$/u;
  // 부적절한 단어 (firestore.rules 의 BAD 와 같은 목록)
  const BAD = ['씨발', '시발', 'ㅅㅂ', 'ㅆㅂ', '씨바', '시바', '병신', 'ㅂㅅ', '븅신', '좆', '존나', 'ㅈㄴ', '지랄', 'ㅈㄹ', '개새', '새끼', '썅', '염병', '미친', '닥쳐', '꺼져', '엠창', '느금', '니미', '애미', '애비', '창녀', '걸레', '보지', '자지', '섹스', '야동', '운영자', '관리자', '운영진',
    'fuck', 'shit', 'bitch', 'sex', 'porn', 'dick', 'pussy', 'cock', 'nigg', 'admin', 'asshole'];
  function checkName(raw) {
    const name = String(raw || '').trim();
    const len = Array.from(name).length;
    if (len === 0) return { ok: false, name, msg: '' };
    if (len < 2 || len > 10) return { ok: false, name, msg: '2~10글자로 입력해주세요.' };
    if (!NAME_RE.test(name)) return { ok: false, name, msg: '한글, 영문, 숫자, 밑줄(_)만 쓸 수 있어요.' };
    const low = name.toLowerCase(), squash = low.replace(/[0-9_]/g, '');
    if (BAD.some(w => low.includes(w) || squash.includes(w))) return { ok: false, name, msg: '사용할 수 없는 닉네임이에요.' };
    return { ok: true, name, msg: '' };
  }

  // ---------- REST 도우미 ----------
  class NetError extends Error { constructor(status, code, msg) { super(msg || code || 'network'); this.status = status; this.code = code; } }
  async function req(url, opt = {}, timeoutMs = 12000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try { res = await fetch(url, Object.assign({}, opt, { signal: ctl.signal })); }
    catch (e) { throw new NetError(0, 'NETWORK'); }
    finally { clearTimeout(t); }
    const txt = await res.text();
    let body = null; try { body = txt ? JSON.parse(txt) : null; } catch (e) {}
    if (!res.ok) {
      const err = body && body.error;
      throw new NetError(res.status, (err && (err.status || err.message)) || 'HTTP_' + res.status, err && err.message);
    }
    return body;
  }
  const enc = v => {
    if (v === null) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    return { stringValue: String(v) };
  };
  const fields = o => { const f = {}; for (const k in o) f[k] = enc(o[k]); return f; };
  const dec = v => {
    if (!v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('timestampValue' in v) return v.timestampValue;
    return null;
  };
  const unpack = doc => { const o = {}; for (const k in (doc.fields || {})) o[k] = dec(doc.fields[k]); return o; };

  // ---------- 인증 (익명) ----------
  let authP = null;
  async function signUp() {
    const r = await req(`${AUTH}/accounts:signUp?key=${encodeURIComponent(cfg.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }),
    });
    const a = { uid: r.localId, idToken: r.idToken, refreshToken: r.refreshToken, exp: Date.now() + (Number(r.expiresIn) || 3600) * 1000 };
    jset(K_AUTH, a);
    return a;
  }
  async function refresh(a) {
    const r = await req(`${TOKEN}/token?key=${encodeURIComponent(cfg.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(a.refreshToken),
    });
    const n = { uid: r.user_id || a.uid, idToken: r.id_token, refreshToken: r.refresh_token || a.refreshToken, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
    jset(K_AUTH, n);
    return n;
  }
  // 이 기기·브라우저의 계정을 사용. 없으면 새 익명 계정을 발급.
  function auth(allowCreate) {
    if (authP) return authP;
    authP = (async () => {
      const a = jget(K_AUTH);
      if (a && a.refreshToken) {
        if (a.idToken && a.exp > Date.now() + 60000) return a;
        return await refresh(a);
      }
      if (!allowCreate) throw new NetError(401, 'NO_ACCOUNT');
      return await signUp();
    })();
    authP.catch(() => {}).then(() => { authP = null; });
    return authP;
  }
  const H = a => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + a.idToken });

  async function getDoc(path, a) {
    try { return unpack(await req(`${FS}/${docName(path)}`, { headers: a ? H(a) : {} })); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }
  async function commit(a, writes) {
    return req(`${FS}/${DB}:commit`, { method: 'POST', headers: H(a), body: JSON.stringify({ writes }) });
  }
  const TS = (...paths) => paths.map(p => ({ fieldPath: p, setToServerValue: 'REQUEST_TIME' }));

  // ---------- 프로필 ----------
  function profile() { return jget(K_PROFILE); }
  function onlineBest(id) { const o = jget(K_OBEST) || {}; return typeof o[id] === 'number' ? o[id] : null; }
  function setOnlineBest(id, mm) { const o = jget(K_OBEST) || {}; o[id] = mm; jset(K_OBEST, o); }

  async function nameTaken(key, uid) {
    const d = await getDoc('nicknames/' + encodeURIComponent(key));
    return !!(d && d.uid !== uid);
  }

  // 닉네임 등록 또는 변경. 결과: { ok } | { ok:false, reason:'invalid'|'taken'|'network' , msg }
  async function saveNickname(raw) {
    const chk = checkName(raw);
    if (!chk.ok) return { ok: false, reason: 'invalid', msg: chk.msg || '2~10글자로 입력해주세요.' };
    const name = chk.name, key = name.toLowerCase();
    if (!enabled) { // 서버 미설정: 이 기기에만 저장
      const p = profile() || { uid: 'local' };
      p.nickname = name; jset(K_PROFILE, p);
      return { ok: true, offline: true };
    }
    try {
      const a = await auth(true);
      if (await nameTaken(key, a.uid)) return { ok: false, reason: 'taken', msg: '이미 사용 중인 닉네임이에요!' };
      const me = await getDoc('users/' + a.uid, a);
      const writes = [];
      if (!me) {
        writes.push({ update: { name: docName('users/' + a.uid), fields: fields({ nickname: name, nicknameKey: key }) }, updateTransforms: TS('createdAt', 'lastPlayedAt'), currentDocument: { exists: false } });
        writes.push({ update: { name: docName('nicknames/' + key), fields: fields({ uid: a.uid }) }, currentDocument: { exists: false } });
      } else {
        writes.push({ update: { name: docName('users/' + a.uid), fields: fields({ nickname: name, nicknameKey: key }) }, updateMask: { fieldPaths: ['nickname', 'nicknameKey'] }, currentDocument: { exists: true } });
        if (me.nicknameKey !== key) {
          writes.push({ update: { name: docName('nicknames/' + key), fields: fields({ uid: a.uid }) }, currentDocument: { exists: false } });
          if (me.nicknameKey) writes.push({ delete: docName('nicknames/' + me.nicknameKey) });
        }
        // 랭킹에 표시되는 닉네임도 함께 변경 (기록·순위는 그대로)
        const mine = await Promise.all(RAMEN_IDS.map(r => getDoc(`leaderboards/${r}/entries/${a.uid}`).then(d => d && r)));
        for (const r of mine) if (r) writes.push({ update: { name: docName(`leaderboards/${r}/entries/${a.uid}`), fields: fields({ nickname: name }) }, updateMask: { fieldPaths: ['nickname'] }, currentDocument: { exists: true } });
      }
      try { await commit(a, writes); }
      catch (e) {
        if (e.status && e.status !== 0 && await nameTaken(key, a.uid).catch(() => false)) return { ok: false, reason: 'taken', msg: '이미 사용 중인 닉네임이에요!' };
        throw e;
      }
      jset(K_PROFILE, { uid: a.uid, nickname: name });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: 'network', msg: '연결이 불안정해요. 다시 시도해 주세요.' };
    }
  }

  // ---------- 플레이 기록 ----------
  // 판 시작 시: 서버 시각으로 시작 정보를 남김 (기록 검증용) + 마지막 플레이 날짜 갱신
  let play = null;
  function beginPlay(ramenId) {
    play = null;
    const p = profile();
    if (!enabled || !p || p.uid === 'local') return;
    const playId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const cur = { ramenId, playId };
    cur.ready = (async () => {
      const a = await auth(false);
      await commit(a, [
        { update: { name: docName('sessions/' + a.uid), fields: fields({ ramen: ramenId, playId, used: false }) }, updateTransforms: TS('startedAt') },
        { update: { name: docName('users/' + a.uid), fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: TS('lastPlayedAt'), currentDocument: { exists: true } },
      ]);
      return a;
    })();
    cur.ready.catch(() => {});
    play = cur;
  }

  // 연결이 잠깐 끊긴 경우에만 몇 번 다시 시도 (서버가 거부한 요청은 다시 보내지 않음)
  async function retry(fn) {
    for (let i = 0; ; i++) {
      try { return await fn(); }
      catch (e) {
        if (e.status !== 0 || i >= 3) throw e;
        await new Promise(r => setTimeout(r, [2000, 5000, 15000][i]));
      }
    }
  }

  // 판 종료 시: 온라인 최고 기록을 넘었을 때만 서버에 등록
  async function finishPlay(ramenId, cm, durationMs) {
    const cur = play; play = null;
    if (!cur || cur.ramenId !== ramenId) return { submitted: false };
    const mm = Math.round(cm * 10);
    const prev = onlineBest(ramenId);
    if (mm <= 0 || (prev !== null && mm <= prev)) return { submitted: false };
    const p = profile();
    try {
      const a = await cur.ready;
      const path = `leaderboards/${ramenId}/entries/${a.uid}`;
      await retry(() => commit(a, [
        { update: { name: docName(path), fields: fields({ uid: a.uid, ramen: ramenId, nickname: p.nickname, bestMm: mm, playId: cur.playId, durationMs: Math.max(0, Math.min(30500, Math.round(durationMs))) }) }, updateTransforms: TS('achievedAt') },
        { update: { name: docName('sessions/' + a.uid), fields: fields({ used: true }) }, updateMask: { fieldPaths: ['used'] }, currentDocument: { exists: true } },
      ]));
      setOnlineBest(ramenId, mm);
      return { submitted: true };
    } catch (e) {
      // 서버보다 낮은 기록이었다면 서버 값을 다시 받아 둠
      syncMine().catch(() => {});
      return { submitted: false, error: e };
    }
  }

  // 서버에 있는 내 라면별 최고 기록을 기기에 맞춰 둠
  async function syncMine() {
    const p = profile();
    if (!enabled || !p || p.uid === 'local') return;
    const res = await Promise.all(RAMEN_IDS.map(r => getDoc(`leaderboards/${r}/entries/${p.uid}`)));
    const o = {};
    RAMEN_IDS.forEach((r, i) => { if (res[i]) o[r] = res[i].bestMm; });
    jset(K_OBEST, o);
    return o;
  }

  // ---------- 랭킹 조회 ----------
  async function runQuery(ramenId, sq) {
    const rows = await req(`${FS}/${DB}/leaderboards/${ramenId}:runQuery`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: Object.assign({ from: [{ collectionId: 'entries' }] }, sq) }),
    });
    return (rows || []).filter(r => r.document).map(r => unpack(r.document));
  }
  async function count(ramenId, where) {
    const rows = await req(`${FS}/${DB}/leaderboards/${ramenId}:runAggregationQuery`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: 'entries' }], where }, aggregations: [{ alias: 'n', count: {} }] } }),
    });
    const r = (rows || []).find(x => x.result);
    return r ? Number(dec(r.result.aggregateFields.n)) : 0;
  }
  const fEq = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: enc(v) } });
  const fGt = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'GREATER_THAN', value: enc(v) } });
  // 정렬: 기록 높은 순, 같으면 먼저 달성한 사람이 위
  const cmp = (a, b) => (b.bestMm - a.bestMm) || (a.achievedAt < b.achievedAt ? -1 : a.achievedAt > b.achievedAt ? 1 : (a.uid < b.uid ? -1 : 1));

  async function top10(ramenId) {
    let list = await runQuery(ramenId, { orderBy: [{ field: { fieldPath: 'bestMm' }, direction: 'DESCENDING' }], limit: 10 });
    if (list.length === 10) { // 10위 동점자 정리
      const ties = await runQuery(ramenId, { where: fEq('bestMm', list[9].bestMm) });
      const seen = new Set(list.map(x => x.uid));
      list = list.concat(ties.filter(x => !seen.has(x.uid)));
    }
    return list.sort(cmp).slice(0, 10).map((x, i) => ({ rank: i + 1, uid: x.uid, nickname: x.nickname, cm: x.bestMm / 10 }));
  }

  async function myRank(ramenId) {
    const p = profile();
    if (!p || p.uid === 'local') return null;
    const me = await getDoc(`leaderboards/${ramenId}/entries/${p.uid}`);
    if (!me) return null;
    const [higher, ties] = await Promise.all([count(ramenId, fGt('bestMm', me.bestMm)), runQuery(ramenId, { where: fEq('bestMm', me.bestMm) })]);
    const before = ties.filter(x => x.uid !== me.uid && cmp(x, me) < 0).length;
    const o = jget(K_OBEST) || {}; o[ramenId] = me.bestMm; jset(K_OBEST, o);
    return { rank: higher + before + 1, nickname: me.nickname, cm: me.bestMm / 10, uid: me.uid };
  }

  NG.Online = {
    enabled, RAMEN_IDS, checkName, profile, saveNickname,
    beginPlay, finishPlay, syncMine, top10, myRank,
    get uid() { const p = profile(); return p && p.uid; },
  };
})();
