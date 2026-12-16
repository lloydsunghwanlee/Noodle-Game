/*
 * 화면 흐름 — (최초) 온보딩 → 닉네임 설정 → 라면 선택 → 게임 플레이 → 결과
 *            (재방문) 라면 선택 → 게임 플레이 → 결과
 *            라면 선택 ↔ 전체 랭킹 ↔ 닉네임 변경
 */
(function () {
  const NG = window.NG;
  const $ = s => document.querySelector(s);

  const canvas = $('#gl');
  let stage;
  try { stage = new NG.Stage(canvas); }
  catch (e) {
    document.body.innerHTML = '<p style="padding:40px;text-align:center;font-family:sans-serif">이 기기에서는 3D 그래픽(WebGL)을 사용할 수 없어요.</p>';
    return;
  }
  NG.stage = stage;
  NG.Haptics.init();

  const screens = { onboard: $('#s-onboard'), nick: $('#s-nick'), select: $('#s-select'), rank: $('#s-rank'), play: $('#s-play'), result: $('#s-result') };
  const ON = NG.Online;
  let current = null;
  let selected = NG.ramenById(NG.Store.last());

  const game = new NG.Game(stage, $('#touch'), {
    onScore(cm) { $('#score').textContent = (Math.floor(cm * 10) / 10).toFixed(1); },
    onTime(remain) {
      // 시간 추가: 숫자가 자연스럽게 10초 올라가도록 잠깐 이전 값에서 따라 올라감
      if (timeTween) {
        const k = Math.min(1, (performance.now() - timeTween.t0) / 650);
        remain -= timeTween.add * (1 - (1 - Math.pow(1 - k, 3)));
        if (k >= 1) timeTween = null;
      }
      const s = Math.ceil(remain - 1e-6);
      const txt = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      const el = $('#timer');
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('low', remain <= 5);
    },
    onEnd(res) {
      closeModal('m-revive');
      showResult(res);
      // 게임 완료 보상 + 온라인 랭킹(서버 기록보다 높을 때만 등록, 사용 아이템 함께 저장) — 결과 화면과 무관하게 뒤에서 처리
      const shownAt = resultSeq;
      ON.finishPlay(res.ramen.id, res.cm, res.durationMs, { items: res.items, reward: true }).then(r => {
        if (r.submitted) rankCache = {};
        if (r.reward > 0 && current === 'result' && shownAt === resultSeq) {
          $('#res-coin-n').textContent = r.reward;
          $('#res-coin').classList.add('show');
          NG.Sound.coin();
        }
      });
    },
    onItems() { renderItems(); },
    onShield(sec, started) {
      $('#shield-sec').textContent = sec.toFixed(1);
      $('#shield-badge').classList.toggle('on', sec > 0);
      if (started) { pop('#inv-pop'); }
    },
    // 면발이 끊겼을 때 부활 팝업을 띄울지 (지갑 정보가 있어야 함)
    canRevive() { return current === 'play' && !!ON.wallet; },
    onDown(info) { openRevive(info); },
  });
  NG.game = game;

  function show(name) {
    if (current === name) return;
    current = name;
    if (name !== 'select') closeModal('m-coins');
    for (const k in screens) screens[k].classList.toggle('on', k === name);
    canvas.classList.toggle('hide', name === 'select' || name === 'rank');
    if (name === 'onboard' || name === 'play' || name === 'result' || name === 'nick') stage.setMode(name);
  }

  // 페이드를 거쳐 전환 (3D 장면을 바꿀 때)
  let fading = false;
  function fadeTo(fn) {
    if (fading) return;
    fading = true;
    const f = $('#fader');
    f.classList.add('on');
    setTimeout(() => { fn(); requestAnimationFrame(() => { f.classList.remove('on'); fading = false; }); }, 300);
  }

  // ---------- 온보딩 ----------
  const OB = [
    '면발을 <em>천천히</em> 위로 당겨보세요!',
    '너무 빠르게 당기면<br>면발이 <em>바들바들</em> 떨려요!',
    '면발이 끊어지기 전에<br>최고 기록에 도전해 보세요!<br>제한 시간은 <em>' + NG.CONFIG.timeLimit + '초</em>예요.',
  ];
  let obPage = 0, obT = 0;
  function setObPage(i, instant) {
    obPage = i; obT = 0;
    const txt = $('#ob-text');
    const apply = () => { txt.innerHTML = OB[i]; txt.classList.remove('fade'); };
    if (instant) apply(); else { txt.classList.add('fade'); setTimeout(apply, 200); }
    document.querySelectorAll('#ob-dots i').forEach((d, k) => d.classList.toggle('on', k === i));
    $('#ob-next').textContent = i === OB.length - 1 ? '시작하기' : '다음';
    stage.resetNoodle();
  }
  function openOnboard() {
    game.cancel();
    stage.setRamen(NG.RAMEN[0]);
    setObPage(0, true);
    show('onboard');
  }
  function finishOnboard() {
    NG.Store.setOnboarded();
    if (ON.profile()) openSelect(); else openNick('setup');
  }
  const ease = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  // 온보딩용 짧은 3D 연출
  function demo(dt) {
    obT += dt;
    if (obPage === 0) {
      const c = obT % 4.2;
      const h = c < 2.8 ? ease(c / 2.8) : 1 - ease((c - 2.8) / 1.4);
      stage.height = 0.05 + 1.05 * h; stage.tension = 0;
    } else if (obPage === 1) {
      const c = obT % 5;
      if (c < 1.0) { stage.height = 0.1 + 1.1 * ease(c / 1.0); stage.tension = 20 + 70 * c; }
      else if (c < 2.6) { stage.height = 1.2 + 0.15 * (c - 1); stage.tension = 92; }
      else if (c < 3.8) { stage.height = 1.44; stage.tension = 92 - 80 * ease((c - 2.6) / 1.2); }
      else { stage.height = 1.44 - 1.34 * ease((c - 3.8) / 1.2); stage.tension = 10; }
    } else {
      const c = obT % 5.4;
      if (c < 3.6) { stage.height = 0.1 + 2.5 * ease(c / 3.6); stage.tension = 18 + 20 * Math.sin(c * 2.2) ** 2; }
      else if (c < 4.4) { stage.height = 2.6; stage.tension = 10; }
      else { stage.height = 2.6 - 2.5 * ease((c - 4.4) / 1.0); stage.tension = 0; }
    }
  }

  // ---------- 닉네임 설정 / 변경 ----------
  let nickMode = 'setup', nickBusy = false;
  const nkInput = $('#nk-input'), nkHint = $('#nk-hint'), nkGo = $('#nk-go');
  const HINT = '2~10글자로 입력해주세요.';
  function setHint(msg, warn) {
    nkHint.textContent = msg || HINT;
    nkHint.classList.toggle('warn', !!warn);
    nkInput.classList.toggle('bad', !!warn);
  }
  function validateNick() {
    const c = ON.checkName(nkInput.value);
    const same = nickMode === 'edit' && ON.profile() && c.name === ON.profile().nickname;
    nkGo.disabled = !c.ok || same || nickBusy;
    setHint(c.msg, !!c.msg);
    return c;
  }
  function placeNickArt() {
    const app = $('#app').getBoundingClientRect(), r = $('#nk-art').getBoundingClientRect();
    if (!app.height || r.height < 40) { stage.customRegion = { top: 0.3, bottom: 0.3, w: 0.01 }; return; }
    // 입력창 위 빈 공간 가운데에 라면과 젓가락을 작게 (최대 높이 220px)
    const h = Math.min(r.height, 220), mid = (r.top + r.bottom) / 2 - app.top;
    stage.customRegion = { top: (mid - h / 2) / app.height, bottom: (mid + h / 2) / app.height, w: Math.min(0.5, (h * 0.85) / app.width) };
    stage.camState = null;
  }
  function openNick(mode) {
    game.cancel();
    nickMode = mode;
    nickBusy = false;
    const p = ON.profile();
    $('#nk-title').textContent = mode === 'edit' ? '닉네임을 바꿔볼까요?' : '닉네임을 정해주세요!';
    nkGo.textContent = mode === 'edit' ? '이 이름으로 바꾸기' : '이 이름으로 시작하기';
    $('#nk-back').classList.toggle('hidden', mode !== 'edit');
    nkInput.value = mode === 'edit' && p ? p.nickname : '';
    // 안내: 기존 개인 기록 처리, 계정 복구 범위
    const hasLocal = Object.keys(NG.Store.bests()).length > 0;
    $('#nk-note').innerHTML = (mode === 'setup' && hasLocal
      ? '이전에 세운 <b>내 최고 기록은 그대로 남아 있어요.</b><br>온라인 랭킹에는 지금부터 플레이한 기록이 올라가요.<br>'
      : '') + '닉네임과 기록은 이 기기의 브라우저에 연결돼요.<br>브라우저 데이터를 지우거나 기기를 바꾸면 이어서 쓸 수 없어요.';
    stage.setRamen(NG.RAMEN[0]);
    obT = 0;
    validateNick();
    show('nick');
    requestAnimationFrame(placeNickArt);
  }
  async function submitNick() {
    const c = validateNick();
    if (!c.ok || nickBusy || nkGo.disabled) return;
    nickBusy = true;
    nkGo.disabled = true;
    const label = nkGo.textContent;
    nkGo.textContent = '확인하는 중…';
    const r = await ON.saveNickname(nkInput.value);
    nickBusy = false;
    nkGo.textContent = label;
    if (current !== 'nick') return;
    if (r.ok) {
      nkInput.blur();
      rankCache = {};
      if (nickMode === 'edit') openRank(rankRamen); else openSelect();
    } else {
      validateNick();
      setHint(r.msg, true);
      if (r.reason === 'network') nkGo.disabled = false;
    }
  }
  nkInput.addEventListener('input', () => validateNick());
  $('#nk-form').addEventListener('submit', e => { e.preventDefault(); submitNick(); });
  function nickDemo(dt) {
    obT += dt;
    const c = obT % 4.8;
    const h = c < 3.0 ? ease(c / 3.0) : 1 - ease((c - 3.0) / 1.8);
    stage.height = 0.05 + 0.75 * h; stage.tension = 0;
  }

  // ---------- 전체 랭킹 ----------
  let rankRamen = 'basic', rankCache = {}, rankReq = 0;
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MEDAL = {
    1: ['#F4C542', '#D9A21F', '#7A4E0C'], 2: ['#DDE2E7', '#A7B0BA', '#4F5862'], 3: ['#EBB07E', '#B97640', '#6A3A17'],
  };
  const medal = n => `<svg viewBox="0 0 32 36" aria-label="${n}위"><path d="M9 1h6l3 9h-6z" fill="#F08A24"/><path d="M23 1h-6l-3 9h6z" fill="#C9452F"/>` +
    `<circle cx="16" cy="22" r="11" fill="${MEDAL[n][0]}" stroke="${MEDAL[n][1]}" stroke-width="2"/>` +
    `<text x="16" y="27.2" text-anchor="middle" font-family="Jua, sans-serif" font-size="14" fill="${MEDAL[n][2]}">${n}</text></svg>`;
  function renderTabs() {
    const box = $('#rk-tabs');
    box.innerHTML = NG.RAMEN.map(r => `<button class="rk-tab${r.id === rankRamen ? ' on' : ''}" role="tab" aria-selected="${r.id === rankRamen}" data-rk="${r.id}">${r.name}</button>`).join('');
    const on = box.querySelector('.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  const loadingHTML = '<div class="rk-state"><div class="rk-dots"><i></i><i></i><i></i></div>랭킹을 불러오는 중…</div>';
  // 아이템을 사용한 기록 옆 작은 표시
  const ITEM_IC = { time: 'ic-clock', shield: 'ic-star', revive: 'ic-heart' };
  const ITEM_NM = { time: '시간 추가', shield: '무적 면발', revive: '부활' };
  const itemMarks = items => (items && items.length)
    ? `<span class="rk-items" aria-label="사용 아이템: ${items.map(i => ITEM_NM[i]).join(', ')}">${items.filter(i => ITEM_IC[i]).map(i => `<svg><use href="#${ITEM_IC[i]}"/></svg>`).join('')}</span>` : '';
  function renderList(data) {
    const box = $('#rk-list');
    if (data === 'loading') { box.innerHTML = loadingHTML; return; }
    if (data === 'error') {
      box.innerHTML = `<div class="rk-state">${ON.enabled ? '랭킹을 불러오지 못했어요.<br>다시 시도해 주세요.' : '랭킹 서버가 아직 연결되지 않았어요.'}<br><button class="btn secondary" data-act="rank-retry">새로고침</button></div>`;
      return;
    }
    if (!data.top.length) { box.innerHTML = '<div class="rk-state">아직 기록이 없어요!<br>첫 번째 면발 장인이 되어보세요 🍜</div>'; return; }
    const me = ON.uid;
    box.innerHTML = data.top.map(x => `<div class="rk-row${x.rank <= 3 ? ' top' : ''}${x.uid === me ? ' me' : ''}">
      <span class="rk-rank">${x.rank <= 3 ? medal(x.rank) : x.rank}</span>
      <span class="rk-name">${esc(x.nickname)}</span>${itemMarks(x.items)}
      <span class="rk-cm">${x.cm.toFixed(1)}<small> cm</small></span></div>`).join('');
    box.scrollTop = 0;
  }
  const PEN = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4"/></svg>';
  function renderMe(data) {
    const p = ON.profile();
    const name = p ? esc(p.nickname) : '';
    let row;
    if (data === 'loading') row = `<div class="rk-me-empty"><b>${name}</b>…</div>`;
    else if (data === 'error' || !data) row = `<div class="rk-me-empty"><b>${name}</b>${data === 'error' ? '순위를 불러오지 못했어요' : '아직 도전 기록이 없어요!'}</div>`;
    else row = `<div class="rk-me-row"><span class="rk-me-rank">${data.rank}위</span><span class="sep">|</span><span class="rk-me-name">${esc(data.nickname)}</span><span class="sep">|</span><span class="rk-me-cm">${data.cm.toFixed(1)} cm</span></div>`;
    $('#rk-me').innerHTML = `<div class="rk-me-top"><span class="rk-me-label">나의 순위</span>${ON.enabled ? `<button class="rk-edit" data-act="nick-edit">${PEN}닉네임 변경</button>` : ''}</div>${row}`;
  }
  async function loadRank(id, force) {
    const req = ++rankReq;
    const cached = rankCache[id];
    if (cached && !force) { renderList(cached); renderMe(cached.me); }
    else { renderList('loading'); renderMe('loading'); }
    if (!ON.enabled) { renderList('error'); renderMe(null); return; }
    try {
      const [top, me] = await Promise.all([ON.top10(id), ON.myRank(id)]);
      rankCache[id] = { top, me };
      if (req !== rankReq || current !== 'rank') return;
      renderList(rankCache[id]); renderMe(me);
    } catch (e) {
      if (req !== rankReq || current !== 'rank') return;
      if (!cached || force) { renderList('error'); renderMe('error'); }
    }
  }
  function openRank(id) {
    game.cancel();
    rankRamen = id || selected.id;
    renderTabs();
    show('rank');
    loadRank(rankRamen, true);
  }
  $('#rk-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-rk]');
    if (!b || b.dataset.rk === rankRamen) return;
    NG.Sound.unlock(); NG.Sound.tap();
    rankRamen = b.dataset.rk;
    renderTabs();
    loadRank(rankRamen, false);
  });

  // ---------- 라면 선택 ----------
  let thumbs = null;
  const star = on => `<svg viewBox="0 0 24 24" class="${on ? 'on' : 'off'}"><path d="M12 2.6l2.75 5.9 6.45.75-4.78 4.4 1.27 6.38L12 16.85 6.31 20.03l1.27-6.38L2.8 9.25l6.45-.75z" stroke-linejoin="round"/></svg>`;
  const fmt = v => v === null ? '— cm' : v.toFixed(1) + ' cm';
  function renderCards() {
    if (!thumbs) thumbs = stage.makeThumbnails(192);
    const box = $('#cards');
    box.innerHTML = '';
    for (const r of NG.RAMEN) {
      const b = document.createElement('button');
      b.className = 'card' + (r.id === selected.id ? ' sel' : '');
      b.setAttribute('aria-pressed', r.id === selected.id);
      b.innerHTML = `${thumbs[r.id] ? `<img src="${thumbs[r.id]}" alt="">` : '<span class="thumb"></span>'}
        <span class="mid"><span class="name">${r.name}</span><span class="stars" aria-label="난이도 ${r.stars}">${[1, 2, 3, 4, 5].map(i => star(i <= r.stars)).join('')}</span></span>
        <span class="best"><small>최고 기록</small><b>${fmt(NG.Store.best(r.id))}</b></span>`;
      b.addEventListener('click', () => {
        NG.Sound.unlock(); NG.Sound.tap();
        selected = r; NG.Store.setLast(r.id);
        box.querySelectorAll('.card').forEach(c => { c.classList.remove('sel'); c.setAttribute('aria-pressed', 'false'); });
        b.classList.add('sel'); b.setAttribute('aria-pressed', 'true');
      });
      box.appendChild(b);
    }
  }
  function openSelect() {
    game.cancel();
    closeModal('m-revive');
    renderCards();
    show('select');
    loadCoins();
  }

  // ---------- 플레이 ----------
  function startGame() {
    fadeTo(() => {
      closeModal('m-revive');
      itemBusy = {};
      timeTween = null;
      $('#shield-badge').classList.remove('on');
      ON.beginPlay(selected.id);
      game.start(selected);
      show('play');
      placePlay();
    });
  }

  // ---------- 코인 ----------
  let shownCoins = null, coinAnim = 0;
  function paintCoins(v) { document.querySelectorAll('[data-coins]').forEach(el => { el.textContent = v === null ? '–' : v.toLocaleString('ko-KR'); }); }
  function renderCoins() {
    const v = ON.coins();
    if (v === shownCoins) return;
    const from = shownCoins;
    shownCoins = v;
    cancelAnimationFrame(coinAnim);
    if (from === null || v === null) { paintCoins(v); renderItems(); return; }
    // 숫자가 부드럽게 바뀌는 애니메이션
    document.querySelectorAll('[data-coins]').forEach(el => { el.classList.remove('up', 'down'); void el.offsetWidth; el.classList.add(v > from ? 'up' : 'down'); });
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / 450);
      paintCoins(Math.round(from + (v - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) coinAnim = requestAnimationFrame(step);
    };
    coinAnim = requestAnimationFrame(step);
    renderItems();
  }
  ON.onWallet(renderCoins);
  function loadCoins() {
    return ON.loadWallet().then(r => {
      renderCoins();
      if (r.ok && r.welcomed) setTimeout(() => toast('🎁 환영 선물 100코인을 받았어요!', 2600), 500);
      return r;
    });
  }

  let toastT = 0;
  function toast(msg, ms) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('on'), ms || 1500);
  }
  function pop(sel) { const el = $(sel); el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); }
  function openModal(id) { $('#' + id).classList.add('on'); }
  function closeModal(id) { $('#' + id).classList.remove('on'); }

  // ---------- 아이템 ----------
  const ITEMS = NG.CONFIG.economy.items;
  let itemBusy = {}, timeTween = null;
  function renderItems() {
    const coins = ON.coins();
    document.querySelectorAll('#ibar .item').forEach(b => {
      const id = b.dataset.item, used = game.used && game.used[id];
      const locked = id === 'revive' && !used && game.state !== 'down';
      b.classList.toggle('used', !!used);
      b.classList.toggle('busy', !!itemBusy[id]);
      b.classList.toggle('locked', locked);
      b.classList.toggle('poor', !used && !locked && (coins === null || coins < ITEMS[id].price));
      b.classList.toggle('on', id === 'shield' && game.shieldT > 0);
      b.setAttribute('aria-disabled', used || locked ? 'true' : 'false');
    });
    const rv = $('.rv-go');
    if (rv) { rv.classList.toggle('poor', coins === null || coins < ITEMS.revive.price); rv.classList.toggle('busy', !!itemBusy.revive); }
  }
  function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

  async function useItem(id, btn) {
    if (current !== 'play' || itemBusy[id]) return;
    if (game.used[id]) { toast('이번 판에서 이미 사용했어요'); return; }
    if (id === 'revive') { toast('면발이 끊어지면 쓸 수 있어요'); return; }
    if (!game.canUse(id)) return;
    // 드래그 중에는 구매하지 않음 (실수 방지)
    if (game.pointerId !== null) return;
    const coins = ON.coins();
    if (coins === null) { toast('코인 정보를 불러오는 중이에요'); loadCoins(); return; }
    if (coins < ITEMS[id].price) { shake(btn); toast('코인이 부족해요!'); return; }
    const gen = game.gen;
    itemBusy[id] = true;
    game.setPending(id, true);
    renderItems();
    const r = await ON.buyItem(id);
    itemBusy[id] = false;
    if (gen !== game.gen) { renderItems(); return; } // 그 사이 다른 판이 시작됨
    if (r.ok) {
      game.apply(id);
      NG.Sound.item();
      if (id === 'time') {
        timeTween = { t0: performance.now(), add: ITEMS.time.addSec };
        pop('#time-plus');
        const tm = $('#timer'); tm.classList.remove('bump'); void tm.offsetWidth; tm.classList.add('bump');
      }
    } else {
      game.setPending(id, false);
      if (r.reason === 'coins') { shake(btn); toast('코인이 부족해요!'); }
      else toast('연결이 불안정해요. 코인은 그대로예요');
    }
    renderItems();
  }
  const ibar = $('#ibar');
  // 아이템 칸을 누를 때 면발(드래그 영역)로 터치가 전달되지 않게
  ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove'].forEach(ev => ibar.addEventListener(ev, e => e.stopPropagation(), { passive: true }));
  ibar.addEventListener('click', e => {
    const b = e.target.closest('.item');
    if (!b) return;
    NG.Sound.unlock();
    useItem(b.dataset.item, b);
  });

  // 플레이 화면: 라면이 아이템 칸을 넘지 않도록 3D 구도의 아래 경계를 맞춤
  function placePlay() {
    const app = $('#app').getBoundingClientRect(), r = ibar.getBoundingClientRect();
    if (!app.height || !r.height) return;
    stage.playBottom = (r.top - app.top - 6) / app.height;
  }

  // ---------- 부활 ----------
  function openRevive(info) {
    $('#rv-cm').textContent = info.cm.toFixed(1);
    $('#rv-msg').textContent = ''; $('#rv-msg').classList.remove('warn');
    renderItems();
    openModal('m-revive');
  }
  async function doRevive() {
    if (game.state !== 'down' || itemBusy.revive) return;
    const msg = $('#rv-msg');
    const coins = ON.coins();
    if (coins === null || coins < ITEMS.revive.price) {
      msg.textContent = '코인이 부족해요!'; msg.classList.add('warn'); shake($('.rv-go'));
      return;
    }
    itemBusy.revive = true; renderItems();
    msg.textContent = '부활 준비 중…'; msg.classList.remove('warn');
    const gen = game.gen;
    const r = await ON.buyItem('revive');
    itemBusy.revive = false;
    if (gen !== game.gen || game.state !== 'down') { renderItems(); return; }
    if (r.ok) {
      closeModal('m-revive');
      game.revive();
      NG.Sound.record();
      toast('❤️ 부활! 5초 더!', 1300);
    } else {
      msg.textContent = r.reason === 'coins' ? '코인이 부족해요!' : '연결이 불안정해요. 다시 눌러 주세요 (코인은 그대로예요)';
      msg.classList.add('warn');
    }
    renderItems();
  }

  // ---------- 코인 충전 (라면 선택 화면) ----------
  function renderCharge(msg, warn) {
    const btn = $('#ad-btn'), m = $('#ad-msg');
    const left = ON.adsLeft();
    if (!NG.Ads.available) {
      btn.disabled = true; btn.textContent = '광고 보고 50코인 받기';
      m.textContent = msg || '광고 보상은 준비 중이에요. 조금만 기다려 주세요!';
    } else if (left <= 0) {
      btn.disabled = true; btn.textContent = '오늘은 모두 받았어요';
      m.textContent = msg || '광고 보상은 내일 다시 받을 수 있어요';
    } else {
      btn.disabled = !!adBusy; btn.textContent = adBusy ? '광고를 불러오는 중…' : '광고 보고 50코인 받기';
      m.textContent = msg || `오늘 ${left}번 더 받을 수 있어요`;
    }
    m.classList.toggle('warn', !!warn);
  }
  let adBusy = false;
  function openCharge() {
    if (current !== 'select') return;
    NG.Ads.preload();
    renderCharge();
    openModal('m-coins');
    loadCoins().then(() => renderCharge());
  }
  async function watchAd() {
    if (adBusy || !NG.Ads.available || ON.adsLeft() <= 0) return;
    adBusy = true; renderCharge();
    const res = await NG.Ads.showRewarded();
    if (res === 'rewarded') {
      const r = await ON.claimAdReward();
      adBusy = false;
      if (r.ok) { NG.Sound.coin(); renderCharge('+50코인을 받았어요!'); }
      else renderCharge(r.reason === 'cap' ? '오늘 받을 수 있는 횟수를 다 썼어요' : '코인 지급에 실패했어요. 잠시 후 다시 시도해 주세요', true);
    } else {
      adBusy = false;
      renderCharge(res === 'dismissed' ? '광고를 끝까지 봐야 코인을 받을 수 있어요' : '지금은 볼 수 있는 광고가 없어요', true);
    }
  }

  // ---------- 결과 ----------
  let resultSeq = 0;
  function showResult(r) {
    resultSeq++;
    $('#res-coin').classList.remove('show');
    $('#res-title').textContent = r.reason === 'snap' ? '면발이 끊어졌어요!' : '시간 종료!';
    $('#res-cm').textContent = r.cm.toFixed(1);
    $('#res-name').textContent = r.ramen.name;
    $('#res-best').textContent = fmt(r.best);
    const rec = $('#res-record');
    rec.classList.remove('show', 'none');
    void rec.offsetWidth;
    rec.classList.add(r.isRecord ? 'show' : 'none');
    show('result');
    if (r.isRecord) setTimeout(() => NG.Sound.record(), 300);
  }

  // ---------- 버튼 ----------
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    NG.Sound.unlock(); NG.Sound.tap();
    const act = b.dataset.act;
    if (act === 'skip') finishOnboard();
    else if (act === 'next') { if (obPage < OB.length - 1) setObPage(obPage + 1); else finishOnboard(); }
    else if (act === 'back') openOnboard();
    else if (act === 'start') startGame();
    else if (act === 'retry') { if (current === 'result') startGame(); }
    else if (act === 'pick') { if (current === 'result') openSelect(); }
    else if (act === 'rank') openRank(selected.id);
    else if (act === 'rank-back') openSelect();
    else if (act === 'rank-retry') loadRank(rankRamen, true);
    else if (act === 'nick-edit') openNick('edit');
    else if (act === 'nick-back') { if (nickMode === 'edit') openRank(rankRamen); }
    else if (act === 'nick-go') submitNick();
    else if (act === 'coins') openCharge();
    else if (act === 'coins-close') closeModal('m-coins');
    else if (act === 'ad') watchAd();
    else if (act === 'revive') doRevive();
    else if (act === 'revive-no') { closeModal('m-revive'); game.giveUp(); }
  });

  // ---------- 루프 ----------
  let last = performance.now(), running = true;
  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (current === 'onboard') demo(dt);
    if (current === 'nick') nickDemo(dt);
    if (current === 'play') game.update(dt);
    if (current !== 'select' && current !== 'rank') stage.update(dt);
    requestAnimationFrame(frame);
  }

  // 백그라운드 전환 처리: 시간을 멈추고 돌아오면 이어서 진행
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      running = false;
      game.pauseForBackground();
      NG.Sound.suspend();
    } else if (!running) {
      running = true;
      NG.Sound.resume();
      last = performance.now();
      requestAnimationFrame(frame);
    }
  });
  window.addEventListener('pagehide', () => game.pauseForBackground());

  const onResize = () => { stage.resize(); if (current === 'nick') placeNickArt(); placePlay(); };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 200));
  // 더블탭/핀치 확대 방지
  document.addEventListener('gesturestart', e => e.preventDefault());
  document.addEventListener('dblclick', e => e.preventDefault());

  // 시작: 최초 실행 시에만 온보딩, 닉네임이 없으면 닉네임 설정부터
  if (!NG.Store.onboarded()) openOnboard();
  else if (!ON.profile()) openNick('setup');
  else { openSelect(); ON.syncMine().catch(() => {}); }
  requestAnimationFrame(t => { last = t; frame(t); });

  // PWA 서비스 워커 (호스팅 환경에서만)
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !window.NG_NO_SW) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
