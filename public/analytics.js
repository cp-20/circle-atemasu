// GA4 には、入口と遊びの進み方だけを渡す。質問、答え、サークル名、打ちこまれた字、共有の符号は渡さない。
// 項目を足すときは scripts/ga-setup.mjs にも書き、走らせ直す。
const ID = 'G-E6XTT5KZX2';
const HOST = 'circle.cp20.dev';
const methods = ['x', 'native', 'copy', 'qr'];
let common;
let startTime;
let playType;
const pending = [];

function gtag(...args) {
  if (common?.debug_mode) window.dataLayer.push(args);
  if (window.forwardGA) window.forwardGA(...args);
  else if (pending.length < 100) pending.push(args);
}

// アドオンが置く設定は、別スレッドの Google タグからは直接読めない。
function optedOut() {
  return navigator.globalPrivacyControl || navigator.doNotTrack === '1'
    || window._gaUserPrefs?.ioo?.() || document.documentElement.hasAttribute('data-google-analytics-opt-out')
    || document.getElementById('__gaOptOutExtension') || window['ga-disable-' + ID] === true;
}

function event(name, values) {
  if (!common) return;
  if (optedOut()) return disable();
  gtag('event', name, { ...common, ...values });
}

function referrer() {
  try {
    const url = new URL(document.referrer);
    if (/^https?:$/.test(url.protocol)) return url.origin + '/';
  } catch {
    // 直接開いた場合など、参照元がない。
  }
  return '';
}

// 本体、描画、書体の読み込みを優先する。タグは別スレッドだけで動かす。
function loadTag() {
  if (!common) return;
  if (optedOut()) return disable();
  window.partytown = { forward: ['forwardGA'] };
  const bootstrap = document.createElement('script');
  bootstrap.type = 'text/partytown';
  bootstrap.setAttribute('data-ptworkeronly', '');
  bootstrap.src = '/~partytown/analytics.js';
  const script = document.createElement('script');
  script.async = true;
  script.fetchPriority = 'low';
  script.src = '/~partytown/partytown.js';
  script.onload = () => {
    if (optedOut()) return disable();
    if (common && window.forwardGA) for (const args of pending) window.forwardGA(...args);
    pending.length = 0;
  };
  document.head.append(bootstrap, script);
}

function disable() {
  common = null;
  pending.length = 0;
  window.forwardGA?.('disable', ID);
}

export function initAnalytics(entry) {
  if (location.hostname !== HOST || document.documentElement.dataset.api === 'off') return;
  if (!entry || !navigator.serviceWorker || navigator.connection?.saveData || optedOut()) return;
  let debug;
  try {
    debug = localStorage.getItem('ga-debug') === 'on';
  } catch {
    return;
  }
  if (navigator.webdriver && !debug) return;

  const via = new URLSearchParams(location.search).get('via');
  const method = methods.includes(via) && entry !== 'home' ? via : null;
  common = { entry_point: entry, share_via: method ?? 'untagged' };
  if (debug) {
    common.debug_mode = true;
    window.dataLayer = [];
  }
  const page = {
    page_location: location.origin + '/',
    page_title: '大学のサークル、偏見で当てます',
    page_referrer: referrer(),
  };
  // Google タグの自動設定より前に、共有リンクを含まないURLと自動計測の停止を指定する。
  gtag('set', {
    ...page, send_page_view: false, cookie_domain: HOST, cookie_prefix: 'circle', cookie_expires: 60 * 86400,
    allow_google_signals: false, allow_ad_personalization_signals: false,
    ...(method && { campaign_source: method, campaign_medium: method === 'qr' ? 'qr' : 'social', campaign_name: entry }),
  });
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  gtag('js', Date.now());
  gtag('config', ID);
  event('page_view', page);

  // 連打やスクロール中は、ワーカーを立ち上げる処理も次のひと息まで待つ。
  let last = -Infinity;
  const active = () => { last = performance.now(); };
  const controls = ['pointerdown', 'keydown', 'scroll'];
  for (const type of controls) window.addEventListener(type, active, { passive: true, capture: true });
  const ready = () => {
    if (common && (performance.now() - last < 800 || document.documentElement.dataset.busy === '1')) {
      setTimeout(scheduleIdle, 400);
      return;
    }
    for (const type of controls) window.removeEventListener(type, active, true);
    loadTag();
  };
  const scheduleIdle = () => {
    if ('requestIdleCallback' in window) requestIdleCallback(ready, { timeout: 3000 });
    else ready();
  };
  const schedule = () => setTimeout(() => {
    if (!common) return;
    scheduleIdle();
  }, 1200);
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
}

export function trackStart(replay) {
  if (!common) return;
  startTime = performance.now();
  playType = replay ? 'replay' : 'first';
  event('game_start', { play_type: playType });
  if (!replay && common && common.entry_point === 'shared') event('shared_play');
}

export function trackGuess(retry) {
  event('guess_shown', { play_type: playType, guess_stage: retry ? 'retry' : 'first' });
}

const OUTCOMES = ['miss', 'hit', 'retry_hit'];

export function trackVerdict(hit, count) {
  if (!common) return;
  if (hit === null) return event('retry_start', { play_type: playType });
  event('game_complete', {
    play_type: playType,
    game_outcome: OUTCOMES[hit],
    question_count: count,
    play_seconds: Math.round((performance.now() - startTime) / 1000),
  });
}

/** 勝負がついたあとに、1つ前へ戻った。game_complete の数から引く。 */
export function trackUndo(hit) {
  event('game_undo', { play_type: playType, game_outcome: OUTCOMES[hit] });
}

const SHARES = { x: 'compose', native: 'handoff', copy: 'copy', image: 'save' };

export function trackShare(method) {
  event('share', { method, content_type: 'result', share_action: SHARES[method] });
}
