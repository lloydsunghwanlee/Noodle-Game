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
 *   leaderboards/{라면}/entries/{uid} 라면별 최고 기록 1개 (bestMm = 0.1cm 단위 정수, items = 그 판에서 쓴 아이템)
 *   leaderboards/{라면}/pure/{uid}    아이템을 쓰지 않은 판의 최고 기록 (추후 '아이템 미사용 랭킹'용)
 *   wallets/{uid}                   보유 코인, 누적 획득·사용 코인, 하루 보상 한도
 *   wallets/{uid}/tx/{txId}         코인 거래 기록 (환영 선물·게임 보상·광고 보상·아이템 구매)
 *   config/economy                  운영 설정 (adsEnabled: 보상형 광고 코인 허용 여부, 콘솔에서만 수정)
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
  const K_AUTH = 'noodle.auth.v1', K_PROFILE = 'noodle.profile.v1', K_OBEST = 'noodle.onlineBest.v1', K_PBEST = 'noodle.pureBest.v1';
  const K_WALLET = 'noodle.wallet.v1', K_LWALLET = 'noodle.localWallet.v1';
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
    if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(enc) } : {} };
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
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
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
  let clockSkew = 0; // 서버 시각 - 기기 시각 (하루 한도 날짜 계산용)
  async function commit(a, writes, timeoutMs) {
    const r = await req(`${FS}/${DB}:commit`, { method: 'POST', headers: H(a), body: JSON.stringify({ writes }) }, timeoutMs);
    const ct = r && Date.parse(r.commitTime);
    if (ct) clockSkew = ct - Date.now();
    return r;
  }
  const TS = (...paths) => paths.map(p => ({ fieldPath: p, setToServerValue: 'REQUEST_TIME' }));

  // ---------- 프로필 ----------
  function profile() { return jget(K_PROFILE); }
  function onlineBest(id) { const o = jget(K_OBEST) || {}; return typeof o[id] === 'number' ? o[id] : null; }
  function setOnlineBest(id, mm) { const o = jget(K_OBEST) || {}; o[id] = mm; jset(K_OBEST, o); }
  function pureBest(id) { const o = jget(K_PBEST) || {}; return typeof o[id] === 'number' ? o[id] : null; }
  function setPureBest(id, mm) { const o = jget(K_PBEST) || {}; o[id] = mm; jset(K_PBEST, o); }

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
        const minePure = await Promise.all(RAMEN_IDS.map(r => getDoc(`leaderboards/${r}/pure/${a.uid}`).then(d => d && r)));
        for (const r of minePure) if (r) writes.push({ update: { name: docName(`leaderboards/${r}/pure/${a.uid}`), fields: fields({ nickname: name }) }, updateMask: { fieldPaths: ['nickname'] }, currentDocument: { exists: true } });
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
  let finishing = Promise.resolve(); // 이전 판의 보상·기록 등록이 끝난 뒤에 새 판을 시작
  function beginPlay(ramenId) {
    play = null;
    const p = profile();
    const playId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localPlayId = playId; localPlayAt = Date.now();
    if (!enabled || !p || p.uid === 'local') return;
    const cur = { ramenId, playId, startedAt: Date.now() };
    const prev = finishing;
    cur.ready = (async () => {
      await prev.catch(() => {});
      const a = await auth(false);
      await commit(a, [
        { update: { name: docName('sessions/' + a.uid), fields: fields({ ramen: ramenId, playId, used: false }) }, updateTransforms: TS('startedAt') },
        { update: { name: docName('users/' + a.uid), fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: TS('lastPlayedAt'), currentDocument: { exists: true } },
      ]);
      cur.startedAt = Date.now(); // 서버에 판이 기록된 시각 (보상 최소 시간 계산용)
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

  // 판 종료 시: (1) 게임 완료 보상 10코인 (2) 최고 기록을 넘었을 때만 서버에 등록
  //   opts.items  : 이번 판에서 쓴 아이템 id 목록 (기록에 함께 저장)
  //   opts.reward : 정상 종료 여부 (끊김 또는 시간 종료로 끝난 판)
  // 결과: { submitted, reward(받은 코인) }
  function finishPlay(ramenId, cm, durationMs, opts) {
    const cur = play; play = null;
    const p = (async () => {
      const o = opts || {};
      const items = (o.items || []).filter(x => ITEM_IDS.includes(x));
      let reward = 0;
      if (o.reward !== false && durationMs >= 0) reward = await claimPlayReward(cur, ramenId).catch(() => 0);
      const sub = await submitRecord(cur, ramenId, cm, durationMs, items);
      return Object.assign({ reward }, sub);
    })();
    finishing = p.catch(() => {});
    return p;
  }
  async function submitRecord(cur, ramenId, cm, durationMs, items) {
    if (!cur || cur.ramenId !== ramenId) return { submitted: false };
    const mm = Math.round(cm * 10);
    const prev = onlineBest(ramenId), prevPure = pureBest(ramenId);
    const overall = mm > 0 && (prev === null || mm > prev);
    const pure = mm > 0 && !items.length && (prevPure === null || mm > prevPure);
    if (!overall && !pure) return { submitted: false };
    const p = profile();
    const maxDur = 30500 + (items.includes('time') ? 10000 : 0) + (items.includes('revive') ? 5000 : 0);
    try {
      const a = await cur.ready;
      const data = { uid: a.uid, ramen: ramenId, nickname: p.nickname, bestMm: mm, playId: cur.playId, durationMs: Math.max(0, Math.min(maxDur, Math.round(durationMs))), items };
      const writes = [];
      if (overall) writes.push({ update: { name: docName(`leaderboards/${ramenId}/entries/${a.uid}`), fields: fields(data) }, updateTransforms: TS('achievedAt') });
      if (pure) writes.push({ update: { name: docName(`leaderboards/${ramenId}/pure/${a.uid}`), fields: fields(data) }, updateTransforms: TS('achievedAt') });
      writes.push({ update: { name: docName('sessions/' + a.uid), fields: fields({ used: true }) }, updateMask: { fieldPaths: ['used'] }, currentDocument: { exists: true } });
      await retry(() => commit(a, writes));
      if (overall) setOnlineBest(ramenId, mm);
      if (pure) setPureBest(ramenId, mm);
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
    const [res, pres] = await Promise.all([
      Promise.all(RAMEN_IDS.map(r => getDoc(`leaderboards/${r}/entries/${p.uid}`))),
      Promise.all(RAMEN_IDS.map(r => getDoc(`leaderboards/${r}/pure/${p.uid}`))),
    ]);
    const o = {}, po = {};
    RAMEN_IDS.forEach((r, i) => { if (res[i]) o[r] = res[i].bestMm; if (pres[i]) po[r] = pres[i].bestMm; });
    jset(K_OBEST, o);
    jset(K_PBEST, po);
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
    return list.sort(cmp).slice(0, 10).map((x, i) => ({ rank: i + 1, uid: x.uid, nickname: x.nickname, cm: x.bestMm / 10, items: Array.isArray(x.items) ? x.items : [] }));
  }

  async function myRank(ramenId) {
    const p = profile();
    if (!p || p.uid === 'local') return null;
    const me = await getDoc(`leaderboards/${ramenId}/entries/${p.uid}`);
    if (!me) return null;
    const [higher, ties] = await Promise.all([count(ramenId, fGt('bestMm', me.bestMm)), runQuery(ramenId, { where: fEq('bestMm', me.bestMm) })]);
    const before = ties.filter(x => x.uid !== me.uid && cmp(x, me) < 0).length;
    const o = jget(K_OBEST) || {}; o[ramenId] = me.bestMm; jset(K_OBEST, o);
    return { rank: higher + before + 1, nickname: me.nickname, cm: me.bestMm / 10, uid: me.uid, items: Array.isArray(me.items) ? me.items : [] };
  }


  // ---------- 코인 지갑 ----------
  // 서버(Firestore)의 wallets/{uid} 가 진짜 잔액입니다. 기기에는 화면 표시용 사본만 둡니다.
  // 모든 코인 변동은 [지갑 변경 + 새 거래 기록] 두 쓰기를 한 번에(원자적으로) 보내고,
  // 서버 규칙이 금액·한도·중복을 검사합니다. 거래 id가 정해져 있어 재시도해도 두 번 처리되지 않습니다.
  const ITEM_IDS = ['time', 'shield', 'revive'];
  const ECON = () => NG.CONFIG.economy;
  const kstDay = ms => Math.floor((ms + 32400000) / 86400000);
  const today = () => kstDay(Date.now() + clockSkew);
  const W_FIELDS = ['coins', 'earned', 'spent', 'lastTx', 'day', 'dayPlay', 'dayAd'];
  const listeners = [];
  let wallet = null;
  const isLocal = () => { const p = profile(); return !enabled || !p || p.uid === 'local'; };
  function emit() { for (const f of listeners) { try { f(wallet); } catch (e) {} } }
  function setWallet(w) {
    wallet = w;
    if (w && !isLocal()) jset(K_WALLET, w);
    emit();
  }
  function onWallet(f) { listeners.push(f); }
  function coins() { return wallet ? wallet.coins : null; }
  function pick(o) { const w = {}; for (const k of W_FIELDS) w[k] = o[k]; return w; }

  // 서버가 없을 때(개발용·오프라인 전용 설치): 이 기기에만 저장되는 지갑
  function localWallet() {
    let w = jget(K_LWALLET);
    if (!w) { w = { coins: ECON().welcome, earned: ECON().welcome, spent: 0, lastTx: 'welcome', day: today(), dayPlay: 0, dayAd: 0, tx: [], local: true }; jset(K_LWALLET, w); w.welcomed = true; }
    return w;
  }
  function localApply(txId, tx, next) {
    const w = jget(K_LWALLET) || localWallet();
    if ((w.tx || []).some(t => t.id === txId)) return { ok: true, dup: true };
    const n = Object.assign(w, next(w), { lastTx: txId });
    n.tx = (w.tx || []).concat([Object.assign({ id: txId, at: new Date().toISOString() }, tx)]).slice(-100);
    jset(K_LWALLET, n);
    setWallet(n);
    return { ok: true };
  }

  // 지갑 불러오기. 없으면 환영 선물 100코인과 함께 만듦 (신규·기존 사용자 모두 최초 1회)
  // 결과: { ok, welcomed }
  let loadP = null;
  function loadWallet() {
    if (loadP) return loadP;
    loadP = (async () => {
      if (isLocal()) {
        const fresh = !jget(K_LWALLET);
        setWallet(localWallet());
        return { ok: true, welcomed: fresh };
      }
      const p = profile();
      const cached = jget(K_WALLET);
      if (!wallet && cached && cached.uid === p.uid) setWallet(cached);
      try {
        const a = await auth(false);
        let w = await getDoc('wallets/' + a.uid, a);
        let welcomed = false;
        if (!w) {
          const init = { coins: ECON().welcome, earned: ECON().welcome, spent: 0, lastTx: 'welcome', day: today(), dayPlay: 0, dayAd: 0 };
          try {
            await commit(a, [
              { update: { name: docName('wallets/' + a.uid), fields: fields(init) }, updateTransforms: TS('createdAt', 'updatedAt'), currentDocument: { exists: false } },
              { update: { name: docName(`wallets/${a.uid}/tx/welcome`), fields: fields({ type: 'welcome', item: '', amount: ECON().welcome, playId: '', ramen: '' }) }, updateTransforms: TS('at'), currentDocument: { exists: false } },
            ]);
            welcomed = true;
          } catch (e) { if (e.status === 0) throw e; }
          w = await getDoc('wallets/' + a.uid, a);
          if (!w) throw new NetError(500, 'NO_WALLET');
        }
        setWallet(Object.assign(pick(w), { uid: a.uid }));
        return { ok: true, welcomed };
      } catch (e) {
        return { ok: false, error: e };
      }
    })();
    loadP.catch(() => {}).then(() => { loadP = null; });
    return loadP;
  }

  // 한 건의 코인 거래를 서버에 기록. next(지갑) → 바뀐 값
  // 네트워크가 끊겨 성공 여부를 모르면, 거래 기록이 생겼는지 확인한 뒤에만 다시 보냄 → 중복 차감 없음
  async function txCommit(a, txId, tx, next, timeoutMs) {
    const txPathRel = `wallets/${a.uid}/tx/${encodeURIComponent(txId)}`;
    const exists = () => getDoc(txPathRel, a).then(d => !!d);
    let refreshed = false;
    for (let i = 0; i < 4; i++) {
      if (!wallet || wallet.uid !== a.uid) { const r = await loadWallet(); if (!r.ok) throw r.error || new NetError(0, 'NETWORK'); }
      const n = Object.assign({}, pick(wallet), next(wallet), { lastTx: txId });
      if (n.coins < 0) return { ok: false, reason: 'coins' };
      try {
        await commit(a, [
          { update: { name: docName('wallets/' + a.uid), fields: fields(pick(n)) }, updateMask: { fieldPaths: W_FIELDS }, updateTransforms: TS('updatedAt'), currentDocument: { exists: true } },
          { update: { name: docName(txPathRel), fields: fields(tx) }, updateTransforms: TS('at'), currentDocument: { exists: false } },
        ], timeoutMs);
        setWallet(Object.assign(n, { uid: a.uid }));
        return { ok: true };
      } catch (e) {
        // 이미 처리된 거래(앞선 요청이 실제로는 성공)인지 확인
        let done = false;
        try { done = await exists(); } catch (e2) { if (i >= 2) throw e; await new Promise(r => setTimeout(r, 600 * (i + 1))); continue; }
        if (done) { await loadWallet(); return { ok: true, dup: true }; }
        if (e.status === 0) { if (i >= 2) throw e; await new Promise(r => setTimeout(r, 600 * (i + 1))); continue; }
        // 서버가 거부: 기기의 잔액 사본이 오래됐을 수 있으니 한 번만 새로 받아 다시 시도
        if (refreshed) return { ok: false, reason: 'denied', error: e };
        refreshed = true;
        const r = await loadWallet();
        if (!r.ok) throw r.error || e;
      }
    }
    throw new NetError(0, 'NETWORK');
  }

  // 아이템 구매 (지금 진행 중인 판에서만). 결과: { ok } | { ok:false, reason:'coins'|'used'|'noplay'|'network'|'denied' }
  async function buyItem(item) {
    const it = ECON().items[item];
    if (!it) return { ok: false, reason: 'denied' };
    if (wallet && wallet.coins < it.price) return { ok: false, reason: 'coins' };
    if (isLocal()) {
      const w = jget(K_LWALLET) || localWallet();
      if (w.coins < it.price) return { ok: false, reason: 'coins' };
      const pid = localPlayId || 'local';
      return localApply(pid + '_' + item, { type: 'buy', item, amount: it.price, playId: pid }, o => ({ coins: o.coins - it.price, spent: o.spent + it.price }));
    }
    const cur = play;
    if (!cur) return { ok: false, reason: 'noplay' };
    try {
      const a = await cur.ready;
      const r = await txCommit(a, cur.playId + '_' + item, { type: 'buy', item, amount: it.price, playId: cur.playId, ramen: cur.ramenId },
        o => ({ coins: o.coins - it.price, spent: o.spent + it.price }), 8000);
      if (!r.ok && r.reason === 'denied' && wallet && wallet.coins < it.price) return { ok: false, reason: 'coins' };
      return r;
    } catch (e) {
      return { ok: false, reason: 'network', error: e };
    }
  }

  // 게임 완료 보상 (판 시작 후 5초 이상, 하루 한도 안에서)
  async function claimPlayReward(cur, ramenId) {
    const E = ECON();
    if (isLocal()) {
      const w = jget(K_LWALLET) || localWallet();
      const d = today(), dp = w.day === d ? w.dayPlay : 0;
      if (dp + E.playReward > E.playDailyCap || !localPlayId || Date.now() - localPlayAt < E.playMinMs) return 0;
      const r = localApply(localPlayId + '_play', { type: 'play', amount: E.playReward, playId: localPlayId }, o => ({ coins: o.coins + E.playReward, earned: o.earned + E.playReward, day: d, dayPlay: dp + E.playReward, dayAd: o.day === d ? o.dayAd : 0 }));
      return r.ok && !r.dup ? E.playReward : 0;
    }
    if (!cur || cur.ramenId !== ramenId) return 0;
    if (Date.now() - cur.startedAt < E.playMinMs - 1500) return 0;
    const a = await cur.ready;
    if (!wallet || wallet.uid !== a.uid) await loadWallet();
    const d = today(), same = wallet && wallet.day === d;
    if (wallet && (same ? wallet.dayPlay : 0) + E.playReward > E.playDailyCap) return 0;
    // 서버 시각 기준 5초가 지나도록 잠깐 기다림 (아주 짧은 판 직후)
    const wait = E.playMinMs + 300 - (Date.now() - cur.startedAt);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    const r = await txCommit(a, cur.playId + '_play', { type: 'play', item: '', amount: E.playReward, playId: cur.playId, ramen: ramenId }, o => {
      const s = o.day === today();
      return { coins: o.coins + E.playReward, earned: o.earned + E.playReward, day: today(), dayPlay: (s ? o.dayPlay : 0) + E.playReward, dayAd: s ? o.dayAd : 0 };
    });
    return r.ok && !r.dup ? E.playReward : 0;
  }

  // 보상형 광고 시청 완료 후 호출. 결과: { ok, coins } | { ok:false, reason:'cap'|'disabled'|'network' }
  function adsLeft() {
    if (!wallet) return ECON().adDailyCap;
    return Math.max(0, ECON().adDailyCap - (wallet.day === today() ? wallet.dayAd : 0));
  }
  async function claimAdReward() {
    const E = ECON();
    if (adsLeft() <= 0) return { ok: false, reason: 'cap' };
    const txId = 'ad_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const next = o => { const s = o.day === today(); return { coins: o.coins + E.adReward, earned: o.earned + E.adReward, day: today(), dayAd: (s ? o.dayAd : 0) + 1, dayPlay: s ? o.dayPlay : 0 }; };
    if (isLocal()) { localApply(txId, { type: 'ad', amount: E.adReward }, next); return { ok: true }; }
    try {
      const a = await auth(false);
      const r = await txCommit(a, txId, { type: 'ad', item: '', amount: E.adReward, playId: '', ramen: '' }, next);
      return r.ok ? r : { ok: false, reason: 'disabled' };
    } catch (e) { return { ok: false, reason: 'network' }; }
  }

  // 내 코인 거래 기록 (최근 순)
  async function history(limit) {
    if (isLocal()) return ((jget(K_LWALLET) || {}).tx || []).slice().reverse().slice(0, limit || 50);
    const a = await auth(false);
    const rows = await req(`${FS}/${DB}/wallets/${a.uid}:runQuery`, {
      method: 'POST', headers: H(a),
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'tx' }], orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }], limit: limit || 50 } }),
    });
    return (rows || []).filter(r => r.document).map(r => Object.assign({ id: decodeURIComponent(r.document.name.split('/').pop()) }, unpack(r.document)));
  }

  // 서버가 없을 때 판 구분용
  let localPlayId = null, localPlayAt = 0;

  NG.Online = {
    enabled, RAMEN_IDS, checkName, profile, saveNickname,
    beginPlay, finishPlay, syncMine, top10, myRank,
    ITEM_IDS, loadWallet, onWallet, coins, buyItem, claimAdReward, adsLeft, history,
    get wallet() { return wallet; },
    get local() { return isLocal(); },
    get uid() { const p = profile(); return p && p.uid; },
  };
})();
