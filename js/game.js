/*
 * 게임 로직 — 드래그 입력, 길이 계산, 긴장도, 제한 시간, 종료 판정
 */
(function () {
  const NG = window.NG;
  const C = NG.CONFIG;

  class Game {
    constructor(stage, surface, hooks) {
      this.stage = stage;
      this.surface = surface;   // 터치를 받는 요소
      this.hooks = hooks;       // { onScore(cm), onTime(remainSec), onEnd(result), canRevive(), onDown(info), onShield(sec), onItems() }
      this.state = 'idle';
      this.gen = 0;
      this._bind();
    }

    _bind() {
      const el = this.surface;
      const opt = { passive: false };
      el.addEventListener('pointerdown', e => this._down(e), opt);
      el.addEventListener('pointermove', e => this._move(e), opt);
      el.addEventListener('pointerup', e => this._up(e), opt);
      el.addEventListener('pointercancel', e => this._up(e), opt);
      el.addEventListener('lostpointercapture', e => this._up(e), opt);
      // iOS에서 스크롤/확대 방지
      el.addEventListener('touchstart', e => e.preventDefault(), opt);
      el.addEventListener('touchmove', e => e.preventDefault(), opt);
    }

    start(ramen) {
      this.gen++;
      this.ramen = ramen;
      this.diff = C.difficulty[ramen.id];
      this.state = 'ready';     // 첫 당김 전: 타이머 대기
      this.length = 0;
      this.tension = 0;
      this.elapsed = 0;
      this.speed = 0;
      this.prevSpeed = 0;
      this.accel = 0;
      this.upAccum = 0;
      this.pointerId = null;
      this.lastY = 0;
      this.slurpAcc = 0;
      this.hapticT = 0;
      this.wobblePhase = Math.random() * Math.PI * 2;
      // 아이템 (한 판마다 초기화)
      this.limit = C.timeLimit;  // 이번 구간의 제한 시간(초): 기본 30, 시간 추가 +10, 부활 후 새 5초
      this.phase = 'main';       // 'main' | 'revive'
      this.mainElapsed = 0;      // 부활 전까지 플레이한 시간
      this.used = { time: false, shield: false, revive: false };
      this.pending = { time: false, shield: false };  // 구매 확인 중
      this.shieldT = 0;
      this.reviveT = 0;
      this.stage.shield = 0;
      this.stage.setRamen(ramen);
      this.stage.setMode('play');
      this.hooks.onScore(0);
      this.hooks.onTime && this.hooks.onTime(this.limit);
      NG.Sound.setTremble(0);
      this._items();
    }

    _items() { this.hooks.onItems && this.hooks.onItems(); }

    // ---------- 아이템 ----------
    // 지금 이 아이템을 살 수 있는 상태인지 (코인 제외)
    canUse(id) {
      if (this.used[id] || this.pending[id]) return false;
      if (id === 'revive') return this.state === 'down';
      if (this.state !== 'ready' && this.state !== 'playing') return false;
      if (id === 'time') return this.phase === 'main' && (this.state === 'ready' || this.elapsed < this.limit);
      return true;
    }
    // 구매 요청 중 표시: 시간 추가는 그 사이 시간이 다 돼도 끝내지 않고 기다리고,
    // 무적은 그 사이 면발이 끊어지지 않게 붙잡아 둠 → 결제됐는데 효과를 못 받는 일이 없음
    setPending(id, on) { if (id in this.pending) { this.pending[id] = on; this._items(); } }
    // 결제 성공 후 효과 적용. 적용했으면 true
    apply(id) {
      const E = C.economy.items;
      if (id === 'time') {
        this.pending.time = false;
        if (this.used.time || this.phase !== 'main' || (this.state !== 'ready' && this.state !== 'playing')) return false;
        this.used.time = true;
        this.limit += E.time.addSec;
      } else if (id === 'shield') {
        this.pending.shield = false;
        if (this.used.shield || (this.state !== 'ready' && this.state !== 'playing' && this.state !== 'reviving')) return false;
        this.used.shield = true;
        this.shieldT = E.shield.sec;
        this.hooks.onShield && this.hooks.onShield(this.shieldT, true);
      } else return false;
      this._items();
      return true;
    }
    // 부활: 기록(길이)은 그대로, 면발을 다시 잇고 새 5초
    revive() {
      if (this.state !== 'down' || this.used.revive) return false;
      this.used.revive = true;
      this.mainElapsed += Math.min(this.elapsed, this.limit);
      this.phase = 'revive';
      this.elapsed = 0;
      this.limit = C.economy.items.revive.sec;
      this.tension = 0; this.speed = 0; this.prevSpeed = 0; this.accel = 0; this.upAccum = 0;
      this.pointerId = null;
      this.reviveT = 0;
      this.state = 'reviving';
      this.stage.reconnect();
      this.hooks.onTime && this.hooks.onTime(this.limit);
      this._items();
      return true;
    }
    // 부활하지 않고 결과 보기
    giveUp() {
      if (this.state !== 'down') return;
      this._finish('snap', 0);
    }
    usedItems() { return Object.keys(this.used).filter(k => this.used[k]); }

    _h() { return this.surface.clientHeight || window.innerHeight || 1; }

    _down(e) {
      e.preventDefault();
      NG.Sound.unlock();
      if (this.state !== 'ready' && this.state !== 'playing') return;
      if (this.pointerId !== null) return;     // 첫 번째 손가락만 사용
      this.pointerId = e.pointerId;
      this.lastY = e.clientY;
      try { this.surface.setPointerCapture(e.pointerId); } catch (_) {}
    }

    _move(e) {
      if (e.pointerId !== this.pointerId) return;
      e.preventDefault();
      if (this.state !== 'ready' && this.state !== 'playing') return;
      const evs = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
      for (const ev of evs) {
        const dy = this.lastY - ev.clientY; // 위쪽이 양수
        this.lastY = ev.clientY;
        if (dy > 0) {
          this.upAccum += dy;
          if (this.state === 'ready') { this.state = 'playing'; this.elapsed = 0; }
          const cm = dy / this._h() * C.cmPerScreen;
          this.length += cm;
          this.slurpAcc += cm;
        }
      }
      this.hooks.onScore(this.length);
    }

    _up(e) {
      if (e.pointerId !== this.pointerId) return;
      this.pointerId = null;
    }

    // 백그라운드 전환: 손가락 상태를 초기화(시간은 update가 멈춰 있으므로 그대로 유지)
    pauseForBackground() {
      this.pointerId = null;
      this.upAccum = 0;
      this.speed = 0;
      NG.Sound.setTremble(0);
      NG.Haptics.stop();
    }

    update(dt) {
      if (this.state === 'reviving') {
        // 면발이 다시 이어지는 연출 → 끝나면 바로 새 5초 시작
        const D = C.economy.reviveReconnectMs / 1000;
        this.reviveT += dt;
        const k = Math.min(1, this.reviveT / D), e = 1 - Math.pow(1 - k, 3);
        this.stage.height = this.length * C.worldPerCm * e;
        this.stage.tension = 0;
        this._shieldTick(dt);
        if (k >= 1) this.state = 'playing';
        return;
      }
      if (this.state !== 'ready' && this.state !== 'playing') return;
      const d = this.diff;
      const H = this._h();
      // 측정 속도 (화면 높이/초)
      const vInst = this.upAccum / H / Math.max(dt, 1e-4);
      this.upAccum = 0;
      const k = 1 - Math.exp(-dt / C.speedSmoothing);
      this.speed += (vInst - this.speed) * k;
      const a = (this.speed - this.prevSpeed) / Math.max(dt, 1e-4);
      this.prevSpeed = this.speed;
      this.accel += (a - this.accel) * (1 - Math.exp(-dt / 0.08));

      if (this.state === 'playing') {
        this.elapsed += dt;
        // 긴장도 계산 (고정 간격 적분으로 프레임레이트 무관)
        const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
          const safe = d.safeSpeed * (1 + d.safeWobble * Math.sin(this.elapsed * Math.PI * 2 * d.wobbleHz + this.wobblePhase));
          const v = this.speed;
          let dT;
          if (v > safe) {
            const ex = (v - safe) / safe;
            dT = Math.min(d.maxRise, d.riseRate * (0.35 + ex * 1.2));
          } else {
            const dragging = this.pointerId !== null && v > 0.03;
            dT = -d.recoverRate * (0.35 + 0.65 * (1 - v / safe)) * (dragging ? 1 : C.idleRecoverBonus);
          }
          if (d.accelSense > 0 && v > safe * 0.45) dT += d.accelSense * Math.max(0, Math.abs(this.accel) - 2.0);
          this.tension = Math.max(0, Math.min(C.stages.snap, this.tension + dT * h));
        }
      }
      // 무적: 끊어짐 판정을 끄고 긴장도를 '주의' 단계까지만 허용
      if (this.shieldT > 0 || this.pending.shield) this.tension = Math.min(this.tension, C.economy.shieldTensionCap);
      this._shieldTick(dt);
      this.stage.tension = this.tension;
      this.stage.height = this.length * C.worldPerCm;

      if (this.hooks.onTime) this.hooks.onTime(Math.max(0, this.limit - this.elapsed));
      this._feedback(dt);

      if (this.tension >= C.stages.snap) return this._end('snap');
      // 시간 추가 결제를 확인하는 중이면 잠깐 기다림
      if (this.state === 'playing' && this.elapsed >= this.limit && !this.pending.time) return this._end('timeup');
    }

    _shieldTick(dt) {
      if (this.shieldT <= 0) { this.stage.shield = 0; return; }
      this.shieldT = Math.max(0, this.shieldT - dt);
      this.stage.shield = Math.min(1, this.shieldT / 0.4, (C.economy.items.shield.sec - this.shieldT) / 0.25 + 0.2);
      if (this.shieldT === 0) {
        // 무적 종료: 쌓인 긴장도를 안전한 수준으로 낮춰 바로 끊기지 않게
        this.tension = Math.min(this.tension, C.economy.shieldEndTension);
        this.stage.shield = 0;
      }
      this.hooks.onShield && this.hooks.onShield(this.shieldT, false);
    }

    _feedback(dt) {
      const T = this.tension, S = C.stages, hp = C.haptics;
      // 후루룩: 약 1.6cm 당길 때마다
      if (this.slurpAcc > 1.6) {
        this.slurpAcc = 0;
        NG.Sound.slurp(Math.min(1, this.speed / 1.2));
      }
      // 떨림음
      NG.Sound.setTremble(T >= S.danger ? 0.35 + 0.65 * (T - S.danger) / (S.snap - S.danger) : (T >= S.caution ? 0.12 * (T - S.caution) / (S.danger - S.caution) : 0));
      // 진동
      this.hapticT -= dt * 1000;
      if (this.hapticT <= 0) {
        if (T >= S.danger) {
          const f = (T - S.danger) / (S.snap - S.danger);
          NG.Haptics.pulse(Math.round(hp.dangerPulseMs[0] + (hp.dangerPulseMs[1] - hp.dangerPulseMs[0]) * f));
          this.hapticT = hp.dangerInterval[0] + (hp.dangerInterval[1] - hp.dangerInterval[0]) * f;
        } else if (T >= S.caution) {
          NG.Haptics.pulse(hp.cautionPulseMs);
          this.hapticT = hp.cautionInterval;
        } else {
          this.hapticT = 0;
        }
      }
    }

    _end(reason) {
      this.state = 'ending';
      this.pointerId = null;
      NG.Sound.setTremble(0);
      if (reason === 'snap') {
        this.stage.snap();
        NG.Sound.snap();
        NG.Haptics.stop();
        NG.Haptics.pulse(C.haptics.snapPattern);
      } else {
        this.stage.tension = 0;
        NG.Sound.timeup();
      }
      // 면발이 끊어졌고 부활을 아직 안 썼다면: 끊어지는 연출 뒤 일시 정지하고 부활 여부를 물음
      if (reason === 'snap' && !this.used.revive && this.hooks.canRevive && this.hooks.canRevive()) {
        const gen = this.gen;
        this.state = 'down';
        this.shieldT = 0; this.stage.shield = 0;
        this._items();
        setTimeout(() => {
          if (gen !== this.gen || this.state !== 'down') return;
          this.hooks.onDown && this.hooks.onDown({ cm: Math.floor(this.length * 10) / 10 });
        }, C.snapToResultDelay);
        return;
      }
      this._finish(reason, reason === 'snap' ? C.snapToResultDelay : C.timeUpToResultDelay);
    }

    _finish(reason, delay) {
      this.state = 'ending';
      this.shieldT = 0; this.stage.shield = 0;
      this._items();
      const gen = this.gen;
      const cm = Math.floor(this.length * 10) / 10;
      const isRecord = NG.Store.submit(this.ramen.id, cm);
      const best = NG.Store.best(this.ramen.id);
      const durationMs = Math.round((this.mainElapsed + Math.min(this.elapsed, this.limit)) * 1000);
      const items = this.usedItems();
      setTimeout(() => {
        if (gen !== this.gen) return;        // 그 사이 재시작된 경우 무시
        this.state = 'ended';
        this.hooks.onEnd({ reason, cm, best, isRecord, ramen: this.ramen, durationMs, items });
      }, delay);
    }

    cancel() { this.gen++; this.state = 'idle'; this.pointerId = null; this.shieldT = 0; this.stage.shield = 0; NG.Sound.setTremble(0); }
  }
  NG.Game = Game;
})();
