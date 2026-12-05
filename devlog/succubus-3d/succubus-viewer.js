// Succubus 3D viewer: a yaw-only turntable of the surfel model at the game's own camera (orthographic, 25.5 degrees
// up), the 14-frame stand playing, the zoom fixed so the figure with its wings fills the box.
//
//   const v = await SuccubusViewer.create(box, {model: 'model.bin', looks: {cleaned: 'boots_clean.bin'},
//                                               stills: 'stills/'});
//   v.setLook('cleaned' | 'base'); v.setShading('forward' | 'deferred'); v.destroy();
//
// WebGL2. Every frame's positions and rotations live on the GPU; the vertex shader blends the two frames around the
// current time. A worker depth-sorts the spots (radix sort) and only the order is uploaded. Each spot is drawn as a
// textured Gaussian (its colour is a quadratic across its own plane), front to back, into one half-float target at
// 2 x 2 supersampling ("forward": each spot lit in its own fragment). "deferred" keeps the reference renderer's
// order of operations (blend albedo, normal and highlight strength, then light) with three half-float targets. Without WebGL2 the box
// shows 32 stills to turn through. Drag (mouse, touch) and the left / right arrow keys turn the figure.
(function (global) {
'use strict';

const ELEV = 25.5, BG = [0.16, 0.16, 0.19], FPS = 12;
const PPU_MAX = 10;        // canvas px per world unit at most (2 x 2 supersampled: 20, the resolution the spots were culled at)
const PIX_MAX = 1.1e6;     // canvas pixels at most
const TEXW = 2048, SPW = 340;   // frame textures' width; spots per row of the spot texture (6 texels each)

// ------------------------------------------------------------------ the model file
let F16 = null;
function f16table() {
  if (F16) return F16;
  F16 = new Float32Array(65536);
  for (let h = 0; h < 65536; h++) { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    F16[h] = e === 0 ? s * m * Math.pow(2, -24) : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15); }
  return F16;
}
const TYPES = {'<i2': Int16Array, '<u2': Uint16Array, '<f2': Uint16Array, '<f4': Float32Array, '<u4': Uint32Array,
               '|i1': Int8Array, '|u1': Uint8Array, '<i4': Int32Array};
function readFile(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x43435553) throw new Error('not a model file');
  const hl = dv.getUint32(4, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  const base = 8 + hl, s = {};
  for (const [k, v] of Object.entries(h.sections)) {
    const T = TYPES[v.dtype]; if (!T) throw new Error('dtype ' + v.dtype);
    if (!v.planes) { s[k] = new T(buf, base + v.off, v.len / T.BYTES_PER_ELEMENT); continue; }
    // stored field-major (last axis first) as byte planes: undo both
    const b = T.BYTES_PER_ELEMENT, n = v.len / b, src = new Uint8Array(buf, base + v.off, v.len), fm = new Uint8Array(v.len);
    for (let j = 0; j < b; j++) { const o = j * n; for (let i = 0; i < n; i++) fm[i * b + j] = src[o + i]; }
    const L = v.shape.length > 1 ? v.shape[v.shape.length - 1] : 1, R = n / L, t = new T(fm.buffer), out = new T(n);
    for (let l = 0; l < L; l++) { const o = l * R; for (let r = 0; r < R; r++) out[r * L + l] = t[o + r]; }
    s[k] = out;
  }
  return {h, s};
}
const tf16 = u => { const t = f16table(), o = new Float32Array(u.length); for (let i = 0; i < u.length; i++) o[i] = t[u[i]]; return o; };
function decodeTex8(q, gs, st, block, idxOf) {
  // q (K, 15) int8, gs (B, 5) f16 bits, st static (N, 4) floats; idxOf(k) -> spot index for the scales
  const K = q.length / 15, g = tf16(gs), out = new Float32Array(K * 15);
  for (let k = 0; k < K; k++) {
    const i = idxOf(k), sa = st[4 * i], sb = st[4 * i + 1], b = (k / block | 0) * 5;
    const nrm = [sa, sb, sa * sa, sa * sb, sb * sb];
    for (let ch = 0; ch < 3; ch++) for (let t = 0; t < 5; t++)
      out[k * 15 + ch * 5 + t] = q[k * 15 + ch * 5 + t] / 127 * g[b + t] / nrm[t];
  }
  return out;
}
function decodeModel(buf) {
  const {h, s} = readFile(buf), N = h.n, F = h.frames, lo = h.lo, sp = h.span / 65535;
  const pos = new Float32Array(F * N * 3);
  if (s.pos) { for (let j = 0; j < F * N * 3; j++) pos[j] = lo[j % 3] + (s.pos[j] + 32768) * sp; }
  else {
    // frame 0, then per frame an 8-bit delta with an offset and a scale per block of spots and axis
    const p0 = s.pos0, d = s.dpos, dq = tf16(s.dq), dO = s.do, blk = h.motion_block, B = Math.ceil(N / blk);
    for (let j = 0; j < N * 3; j++) pos[j] = lo[j % 3] + (p0[j] + 32768) * sp;
    for (let f = 1; f < F; f++) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) {
      const j = 3 * i + c, q = ((f - 1) * B + (i / blk | 0)) * 3 + c;
      const u = p0[j] + dO[q] + d[(f - 1) * N * 3 + j] * dq[q];
      pos[f * N * 3 + j] = lo[c] + (u + 32768) * sp;
    }
  }
  const quat = new Float32Array(F * N * 4);
  if (s.rot) { for (let j = 0; j < F * N * 4; j++) quat[j] = s.rot[j] / 32767; }
  else {
    const r = s.rot3, k = Math.SQRT1_2;
    for (let j = 0; j < F * N; j++) {   // stored (N, F): spot i's frame f at i * F + f; out (F, N, 4)
      const f = j / N | 0, i = j % N;
      const u = r[i * F + f], big = u >>> 30, a = (((u >>> 20) & 1023) / 1023 * 2 - 1) * k, b = (((u >>> 10) & 1023) / 1023 * 2 - 1) * k,
        c = ((u & 1023) / 1023 * 2 - 1) * k, w = Math.sqrt(Math.max(0, 1 - a * a - b * b - c * c)), o = 4 * j;
      quat[o + big] = w; quat[o + (big + 1) % 4] = a; quat[o + (big + 2) % 4] = b; quat[o + (big + 3) % 4] = c;
    }
  }
  const st = tf16(s.static), basec = tf16(s.base);
  const tex = s.tex ? tf16(s.tex) : decodeTex8(s.tex8, s.gs, st, h.tex_block, k => k);
  return {h, N, F, pos, quat, st, base: basec, tex};
}
function decodeLook(buf, M) {
  // a look file: the spots it recolours (idx, in the model's order), their base colour and gradient
  const {h, s} = readFile(buf), idx = s.idx;
  const tex = s.tex ? tf16(s.tex) : decodeTex8(s.tex8, s.gs, M.st, h.tex_block, k => idx[k]);
  return {idx, base: tf16(s.base), tex};
}

// ------------------------------------------------------------------ depth order (radix sort, also run in a worker)
function sortSrc() {
  // order the spots front to back (ascending depth = dot(position, forward)), ties by index: an LSD radix sort on the
  // float depth's sortable bits, two 16-bit passes
  let P = null, N = 0, F = 0, keys = null, tmpK = null, idx = null, tmpI = null, cnt = null, fv = null, uv = null;
  function setup(pos, n, f) { P = pos; N = n; F = f; keys = new Uint32Array(N); tmpK = new Uint32Array(N); idx = new Uint32Array(N);
    tmpI = new Uint32Array(N); cnt = new Uint32Array(65536); fv = new Float32Array(1); uv = new Uint32Array(fv.buffer); }
  function order(fwd, fa, fb, t) {
    const a = fa * N * 3, b = fb * N * 3, s = 1 - t;
    for (let i = 0; i < N; i++) {
      const j = 3 * i;
      const x = P[a + j] * s + P[b + j] * t, y = P[a + j + 1] * s + P[b + j + 1] * t, z = P[a + j + 2] * s + P[b + j + 2] * t;
      fv[0] = x * fwd[0] + y * fwd[1] + z * fwd[2];
      const u = uv[0]; keys[i] = (u & 0x80000000) ? ~u >>> 0 : (u | 0x80000000) >>> 0; idx[i] = i;
    }
    for (let pass = 0; pass < 2; pass++) {
      const sh = pass * 16; cnt.fill(0);
      for (let i = 0; i < N; i++) cnt[(keys[i] >>> sh) & 0xffff]++;
      let sum = 0; for (let k = 0; k < 65536; k++) { const c = cnt[k]; cnt[k] = sum; sum += c; }
      for (let i = 0; i < N; i++) { const d = cnt[(keys[i] >>> sh) & 0xffff]++; tmpK[d] = keys[i]; tmpI[d] = idx[i]; }
      let t1 = keys; keys = tmpK; tmpK = t1; t1 = idx; idx = tmpI; tmpI = t1;
    }
    return idx;
  }
  return {setup, order};
}
const WORKER_SRC = 'const S = (' + sortSrc.toString() + ')();\n' +
  'onmessage = e => { const m = e.data; if (m.pos) { S.setup(m.pos, m.n, m.f); return; }\n' +
  '  const o = S.order(m.fwd, m.fa, m.fb, m.t); const out = o.slice(); postMessage({seq: m.seq, order: out}, [out.buffer]); };';

// ------------------------------------------------------------------ shaders
const VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 corner;
layout(location=1) in uint idx;
uniform sampler2D POS, ROT, SPOT;
uniform int N, fa, fb; uniform float ft;
uniform vec3 R0, R1, R2; uniform float f, cx, cy, W, H;
flat out vec3 conic; flat out float op; flat out vec2 ctr;
flat out vec3 base, gx, gy, hxx, hxy, hyy, nrm; flat out float spec;
vec3 rot(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.yzw, v); return v + q.x * t + cross(q.yzw, t); }
ivec2 at(int i) { return ivec2(i % ${TEXW}, i / ${TEXW}); }
void main() {
  int i = int(idx);
  vec3 pa = texelFetch(POS, at(fa * N + i), 0).xyz, pb = texelFetch(POS, at(fb * N + i), 0).xyz;
  vec4 qa = texelFetch(ROT, at(fa * N + i), 0), qb = texelFetch(ROT, at(fb * N + i), 0);
  if (dot(qa, qb) < 0.0) qb = -qb;
  vec3 mean = mix(pa, pb, ft);
  vec4 qn = normalize(mix(qa, qb, ft));
  int sx = (i % ${SPW}) * 6, sy = i / ${SPW};
  vec4 stat = texelFetch(SPOT, ivec2(sx, sy), 0);
  vec3 bs = texelFetch(SPOT, ivec2(sx + 1, sy), 0).rgb;
  vec4 t0 = texelFetch(SPOT, ivec2(sx + 2, sy), 0), t1 = texelFetch(SPOT, ivec2(sx + 3, sy), 0);
  vec4 t2 = texelFetch(SPOT, ivec2(sx + 4, sy), 0), t3 = texelFetch(SPOT, ivec2(sx + 5, sy), 0);
  vec3 a1 = rot(qn, vec3(1,0,0)), a2 = rot(qn, vec3(0,1,0)), a3 = rot(qn, vec3(0,0,1));
  mat3 Rc = mat3(R0.x, R1.x, R2.x, R0.y, R1.y, R2.y, R0.z, R1.z, R2.z);
  vec3 s = vec3(stat.x, stat.y, 1e-4);
  vec3 c1 = Rc * a1, c2 = Rc * a2, c3 = Rc * a3;
  float sxx = s.x*s.x*c1.x*c1.x + s.y*s.y*c2.x*c2.x + s.z*s.z*c3.x*c3.x;
  float sxy = s.x*s.x*c1.x*c1.y + s.y*s.y*c2.x*c2.y + s.z*s.z*c3.x*c3.y;
  float syy = s.x*s.x*c1.y*c1.y + s.y*s.y*c2.y*c2.y + s.z*s.z*c3.y*c3.y;
  float a = f*f*sxx + 0.3, b = f*f*sxy, c = f*f*syy + 0.3;
  float det = a*c - b*b;
  conic = vec3(c/det, -b/det, a/det);
  float mid = 0.5*(a+c), lam = mid + sqrt(max(mid*mid - det, 0.1));
  float rad = ceil(3.0 * sqrt(lam));
  vec3 pc = Rc * mean;
  ctr = vec2(f*pc.x + cx, f*pc.y + cy);
  op = stat.z;
  vec2 pix = ctr + corner * rad;
  gl_Position = vec4(2.0*pix.x/W - 1.0, 1.0 - 2.0*pix.y/H, 0.5, 1.0);
  if (op < 1.0/255.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  mat2 A2 = mat2(c1.x, c1.y, c2.x, c2.y);
  mat2 AtA = transpose(A2) * A2 + mat2(0.05, 0.0, 0.0, 0.05);
  mat2 M = inverse(AtA) * transpose(A2);
  vec3 n0 = a3; if (dot(n0, -R2) < 0.0) n0 = -n0;
  float tex[15] = float[15](t0.x,t0.y,t0.z,t0.w,t1.x,t1.y,t1.z,t1.w,t2.x,t2.y,t2.z,t2.w,t3.x,t3.y,t3.z);
  // the colour across the spot, in camera units about its centre: base + g . d + d' Hm d
  for (int ch = 0; ch < 3; ch++) {
    vec2 L = vec2(tex[ch*5+0], tex[ch*5+1]);
    mat2 Q = mat2(tex[ch*5+2], tex[ch*5+3]*0.5, tex[ch*5+3]*0.5, tex[ch*5+4]);
    vec2 g = transpose(M) * L;
    mat2 Hm = transpose(M) * Q * M;
    gx[ch] = g.x; gy[ch] = g.y; hxx[ch] = Hm[0][0]; hxy[ch] = Hm[1][0]; hyy[ch] = Hm[1][1];
  }
  base = bs; nrm = n0; spec = stat.w;
}`;
const FS = (deferred) => `#version 300 es
precision highp float;
flat in vec3 conic; flat in float op; flat in vec2 ctr;
flat in vec3 base, gx, gy, hxx, hxy, hyy, nrm; flat in float spec;
uniform float H, f, power, ambient, shin, clampAlb; uniform vec3 R0, R1, R2, Ld;
layout(location=0) out vec4 o0;
${deferred ? 'layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;' : ''}
void main() {
  vec2 p = vec2(gl_FragCoord.x, H - gl_FragCoord.y);
  vec2 d = p - ctr;
  float sg = 0.5*(conic.x*d.x*d.x + conic.z*d.y*d.y) + conic.y*d.x*d.y;
  float al = min(0.999, op * exp(-sg));
  if (sg < 0.0 || al < 1.0/255.0) discard;
  vec2 e = d / f;
  vec3 alb = base + gx*e.x + gy*e.y + hxx*e.x*e.x + 2.0*hxy*e.x*e.y + hyy*e.y*e.y;
${deferred ? `  o0 = vec4(alb * al, al); o1 = vec4(nrm * al, al); o2 = vec4(spec * al, 0.0, 0.0, al);` : `
  if (clampAlb > 0.5) alb = clamp(alb, 0.0, 1.0);
  vec3 right = R0, up = -R1, fwd = R2;
  vec3 ls = normalize(Ld.x*right + Ld.y*up - Ld.z*fwd);
  float diff = ambient + power * max(dot(nrm, ls), 0.0);
  vec3 hv = normalize(ls - fwd);
  float hi = power * pow(max(max(dot(nrm, hv), 0.0), 1e-6), shin);
  o0 = vec4((alb * diff + spec * hi) * al, al);`}
}`;
const VSQ = `#version 300 es
layout(location=0) in vec2 corner; void main(){ gl_Position = vec4(corner, 0.0, 1.0); }`;
// resolve: average the k x k subsamples of each canvas pixel (lighting them first when deferred) over the background
const FSR = (deferred) => `#version 300 es
precision highp float;
uniform sampler2D T0, T1, T2; uniform int k; uniform float tAlpha; uniform vec3 bg, R0, R1, R2, Ld; uniform float power, ambient, shin;
out vec4 o;
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy) * k;
  vec4 s = vec4(0.0);
  vec3 right = R0, up = -R1, fwd = R2;
  vec3 ls = normalize(Ld.x*right + Ld.y*up - Ld.z*fwd), hv = normalize(ls - fwd);
  for (int y = 0; y < k; y++) for (int x = 0; x < k; x++) {
    vec4 a = texelFetch(T0, ij + ivec2(x, y), 0);
${deferred ? `    vec4 b = texelFetch(T1, ij + ivec2(x, y), 0), c2 = texelFetch(T2, ij + ivec2(x, y), 0);
    float al = tAlpha > 0.5 ? 1.0 - a.a : a.a;
    vec3 alb = min(max(a.rgb, 0.0), vec3(al));
    vec3 n = b.rgb; float ln = length(n); n = ln > 1e-12 ? n / ln : vec3(0.0);
    float diff = ambient + power * max(dot(n, ls), 0.0);
    float hi = power * pow(max(max(dot(n, hv), 0.0), 1e-6), shin);
    s += vec4(alb * diff + c2.r * hi, al);` : `    s += vec4(a.rgb, tAlpha > 0.5 ? 1.0 - a.a : a.a);`}
  }
  s /= float(k * k);
  o = vec4(s.rgb + (1.0 - s.a) * bg, 1.0);
}`;

// ------------------------------------------------------------------ the viewer
function basis(yaw) {
  const p = yaw * Math.PI / 180, e = ELEV * Math.PI / 180, s = Math.sin(e), c = Math.cos(e), sp = Math.sin(p), cp = Math.cos(p);
  return {right: [cp, 0, -sp], up: [-s * sp, c, -s * cp], fwd: [-c * sp, -s, -c * cp]};
}
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

async function create(box, opt) {
  opt = Object.assign({fetchBin: u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.arrayBuffer(); }),
                       shading: 'deferred', order: 'b2f', fps: FPS, worker: true, ss: 2, dragSS: 'auto', yaw: 0}, opt || {});
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y;cursor:grab;outline:none;-webkit-user-select:none;user-select:none';
  canvas.tabIndex = 0; canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', opt.label || 'The Succubus, turnable: drag or use the left and right arrow keys');
  if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
  box.appendChild(canvas);
  const gl = canvas.getContext('webgl2', {antialias: false, alpha: false, premultipliedAlpha: false, depth: false, stencil: false,
                                          preserveDrawingBuffer: !!opt.preserve, powerPreference: 'high-performance'});
  if (!gl) { canvas.remove(); return stillsViewer(box, opt); }
  const t0 = performance.now();
  const B2F = opt.order === 'b2f';
  const st = {yaw: opt.yaw, phase: 0, play: true, dragging: false, cw: 0, ch: 0, dirty: true, seq: 0, got: -1, pending: false,
              look: 'base', shading: opt.shading, drawing: true, last: performance.now(), raf: 0, visible: true, keyDir: 0, frameMs: [], stats: {}};
  // targets: RGBA16F if renderable (blending on half float is core once renderable), else RGBA8
  const hf = opt.noFloat ? null : (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  let TFMT = hf ? gl.RGBA16F : gl.RGBA8;
  if (opt.target32 && hf && gl.getExtension('EXT_float_blend')) TFMT = gl.RGBA32F;   // diagnosis only
  st.stats.target = {[gl.RGBA16F]: 'RGBA16F', [gl.RGBA8]: 'RGBA8', [gl.RGBA32F]: 'RGBA32F'}[TFMT];
  if (!hf && st.shading === 'deferred') st.shading = 'forward';
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return {p, u}; };
  const P = {fwd: prog(VS, FS(false)), def: prog(VS, FS(true)), rf: prog(VSQ, FSR(false)), rd: prog(VSQ, FSR(true))};

  // ---- data
  const mbuf = await opt.fetchBin(opt.model);
  const tFetch = performance.now();
  const M = decodeModel(mbuf);
  const tLoad = performance.now();
  const {N, F} = M, fr = M.h.framing;
  const tex2d = (fmt, w, h, type, data) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
    if (data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t; };
  const rows = Math.ceil(F * N / TEXW), p4 = new Float32Array(TEXW * rows * 4);
  for (let j = 0; j < F * N; j++) { p4[4 * j] = M.pos[3 * j]; p4[4 * j + 1] = M.pos[3 * j + 1]; p4[4 * j + 2] = M.pos[3 * j + 2]; }
  const posT = tex2d(gl.RGBA32F, TEXW, rows, gl.FLOAT, p4);
  const q4 = new Float32Array(TEXW * rows * 4); q4.set(M.quat);
  const rotT = tex2d(gl.RGBA32F, TEXW, rows, gl.FLOAT, q4);
  const srows = Math.ceil(N / SPW), spot = new Float32Array(SPW * 6 * srows * 4);
  const looks = {base: {base: M.base, tex: M.tex}};
  function fillSpots(lk) {
    const L = looks[lk];
    for (let i = 0; i < N; i++) {
      const o = ((i / SPW | 0) * SPW * 6 + (i % SPW) * 6) * 4;
      spot[o] = M.st[4 * i]; spot[o + 1] = M.st[4 * i + 1]; spot[o + 2] = M.st[4 * i + 2]; spot[o + 3] = M.st[4 * i + 3];
      spot[o + 4] = M.base[3 * i]; spot[o + 5] = M.base[3 * i + 1]; spot[o + 6] = M.base[3 * i + 2];
      for (let k = 0; k < 15; k++) spot[o + 8 + k] = M.tex[15 * i + k];
    }
    if (L.idx) for (let k = 0; k < L.idx.length; k++) {
      const i = L.idx[k], o = ((i / SPW | 0) * SPW * 6 + (i % SPW) * 6) * 4;
      spot[o + 4] = L.base[3 * k]; spot[o + 5] = L.base[3 * k + 1]; spot[o + 6] = L.base[3 * k + 2];
      for (let j = 0; j < 15; j++) spot[o + 8 + j] = L.tex[15 * k + j];
    }
  }
  fillSpots('base');
  const spotT = tex2d(gl.RGBA32F, SPW * 6, srows, gl.FLOAT, spot);
  for (const [name, url] of Object.entries(opt.looks || {})) {
    looks[name] = {url, data: null};
  }
  async function setLook(name) {
    if (!looks[name]) return false;
    if (looks[name].url && !looks[name].idx) { const d = decodeLook(await opt.fetchBin(looks[name].url), M); Object.assign(looks[name], d); }
    fillSpots(name); gl.bindTexture(gl.TEXTURE_2D, spotT);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPW * 6, srows, gl.RGBA, gl.FLOAT, spot);
    st.look = name; st.dirty = true; return true;
  }

  // ---- geometry: one quad, one index per spot (the depth order)
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const ordB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ordB); gl.bufferData(gl.ARRAY_BUFFER, N * 4, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
  const vaoQ = gl.createVertexArray(); gl.bindVertexArray(vaoQ);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  // ---- sorting: a worker when possible, else here
  const local = sortSrc(); local.setup(M.pos, N, F);
  let worker = null;
  if (opt.worker) {
    try {
      const url = URL.createObjectURL(new Blob([WORKER_SRC], {type: 'text/javascript'}));
      worker = new Worker(url); URL.revokeObjectURL(url);
      worker.postMessage({pos: M.pos.slice(), n: N, f: F});
      worker.onmessage = e => { if (e.data.seq < st.got) return; st.got = e.data.seq; st.pending = false;
        gl.bindBuffer(gl.ARRAY_BUFFER, ordB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, e.data.order); st.orderKey = st.reqKey; st.dirty = true; };
      worker.onerror = () => { worker = null; };
    } catch (e) { worker = null; }
  }
  st.stats.worker = !!worker;
  const timeOf = ph => { const fa = Math.floor(ph) % F, t = ph - Math.floor(ph); return {fa, fb: (fa + 1) % F, t}; };
  function requestOrder(yaw, ph, sync) {
    const {fa, fb, t} = timeOf(ph), key = yaw + ',' + ph;
    const fwd = B2F ? basis(yaw).fwd.map(v => -v) : basis(yaw).fwd;
    if (st.orderKey === key) return;
    if (worker && !sync) { if (st.pending) { st.wantKey = key; return; } st.pending = true; st.reqKey = key;
      worker.postMessage({fwd, fa, fb, t, seq: ++st.seq}); return; }
    const o = local.order(fwd, fa, fb, t); gl.bindBuffer(gl.ARRAY_BUFFER, ordB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o); st.orderKey = key;
  }

  // ---- render targets
  const T = {w: 0, h: 0, t: [], fb: null, n: 0};
  function targets(w, h, n) {
    if (T.w === w && T.h === h && T.n === n) return;
    for (const t of T.t) gl.deleteTexture(t);
    T.w = w; T.h = h; T.n = n; T.t = [];
    // the highlight strength needs one channel: back to front only the fragment's own alpha weighs the blend, so an
    // R16F target holds it (front to back reads each target's stored alpha: RGBA)
    const fm = i => (i === 2 && B2F && TFMT === gl.RGBA16F) ? gl.R16F : TFMT;
    for (let i = 0; i < n; i++) T.t.push(tex2d(fm(i), w, h));
    if (!T.fb) T.fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb);
    for (let i = 0; i < 3; i++) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, T.t[i] || null, 0);
    gl.drawBuffers([0, 1, 2].slice(0, n).map(i => gl.COLOR_ATTACHMENT0 + i));
    const bpp = f => ({[gl.RGBA8]: 4, [gl.RGBA16F]: 8, [gl.R16F]: 2, [gl.RGBA32F]: 16})[f];
    st.stats.targetBytes = w * h * [0, 1, 2].slice(0, n).reduce((a, i) => a + bpp(fm(i)), 0);
  }

  // ---- framing: the figure with its wings (over every yaw and frame) fits the box
  const fit = (cw, ch) => Math.min(cw / (2 * fr.xhalf * fr.margin), ch / ((fr.top - fr.bot) * fr.margin));
  const centre = () => [fr.axis[0], (fr.top + fr.bot) / 2 / Math.cos(ELEV * Math.PI / 180) + fr.cy, fr.axis[1]];

  // draw at an explicit camera: {yaw, phase, W, H, ppu (canvas px a unit), c, ss}
  function render(cam) {
    const W = cam.W, H = cam.H, k = cam.ss, TW = W * k, TH = H * k, def = st.shading === 'deferred';
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    targets(TW, TH, def ? 3 : 1);
    const {fa, fb, t} = timeOf(cam.phase), {right, up, fwd} = basis(cam.yaw);
    const R0 = right, R1 = up.map(v => -v), R2 = fwd, f = cam.ppu * k, c = cam.c;
    const cx = TW / 2 - f * dot3(c, right), cy = TH / 2 + f * dot3(c, up), Lt = M.h.light;
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); gl.viewport(0, 0, TW, TH);
    // front to back; each target's alpha holds the transmittance left (cleared to 1), so the weights keep their
    // relative precision in half float: rgb += src.rgb * T, T *= 1 - src.a. (B2F: back to front, "over".)
    for (let i = 0; i < T.n; i++) gl.clearBufferfv(gl.COLOR, i, [0, 0, 0, B2F ? 0 : 1]);
    gl.enable(gl.BLEND);
    if (B2F) gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    const pr = def ? P.def : P.fwd, u = pr.u; gl.useProgram(pr.p); gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, posT); gl.uniform1i(u.POS, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, rotT); gl.uniform1i(u.ROT, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, spotT); gl.uniform1i(u.SPOT, 2);
    gl.uniform1i(u.N, N); gl.uniform1i(u.fa, fa); gl.uniform1i(u.fb, fb); gl.uniform1f(u.ft, t);
    gl.uniform3fv(u.R0, R0); gl.uniform3fv(u.R1, R1); gl.uniform3fv(u.R2, R2);
    gl.uniform1f(u.f, f); gl.uniform1f(u.cx, cx); gl.uniform1f(u.cy, cy); gl.uniform1f(u.W, TW); gl.uniform1f(u.H, TH);
    if (!def) { gl.uniform3fv(u.Ld, Lt.dir); gl.uniform1f(u.power, Lt.power); gl.uniform1f(u.ambient, Lt.ambient);
      gl.uniform1f(u.shin, Lt.shininess); gl.uniform1f(u.clampAlb, opt.clampAlb === false ? 0 : 1); }
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    const rp = def ? P.rd : P.rf; gl.useProgram(rp.p); gl.bindVertexArray(vaoQ);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.t[0]); gl.uniform1i(rp.u.T0, 0);
    if (def) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.t[1]); gl.uniform1i(rp.u.T1, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, T.t[2]); gl.uniform1i(rp.u.T2, 2);
      gl.uniform3fv(rp.u.R0, R0); gl.uniform3fv(rp.u.R1, R1); gl.uniform3fv(rp.u.R2, R2); gl.uniform3fv(rp.u.Ld, Lt.dir);
      gl.uniform1f(rp.u.power, Lt.power); gl.uniform1f(rp.u.ambient, Lt.ambient); gl.uniform1f(rp.u.shin, Lt.shininess); }
    gl.uniform1i(rp.u.k, k); gl.uniform3fv(rp.u.bg, BG); gl.uniform1f(rp.u.tAlpha, B2F ? 0 : 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
  }

  // ---- the live view
  function size() {
    const r = box.getBoundingClientRect(); st.cw = Math.max(1, r.width); st.ch = Math.max(1, r.height);
    const ppuCss = fit(st.cw, st.ch), dpr = global.devicePixelRatio || 1;
    st.dpr = Math.max(0.25, Math.min(dpr, PPU_MAX / ppuCss, Math.sqrt(PIX_MAX / (st.cw * st.ch)))) * (st.level >= 3 ? 0.7 : 1);
    st.W = Math.max(1, Math.round(st.cw * st.dpr)); st.H = Math.max(1, Math.round(st.ch * st.dpr));
    st.ppu = ppuCss * st.W / st.cw; st.dirty = true;
  }
  // quality governor, for slow GPUs: the interval between drawn frames while the figure moves (animation or a turn)
  // is averaged; above SLOW ms it steps down one level and never back up (until the box is resized):
  //   0  2 x 2 supersampled at every display frame      1  the same, the animation drawn at 30 fps at most
  //   2  1 x 1 while moving, 2 x 2 when still            3  as 2 with 0.7 of the canvas resolution
  // While dragging at level 0 or 1, a 2 x 2 frame that is too slow drops to 1 x 1 until the drag ends.
  const SLOW = 45;
  let lowSS = false;
  st.level = opt.level || 0; st.avg = 0; st.nAvg = 0; st.lastDraw = 0;
  function frame(now) {
    st.raf = 0;
    const dt = Math.min(0.1, (now - st.last) / 1000); st.last = now;
    if (st.play) { st.phase = (st.phase + dt * opt.fps) % F; st.dirty = true; }
    if (st.keyDir) { st.yaw += st.keyDir * 120 * dt; st.dirty = true; }
    const moving = st.play || st.dragging || st.keyDir !== 0;
    let draw = st.dirty && st.visible && st.drawing;
    if (draw && st.level >= 1 && st.play && !st.dragging && !st.keyDir && now - st.lastDraw < 32) draw = false;
    if (draw) {
      requestOrder(st.yaw, st.phase, !worker);
      const ss = (st.level >= 2 && moving) || (st.dragging && lowSS) ? 1 : opt.ss;
      const a = performance.now();
      render({yaw: st.yaw, phase: st.phase, W: st.W, H: st.H, ppu: st.ppu, c: centre(), ss});
      const ms = performance.now() - a;
      st.frameMs.push(ms); if (st.frameMs.length > 60) st.frameMs.shift(); st.stats.drawn = (st.stats.drawn || 0) + 1;
      const iv = Math.min(500, now - st.lastDraw);
      if (moving && st.wasMoving && st.lastDraw) {
        st.avg = st.nAvg ? st.avg * 0.9 + iv * 0.1 : iv; st.nAvg++;
        if (opt.dragSS === 'auto' && st.dragging && ss > 1 && iv > SLOW) lowSS = true;
        if (opt.adapt !== false && st.avg > SLOW && st.level < 3 && (st.nAvg > 20 || st.nAvg * st.avg > 1500)) {
          st.level++; st.nAvg = 0; st.avg = 0; if (st.level === 3) size();
        }
      }
      st.lastDraw = now; st.wasMoving = moving; st.stats.level = st.level; st.stats.ss = ss; st.stats.avgIntervalMs = st.avg;
      st.dirty = false;
      if (!st.first) { st.first = performance.now() - t0; st.stats.firstFrameMs = st.first; if (opt.onFirst) opt.onFirst(st.first); }
    }
    if (opt.onFrame) opt.onFrame(st.yaw, st.phase);
    if (st.visible && (st.play || st.dirty || st.keyDir || st.pending)) st.raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!st.raf && st.visible) { st.last = performance.now(); st.raf = requestAnimationFrame(frame); } };

  // ---- input: horizontal drag turns (vertical drag scrolls the page on touch), arrow keys turn
  let drag = null;
  const inp = opt.inputEl || canvas;
  if (inp !== canvas) { inp.style.touchAction = 'pan-y'; canvas.style.pointerEvents = 'none'; }
  inp.addEventListener('pointerdown', e => { if (e.button > 0) return; drag = {x: e.clientX, id: e.pointerId};
    try { inp.setPointerCapture(e.pointerId); } catch (_) {} st.dragging = true; inp.style.cursor = 'grabbing'; });
  const up = e => { if (drag && e.pointerId === drag.id) { drag = null; st.dragging = false; lowSS = false; inp.style.cursor = 'grab'; st.dirty = true; kick(); } };
  inp.addEventListener('pointerup', up); inp.addEventListener('pointercancel', up);
  inp.addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x; drag.x = e.clientX; if (dx) { st.yaw -= dx * 0.4; st.dirty = true; kick(); } });
  const keyTarget = opt.keyTarget || canvas;
  keyTarget.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable]'))) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); st.keyDir = e.key === 'ArrowLeft' ? 1 : -1; kick(); }
  });
  keyTarget.addEventListener('keyup', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') st.keyDir = 0; });
  canvas.addEventListener('blur', () => { st.keyDir = 0; });
  const ro = new ResizeObserver(() => { const w = st.cw, h = st.ch; size();
    if (Math.abs(st.cw - w) > 1 || Math.abs(st.ch - h) > 1) { st.level = opt.level || 0; st.nAvg = 0; size(); } kick(); });
  ro.observe(box);
  const io = 'IntersectionObserver' in global ? new IntersectionObserver(es => { st.visible = es[0].isIntersecting; if (st.visible) kick(); }) : null;
  if (io) io.observe(box);
  const vis = () => { st.visible = !document.hidden; if (st.visible) kick(); };
  document.addEventListener('visibilitychange', vis);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); st.visible = false; });

  size();
  requestOrder(st.yaw, st.phase, true);
  st.stats.createdAt = t0; st.stats.fetchMs = tFetch - t0; st.stats.decodeMs = tLoad - tFetch; st.stats.n = N;
  st.stats.uploadMs = performance.now() - tLoad;
  st.stats.gpuBytes = (p4.byteLength + q4.byteLength + spot.byteLength + N * 4);
  kick();

  const api = {
    canvas, gl, N, stats: st.stats, model: M,
    setLook, looks: () => Object.keys(looks),
    setShading(s) { if (s === 'deferred' && !hf) return false; st.shading = s; st.dirty = true; kick(); return true; },
    get shading() { return st.shading; },
    setPlay(p) { st.play = !!p; kick(); }, get playing() { return st.play; },
    // false: keep time, input and onFrame running but draw nothing (another renderer shows the frame)
    setDrawing(d) { st.drawing = !!d; canvas.style.visibility = d ? 'visible' : 'hidden'; st.dirty = true; kick(); },
    get fps() { return opt.fps; }, set fps(v) { opt.fps = v; },
    get yaw() { return st.yaw; }, set yaw(v) { st.yaw = v; st.dirty = true; kick(); },
    get phase() { return st.phase; }, set phase(v) { st.phase = v; st.dirty = true; kick(); },
    get size() { return {cw: st.cw, ch: st.ch, W: st.W, H: st.H, dpr: st.dpr, ppu: st.ppu}; },
    centre: () => centre(),
    get quality() { return {level: st.level, ss: st.stats.ss, intervalMs: st.avg, dpr: st.dpr, W: st.W, H: st.H}; },
    setLevel(l) { st.level = l; st.nAvg = 0; size(); kick(); },
    // tests: draw synchronously at a camera; framing defaults to the live one
    renderAt(cam) { cam = Object.assign({W: st.W, H: st.H, ppu: st.ppu, c: centre(), ss: opt.ss, phase: 0, yaw: 0}, cam);
      requestOrder(cam.yaw, cam.phase, true); render(cam); },
    // timing: n draws at the live framing, each followed by a 1-pixel read (waits for the GPU). cam.turn: the yaw
    // moves 3 degrees a draw; cam.animate: the time moves 0.2 frame a draw; cam.sort: sort on this thread each draw
    bench(n, cam) { cam = cam || {}; const ts = [], px = new Uint8Array(4);
      for (let i = 0; i < n; i++) {
        const c = Object.assign({W: st.W, H: st.H, ppu: st.ppu, c: centre(), ss: opt.ss}, cam,
          {yaw: (cam.yaw || 0) + (cam.turn ? i * 3 : 0), phase: ((cam.phase || 0) + (cam.animate ? i * 0.2 : 0)) % F});
        const a = performance.now();
        if (cam.sort) requestOrder(c.yaw, c.phase, true);
        render(c); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ts.push(performance.now() - a); }
      ts.sort((a, b) => a - b); return {median: ts[n >> 1], mean: ts.reduce((a, b) => a + b, 0) / n, p90: ts[Math.floor(n * 0.9)]}; },
    sortMs(n) { const a = performance.now(); for (let i = 0; i < n; i++) local.order(basis(i * 7).fwd, 0, 1, 0.5); return (performance.now() - a) / n; },
    frameTimes() { return st.frameMs.slice(); },
    destroy() { ro.disconnect(); if (io) io.disconnect(); document.removeEventListener('visibilitychange', vis); if (worker) worker.terminate();
      if (st.raf) cancelAnimationFrame(st.raf); st.visible = false; canvas.remove(); },
  };
  return api;
}

// ------------------------------------------------------------------ no WebGL2: the stills
function stillsViewer(box, opt) {
  const n = opt.stillsCount || 32, base = opt.stills || 'stills/';
  const img = document.createElement('img');
  img.alt = 'The Succubus, turnable: drag or use the left and right arrow keys';
  img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;touch-action:pan-y;cursor:grab;-webkit-user-select:none;user-select:none';
  img.draggable = false; img.tabIndex = 0;
  if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
  box.appendChild(img);
  let yaw = opt.yaw || 0, drag = null;
  const src = i => (opt.stillUrl ? opt.stillUrl(i) : base + 'yaw_' + String(i).padStart(2, '0') + '.webp');
  const show = () => { const i = ((Math.round(yaw / (360 / n)) % n) + n) % n; const s = src(i); if (img.getAttribute('src') !== s) img.src = s; };
  for (let i = 0; i < n; i++) { const p = new Image(); p.src = src(i); }
  img.addEventListener('pointerdown', e => { drag = {x: e.clientX, id: e.pointerId}; try { img.setPointerCapture(e.pointerId); } catch (_) {} });
  img.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) { yaw -= (e.clientX - drag.x) * 0.4; drag.x = e.clientX; show(); } });
  img.addEventListener('pointerup', () => { drag = null; }); img.addEventListener('pointercancel', () => { drag = null; });
  img.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') { yaw += 360 / n; show(); e.preventDefault(); }
    if (e.key === 'ArrowRight') { yaw -= 360 / n; show(); e.preventDefault(); } });
  show();
  return {stills: true, canvas: img, stats: {stills: true}, setLook() { return false; }, setShading() { return false; }, setPlay() {},
          looks: () => ['base'], destroy() { img.remove(); }};
}

global.SuccubusViewer = {create, decodeModel, readFile, ELEV};
})(typeof window !== 'undefined' ? window : globalThis);
