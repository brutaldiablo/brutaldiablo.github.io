/* The H switch: the game's own transition between the two graphics, on a recording of both.
   The video holds the same ten seconds twice, stacked: Diablo (1996) on top, Brutal Diablo below, the same moments
   (the game drew each frame in both). The blend is the game's shader, ported line for line: Light breathes in
   toward Brutal Diablo, Tarnish back to 1996. Where WebGL is missing, the switch is a cut. */
(function () {
  "use strict";
  var root = document.getElementById("hswitch");
  if (!root) return;
  var canvas = root.querySelector("canvas"); // replaced by a fresh one where WebGL fails (`useCut`)
  var video = root.querySelector("video");
  var btn = root.querySelector(".hkey");
  var tag = root.querySelector(".tag");
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var bdT = window.bdT || function (s) { return s; };
  var NAMES = [bdT("Diablo (1996)"), bdT("Brutal Diablo")];

  // The scene, as the game would hand it to the shader: the hero's feet, the panel, the level's lights.
  var ASPECT = 4 / 3;
  var FEET = [0.494, 0.395];
  var PANEL = [0.1, 0.787, 0.9, 1.0];
  var LIGHTS = [[0.381, 0.43, 0.08], [0.621, 0.695, 0.08], [0.942, 0.695, 0.08]];
  var LENGTH = [1000, 900]; // ms: Tarnish (to 1996), Light breathes in (to Brutal Diablo)
  // The transition's own clock, in ms, advanced only while it draws.
  var clock = 0, lastNow = null;

  function farthestCorner() {
    var m = 0;
    [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(function (c) {
      var dx = (c[0] - FEET[0]) * ASPECT, dy = (c[1] - FEET[1]) * 2;
      m = Math.max(m, Math.sqrt(dx * dx + dy * dy) * 0.68);
    });
    return m;
  }

  var VS = "attribute vec2 p; varying vec2 vUv; void main(){ vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }";
  var FS = [
    "precision highp float;",
    "varying vec2 vUv;",
    "uniform sampler2D uArt;",
    "uniform vec4 uTiming;", // x progress, y seconds, z 0 Light breathes in / 1 Tarnish / 2 still, w aspect
    "uniform vec4 uFeet;",   // xy feet, w farthest corner
    "uniform vec4 uPanel;",
    "uniform vec4 uLights[4];",
    "uniform float uShown;", // when still: 0 the 1996 art, 1 Brutal Diablo
    "const float PI = 3.14159265;",
    "float H1(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "vec2 H2(vec2 p){ return vec2(H1(p), H1(p + 19.19)); }",
    "float Noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(H1(i), H1(i + vec2(1.0, 0.0)), u.x), mix(H1(i + vec2(0.0, 1.0)), H1(i + vec2(1.0, 1.0)), u.x), u.y); }",
    "float Fbm(vec2 p){ float s = 0.0; float a = 0.5; for (int i = 0; i < 4; i++){ s += a * Noise(p); p *= 2.03; a *= 0.5; } return s; }",
    "float Lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }",
    "float Sq(float x){ return x * x; }",
    "float Falling(float lo, float hi, float x){ return 1.0 - smoothstep(lo, hi, x); }",
    "vec3 Sepia(vec3 c){ return vec3(Lum(c)) * vec3(1.1, 0.95, 0.74); }",
    // half 0.0: the 1996 art (top of the video), 0.5: Brutal Diablo (below)
    "vec3 Art(float hf, vec2 uv){ uv = clamp(uv, 0.001, 0.998); return texture2D(uArt, vec2(uv.x, hf + uv.y * 0.5)).rgb; }",
    "vec3 Blur(float hf, vec2 uv, float r){ vec3 acc = vec3(0.0); for (int i = 0; i < 12; i++){ float a = float(i) * 2.39996;",
    "  float rr = r * sqrt((float(i) + 0.5) / 12.0); acc += Art(hf, uv + vec2(cos(a), sin(a)) * rr / vec2(uTiming.w, 1.0)); } return acc / 12.0; }",
    "vec3 Bloom(float hf, vec2 uv, float r){ vec3 acc = vec3(0.0); for (int i = 0; i < 12; i++){ float a = float(i) * 2.39996;",
    "  float rr = r * sqrt((float(i) + 0.5) / 12.0); acc += max(Art(hf, uv + vec2(cos(a), sin(a)) * rr / vec2(uTiming.w, 1.0)) - 0.28, 0.0); } return acc / 12.0; }",
    "float Spread(vec2 uv){ vec2 q = (uv - uFeet.xy) * vec2(uTiming.w, 1.0); return length(vec2(q.x, q.y * 2.0)) * 0.68; }",
    // Light breathes in
    "float WaveEnd(){ return max(1.15, uFeet.w / 1.05 + 0.25); }",
    "float WaveFront(float t){ return (1.0 - pow(1.0 - t, 2.4)) * (WaveEnd() + 0.2) - 0.2; }",
    "float WaveBirth(float g){ return 1.0 - pow(1.0 - clamp((g + 0.2) / (WaveEnd() + 0.2), 0.0, 1.0), 1.0 / 2.4); }",
    "vec3 Glints(vec2 uv){ float t = uTiming.x; vec2 G = vec2(18.0, 13.5); vec2 c0 = floor(uv * G); vec3 acc = vec3(0.0);",
    "  for (int j = -1; j <= 1; j++){ for (int i = -1; i <= 1; i++){ vec2 c = c0 + vec2(float(i), float(j));",
    "    if (H1(c + 8.9) < 0.65) continue; vec2 pos = (c + 0.15 + 0.7 * H2(c + 3.3)) / G; float L = Lum(Art(0.5, pos));",
    "    if (L < 0.42) continue; float age = t - WaveBirth(Spread(pos) / 1.05) - 0.04 - 0.1 * H1(c + 1.7); float life = 0.22;",
    "    if (age <= 0.0 || age > life) continue; float k = sin(PI * age / life);",
    "    vec2 dd = (uv - pos) * vec2(uTiming.w, 1.0) / 0.0065;",
    "    float cr = exp(-dd.y * dd.y * 90.0) * exp(-abs(dd.x) * 2.2) + exp(-dd.x * dd.x * 90.0) * exp(-abs(dd.y) * 2.2);",
    "    float core = exp(-dot(dd, dd) * 6.0); acc += vec3(1.0, 0.96, 0.86) * (cr * 0.45 + core * 0.8) * k * min(L * 1.4, 1.0); } }",
    "  return acc; }",
    "vec3 LightsFlare(vec2 uv, vec3 col){ float t = uTiming.x; vec3 add = vec3(0.0); float lift = 0.0;",
    "  for (int i = 0; i < 4; i++){ vec4 L = uLights[i]; if (L.z <= 0.0) continue; float a = t - WaveBirth(Spread(L.xy) / 1.05);",
    "    if (a <= 0.0) continue; float env = smoothstep(0.0, 0.07, a) * exp(-max(a - 0.07, 0.0) * 4.2);",
    "    vec2 d = (uv - L.xy) * vec2(uTiming.w, 1.0); float w = exp(-dot(d, d) / (L.z * L.z));",
    "    vec3 lc = normalize(Art(0.5, L.xy) + 0.05) * 1.2; add += lc * w * env * 0.12; lift += w * env; }",
    "  return col * (1.0 + 0.24 * lift) + add; }",
    "vec3 LightBreathesIn(vec2 uv){ float t = uTiming.x; float aspect = uTiming.w;",
    "  float g = Spread(uv) / 1.05 + (Fbm(uv * vec2(aspect, 1.0) * 2.6) - 0.5) * 0.2; float fr = WaveFront(t);",
    "  float m = Falling(fr - 0.08, fr + 0.08, g); float fade = 1.0 - smoothstep(0.7, 1.0, t);",
    "  float ahead = exp(-Sq((g - fr - 0.1) / 0.12)) * fade;",
    "  vec3 a = mix(Art(0.0, uv), Blur(0.0, uv, 0.004), clamp(ahead * 0.55, 0.0, 1.0));",
    "  float behindDetail = exp(-Sq((fr - g - 0.08) / 0.16)) * fade;",
    "  vec3 b0 = Art(0.5, uv); vec3 b = b0 + (b0 - Blur(0.5, uv, 0.0025)) * 0.8 * behindDetail;",
    "  vec3 col = mix(a, b, m); float band = exp(-Sq((g - fr) / 0.14)) * fade;",
    "  float behind = Falling(-0.25, 0.0, g - fr) * exp(-max(fr - g, 0.0) * 4.0) * fade;",
    "  vec3 around = Blur(0.5, uv, 0.09) + Blur(0.5, uv, 0.03); vec3 lc = around / (Lum(around) + 0.02);",
    "  vec3 tint = clamp(mix(vec3(1.0), lc, 1.25), 0.35, 1.9);",
    "  col *= vec3(1.0) + (0.17 * band + 0.05 * behind) * tint;",
    "  col += tint * 0.88 * Bloom(0.5, uv, 0.022) * (0.85 * band + 0.25 * behind);",
    "  col = LightsFlare(uv, col); return col + 0.55 * Glints(uv); }",
    // Tarnish
    "float TarnishStart(){ return max(1.25, uFeet.w + 0.3); }",
    "float TarnishFront(float t){ return TarnishStart() - (t * t * (3.0 - 2.0 * t)) * (TarnishStart() + 0.3); }",
    "float LightsGutter(vec2 uv){ float t = uTiming.x; float dim = 0.0;",
    "  for (int i = 0; i < 4; i++){ vec4 L = uLights[i]; if (L.z <= 0.0) continue;",
    "    float e = clamp((TarnishStart() - Spread(L.xy)) / (TarnishStart() + 0.3), 0.0, 1.0);",
    "    float tb = 0.5 - sin(asin(1.0 - 2.0 * e) / 3.0); float a = t - tb + 0.06;",
    "    if (a <= 0.0 || a > 0.4) continue; float env = sin(PI * a / 0.4);",
    "    float flicker = 0.55 + 0.45 * Noise(vec2(uTiming.y * 14.0 + float(i) * 7.0, float(i)));",
    "    vec2 d = (uv - L.xy) * vec2(uTiming.w, 1.0); dim += exp(-dot(d, d) / (L.z * L.z * 1.3)) * env * flicker; }",
    "  return 1.0 - clamp(0.6 * dim, 0.0, 0.85); }",
    "vec3 Tarnish(vec2 uv){ float t = uTiming.x; float aspect = uTiming.w;",
    "  float g = Spread(uv) + (Fbm(uv * vec2(aspect, 1.0) * 3.2) - 0.5) * 0.3; float fr = TarnishFront(t);",
    "  float m = smoothstep(fr - 0.06, fr + 0.06, g); vec3 col = mix(Art(0.5, uv), Art(0.0, uv), m);",
    "  float fade = 1.0 - smoothstep(0.72, 1.0, t);",
    "  float tar = clamp(exp(-Sq((g - fr) / 0.3)) + 0.35 * smoothstep(0.0, 0.4, t) * (1.0 - m), 0.0, 1.0) * fade;",
    "  vec3 around = mix(Blur(0.5, uv, 0.009), Blur(0.0, uv, 0.009), m); float L = Lum(col);",
    "  float crevice = clamp((Lum(around) - L) * 7.0, 0.0, 1.0);",
    "  col *= 1.0 - clamp(tar * 1.4, 0.0, 1.0) * (0.75 * crevice);",
    "  col = mix(col, col * vec3(0.86, 0.82, 0.76), smoothstep(0.35, 0.75, L) * tar);",
    "  col = mix(col, Sepia(col) * vec3(0.98, 0.9, 0.78), clamp(tar * 0.85, 0.0, 1.0));",
    "  col *= 1.0 - 0.18 * tar;",
    "  float grain = Noise(uv * vec2(aspect, 1.0) * 520.0) - 0.5;",
    "  float specks = smoothstep(0.82, 0.95, Noise(uv * vec2(aspect, 1.0) * 180.0 + 11.0));",
    "  col += tar * (grain * 0.05 - specks * 0.05); return col * LightsGutter(uv); }",
    "bool IsWorld(vec2 uv){ return !(uv.x >= uPanel.x && uv.x < uPanel.z && uv.y >= uPanel.y && uv.y < uPanel.w); }",
    "void main(){ vec2 uv = vUv;",
    "  if (uTiming.z > 1.5){ gl_FragColor = vec4(Art(uShown * 0.5, uv), 1.0); return; }",
    "  bool toEnhanced = uTiming.z < 0.5;",
    "  if (!IsWorld(uv)){ bool second = uTiming.x >= 0.5; gl_FragColor = vec4(toEnhanced == second ? Art(0.5, uv) : Art(0.0, uv), 1.0); return; }",
    "  vec3 c = toEnhanced ? LightBreathesIn(uv) : Tarnish(uv);",
    "  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }"
  ].join("\n");

  var shown = 0;          // 0 the 1996 art, 1 Brutal Diablo
  var anim = null;        // {to, start}
  var gl = null, prog = null, U = {}, tex = null, poster = null, hasFrame = false, ctx2d = null;

  function setTag(which) {
    tag.textContent = NAMES[which];
    tag.className = "tag l" + (which ? " bd" : "");
    btn.setAttribute("aria-label", which ? bdT("Press H: switch to Diablo (1996)") : bdT("Press H: switch to Brutal Diablo"));
  }

  function initGL() {
    try { gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false }); } catch (e) { gl = null; }
    if (!gl) return false;
    function sh(type, src) {
      var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { if (window.console) console.warn(gl.getShaderInfoLog(s)); return null; }
      return s;
    }
    var vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) { gl = null; return false; }
    prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; return false; }
    gl.useProgram(prog);
    var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    ["uArt", "uTiming", "uFeet", "uPanel", "uLights", "uShown"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(U.uArt, 0);
    gl.uniform4f(U.uFeet, FEET[0], FEET[1], 0, farthestCorner());
    gl.uniform4f(U.uPanel, PANEL[0], PANEL[1], PANEL[2], PANEL[3]);
    var l = new Float32Array(16);
    LIGHTS.forEach(function (x, i) { l.set([x[0], x[1], x[2], 0], i * 4); });
    gl.uniform4fv(U.uLights, l);
    gl.viewport(0, 0, canvas.width, canvas.height);
    return true;
  }

  function upload(src) {
    try { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); hasFrame = true; } catch (e) { /* not ready */ }
  }

  function draw(now) {
    if (lastNow !== null) { clock += now - lastNow; if (anim && gl) watchFrame(now - lastNow); }
    lastNow = now;
    var mode = 2, t = 0;
    if (anim) {
      t = Math.min(1, (clock - anim.start) / LENGTH[anim.to]);
      mode = anim.to ? 0 : 1;
      if (t >= 0.5 && !anim.tagged) { anim.tagged = true; setTag(anim.to); }
      if (t >= 1) { shown = anim.to; anim = null; mode = 2; }
    }
    if (gl) {
      if (video.readyState >= 2) upload(video); else if (!hasFrame && poster && poster.complete && poster.naturalWidth) upload(poster);
      if (!hasFrame) return;
      gl.uniform4f(U.uTiming, t, clock / 1000, mode, ASPECT);
      gl.uniform1f(U.uShown, shown);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else if (ctx2d) {
      // A cut: the art each side of the switch's middle.
      var which = anim ? (t >= 0.5 ? anim.to : 1 - anim.to) : shown;
      var src = video.readyState >= 2 ? video : poster;
      if (!src) return;
      var w = src.videoWidth || src.naturalWidth, h = (src.videoHeight || src.naturalHeight) / 2;
      if (!w || !h) return;
      try { ctx2d.drawImage(src, 0, which * h, w, h, 0, 0, canvas.width, canvas.height); } catch (e) { /* not ready */ }
    }
  }

  var visible = false, looping = false, running = false;
  function loop(now) {
    looping = false;
    if (!running) lastNow = now;
    running = true;
    draw(now);
    if (anim || !video.paused) { looping = true; requestAnimationFrame(loop); } else running = false;
  }
  function kick() { if (!looping) { looping = true; requestAnimationFrame(loop); } }

  function press() {
    if (anim) return;
    pressed = true;
    anim = { to: 1 - shown, start: clock };
    if (started && !reduce && video.paused) video.play().catch(function () {});
    kick();
  }

  // The picture is drawn at the size it is shown (at most twice the screen's density), up to the recording's own
  // 960x720: the blend's blurs cost per pixel, and a phone has far fewer of them to draw.
  // Where the switch draws slower than about 22 frames a second, it draws fewer pixels from then on.
  var quality = 1, slowFrames = [];
  function watchFrame(dt) {
    if (quality < 0.5) return;
    slowFrames.push(dt);
    if (slowFrames.length < 6) return;
    var sorted = slowFrames.slice().sort(function (a, b) { return a - b; });
    slowFrames = [];
    if (sorted[3] > 45) { quality *= 0.7; fit(); }
  }
  function fit() {
    var w = canvas.clientWidth;
    if (!w) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cw = Math.round(Math.min(960, w * dpr) * quality), ch = Math.round(cw * 3 / 4);
    if (canvas.width === cw && canvas.height === ch) return;
    canvas.width = cw; canvas.height = ch;
    if (gl) gl.viewport(0, 0, cw, ch);
    if (!running) kick();
  }

  function useCut() {
    var fresh = canvas.cloneNode(false);
    canvas.parentNode.replaceChild(fresh, canvas);
    canvas = fresh;
    gl = null;
    ctx2d = canvas.getContext("2d");
    LENGTH = [1, 1];
    canvas.addEventListener("click", press);
    if (!running) kick();
  }
  if (initGL()) {
    canvas.addEventListener("click", press);
    canvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); useCut(); });
  } else useCut();
  root.classList.add("ready");
  fit();
  if ("ResizeObserver" in window) new ResizeObserver(fit).observe(root); else window.addEventListener("resize", fit);
  setTag(shown);
  poster = new Image();
  poster.onload = function () { kick(); };
  poster.src = root.dataset.poster;

  // The key pulses once, a moment after the picture first comes on screen, until it has been pressed.
  var hinted = false;
  function hint() {
    if (hinted || reduce) return;
    hinted = true;
    setTimeout(function () { if (!anim && !pressed) btn.classList.add("pulse"); }, 1200);
  }
  var pressed = false;
  btn.addEventListener("animationend", function () { btn.classList.remove("pulse"); });
  var started = false;
  function start() {
    if (!started) { started = true; video.src = root.dataset.src; video.load(); }
    if (!reduce) video.play().catch(function () {});
    kick();
  }
  video.addEventListener("playing", kick);
  video.addEventListener("loadeddata", kick);
  video.addEventListener("seeked", kick);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) start(); else video.pause(); });
    }, { rootMargin: "200px 0px", threshold: 0.1 }).observe(root);
    new IntersectionObserver(function (es) {
      es.forEach(function (e) { visible = e.isIntersecting; if (visible) hint(); });
    }, { threshold: 0.5 }).observe(root);
  } else { visible = true; start(); }

  btn.addEventListener("click", press);
  // H, as in the game (the key itself, whatever letter the layout gives it), while the picture is on screen and no
  // field has the keyboard.
  document.addEventListener("keydown", function (e) {
    if (e.code !== "KeyH" && e.key !== "h" && e.key !== "H") return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !visible) return;
    var el = document.activeElement;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    press();
  });
})();
