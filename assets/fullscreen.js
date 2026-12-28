/* Phone behaviour shared by every KCTW game. The same file sits in each game's repo: change it in one, copy it to all.
   1. Sideways on a phone, Safari keeps its address bar and tabs over the top of the game. They only go away when the page is scrolled, so the page is
      made taller than the screen, the game is pinned in place, and one swipe up on this screen puts them away. Android can go truly full screen on a tap.
   2. A finger held down plays the game. It never opens a menu, a magnifier or a text selection. Text boxes keep working, and so does anything styled user-select:text.
   Turned sideways in the middle of a game, the game holds still until the bars are away (a page that is still loading keeps loading).
   This file has to come before the game's own scripts. window.__bars.showing says whether the swipe screen is up; 'bars' fires on window when that changes.
   Try it on a computer: add ?bars=iphone or ?bars=android and make the window short and wide. */
(function () {
  if (window.__bars) return;
  var d = document, H = d.documentElement, ua = navigator.userAgent, q = /[?&]bars=(\w+)/.exec(location.search), force = q && q[1], S = window.__bars = { showing: false };
  var phone = force === 'iphone' || (!force && /iPhone|iPod/.test(ua)), android = force === 'android' || (!force && /Android/.test(ua) && /Mobile/.test(ua));
  var app = navigator.standalone === true || ['standalone', 'fullscreen'].some(function (m) { return matchMedia('(display-mode: ' + m + ')').matches; }), inside = /Instagram|FBAN|FBAV|musical_ly|BytedanceWebview|TikTok/.test(ua), framed = false;
  try { framed = window.top !== window; } catch (e) { framed = true; }

  // holding the game: its next frame waits here, the way it would in a hidden tab
  var raf = window.requestAnimationFrame, caf = window.cancelAnimationFrame, held = [], hid = -1, played = false;
  window.requestAnimationFrame = function (f) { if (!(S.showing && played)) return raf.call(window, f); held.push([hid, f]); return hid--; };
  window.cancelAnimationFrame = function (id) { if (id < 0) held = held.filter(function (h) { return h[0] !== id; }); else caf.call(window, id); };
  addEventListener('pointerdown', function (e) { if (!S.showing) played = true; }, { capture: true, passive: true });

  var typing = function (t) { t = t && t.nodeType === 3 ? t.parentElement : t; if (!t || !t.closest) return false; if (t.closest('input,textarea,select,[contenteditable=true]')) return true; var c = getComputedStyle(t); return (c.webkitUserSelect || c.userSelect) === 'text'; };
  var css = d.createElement('style'); css.textContent =
    'html{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}input,textarea,[contenteditable=true]{-webkit-user-select:text;user-select:text}img,a{-webkit-user-drag:none}' +
    'html.bars-tall{height:calc(100vh + 400px)!important;height:calc(100lvh + 400px)!important;min-height:0!important;overflow:visible!important;overflow-y:auto!important;position:static!important}' +
    'html.bars-tall body{position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:0!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important}' +
    'html.bars-up,html.bars-up body{touch-action:pan-y!important}' +
    '#bars{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:16px max(24px,env(safe-area-inset-right)) 16px max(24px,env(safe-area-inset-left));text-align:center;touch-action:pan-y;background:var(--bars-bg,#120d09);color:var(--bars-ink,#fff4e0);font:500 15px/1.35 var(--bars-font,system-ui,sans-serif)}#bars[hidden]{display:none}' +
    '#bars svg{width:62px;height:74px;fill:none;stroke:var(--bars-hot,#ffb52e);stroke-width:6;stroke-linecap:round;stroke-linejoin:round;animation:bars-up 1.8s ease-in-out infinite}' +
    '#bars b{font:700 26px/1.15 var(--bars-head,var(--bars-font,system-ui,sans-serif));letter-spacing:0}#bars p{margin:0;max-width:34em;opacity:.86}' +
    '#bars button{all:unset;box-sizing:border-box;min-height:44px;margin-top:8px;padding:11px 22px;border:2px solid currentColor;border-radius:9px 12px 8px 13px;font:600 15px/1.2 var(--bars-font,system-ui,sans-serif);cursor:pointer;touch-action:manipulation}#bars button:focus-visible{outline:3px solid var(--bars-hot,#ffb52e);outline-offset:3px}' +
    '@keyframes bars-up{0%,100%{transform:translateY(9px)}50%{transform:translateY(-7px)}}@media (prefers-reduced-motion:reduce){#bars svg{animation:none}}';
  (d.head || H).appendChild(css);
  ['contextmenu', 'selectstart', 'dragstart'].forEach(function (n) { d.addEventListener(n, function (e) { if (!typing(e.target)) e.preventDefault(); }); });
  ['gesturestart', 'gesturechange'].forEach(function (n) { d.addEventListener(n, function (e) { e.preventDefault(); }, { passive: false }); });
  // on a drawing surface nothing but the game listens, so the browser's own idea of a long press is switched off at the first touch
  d.addEventListener('touchstart', function (e) { if (e.target && e.target.tagName === 'CANVAS' && e.cancelable) e.preventDefault(); }, { passive: false });

  if (!(phone || android) || app || inside || framed) return;
  var done = false, stuck = false, swiped = false, box = null, wide = function () { return innerWidth > innerHeight; }, wait = 0, quit = 0;
  // how much of the screen's short side the browser is keeping; typing opens the keyboard, which is not a bar
  var kept = function () { return Math.min(screen.width, screen.height) - innerHeight; }, busy = function () { var a = d.activeElement; return !!a && (/^(TEXTAREA|SELECT)$/.test(a.tagName) || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|range|submit|color|file)$/.test(a.type)) || a.isContentEditable); };
  // the games listen on the whole page and would swallow the swipe, so touches on this screen stop here
  ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mouseup'].forEach(function (n) { addEventListener(n, function (e) { if (box && box.contains(e.target)) { if (n === 'touchmove') swiped = true; e.stopImmediatePropagation(); } }, { capture: true, passive: true }); });
  function make() {
    box = d.createElement('div'); box.id = 'bars'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Full screen');
    box.innerHTML = '<svg viewBox="0 0 62 74" aria-hidden="true"><path d="M31.5 69C30 52 32.6 31 30.6 8"/><path d="M9.5 30C17 23.600 24.400 15.500 30.800 6.500 37 14.500 44 22.500 53 28"/></svg>' + (phone ? '<b>Swipe up for full screen</b><p>For no browser bars at all: Share, then Add to Home Screen.</p>' : '<b>Tap for full screen</b>') + '<button type="button">Play like this</button>';
    H.appendChild(box); box.lastChild.onclick = function (e) { e.stopPropagation(); done = true; look(); };
    if (android) box.addEventListener('click', function () { done = true; var f = H.requestFullscreen || H.webkitRequestFullscreen, r = f && f.call(H, { navigationUI: 'hide' }); if (r && r.catch) r.catch(function () {}); look(); });
  }
  function look() {
    if (busy()) return;
    var w = wide(); if (w && kept() <= 24) stuck = false;   // they do go away on this phone, only slowly
    var up = w && !done && !stuck && !d.fullscreenElement && kept() > 24; if (!box) { if (!d.body) return; make(); }
    if (phone) { if (w && !done && !stuck) { if (!H.classList.contains('bars-tall')) { H.classList.add('bars-tall'); scrollTo(0, 0); swiped = false; } } else if (!w && H.classList.contains('bars-tall')) { scrollTo(0, 0); H.classList.remove('bars-tall'); } }
    H.classList.toggle('bars-up', up); box.hidden = !up;
    if (phone && w && !up && H.classList.contains('bars-tall') && scrollY < 2) scrollTo(0, 60);   // back at the very top Safari would bring the bars back
    if (S.showing !== up) { S.showing = up; try { window.dispatchEvent(new CustomEvent('bars', { detail: up })); } catch (e) {} if (!up) held.splice(0).forEach(function (h) { raf.call(window, h[1]); }); }
  }
  var soon = function () { clearTimeout(wait); wait = setTimeout(look, 60); };
  addEventListener('resize', soon); addEventListener('orientationchange', function () { setTimeout(look, 350); }); if (window.visualViewport) visualViewport.addEventListener('resize', soon); d.addEventListener('fullscreenchange', soon);
  // swiped and the bars are still there: this browser keeps them, so get out of the way
  if (phone) addEventListener('scroll', function () { if (S.showing && swiped && scrollY > 90) { clearTimeout(quit); quit = setTimeout(function () { if (S.showing && kept() > 24) stuck = true; look(); }, 1600); } }, { passive: true });
  if (d.body) look(); else d.addEventListener('DOMContentLoaded', look);
})();
