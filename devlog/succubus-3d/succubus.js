// The mystery of the bouncing b00b: the opening player, Enhance, the lab (eight views merge into the 3D model, which
// then turns), Show me and the stamp. Without JavaScript the players show their first frame, the lab its eight views,
// the hand its picture and the stamp sits stamped.
(function () {
  'use strict';
  const FPS = 20, SLOW = 5, B = '/devlog/succubus-3d/', $ = id => document.getElementById(id);
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = ms => new Promise(r => setTimeout(r, RM ? 0 : ms));
  // the site's translation helper where the page has it, else the English with {name} filled in
  const bdT = window.bdT || ((t, v) => v ? t.replace(/\{(\w+)\}/g, (m, k) => v[k] != null ? v[k] : m) : t);

  // a strip of 14 frames side by side, drawn on a canvas at the game's speed or slowed, while it is on screen
  const strip = src => { const im = new Image(); im.src = src; return im; };
  function player(cv, getStrip, getFps) {
    const g = cv.getContext('2d'); let f = 0, last = 0, on = false, raf = 0;
    function tick(t) {
      const s = getStrip();
      if (t - last >= 1000 / getFps()) { last = t; f = (f + 1) % 14; }
      if (s && s.complete && s.naturalWidth) {
        const w = s.naturalWidth / 14;
        g.clearRect(0, 0, cv.width, cv.height);
        g.drawImage(s, f * w, 0, w, s.naturalHeight, 0, 0, cv.width, cv.height);
        if (!cv.classList.contains('live')) { cv.classList.add('live'); const st = cv.parentNode.querySelector('img.still'); if (st) st.hidden = true; }
      }
      raf = on ? requestAnimationFrame(tick) : 0;
    }
    new IntersectionObserver(es => { on = es.some(x => x.isIntersecting); if (on && !raf) raf = requestAnimationFrame(tick); })
      .observe(cv);
  }
  // a status line that counts up while its bar fills
  const run = (bar, stat, label, ms) => new Promise(done => { const t0 = performance.now(), D = RM ? 1 : ms;
    const step = t => { const k = Math.min(1, (t - t0) / D); bar.style.width = (k * 100) + '%'; stat.textContent = label(Math.round(k * 100));
      k < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
  const flash = el => { el.classList.remove('run'); void el.offsetWidth; el.classList.add('run'); };
  const slowBtn = (b, set) => b.onclick = () => { const s = b.getAttribute('aria-pressed') !== 'true'; set(s);
    b.setAttribute('aria-pressed', s); b.textContent = s ? bdT('Normal speed') : bdT('Slow motion'); };

  // the opening: her alone, facing left
  const leftStrip = strip(B + 'img/left_1996.webp'); let lslow = false;
  player($('left'), () => leftStrip, () => lslow ? SLOW : FPS);
  slowBtn($('lslow'), s => lslow = s);

  // Enhance, once: 1996, then our art, four times larger, on the same framing
  const LV = [
    {src: B + 'img/enh_1996.webp', tag: bdT('SOURCE: DIABLO (1996)'), mag: bdT('MAG ×1'), stat: bdT('MATCH: BOOB? 61%')},
    {src: B + 'img/enh_4x.webp', tag: bdT('SOURCE: BRUTAL DIABLO'), mag: bdT('MAG ×4'), stat: bdT('MATCH: BOOB 97%. STILL BOUNCING.')}];
  const strips = LV.map(l => strip(l.src));
  let lv = 0, slow = false;
  const ebtn = $('ebtn'), esel = $('esel'), estat = $('estat'), eprog = $('eprog');
  player($('enh'), () => strips[lv], () => slow ? SLOW : FPS);
  slowBtn($('eslow'), s => slow = s);
  ebtn.onclick = async () => {
    if (lv) return;
    ebtn.disabled = true; ebtn.classList.remove('nudge');
    esel.classList.add('on'); estat.textContent = bdT('LOCKING TARGET...'); await wait(550);
    await run(eprog, estat, n => bdT('ENHANCING... {n}%', {n}), 1300);
    lv = 1; flash($('eflash')); esel.classList.remove('on'); eprog.style.width = '0';
    const L = LV[1];
    $('etag').textContent = L.tag; $('emag').textContent = L.mag; estat.textContent = L.stat;
    ebtn.textContent = bdT('Didn’t help');
  };

  // the lab: the eight views merge into the 3D model, facing left (yaw 90, the game's view); then rotate or drag
  const lab = $('lab'), vbox = $('vbox'), lstat = $('lstat'), lprog = $('lprog'), lrot = $('lrot'), lhint = $('lhint');
  const bbuild = $('bbuild'), brot = $('brot'), bgame = $('bgame');
  const GAME = 90;
  let v = null, loading = null, built = false, tween = 0;
  const match = yaw => { if (!built) return;
    const r = Math.round(((GAME - yaw) % 360 + 540) % 360 - 180);
    lrot.textContent = bdT('ROT {r}°', {r});
    lstat.textContent = Math.abs(r) <= 8 ? bdT('MATCH: BOOB 99.9%') : r >= 30 && r <= 70 ? bdT('MATCH: HAND 100%')
      : r > 8 && r < 30 ? bdT('MATCH: BOOB? HAND? {p}%', {p: Math.round(100 - (r - 8) * 2.5)}) : bdT('SUBJECT: SUCCUBUS'); };
  const load = () => loading || (loading = SuccubusViewer.create(vbox, {model: B + '3d/model.bin', stills: B + '3d/stills/',
      shading: 'deferred', order: 'b2f', yaw: GAME, fps: 20, inputEl: vbox, keyTarget: vbox,
      label: bdT('The Succubus in 3D: drag sideways or use the left and right arrow keys to turn her'), onFrame: yaw => match(yaw)})
    .then(x => { v = x; if (v.setDrawing && !built) v.setDrawing(false); return v; }));
  const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); load().catch(() => {}); } }, {rootMargin: '800px'});
  io.observe(lab);
  const turnTo = to => { if (!v) return; cancelAnimationFrame(tween);
    const from = v.yaw, d = ((to - from) % 360 + 540) % 360 - 180, t0 = performance.now(), D = RM ? 1 : 1100;
    const step = t => { const k = Math.min(1, (t - t0) / D), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      v.yaw = from + d * e; if (k < 1) tween = requestAnimationFrame(step); }; tween = requestAnimationFrame(step); };

  bbuild.onclick = async () => {
    bbuild.disabled = true; bbuild.classList.remove('nudge');
    const sr = lab.getBoundingClientRect();
    $('lmid').style.opacity = 0;
    lab.querySelectorAll('.cell').forEach((c, i) => { const r = c.getBoundingClientRect();
      const dx = sr.left + sr.width / 2 - (r.left + r.width / 2), dy = sr.top + sr.height * .46 - (r.top + r.height / 2);
      c.style.transitionDelay = (i * 60) + 'ms'; c.style.transform = `translate(${dx}px,${dy}px) scale(2.3)`; c.style.opacity = '.28'; });
    const ready = load();
    await run(lprog, lstat, n => bdT('MERGING 8 VIEWS... {n}%', {n}), 1600);
    lprog.style.width = '0'; lstat.textContent = bdT('RECONSTRUCTING...');
    try { await ready; } catch (e) { lstat.textContent = bdT('EVIDENCE MISSING. SORRY.'); return; }
    built = true; flash($('lflash'));
    if (v.setDrawing) v.setDrawing(true);
    lab.classList.add('built');
    lab.querySelectorAll('.cell').forEach(c => { c.style.transitionDelay = '0ms'; c.style.opacity = '0'; });
    $('ltag').textContent = bdT('SOURCE: 3D RECONSTRUCTION'); match(v.yaw || GAME);
    if (v.stills) { lrot.textContent = bdT('ROT {r}°', {r: 0}); lstat.textContent = bdT('MATCH: BOOB 99.9%'); }
    bbuild.hidden = true; brot.hidden = false; bgame.hidden = false; brot.classList.add('nudge');
  };
  const done = () => { lhint.classList.remove('on'); };
  brot.onclick = async () => {
    brot.classList.remove('nudge'); built = false; lstat.textContent = bdT('> ROTATE 50_'); await wait(500); built = true;
    turnTo(GAME - 50); await wait(1200);
    lhint.classList.add('on'); setTimeout(done, 3500);
  };
  bgame.onclick = () => { done(); turnTo(GAME); };
  vbox.addEventListener('pointerdown', done);

  // Show me: the hand in plain sight, facing down and left (shown as it is without JavaScript)
  const sb = $('showme'), sf = $('showfig');
  sf.hidden = true; sb.hidden = false;
  sb.onclick = () => { sf.hidden = false; sb.disabled = true; sb.textContent = bdT('There it is'); };

  // the stamp, when it comes into view
  const sw = $('stampw');
  const io3 = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { sw.classList.add('on'); io3.disconnect(); } }, {threshold: 1});
  io3.observe(sw);
})();
