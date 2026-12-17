// Four gates of evil: the night bars under the four night comparisons; the crypt's Short in YouTube's player
document.addEventListener('DOMContentLoaded', function () {
  // a waking video's button plays it again from its first frame, where the gate is still dark
  document.querySelectorAll('.frame .again').forEach(function (b) {
    b.onclick = function () {
      var v = b.parentNode.querySelector('video');
      if (!v.getAttribute('src')) { v.setAttribute('src', v.dataset.src); v.load(); }
      v.currentTime = 0; v.play().catch(function () {});
    };
  });
  // the night bar: 16:30 at 0 s, a game hour a second; drag the moon, or jump to dusk, midnight, dawn
  function hour(t) { var h = 16.5 + t, hh = Math.floor(h) % 24, mm = Math.floor((h % 1) * 60); return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm; }
  var PLAY = '<svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg>', PAUSE = '<svg viewBox="0 0 10 10"><path d="M2 1h2v8H2zM6 1h2v8H6z"/></svg>';
  document.querySelectorAll('figure.pair').forEach(function (f) {
    var v = f.querySelector('.cmp video'), n = f.querySelector('.night'), r = n.querySelector('input'), moon = n.querySelector('.moon'),
        clock = n.querySelector('.clock'), pp = n.querySelector('[data-play]'), ticks = n.querySelectorAll('.ticks button'), held = false, resume = false;
    function len() { return v.duration && isFinite(v.duration) ? v.duration : 15; }
    function place(t) {
      var p = Math.max(0, Math.min(1, t / len()));
      moon.style.left = (p * 100) + '%'; clock.textContent = hour(t); if (!held) r.value = t;
      ticks.forEach(function (b) { b.classList.toggle('on', Math.abs(t - parseFloat(b.dataset.t)) < 1.2); });
    }
    function layout() { r.max = (len() - 0.05).toFixed(2); ticks.forEach(function (b) { b.style.left = (100 * parseFloat(b.dataset.t) / len()) + '%'; }); fit(); }
    // a label stays centred on its hour unless that would put it past an end of the bar, as a long word would
    function fit() { var w = n.querySelector('.ticks').clientWidth; ticks.forEach(function (b) {
      var x = w * parseFloat(b.dataset.t) / len(), h = b.offsetWidth / 2, s = Math.max(h, Math.min(w - h, x)) - x;
      b.style.transform = 'translateX(calc(-50% + ' + s + 'px))'; }); }
    window.addEventListener('resize', fit); if (document.fonts) document.fonts.ready.then(fit);
    function seek(t) { v.currentTime = t; place(t); }
    var ticking = false;
    function tick() { place(v.currentTime); if (v.paused) { ticking = false; return; } requestAnimationFrame(tick); }
    v.addEventListener('play', function () { pp.innerHTML = PAUSE; pp.setAttribute('aria-label', 'Pause'); if (!ticking) { ticking = true; tick(); } });
    v.addEventListener('pause', function () { pp.innerHTML = PLAY; pp.setAttribute('aria-label', 'Play'); place(v.currentTime); });
    v.addEventListener('seeked', function () { place(v.currentTime); });
    v.addEventListener('loadedmetadata', function () { layout(); v.currentTime = 6; place(6); }, { once: true });  // open at 22:30, the glow already up
    pp.innerHTML = PAUSE;
    pp.onclick = function () { if (v.paused) v.play().catch(function () {}); else v.pause(); };
    // the bar takes the pointer, the range under it the keys. A mouse drags at once; a finger once it moves sideways,
    // or on a tap, so a page scroll that starts on the bar (the browser cancels the pointer) leaves the hour alone
    var bar = n.querySelector('.bar'), down = null;
    function at(e) { var b = bar.getBoundingClientRect(), t = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * len(); return Math.min(t, len() - 0.05); }
    function to(t) { if (v.readyState) seek(t); else place(t); }
    function hold() { if (held) return; held = true; resume = !v.paused; v.pause(); }
    function release() { if (!held) return; held = false; if (resume) v.play().catch(function () {}); }
    bar.addEventListener('pointerdown', function (e) {
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' }; try { bar.setPointerCapture(e.pointerId); } catch (_) {}
      if (!down.touch) { hold(); to(at(e)); }
    });
    bar.addEventListener('pointermove', function (e) {
      if (!down || e.pointerId !== down.id) return;
      if (down.touch && !held) { var dx = Math.abs(e.clientX - down.x); if (dx > 4 && dx > Math.abs(e.clientY - down.y)) hold(); }
      if (held) to(at(e));
    });
    bar.addEventListener('pointerup', function (e) { if (!down) return; if (down.touch && !held) to(at(e)); down = null; release(); });
    bar.addEventListener('pointercancel', function () { down = null; release(); });
    r.addEventListener('input', function () { to(parseFloat(r.value)); });
    ticks.forEach(function (b) { b.onclick = function () { seek(parseFloat(b.dataset.t)); }; });
    layout(); place(6);
  });
  // each slider, the first time it is well in view, sweeps once by itself to show that it moves
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    var sweep = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var f = e.target, r = f.querySelector('input[type=range]'); sweep.unobserve(f);
        if (f.dataset.touched) return;
        var keys = [50, 74, 26, 50], seg = 600, t0 = null, stop = false;
        function halt() { stop = true; }
        f.addEventListener('pointerdown', halt, { once: true }); f.addEventListener('pointerenter', halt, { once: true }); r.addEventListener('focus', halt, { once: true });
        function step(ts) {
          if (stop) return; if (t0 === null) t0 = ts;
          var k = Math.min((ts - t0) / seg, keys.length - 1), i = Math.min(Math.floor(k), keys.length - 2), u = k - i, e2 = u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
          r.value = Math.round(keys[i] + (keys[i + 1] - keys[i]) * e2); r.dispatchEvent(new Event('input'));
          if (k < keys.length - 1) requestAnimationFrame(step);
        }
        setTimeout(function () { if (!stop) requestAnimationFrame(step); }, 450);
      });
    }, { threshold: .7 });
    document.querySelectorAll('.cmp').forEach(function (f) {
      f.addEventListener('pointerdown', function () { f.dataset.touched = '1'; }); f.addEventListener('pointerenter', function () { f.dataset.touched = '1'; });
      sweep.observe(f);
    });
  }
});
(function(){document.querySelectorAll('a.ytplay').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();var l=document.documentElement.lang||'en',q='start='+a.dataset.start+'&end='+a.dataset.end+'&autoplay=1&rel=0&playsinline=1';if(l.slice(0,2)!=='en')q+='&cc_load_policy=1&cc_lang_pref='+encodeURIComponent(l)+'&hl='+encodeURIComponent(l);var f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/'+a.dataset.yt+'?'+q;f.title=a.getAttribute('aria-label');f.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';f.allowFullscreen=true;a.replaceWith(f);f.focus()})})})();
