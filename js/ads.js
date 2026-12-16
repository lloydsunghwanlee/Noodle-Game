/*
 * 보상형 광고 — 광고 서비스와 게임 사이의 연결 부분
 * ------------------------------------------------------------
 * 게임 코드는 NG.Ads.showRewarded() 만 부릅니다. 결과:
 *   'rewarded'    광고를 끝까지 봄 → 이때만 코인 지급
 *   'dismissed'   중간에 닫음 → 지급 없음
 *   'unavailable' 지금 보여줄 광고가 없음 / 연결 안 됨
 * 다른 광고 서비스(예: 앱으로 감싼 뒤 AdMob)를 쓰려면 providers 에 같은 모양의 함수를 추가하세요.
 * 게임 플레이 중에는 절대 호출하지 않습니다(사용자가 충전 팝업에서 직접 누를 때만).
 */
(function () {
  const NG = window.NG;
  const cfg = NG.ADS || {};

  const providers = {
    // Google H5 Games Ads (AdSense Ad Placement API)
    // https://developers.google.com/ad-placement/apis
    h5: {
      _loaded: null,
      ready() { return !!(cfg.h5 && cfg.h5.client); },
      load() {
        if (this._loaded) return this._loaded;
        this._loaded = new Promise((resolve) => {
          window.adsbygoogle = window.adsbygoogle || [];
          window.adBreak = window.adConfig = function (o) { window.adsbygoogle.push(o); };
          const s = document.createElement('script');
          s.async = true;
          s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(cfg.h5.client);
          s.crossOrigin = 'anonymous';
          if (cfg.h5.testMode) s.setAttribute('data-adbreak-test', 'on');
          s.onload = () => resolve(true);
          s.onerror = () => resolve(false);
          document.head.appendChild(s);
          window.adConfig({ preloadAdBreaks: 'on', sound: 'on' });
        });
        return this._loaded;
      },
      async show() {
        if (!(await this.load())) return 'unavailable';
        return new Promise((resolve) => {
          let result = null, done = false;
          const finish = r => { if (!done) { done = true; resolve(r); } };
          window.adBreak({
            type: 'reward',
            name: 'coin_reward',
            beforeAd() { NG.Sound && NG.Sound.suspend && NG.Sound.suspend(); },
            afterAd() { NG.Sound && NG.Sound.resume && NG.Sound.resume(); },
            beforeReward(showAdFn) { showAdFn(); },     // 사용자가 이미 버튼을 눌렀으므로 바로 재생
            adViewed() { result = 'rewarded'; },        // 끝까지 시청
            adDismissed() { result = 'dismissed'; },    // 중간에 닫음
            adBreakDone(info) {
              finish(result || (info && info.breakStatus === 'viewed' ? 'rewarded' : (info && info.breakStatus === 'dismissed' ? 'dismissed' : 'unavailable')));
            },
          });
          setTimeout(() => finish(result || 'unavailable'), 120000);
        });
      },
    },
  };

  const p = providers[cfg.provider];
  NG.Ads = {
    get available() { return !!(p && p.ready()); },
    preload() { if (p && p.ready() && p.load) p.load(); },
    async showRewarded() {
      if (!p || !p.ready()) return 'unavailable';
      try { return await p.show(); } catch (e) { return 'unavailable'; }
    },
  };
})();
