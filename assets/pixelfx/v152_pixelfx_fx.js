/*! v152.2 PixelFX overlay adapter — window.V152PixelFX  (도트 시너지 RPG · pixelfx P0 18종)
 *  - Low-res offscreen frame (PX=2) -> composite -> single putImageData on two overlay canvases (#v152-pxfx-back / #v152-pxfx-front).
 *  - NO own requestAnimationFrame / setInterval: the game's existing v115VfxLoop (v115VfxFrame) drives tick()/render().
 *  - Does not touch v130 (#v115-vfx-canvas), v138 (.v138-*), v142 (.unit classes), v144 (.sprite-wrap @keyframes).
 *  - Emergency switch: window.V152_ENABLED = false  (or ?pxfx=0) -> no-op + clear.
 *  - API: version, init, register, play, schedule, update, render, tick, frame, hitstop(ms), pause(bool),
 *         stopAll, clear, setEnabled, isEnabled, isIdle, setResolver, getState, stats, wire (game hooks).
 */
(function (root) {
  'use strict';
  var VERSION = '152.2.0';
  var PX_DEF = 2;
  var CLAMP_MS = 50;
  var FADE_SAFE_MS = 420;

  var st = null;
  var resolver = null;

  function nowMs() {
    try { return (root.performance && root.performance.now) ? root.performance.now() : Date.now(); } catch (e) { return Date.now(); }
  }
  function clampNum(v, a, b) { v = Number(v); if (!isFinite(v)) return a; return v < a ? a : (v > b ? b : v); }
  function clampInt(v, a, b, d) { v = parseInt(v, 10); if (!isFinite(v)) return d; return v < a ? a : (v > b ? b : v); }
  function byId(id) { try { return (typeof document !== 'undefined') ? document.getElementById(id) : null; } catch (e) { return null; } }
  function isReducedOS() { try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } }
  function isCoarseOrSmall() {
    try {
      if (root.matchMedia && root.matchMedia('(pointer: coarse)').matches) return true;
      var w = root.innerWidth || 390;
      return w <= 600;
    } catch (e) { return true; }
  }
  function err(e) {
    try {
      if (st) { st.stats.errors++; st.stats.lastError = String(e && e.message ? e.message : e); }
    } catch (e0) {}
  }
  function effMap() { return root.V152PixelfxEffects || null; }

  // ───────────────────────────── init / resize ─────────────────────────────
  function refreshReduced() {
    if (!st) return;
    var os = isReducedOS();
    st.reducedLite = (st.reducedMode === 'lite') || (st.reducedMode === 'auto' && os);
    if (st.reducedMode === 'off') st.reducedLite = true;
  }
  function bindReduced() {
    try {
      if (root.matchMedia && !root.__v152pxReducedBound) {
        root.__v152pxReducedBound = true;
        var mq = root.matchMedia('(prefers-reduced-motion: reduce)');
        if (mq && mq.addEventListener) mq.addEventListener('change', function () { refreshReduced(); });
        else if (mq && mq.addListener) mq.addListener(function () { refreshReduced(); });
      }
    } catch (e) {}
  }

  function init(o) {
    o = o || {};
    var core = root.V152PixelfxCore || null;
    var enabled = (o.enabled !== false) && (root.V152_ENABLED !== false);
    try { if (typeof location !== 'undefined' && /[?&]pxfx=0(?:&|$)/.test(location.search || '')) enabled = false; } catch (eQ) {}
    var mobile = (o.mobile != null) ? !!o.mobile : isCoarseOrSmall();
    var stageEl = o.stageEl || byId('stage');
    st = {
      version: VERSION, enabled: enabled, ready: false, core: core,
      PX: clampInt(o.pixelSize, 1, 4, PX_DEF),
      reducedMode: o.reducedMotion || 'auto', reducedLite: false,
      mobile: mobile,
      maxActive: o.maxActive || (mobile ? 6 : 8),
      maxBack: o.maxBack != null ? o.maxBack : 2,
      maxSim: o.maxSim != null ? o.maxSim : 2,
      maxLoop: o.maxLoop != null ? o.maxLoop : 3,
      rateMax: o.rateMax || 12,
      stageEl: stageEl,
      frontEl: o.front || byId('v152-pxfx-front'), backEl: o.back || byId('v152-pxfx-back'),
      fctx: null, bctx: null, fFront: null, fBack: null, imgFront: null, imgBack: null,
      cssW: 0, cssH: 0, W: 0, H: 0,
      active: [], queue: [], clock: 0, lastTs: 0, pauseLeftMs: 0, paused: false,
      frontUsed: false, backUsed: false, spawnTimes: [],
      stats: { plays: 0, dropped: 0, evicted: 0, errors: 0, lastError: '', frames: 0, lastRenderMs: 0, maxRenderMs: 0, sim: 0, cleared: 0, maxActiveSeen: 0, events: 0, skippedLite: 0, backSpawns: 0 }
    };
    refreshReduced();
    bindReduced();
    resolver = o.resolver || resolver;
    if (st.enabled && core) { try { resize(true); } catch (e) { err(e); } }
    return st;
  }

  function resize(force) {
    if (!st || !st.core) return false;
    var cw = 0, ch = 0;
    var el = st.stageEl;
    try { if (el && el.clientWidth) { cw = el.clientWidth; ch = el.clientHeight; } } catch (e0) {}
    if (!cw || !ch) { cw = st.cssW || 390; ch = st.cssH || 369; }
    cw = Math.round(cw); ch = Math.round(ch);
    var W = Math.max(1, Math.ceil(cw / st.PX)), H = Math.max(1, Math.ceil(ch / st.PX));
    if (!force && W === st.W && H === st.H) return st.ready;
    st.cssW = cw; st.cssH = ch; st.W = W; st.H = H;
    var core = st.core;
    var pairs = [['frontEl', 'fctx', 'fFront', 'imgFront'], ['backEl', 'bctx', 'fBack', 'imgBack']];
    for (var i = 0; i < pairs.length; i++) {
      var p = pairs[i]; var cv = st[p[0]]; if (!cv) continue;
      try {
        cv.width = W; cv.height = H;
        var ctx = cv.getContext('2d');
        if (!ctx) throw new Error('no 2d ctx ' + p[0]);
        ctx.imageSmoothingEnabled = false;
        st[p[1]] = ctx;
        st[p[2]] = core.createFrame(W, H);
        try { st[p[3]] = new ImageData(W, H); } catch (eI) { st[p[3]] = ctx.createImageData(W, H); }
      } catch (e) { err(e); return false; }
    }
    st.frontUsed = false; st.backUsed = false;
    st.ready = !!(st.fctx && core);
    return st.ready;
  }

  function register(map) {
    try {
      if (!map) return;
      root.V152PixelfxEffects = root.V152PixelfxEffects || {};
      for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) root.V152PixelfxEffects[k] = map[k];
    } catch (e) { err(e); }
  }
  function setResolver(fn) { resolver = (typeof fn === 'function') ? fn : null; }

  function resolvePalette(p) {
    if (!p) return undefined;
    if (typeof p === 'string') { var PAL = st && st.core && st.core.PAL; return (PAL && PAL[p]) ? PAL[p] : undefined; }
    return p;
  }

  // ───────────────────────────── play / schedule ─────────────────────────────
  function wake() {
    try { if (typeof root.v115EngineWake === 'function') root.v115EngineWake(); } catch (e0) {}
    if (st) st.lastTs = 0;
  }

  function countBack() {
    var n = 0; for (var i = 0; i < st.active.length; i++) { var r = st.active[i]; if (r.hasBack && r.layer !== 'front') n++; }
    return n;
  }
  function countSim() {
    var n = 0; for (var i = 0; i < st.active.length; i++) if (st.active[i].isSim) n++;
    return n;
  }
  function countLoop() {
    var n = 0; for (var i = 0; i < st.active.length; i++) if (st.active[i].loop) n++;
    return n;
  }
  function evictOne(prio) {
    if (!st.active.length) return false;
    var idx = -1, best = null;
    for (var i = 0; i < st.active.length; i++) {
      var r = st.active[i];
      if (best === null || r.priority < best.priority || (r.priority === best.priority && r.age > best.age)) { best = r; idx = i; }
    }
    if (!best || best.priority > prio) return false;
    try { best.fx.stop(); } catch (e) {}
    st.active.splice(idx, 1);
    st.stats.evicted++;
    return true;
  }
  function evictSim(prio) {
    var idx = -1, best = null;
    for (var i = 0; i < st.active.length; i++) {
      var r = st.active[i]; if (!r.isSim) continue;
      if (best === null || r.priority < best.priority || (r.priority === best.priority && r.age > best.age)) { best = r; idx = i; }
    }
    if (!best || best.priority > prio) return false;
    try { best.fx.stop(); } catch (e) {}
    st.active.splice(idx, 1);
    st.stats.evicted++;
    return true;
  }

  function play(id, o) {
    if (!st || !st.enabled || !st.core) return null;
    o = o || {};
    var map = effMap(); if (!map) return null;
    var mod = map[id]; if (!mod) return null;
    var meta = mod.meta || {};
    if (st.reducedLite) {
      // lite: loops off, only the shortest impact flash is allowed
      if (meta.loop || id !== 'impacts/hit-spark') { st.stats.skippedLite++; return null; }
    }
    var tnow = nowMs();
    var ts = st.spawnTimes;
    while (ts.length && tnow - ts[0] > 1000) ts.shift();
    if (ts.length >= st.rateMax) { st.stats.dropped++; return null; }
    var prio = o.priority || 1;
    if (st.active.length >= st.maxActive) { if (!evictOne(prio)) { st.stats.dropped++; return null; } }
    var isSim = (typeof mod.create === 'function');
    if (isSim && countSim() >= st.maxSim) { if (!evictSim(prio)) { st.stats.dropped++; return null; } }
    if (meta.loop && countLoop() >= st.maxLoop) { st.stats.dropped++; return null; }
    var metaAll = (st.core.META && st.core.META[id]) || {};
    var hasBack = !!metaAll.hasBack;
    var layer = o.layer || 'auto';
    if (layer === 'back' && !hasBack) layer = 'front';
    if (layer === 'back' && countBack() >= st.maxBack) layer = 'front';
    if (layer === 'auto' && hasBack && countBack() >= st.maxBack) layer = 'front';
    var px = Math.round((o.x || 0) / st.PX) + (o.nudgeX || 0);
    var py = Math.round((o.y || 0) / st.PX) + (o.nudgeY || 0);
    var fx;
    try {
      // NOTE: only set keys we actually have — resolveOptions() spreads caller opts over meta.options, so an
      // explicit `palette: undefined` would wipe the effect's default palette ramp.
      var fxOpts = { x: px, y: py, flip: !!o.flip, angle: o.angle || 0, actor: 1 };
      if (o.seed !== undefined && o.seed !== null) fxOpts.seed = o.seed;
      var pal = resolvePalette(o.palette);
      if (pal) fxOpts.palette = pal;
      if (o.light !== undefined && o.light !== null) fxOpts.light = o.light;
      fx = st.core.createFx(mod, fxOpts);
    } catch (e) { err(e); return null; }
    var stopAt = 0;
    if (o.stopAtMs) stopAt = o.stopAtMs;
    else if (o.lifeMs) stopAt = o.lifeMs;
    var rec = {
      id: id, fx: fx, mod: mod, meta: meta, layer: layer, hasBack: hasBack,
      age: 0, stopAtMs: stopAt, stopArmed: false,
      speed: (o.speed != null && isFinite(o.speed) && o.speed > 0) ? o.speed : 1,
      priority: prio, isSim: isSim, loop: !!meta.loop, tag: o.tag || ''
    };
    st.active.push(rec); ts.push(tnow);
    st.stats.plays++;
    if (layer !== 'front' && hasBack) st.stats.backSpawns++;
    if (st.active.length > st.stats.maxActiveSeen) st.stats.maxActiveSeen = st.active.length;
    wake();
    return rec;
  }

  function schedule(action) {
    if (!st || !st.enabled || !action || !action.events) return null;
    var evs = action.events, n = 0;
    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i]; if (!ev || !ev.id) continue;
      st.queue.push({ due: Math.max(0, Number(ev.atMs) || 0), ev: ev, key: action.key || '' });
      n++;
    }
    if (n) { st.stats.events += n; wake(); }
    return { key: action.key || '', events: n };
  }

  function fireEvent(q) {
    var ev = q.ev, o = null;
    try { o = resolver ? resolver(ev, q) : ev; } catch (e) { err(e); return null; }
    if (!o) { st.stats.dropped++; return null; }
    if (o.skip) return null;
    return play(ev.id, o);
  }

  // ───────────────────────────── update / render ─────────────────────────────
  function update(dtMs) {
    if (!st || !st.enabled || !st.core) return;
    if (st.paused) return;
    var dt = clampNum(dtMs, 0, CLAMP_MS);
    if (st.pauseLeftMs > 0) { st.pauseLeftMs -= dt; if (st.pauseLeftMs < 0) st.pauseLeftMs = 0; return; }
    st.clock += dt;
    // scheduled pose events
    for (var i = st.queue.length - 1; i >= 0; i--) {
      var q = st.queue[i]; q.due -= dt;
      if (q.due <= 0) { st.queue.splice(i, 1); fireEvent(q); }
    }
    // active instances
    for (var j = st.active.length - 1; j >= 0; j--) {
      var r = st.active[j]; r.age += dt;
      if (!r.stopArmed && r.stopAtMs && r.age >= r.stopAtMs) { r.stopArmed = true; try { r.fx.stop(); } catch (e1) {} }
      try { r.fx.update((dt / 1000) * r.speed); } catch (e2) { err(e2); try { r.fx.stop(); } catch (e3) {} r.age = 1e9; }
      if (r.fx.done()) st.active.splice(j, 1);
    }
  }

  function render() {
    if (!st || !st.enabled || !st.core) return;
    if (!st.ready) { if (!resize(false)) return; }
    else { try { resize(false); } catch (eR) {} }
    var fctx = st.fctx, bctx = st.bctx;
    if (!st.active.length) {
      if (st.frontUsed && fctx) { try { fctx.clearRect(0, 0, st.W, st.H); } catch (e0) {} st.frontUsed = false; }
      if (st.backUsed && bctx) { try { bctx.clearRect(0, 0, st.W, st.H); } catch (e1) {} st.backUsed = false; }
      st.stats.cleared++;
      return;
    }
    var core = st.core; var t0 = nowMs();
    var needFront = false, needBack = false;
    var act = st.active;
    for (var i = 0; i < act.length; i++) {
      var r = act[i];
      if (r.layer === 'front') needFront = true;
      else if (r.layer === 'back') { if (r.hasBack) needBack = true; else needFront = true; }
      else { needFront = true; if (r.hasBack) needBack = true; }
    }
    // back layer (behind units)
    if (needBack && bctx && st.fBack) {
      try {
        core.clearFrame(st.fBack);
        for (var b = 0; b < act.length; b++) {
          var rb = act[b];
          if (rb.hasBack && rb.layer !== 'front') { try { rb.fx.draw(st.fBack, 'back'); } catch (eB) { err(eB); } }
        }
        core.composite(st.fBack, st.imgBack.data, null);
        bctx.putImageData(st.imgBack, 0, 0);
        st.backUsed = true;
      } catch (e2) { err(e2); }
    } else if (st.backUsed && bctx) { try { bctx.clearRect(0, 0, st.W, st.H); } catch (e3) {} st.backUsed = false; }
    // front layer (above units, below v130 flash)
    if (needFront && fctx && st.fFront) {
      try {
        core.clearFrame(st.fFront);
        for (var f = 0; f < act.length; f++) {
          var rf = act[f];
          if (rf.layer !== 'back') { try { rf.fx.draw(st.fFront, 'front'); } catch (eF) { err(eF); } }
        }
        core.composite(st.fFront, st.imgFront.data, null);
        fctx.putImageData(st.imgFront, 0, 0);
        st.frontUsed = true;
      } catch (e4) { err(e4); }
    } else if (st.frontUsed && fctx) { try { fctx.clearRect(0, 0, st.W, st.H); } catch (e5) {} st.frontUsed = false; }
    st.stats.frames++;
    st.stats.lastRenderMs = Math.round((nowMs() - t0) * 100) / 100;
    if (st.stats.lastRenderMs > st.stats.maxRenderMs) st.stats.maxRenderMs = st.stats.lastRenderMs;
  }

  // driven by the game's v115VfxLoop (v115VfxFrame)
  function frame(ts) {
    if (!st) return;
    if (!st.enabled || !st.core) return;
    if (!st.active.length && !st.queue.length) {
      if (st.frontUsed || st.backUsed) render();
      return;
    }
    var t = (typeof ts === 'number' && ts > 0) ? ts : nowMs();
    var dt = st.lastTs ? (t - st.lastTs) : 16.7;
    st.lastTs = t;
    if (dt < 0) dt = 0;
    update(dt);
    render();
  }

  function isIdle() { return !st || (st.active.length === 0 && st.queue.length === 0); }
  function hitstop(ms) {
    if (!st) return;
    var d = clampNum(ms, 0, 400);
    if (d <= 0) return;
    st.pauseLeftMs = Math.max(st.pauseLeftMs, d);
  }
  function pause(on) { if (st) st.paused = !!on; }
  function stopAll() {
    if (!st) return;
    for (var i = 0; i < st.active.length; i++) { try { st.active[i].fx.stop(); } catch (e) {} }
    st.active.length = 0; st.queue.length = 0;
  }
  function clear() {
    stopAll();
    if (!st) return;
    try { if (st.fctx) st.fctx.clearRect(0, 0, st.W, st.H); } catch (e) {}
    try { if (st.bctx) st.bctx.clearRect(0, 0, st.W, st.H); } catch (e2) {}
    st.frontUsed = false; st.backUsed = false;
  }
  function setEnabled(f) {
    if (!st) return;
    st.enabled = !!f;
    if (!st.enabled) clear();
    else { try { resize(true); } catch (e) {} }
  }
  function isEnabled() { return !!(st && st.enabled); }

  // ───────────────────────────── public API ─────────────────────────────
  var API = {
    version: VERSION,
    init: init, register: register, play: play, schedule: schedule,
    update: update, render: render, frame: frame, tick: frame,
    hitstop: hitstop, pause: pause, stopAll: stopAll, clear: clear,
    setEnabled: setEnabled, isEnabled: isEnabled, isIdle: isIdle,
    setResolver: setResolver,
    getState: function () { return st; },
    stats: function () {
      if (!st) return null;
      return {
        version: VERSION, enabled: st.enabled, ready: st.ready, W: st.W, H: st.H, PX: st.PX, cssW: st.cssW, cssH: st.cssH,
        active: st.active.length, queued: st.queue.length, maxActive: st.maxActive, maxSim: st.maxSim, maxBack: st.maxBack,
        reducedLite: st.reducedLite, mobile: st.mobile,
        plays: st.stats.plays, dropped: st.stats.dropped, evicted: st.stats.evicted, errors: st.stats.errors, lastError: st.stats.lastError,
        frames: st.stats.frames, lastRenderMs: st.stats.lastRenderMs, maxRenderMs: st.stats.maxRenderMs, maxActiveSeen: st.stats.maxActiveSeen,
        events: st.stats.events, skippedLite: st.stats.skippedLite, backSpawns: st.stats.backSpawns,
        activeIds: st.active.map(function (r) { return r.id; })
      };
    },
    _internal: { update: update, render: render, play: play, fireEvent: fireEvent }
  };
  root.V152PixelFX = API;

  // V152_ENABLED accessor (same convention as V142_ENABLED / V144_ENABLED)
  try {
    if (typeof Object.defineProperty === 'function' && typeof window !== 'undefined') {
      var curEnabled = true;
      Object.defineProperty(root, 'V152_ENABLED', {
        configurable: true, enumerable: true,
        get: function () { return curEnabled; },
        set: function (v) { curEnabled = (v !== false); try { if (st) { st.enabled = curEnabled && st.reducedMode !== 'off'; if (!curEnabled) clear(); } } catch (e) {} }
      });
    }
  } catch (eV) {}

  // ═══════════════════════════════════════════════════════════════════════════
  //  GAME WIRING — 도트 시너지 RPG (v152.2)
  //  Hooks: v115VfxFrame / v130LoopNeeded (existing rAF loop) · v152HitstopPause (hitstop) ·
  //         v130PlaySkillCast / v130PlaySupportFx (impact context + heal/shield + enemy casts) ·
  //         playUnitAnim('attack') (§27 action pose timeline: windup -> attack -> impact -> recover).
  // ═══════════════════════════════════════════════════════════════════════════
  var G = { installed: false, version: VERSION, casts: 0, attacks: 0, enemyFx: 0, support: 0, scheduled: 0, skipped: 0, errors: [], last: null, log: [] };
  var PEND = {};
  var FXCFG = {
    'impacts/hit-spark': { spd: 1.2 },
    'impacts/crit-hit': { spd: 1.2 },
    'melee/sword-slash': { spd: 1.15 },
    'melee/heavy-cleave': { spd: 1.75 },
    'melee/double-slash': { spd: 1.1 },
    'fire/fireball': { spd: 1.5 },
    'fire/flame-pillar': { spd: 2.0 },
    'water/splash': { spd: 1.45 },
    'water/water-jet': { spd: 1.15 },
    'ice/frost-nova': { spd: 2.0 },
    'ice/ice-lance': { spd: 1.15 },
    'lightning/lightning-strike': { spd: 2.0 },
    'lightning/zap-hit': { spd: 1.3 },
    'holy/holy-pillar': { spd: 2.0 },
    'holy/heal-aoe': { spd: 1.6 },
    'shadow/hex-sigil': { spd: 2.2 },
    'shadow/dark-explosion': { spd: 2.0 },
    'arcane/magic-circle-cast': { spd: 1.25 }
  };
  var CASTER_WEAPONS = { staff: 1, grimoire: 1 };
  var CASTER_JOBS = { mage: 1, priest: 1, summoner: 1 };
  var ANCH = { feet: [0.5, 0.92], hit: [0.5, 0.56], hand: [0.5, 0.62], above: [0.5, -0.04], center: [0.5, 0.5], head: [0.5, 0.30], ground: [0.5, 0.99] };

  function gerr(e) { try { G.errors.push(String(e && e.message ? e.message : e)); if (G.errors.length > 20) G.errors.shift(); } catch (e0) {} }
  function gnow() { return Date.now(); }
  function gu(uid) { try { return (typeof getUnit === 'function' && typeof run !== 'undefined' && run) ? getUnit(uid) : null; } catch (e) { return null; } }

  function boxOf(uid) {
    try { if (typeof v130SpriteBox === 'function') { var b = v130SpriteBox(uid); if (b && b.w > 0 && b.h > 0) return b; } } catch (e) {}
    try { if (typeof spriteLocal === 'function') { var p = spriteLocal(uid); if (p && p.w > 0) return { x: p.x, y: p.y, w: p.w, h: p.h }; } } catch (e2) {}
    return null;
  }
  function anchorOf(uid, kind) {
    if (!uid) return null;
    var b = boxOf(uid); if (!b) return null;
    var a = ANCH[kind || 'feet'] || ANCH.feet;
    return { x: b.x + b.w * a[0], y: b.y + b.h * a[1], bx: b.x, by: b.y, bw: b.w, bh: b.h };
  }

  function noviceKeyOf(uid) {
    try {
      var el = (typeof unitEl === 'function') ? unitEl(uid) : null;
      var host = el && el.querySelector ? el.querySelector('.v151-novice') : null;
      if (host) { var w = host.getAttribute('data-v151-weapon'); if (w) return w; }
      if (typeof V151_STATE !== 'undefined' && V151_STATE && V151_STATE[uid] && V151_STATE[uid].key) return V151_STATE[uid].key;
    } catch (e) {}
    return null;
  }
  function jobOf(uid, u) {
    try {
      var el = (typeof unitEl === 'function') ? unitEl(uid) : null;
      var host = el && el.querySelector ? el.querySelector('.v134-hero') : null;
      if (host) {
        var j = host.getAttribute('data-v151-job') || host.getAttribute('data-v134-job');
        if (j && j !== 'novice') return String(j).toLowerCase();
      }
    } catch (e) {}
    return (u && u.job) ? String(u.job).toLowerCase() : '';
  }
  function tempo() {
    try { if (typeof v146Tempo === 'function') return clampNum(v146Tempo(), 0.2, 3); } catch (e) {}
    return 1;
  }
  function typeFor(actor, sk, opts) {
    try { if (typeof v130TypeForSkill === 'function') return v130TypeForSkill(sk, actor, opts || {}); } catch (e) {}
    return 'slash';
  }

  function slashIdFor(wkey, job, type) {
    if (wkey === 'daggers' || job === 'rogue') return 'melee/double-slash';
    if (wkey === 'greatsword' || wkey === 'axe' || job === 'warrior') return 'melee/heavy-cleave';
    if (wkey === 'sword_shield' || wkey === 'spear' || job === 'knight') return 'melee/sword-slash';
    if (wkey === 'gauntlet' || job === 'monk') return null; // punch: no sword arc — impact accent only
    if (wkey === 'bow' || job === 'archer' || job === 'engineer') return null; // v147 arrow / bolt projectile already drawn by the game
    if (CASTER_WEAPONS[wkey] || CASTER_JOBS[job]) return null; // caster: rune + impact only
    if (type === 'strike') return 'melee/heavy-cleave';
    return 'melee/sword-slash';
  }

  // Build the pose-timeline event list for one hero attack (relative ms -> fraction of 700ms*tempo cycle)
  function buildEvents(uid, u, rec, targetUid) {
    var t = tempo();
    var total = 700 * t;
    var spd = 1 / Math.max(0.2, Math.min(4, t));
    var type = rec ? rec.type : 'slash';
    var heavy = !!(rec && (rec.heavy || rec.crit || rec.isBreak || (rec.boost || 1) >= 2));
    var wkey = noviceKeyOf(uid);
    var job = jobOf(uid, u);
    var caster = !!(CASTER_WEAPONS[wkey] || (!wkey && CASTER_JOBS[job]));
    var a = anchorOf(uid, 'center') || anchorOf(uid, 'feet');
    var tf = targetUid ? anchorOf(targetUid, 'feet') : null;
    if (!a) return [];
    var dx = tf ? (tf.x - a.x) : 0, dy = tf ? (tf.y - a.y) : -60;
    var vertical = Math.abs(dy) >= Math.abs(dx) * 0.8;
    var up = dy < 0;
    var aimUp = vertical ? (up ? -Math.PI / 2 : Math.PI / 2) : 0;
    var flipH = dx < -4;
    var evs = [];

    function push(atFrac, id, tgtUid, anchor, o) {
      o = o || {};
      var cf = FXCFG[id] || { spd: 1 };
      var holdMs = Math.round(total * (o.holdFrac || 0.5));
      evs.push({
        phase: o.phase || '', id: id, atMs: Math.round(total * atFrac),
        tgtUid: tgtUid, anchor: anchor || 'feet',
        layer: o.layer || 'auto', angle: o.angle || 0, flip: !!o.flip,
        palette: o.palette || null, priority: o.priority || 1,
        speed: spd * (cf.spd || 1), holdMs: holdMs, tag: o.tag || ''
      });
    }

    // 1) windup (back): casting rune / hex sigil at the caster's feet
    if (caster) push(0.0, 'arcane/magic-circle-cast', uid, 'feet', { phase: 'windup', layer: 'back', holdFrac: 0.62, priority: 1, tag: 'rune' });
    else if (type === 'dark' || type === 'poison') push(0.0, 'shadow/hex-sigil', uid, 'feet', { phase: 'windup', layer: 'back', holdFrac: 0.60, priority: 1, palette: type === 'poison' ? 'poison' : null, tag: 'sigil' });

    // 2) attack (front): elemental stream from just above the caster's head, or a slash arc at the target (hero dashed in)
    var meleeSlashId = null;
    if (type === 'fire') {
      push(0.24, 'fire/fireball', uid, 'above', { phase: 'attack', layer: 'front', angle: aimUp, flip: flipH, holdFrac: 0.44, priority: 2, tag: 'atk' });
    } else if (type === 'water') {
      push(0.24, 'water/water-jet', uid, 'above', { phase: 'attack', layer: 'front', angle: aimUp, flip: flipH, holdFrac: 0.42, priority: 2, tag: 'atk' });
    } else if (type === 'ice') {
      push(0.22, 'ice/ice-lance', uid, 'above', { phase: 'attack', layer: 'front', angle: up ? Math.PI / 2 : -Math.PI / 2, flip: flipH, holdFrac: 0.44, priority: 2, tag: 'atk' });
    } else if (!caster && type === 'slash') {
      meleeSlashId = slashIdFor(wkey, job, type);
      if (meleeSlashId) push(0.30, meleeSlashId, targetUid || uid, 'feet', { phase: 'attack', layer: 'front', angle: up ? -Math.PI / 2 : Math.PI / 2, flip: false, holdFrac: 0.50, priority: 2, tag: 'slash' });
    }

    // 3) impact (target side)
    var imp = null;
    if (type === 'heal' || type === 'shield') imp = { id: 'holy/heal-aoe', anchor: 'feet', layer: 'auto', holdFrac: 0.82, priority: 2, palette: type === 'shield' ? 'gold' : null };
    else if (type === 'fire') imp = heavy ? { id: 'fire/flame-pillar', anchor: 'feet', layer: 'auto', holdFrac: 0.72, priority: 3 } : { id: 'impacts/hit-spark', anchor: 'hit', layer: 'front', holdFrac: 0.42, priority: 2 };
    else if (type === 'water') imp = { id: 'water/splash', anchor: 'feet', layer: 'auto', holdFrac: 0.70, priority: 2 };
    else if (type === 'ice') imp = heavy ? { id: 'ice/frost-nova', anchor: 'feet', layer: 'auto', holdFrac: 0.72, priority: 3 } : { id: 'impacts/hit-spark', anchor: 'hit', layer: 'front', palette: 'ice', holdFrac: 0.42, priority: 2 };
    else if (type === 'bolt') imp = heavy ? { id: 'lightning/lightning-strike', anchor: 'feet', layer: 'auto', holdFrac: 0.72, priority: 3 } : { id: 'lightning/zap-hit', anchor: 'hit', layer: 'auto', holdFrac: 0.58, priority: 2 };
    else if (type === 'holy') imp = heavy ? { id: 'holy/holy-pillar', anchor: 'feet', layer: 'auto', holdFrac: 0.72, priority: 3 } : { id: 'impacts/hit-spark', anchor: 'hit', layer: 'front', palette: 'holy', holdFrac: 0.42, priority: 2 };
    else if (type === 'dark' || type === 'poison') imp = heavy ? { id: 'shadow/dark-explosion', anchor: 'feet', layer: 'auto', holdFrac: 0.72, priority: 3, palette: type === 'poison' ? 'poison' : null } : { id: 'impacts/hit-spark', anchor: 'hit', layer: 'front', palette: type === 'poison' ? 'poison' : 'shadow', holdFrac: 0.42, priority: 2 };
    else imp = heavy ? { id: 'impacts/crit-hit', anchor: 'hit', layer: 'front', holdFrac: 0.62, priority: 2 } : { id: 'impacts/hit-spark', anchor: 'hit', layer: 'front', holdFrac: 0.42, priority: 1 };
    // a heavy melee slash arc (heavy-cleave / double-slash) already lands the hit: don't stack impacts/crit-hit on top of it
    if (meleeSlashId && heavy) imp = null;
    if (imp) push(0.45, imp.id, targetUid || uid, imp.anchor, { phase: 'impact', layer: imp.layer, palette: imp.palette, holdFrac: imp.holdFrac, priority: imp.priority, tag: 'impact' });

    // extra multi-target hits: a small spark on up to 2 secondary targets
    if (rec && rec.extra && rec.extra.length) {
      for (var x = 0; x < rec.extra.length && x < 2; x++) {
        push(0.46 + x * 0.03, 'impacts/hit-spark', rec.extra[x], 'hit', { phase: 'impact', layer: 'front', holdFrac: 0.42, priority: 1, tag: 'impact2' });
      }
    }
    return evs.slice(0, 4);
  }

  // resolver: called by the adapter when a scheduled event comes due (anchor -> css coords)
  function resolveEvent(ev) {
    var a = anchorOf(ev.tgtUid, ev.anchor || 'feet');
    if (!a) return { skip: true };
    var o = {
      x: a.x, y: a.y, flip: !!ev.flip, angle: ev.angle || 0, palette: ev.palette || undefined,
      layer: ev.layer || 'auto', speed: ev.speed || 1, priority: ev.priority || 1,
      stopAtMs: ev.holdMs || 0, tag: ev.tag || '', uid: ev.tgtUid || ''
    };
    return o;
  }

  // ── hook: skill cast (v130PlaySkillCast) — impact context + enemy casts ──
  function onSkillCast(actor, target, sk, opts) {
    if (!actor || !actor.uid) return;
    G.casts++;
    var type = typeFor(actor, sk, opts);
    var rec = PEND[actor.uid];
    if (!rec || (gnow() - rec.at) > 1200) rec = PEND[actor.uid] = { at: gnow(), targets: [], extra: [] };
    rec.at = gnow(); rec.type = type;
    rec.heavy = !!(opts && opts.heavy); rec.crit = !!(opts && opts.crit); rec.isBreak = !!(opts && opts.isBreak);
    rec.boost = (opts && opts.boost) || 1; rec.multi = !!(opts && opts.multi);
    rec.skName = (sk && sk.name) || ''; rec.elem = (sk && sk.elem) || '';
    rec.side = actor.side || 'ally';
    var uid = target && target.uid;
    if (uid) {
      if (!rec.targets.length) rec.targets.push(uid);
      else if (rec.targets.indexOf(uid) < 0) { rec.targets.push(uid); if (rec.extra.length < 2) rec.extra.push(uid); }
    }
    G.last = { at: gnow(), actor: actor.uid, target: uid || null, type: type, heavy: !!rec.heavy, crit: !!rec.crit, boost: rec.boost, sk: rec.skName, side: rec.side };
    if (rec.side === 'enemy') enemyCastFx(actor, target, rec);
  }

  // enemy skills: v130 fires after the enemy lunge -> add a compact target-side hit accent (no big set piece)
  function enemyCastFx(actor, target, rec) {
    if (!st || !st.enabled || !target || !target.uid) return;
    var a = anchorOf(target.uid, 'hit'); if (!a) return;
    var type = rec.type || 'slash';
    var heavy = !!(rec.crit || rec.isBreak || rec.heavy);
    var t = tempo(); var spd = 1 / Math.max(0.2, Math.min(4, t));
    var total = 700 * t;
    var id = heavy ? 'impacts/crit-hit' : 'impacts/hit-spark';
    var pal = null;
    if (type === 'ice' || type === 'water') pal = 'ice';
    else if (type === 'bolt') pal = 'electric';
    else if (type === 'holy') pal = 'holy';
    else if (type === 'dark' || type === 'poison') pal = type === 'poison' ? 'poison' : 'shadow';
    else if (type === 'fire') pal = 'fire';
    if (type === 'bolt' && !heavy) { id = 'lightning/zap-hit'; pal = null; }
    var cf = FXCFG[id] || { spd: 1 };
    var r = play(id, { x: a.x, y: a.y, layer: 'front', palette: pal, speed: spd * (cf.spd || 1), priority: 1, stopAtMs: Math.round(total * 0.55), tag: 'enemy' });
    if (r) G.enemyFx++;
  }

  // ── hook: support heal / shield (v130PlaySupportFx) ──
  var LAST_SUPPORT_AT = 0;
  function onSupport(uid, elem) {
    if (!st || !st.enabled) return;
    var e = String(elem || '').toLowerCase();
    if (e !== 'heal' && e !== 'shield') return;
    // party-wide heal/shield pops fire one v130PlaySupportFx per ally -> keep at most ONE support ring on screen
    if (st.active.length) { for (var i = 0; i < st.active.length; i++) if (st.active[i].tag === 'support') { G.skipped++; return; } }
    LAST_SUPPORT_AT = gnow();
    var a = anchorOf(uid, 'feet'); if (!a) return;
    var t = tempo(); var spd = 1 / Math.max(0.2, Math.min(4, t));
    var cf = FXCFG['holy/heal-aoe'];
    var r = play('holy/heal-aoe', { x: a.x, y: a.y, layer: 'back', palette: e === 'shield' ? 'gold' : null, speed: spd * cf.spd, priority: 1, stopAtMs: Math.round(700 * t * (e === 'shield' ? 0.5 : 0.8)), tag: 'support' });
    if (r) G.support++;
  }

  // ── hook: attack start (playUnitAnim 'attack') — §27 pose timeline t0 ──
  function onAttackStart(uid) {
    if (!uid || !st || !st.enabled) return;
    var u = gu(uid); if (!u) return;
    if (u.side === 'enemy' || u.isSummon) return;
    var rec = PEND[uid];
    if (!rec || (gnow() - rec.at) > 1500) rec = null;
    var targetUid = rec && rec.targets.length ? rec.targets[0] : null;
    if (!targetUid) {
      try { var tgt = run && run.enemies && run.enemies[run.targetIdx]; if (tgt && tgt.hp > 0) targetUid = tgt.uid; } catch (e0) {}
    }
    var evs = buildEvents(uid, u, rec, targetUid);
    if (!evs.length) { G.skipped++; return; }
    G.attacks++;
    var res = schedule({ key: 'atk:' + uid, events: evs });
    if (res) G.scheduled += res.events;
    try {
      G.log.push({ at: gnow(), uid: uid, type: rec ? rec.type : '?', heavy: !!(rec && rec.heavy), target: targetUid, n: evs.length, ids: evs.map(function (e) { return e.id; }) });
      if (G.log.length > 30) G.log.shift();
    } catch (e1) {}
    PEND[uid] = null;
  }

  function install() {
    if (G.installed) return;
    if (!root.V152PixelfxCore || !root.V152PixelfxEffects) return;
    var stage = byId('stage'); if (!stage) return;
    // style
    try {
      if (!byId('v152-pxfx-style')) {
        var css = document.createElement('style'); css.id = 'v152-pxfx-style';
        css.textContent = '.v152-pxfx-layer{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;image-rendering:pixelated;image-rendering:crisp-edges;background:transparent;contain:strict;overflow:hidden}';
        (document.head || document.documentElement).appendChild(css);
      }
    } catch (eS) {}
    // canvases: back right after the boss-aura canvas (z3, behind .units-layer z4), front right after #v115-vfx-canvas (z15)
    var back = null, front = null;
    try {
      back = byId('v152-pxfx-back');
      if (!back) {
        back = document.createElement('canvas'); back.id = 'v152-pxfx-back'; back.className = 'layer v152-pxfx-layer';
        back.setAttribute('aria-hidden', 'true'); back.style.zIndex = '3';
        var aura = byId('v130-boss-aura-canvas');
        if (aura && aura.parentNode === stage) stage.insertBefore(back, aura.nextSibling); else stage.appendChild(back);
      }
      front = byId('v152-pxfx-front');
      if (!front) {
        front = document.createElement('canvas'); front.id = 'v152-pxfx-front'; front.className = 'layer v152-pxfx-layer';
        front.setAttribute('aria-hidden', 'true'); front.style.zIndex = '15';
        var v130cv = byId('v115-vfx-canvas');
        if (v130cv && v130cv.parentNode === stage) stage.insertBefore(front, v130cv.nextSibling); else stage.appendChild(front);
      }
    } catch (eC) {}

    init({ front: front, back: back, stageEl: stage, pixelSize: PX_DEF, resolver: resolveEvent });
    setResolver(resolveEvent);
    G.installed = true;
    root.V152PixelFXGame = G;

    // 1) render loop: ride the existing v115VfxLoop / v115VfxFrame (no new rAF)
    try {
      if (typeof root.v130LoopNeeded === 'function' && !root.v130LoopNeeded.__v152px) {
        var oNeed = root.v130LoopNeeded;
        var wNeed = function () { var r = false; try { r = oNeed.apply(this, arguments); } catch (e) {} return r || (root.V152PixelFX ? !root.V152PixelFX.isIdle() : false); };
        wNeed.__v152px = true; root.v130LoopNeeded = wNeed;
      }
      if (typeof root.v115VfxFrame === 'function' && !root.v115VfxFrame.__v152px) {
        var oFrame = root.v115VfxFrame;
        var wFrame = function (ts) { var r = oFrame.apply(this, arguments); try { if (root.V152PixelFX && st) frame(ts); } catch (eF) { gerr(eF); } return r; };
        wFrame.__v152px = true; root.v115VfxFrame = wFrame;
      }
    } catch (e1) { gerr(e1); }

    // 2) hitstop pause: v89Hitstop / v146Hitstop both go through v152HitstopPause(dur)
    try {
      if (typeof root.v152HitstopPause === 'function' && !root.v152HitstopPause.__v152px) {
        var oPause = root.v152HitstopPause;
        var wPause = function (dur) { var r = oPause.apply(this, arguments); try { hitstop(dur || 45); } catch (eP) {} return r; };
        wPause.__v152px = true; root.v152HitstopPause = wPause;
      }
    } catch (e2) { gerr(e2); }

    // 3) scene reset
    try {
      if (typeof root.startNewRun === 'function' && !root.startNewRun.__v152px) {
        var oStart = root.startNewRun;
        var wStart = function () { var r = oStart.apply(this, arguments); try { clear(); } catch (eSt) {} return r; };
        wStart.__v152px = true; root.startNewRun = wStart;
      }
    } catch (e3) { gerr(e3); }

    // 4) skill cast hub
    try {
      if (typeof root.v130PlaySkillCast === 'function' && !root.v130PlaySkillCast.__v152px) {
        var oCast = root.v130PlaySkillCast;
        var wCast = function (actor, target, sk, opts) {
          var r = oCast.apply(this, arguments);
          try { if (st && st.enabled) onSkillCast(actor, target, sk, opts); } catch (eC) { gerr(eC); }
          return r;
        };
        wCast.__v152px = true; root.v130PlaySkillCast = wCast;
      }
    } catch (e4) { gerr(e4); }

    // 5) support heal / shield
    try {
      if (typeof root.v130PlaySupportFx === 'function' && !root.v130PlaySupportFx.__v152px) {
        var oSup = root.v130PlaySupportFx;
        var wSup = function (uid, elem) { var r = oSup.apply(this, arguments); try { if (st && st.enabled) onSupport(uid, elem); } catch (eSp) { gerr(eSp); } return r; };
        wSup.__v152px = true; root.v130PlaySupportFx = wSup;
      }
    } catch (e5) { gerr(e5); }

    // 6) attack start (action pose timeline t0)
    try {
      if (typeof root.playUnitAnim === 'function' && !root.playUnitAnim.__v152px) {
        var oAnim = root.playUnitAnim;
        var wAnim = function (uid, anim, durMs) {
          var r = oAnim.apply(this, arguments);
          try { if (anim === 'attack' && st && st.enabled) onAttackStart(uid); } catch (eA) { gerr(eA); }
          return r;
        };
        wAnim.__v152px = true; root.playUnitAnim = wAnim;
      }
    } catch (e6) { gerr(e6); }
  }

  API.wire = install;
  API._game = G;
  API._testBuildEvents = buildEvents;

  if (typeof document !== 'undefined') {
    try {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
      else install();
    } catch (eI) { gerr(eI); }
  }
})(typeof window !== 'undefined' ? window : globalThis);
