// toon-cast.js — 코드로만 만든 만화풍 3D 인물. three.js 하나만 쓴다.
// 구조: 수학 도우미 → 형상 도구 → 프리셋 → 재질(셀 셰이딩·얼굴) → 몸 만들기 → 동작 → createCharacter
// 규칙: 단위 미터, 정면 +Z, 인물의 왼쪽 = +X. 묶음 자세(bind)는 팔을 내리고 손바닥이 몸을 보는 차렷이며 모든 뼈의 회전이 0이다.
import * as THREE from 'three';

const { PI, sin, cos, abs, min, max, sqrt, pow, atan2, exp, floor, hypot } = Math;
const TAU = PI * 2;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const frac = (x) => x - floor(x);
const hash = (i) => frac(sin(i * 91.7 + 13.1) * 9341.37);   // 고정된 흐트러짐(난수 아님)
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// 표 [[x, 값...], ...]를 넘침 없이 잇는 단조 3차 보간
function curve(tab) {
  const n = tab.length, m = tab[0].length - 1, X = tab.map((r) => r[0]);
  const T = [];
  for (let c = 1; c <= m; c++) {
    const d = [], s = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) d.push((tab[i + 1][c] - tab[i][c]) / (X[i + 1] - X[i]));
    s[0] = d[0]; s[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) s[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
    T.push(s);
  }
  const f = (x) => {
    x = clamp(x, X[0], X[n - 1]);
    let i = 0; while (i < n - 2 && x > X[i + 1]) i++;
    const h = X[i + 1] - X[i], t = (x - X[i]) / h, a = t * t * (3 - 2 * t), b = t * (1 - t) * (1 - t) * h, c = -t * t * (1 - t) * h;
    return T.map((s, k) => tab[i][k + 1] * (1 - a) + tab[i + 1][k + 1] * a + s[i] * b + s[i + 1] * c);
  };
  f.lo = X[0]; f.hi = X[n - 1];
  return f;
}

/* ───────────────────────── 형상 도구 ───────────────────────── */

// rows×cols 격자. fn(i,j) → [x,y,z]. wrap이면 마지막 열이 첫 열로 이어진다.
function grid(rows, cols, fn, wrap = false) {
  const P = [], I = [];
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const p = fn(i, j); P.push(p[0], p[1], p[2]); }
  const nc = wrap ? cols : cols - 1;
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < nc; j++) {
    const a = i * cols + j, b = i * cols + (j + 1) % cols, c = a + cols, d = b + cols;
    I.push(a, b, c, b, d, c);
  }
  return { P, I, rows, cols };
}

class Mesher {
  constructor(boneIndex) { this.bi = boneIndex; this.p = []; this.n = []; this.c = []; this.si = []; this.sw = []; this.fx = []; this.uv = []; this.ix = []; }
  // o: color, skin(x,y,z,i,j)→[[뼈,무게]..], mat(0옷 1피부 2머리 3광택), ao, line(외곽선 배율), from(바깥 방향 기준점), normal, face
  add(part, o) {
    const { P, I, cols } = part, nv = P.length / 3, base = this.p.length / 3;
    const key = new Map(), rep = new Int32Array(nv);
    for (let i = 0; i < nv; i++) {
      const k = Math.round(P[i * 3] * 2e5) + ',' + Math.round(P[i * 3 + 1] * 2e5) + ',' + Math.round(P[i * 3 + 2] * 2e5);
      if (!key.has(k)) key.set(k, i); rep[i] = key.get(k);
    }
    const N = new Float64Array(nv * 3), G = [0, 0, 0];
    for (let i = 0; i < nv; i++) { G[0] += P[i * 3] / nv; G[1] += P[i * 3 + 1] / nv; G[2] += P[i * 3 + 2] / nv; }
    const f = o.from || G; let vol = 0; const tri = [];
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      if (rep[a] === rep[b] || rep[b] === rep[c] || rep[a] === rep[c]) continue;   // 찌그러진 삼각형은 버린다
      const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
      const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (const v of [a, b, c]) { const r = rep[v] * 3; N[r] += x; N[r + 1] += y; N[r + 2] += z; }
      vol += x * (P[a * 3] - f[0]) + y * (P[a * 3 + 1] - f[1]) + z * (P[a * 3 + 2] - f[2]);
      tri.push(a, b, c);
    }
    const s = vol < 0 ? -1 : 1;
    for (let i = 0; i < nv; i++) {
      const r = rep[i] * 3, l = hypot(N[r], N[r + 1], N[r + 2]) || 1, gi = floor(i / cols), gj = i % cols;
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      let nn = [s * N[r] / l, s * N[r + 1] / l, s * N[r + 2] / l];
      if (o.normal) nn = o.normal(x, y, z, nn, gi, gj);
      this.p.push(x, y, z); this.n.push(...nn);
      const c = typeof o.color === 'function' ? o.color(gi, gj, x, y, z) : o.color; this.c.push(c[0], c[1], c[2]);
      const ao = typeof o.ao === 'function' ? o.ao(gi, gj, x, y, z) : o.ao || 0;
      const ln = typeof o.line === 'function' ? o.line(gi, gj) : o.line ?? 1;
      this.fx.push(ao, o.mat || 0, typeof o.gloss === 'function' ? o.gloss(gi, gj) : o.gloss || 0, ln);
      if (o.face) this.uv.push(...o.face(x, y, z));
      let w = typeof o.skin === 'function' ? o.skin(x, y, z, gi, gj) : [[o.skin, 1]];
      w = w.filter((e) => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const tot = w.reduce((q, e) => q + e[1], 0);
      for (let k = 0; k < 4; k++) { this.si.push(w[k] ? this.bi[w[k][0]] : 0); this.sw.push(w[k] ? w[k][1] / tot : 0); if (w[k] && this.bi[w[k][0]] === undefined) throw new Error('뼈 없음 ' + w[k][0]); }
    }
    for (let t = 0; t < tri.length; t += 3) this.ix.push(base + tri[t], base + tri[t + (s > 0 ? 1 : 2)], base + tri[t + (s > 0 ? 2 : 1)]);
  }
  build() {
    const g = new THREE.BufferGeometry(), F = (a, k) => new THREE.Float32BufferAttribute(a, k);
    g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3)); g.setAttribute('color', F(this.c, 3));
    g.setAttribute('aFx', F(this.fx, 4)); if (this.uv.length) g.setAttribute('aFace', F(this.uv, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', F(this.sw, 4));
    g.setIndex(this.ix);
    // 외곽선용: 같은 꼭짓점을 쓰되 선이 필요 없는 조각(주름·단추·손톱)은 뺀다
    const l = new THREE.BufferGeometry(), li = [];
    for (let t = 0; t < this.ix.length; t += 3) { const [a, b, c] = [this.ix[t], this.ix[t + 1], this.ix[t + 2]]; if (this.fx[a * 4 + 3] + this.fx[b * 4 + 3] + this.fx[c * 4 + 3] > 0.01) li.push(a, b, c); }
    for (const n in g.attributes) l.setAttribute(n, g.attributes[n]); l.setIndex(li);
    return [g, l];
  }
}

// 초타원 단면을 높이표로 쌓은 몸통/머리 표면. 표: [y, 반너비, 앞깊이, 뒤깊이, 중심z, 지수]
class Surface {
  constructor(tab) { this.f = curve(tab); this.lo = this.f.lo; this.hi = this.f.hi; }
  // 어깨처럼 눕는 면에서는 옷감이 옆으로만이 아니라 위로도 떠야 겹이 서로 뚫지 않는다
  lift(y) { const d = 0.004; return clamp((this.f(y - d)[0] - this.f(y + d)[0]) / (2 * d) * 0.32, 0, 0.62) * sm(this.hi, this.hi - 0.012, y); }
  at(y, th, off = 0) {
    const y_ = off > 0 ? y + off * this.lift(y) : y, [w, f, b, cz, n] = this.f(y), s = sin(th), c = cos(th), e = 2 / n;
    return [(w + off) * Math.sign(s) * pow(abs(s), e), y_, cz + ((c > 0 ? f : b) + off) * Math.sign(c) * pow(abs(c), e)];
  }
  // 1보다 작으면 안쪽. 바깥으로의 배율로도 쓴다
  rho(x, y, z, off = 0) {
    if (off > 0) y -= off * this.lift(y - off * 0.4);
    if (y > this.hi + off || y < this.lo - off) return 9;
    const [w, f, b, cz, n] = this.f(y), d = z - cz;
    return pow(pow(abs(x) / (w + off + 1e-6), n) + pow(abs(d) / ((d > 0 ? f : b) + off + 1e-6), n), 1 / n);
  }
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
// 점들을 지나는 부드러운 곡선에서 N+1개를 뽑는다
function spline(pts, N) { const c = new THREE.CatmullRomCurve3(pts.map((p) => V(...p)), false, 'centripetal'); const o = []; for (let i = 0; i <= N; i++) o.push(c.getPoint(i / N)); return o; }

// 머리카락 한 덩어리: 길을 따라가는 렌즈 단면. out(p)=바깥 방향
function clump(pts, wid, thick, out, { N = 9, K = 7, root = 0.55, peak = 0.35, tip = 0.02, twist = 0, sharp = 1.45 } = {}) {
  const C = spline(pts, N), T = V(), O = V(), B = V();
  return grid(N + 1, K, (i, j) => {
    const s = i / N, p = C[i];
    T.subVectors(C[min(N, i + 1)], C[max(0, i - 1)]).normalize();
    O.set(...out(p)).addScaledVector(T, -O.dot(T)).normalize(); B.crossVectors(T, O);
    const shape = s < peak ? lerp(root, 1, sm(0, peak, s)) : lerp(1, tip, pow((s - peak) / (1 - peak), sharp));
    const a = j / K * TAU, w = wid * shape * cos(a), h = thick * (0.35 + 0.65 * shape) * (s > 0.97 ? tip : 1) * (sin(a) > 0 ? sin(a) : 0.45 * sin(a));
    const tw = twist * s;
    return [p.x + B.x * (w * cos(tw)) + O.x * (h + w * sin(tw)), p.y + B.y * (w * cos(tw)) + O.y * (h + w * sin(tw)), p.z + B.z * (w * cos(tw)) + O.z * (h + w * sin(tw))];
  }, true);
}
// 표면 위의 선(주름·솔기). 외곽선 없이 어두운 띠로 그린다
function ribbon(pts, out, width, lift = 0.0012, N = 10, taper = true) {
  const C = spline(pts, N), T = V(), O = V(), B = V();
  return grid(N + 1, 3, (i, j) => {
    const p = C[i]; T.subVectors(C[min(N, i + 1)], C[max(0, i - 1)]).normalize();
    O.set(...out(p)).addScaledVector(T, -O.dot(T)).normalize(); B.crossVectors(T, O);
    const w = (j - 1) * width * 0.5 * (taper ? sin(PI * clamp(i / N, 0.04, 0.96)) : 1), h = lift * (j === 1 ? 1.3 : 1);
    return [p.x + B.x * w + O.x * h, p.y + B.y * w + O.y * h, p.z + B.z * w + O.z * h];
  });
}
// 둥근 상자
function rbox(c, h, ry = 0, e = 0.28, rows = 10, cols = 20) {
  const q = (v) => Math.sign(v) * pow(abs(v), e), cr = cos(ry), sr = sin(ry);
  return grid(rows, cols, (i, j) => {
    const a = -PI / 2 + PI * i / (rows - 1), b = j / cols * TAU + 0.0001, x = h[0] * q(cos(a)) * q(cos(b)), y = h[1] * q(sin(a)), z = h[2] * q(cos(a)) * q(sin(b));
    return [c[0] + x * cr + z * sr, c[1] + y, c[2] - x * sr + z * cr];
  }, true);
}

/* ───────────────────────── 프리셋 ───────────────────────── */

// 어른은 약 5.2등신(키 ÷ (skull + hairTop)), 아이는 약 3.3등신
const SHAPE_F = {   // 성인 여자 뼈대
  height: 1.62, skull: 0.3000, hairTop: 0.0115, shoulderX: 0.143, shoulderY: 1.200, hipX: 0.066, hipY: 0.812, waistY: 0.983, chestY: 1.085,
  arm: [0.232, 0.208], hand: 0.142, foot: 0.215, neckR: 0.041, sleeve: 0.046, thigh: 0.077, calf: 0.054,
  torso: [[0.745, 0.05, 0.05, 0.055, -0.004, 2], [0.790, 0.122, 0.075, 0.090, -0.008, 2.3], [0.865, 0.130, 0.077, 0.092, -0.008, 2.3], [0.983, 0.098, 0.066, 0.062, -0.002, 2.2],
    [1.073, 0.110, 0.079, 0.066, -0.002, 2.2], [1.135, 0.122, 0.092, 0.074, -0.004, 2.25], [1.180, 0.140, 0.081, 0.074, -0.010, 2.3], [1.208, 0.144, 0.067, 0.068, -0.012, 2.2],
    [1.226, 0.133, 0.059, 0.063, -0.014, 2.15], [1.240, 0.112, 0.053, 0.058, -0.016, 2.1], [1.255, 0.083, 0.047, 0.052, -0.016, 2], [1.274, 0.050, 0.043, 0.046, -0.016, 2]],
};
const SHAPE_M = {   // 성인 남자 뼈대
  height: 1.74, skull: 0.2970, hairTop: 0.0380, shoulderX: 0.187, shoulderY: 1.288, hipX: 0.076, hipY: 0.876, waistY: 1.046, chestY: 1.163,
  arm: [0.262, 0.234], hand: 0.162, foot: 0.250, neckR: 0.054, sleeve: 0.056, thigh: 0.087, calf: 0.062,
  torso: [[0.801, 0.055, 0.055, 0.06, 0, 2], [0.856, 0.133, 0.085, 0.096, -0.008, 2.4], [0.941, 0.137, 0.086, 0.094, -0.008, 2.4], [1.046, 0.131, 0.084, 0.078, -0.004, 2.3],
    [1.153, 0.150, 0.097, 0.086, -0.004, 2.3], [1.240, 0.172, 0.101, 0.092, -0.008, 2.35], [1.276, 0.186, 0.091, 0.088, -0.012, 2.35], [1.300, 0.186, 0.077, 0.082, -0.015, 2.25],
    [1.318, 0.174, 0.069, 0.077, -0.017, 2.2], [1.334, 0.146, 0.063, 0.071, -0.019, 2.15], [1.351, 0.110, 0.058, 0.065, -0.019, 2.1], [1.374, 0.066, 0.055, 0.057, -0.018, 2]],
};
const SHAPE_K = {   // 6~7세 아이
  height: 1.15, skull: 0.322, hairTop: 0.030, shoulderX: 0.092, shoulderY: 0.700, hipX: 0.046, hipY: 0.392, waistY: 0.480, chestY: 0.56,
  arm: [0.142, 0.126], hand: 0.094, foot: 0.155, neckR: 0.030, sleeve: 0.038, thigh: 0.050, calf: 0.037,
  torso: [[0.35, 0.04, 0.04, 0.045, 0, 2], [0.385, 0.084, 0.062, 0.070, 0, 2.3], [0.48, 0.086, 0.068, 0.062, 0, 2.2], [0.57, 0.090, 0.068, 0.060, 0, 2.2],
    [0.66, 0.096, 0.060, 0.058, -0.004, 2.3], [0.690, 0.101, 0.053, 0.055, -0.006, 2.2], [0.708, 0.102, 0.047, 0.051, -0.007, 2.2], [0.722, 0.090, 0.043, 0.047, -0.008, 2.15], [0.738, 0.064, 0.039, 0.042, -0.009, 2.1], [0.762, 0.037, 0.033, 0.034, -0.008, 2]],
};
const FACE_F = {
  jaw: 1.1, chin: 0.94, wide: 1.15, noseH: 0.52, eyeX: 0.177, eyeY: 0.425, eyeW: 0.074, lidUp: 0.066, lidLow: 0.04, tilt: -0.01, iris: 0.047, lash: 0.0105, wing: 0.25, crease: 0.35,
  browY: 0.548, browLen: 0.078, browThick: 0.0165, mouthY: 0.2, mouthW: 0.07, lip: 0.2, nose: 0.3, blush: 0.34, jawLine: 0,
};
const FACE_M = {
  jaw: 1.16, chin: 1.0, wide: 1.16, chinZ: 0.014, noseH: 0.7, eyeX: 0.175, eyeY: 0.432, eyeW: 0.07, lidUp: 0.056, lidLow: 0.034, tilt: -0.012, iris: 0.042, lash: 0.0095, wing: 0.0, crease: 0.3,
  browY: 0.545, browLen: 0.104, browThick: 0.0175, mouthY: 0.2, mouthW: 0.112, lip: 0.05, nose: 0.292, blush: 0.16, jawLine: 0,
};
const FACE_K = {
  jaw: 1.12, chin: 0.98, wide: 1.2, chinZ: 0.040, noseH: 0.34, eyeX: 0.182, eyeY: 0.385, eyeW: 0.076, lidUp: 0.076, lidLow: 0.044, tilt: -0.008, iris: 0.054, lash: 0.01, wing: 0.2, crease: 0.3,
  browY: 0.525, browLen: 0.07, browThick: 0.015, mouthY: 0.19, mouthW: 0.064, lip: 0.1, nose: 0.28, blush: 0.36, jawLine: 0,
};

export const PRESETS = {
  woman: {
    id: 'woman', shape: SHAPE_F, face: FACE_F,
    hair: { style: 'lowbun', color: '#3a2a26', tie: '#2c2630' },
    skin: '#f7d6c2', iris: '#7a4a30', lipColor: '#d9756c',
    outfit: { top: 'knit', topColor: '#c9857a', inner: '#f8f6f1', bottomColor: '#4a5262', shoe: 'sneaker', shoeColor: '#f1eee8', soleColor: '#fbfaf6' },
  },
  man: {
    id: 'man', shape: SHAPE_M, face: FACE_M,
    hair: { style: 'short', color: '#5b4636' },
    skin: '#efc8ac', iris: '#3f2f2a', lipColor: '#c07a6a',
    outfit: { top: 'knit', topColor: '#7a8f78', inner: '#f6f6f4', bottomColor: '#5d564c', shoe: 'loafer', shoeColor: '#3b302c', soleColor: '#241e1c' },
  },
  child: {
    id: 'child', shape: SHAPE_K, face: FACE_K,
    hair: { style: 'mop', color: '#26232a' },
    skin: '#fbdccb', iris: '#5b3a2a', lipColor: '#dd7f78',
    outfit: { top: 'knit', topColor: '#a8c69a', inner: '#ffffff', accent: '#ffffff', bottomColor: '#6a6d74', shorts: true, shoe: 'sneaker', shoeColor: '#fdfdfb', soleColor: '#e6e2d8' },
  },
};

// 프리셋 이름, 프리셋을 고친 객체, 일부만 적은 객체({ base:'man', hair:{color} })를 모두 받는다
function resolveSpec(s) {
  if (typeof s === 'string') s = { base: s };
  s = s || {};
  const b = PRESETS[s.base] || PRESETS[s.id] || PRESETS.woman, o = { ...b, ...s };
  for (const k of ['shape', 'face', 'hair', 'outfit']) o[k] = { ...b[k], ...(s[k] || {}) };
  return o;
}

/* ───────────────────────── 재질: 셀 셰이딩 + 얼굴 그리기 ───────────────────────── */

const LIGHT_GLSL = /* glsl */`
varying vec3 vViewPosition;
varying vec4 vFx;
struct ToonMaterial { vec3 diffuseColor; };
vec3 tcSum = vec3(0.0);
float tcLit = 0.0;
vec3 tcShadeTint() {
  if (vFx.y > 0.5 && vFx.y < 1.5) return vec3(0.80, 0.585, 0.555);     // 피부 그늘은 붉게
  if (vFx.y > 1.5 && vFx.y < 2.5) return vec3(0.56, 0.50, 0.58);
  return vec3(0.60, 0.585, 0.70);                                       // 옷 그늘은 푸르게
}
void RE_Direct_Toon(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight) {
  #ifdef TC_OUTLINE
    reflectedLight.directDiffuse += 0.6 * directLight.color * BRDF_Lambert(material.diffuseColor);
  #else
    float d = dot(geometryNormal, directLight.direction) + vFx.x;
    float w = max(fwidth(d) * 0.8, 0.012);
    float a = smoothstep(0.08 - w, 0.08 + w, d), b = smoothstep(-0.52 - w, -0.52 + w, d);
    vec3 tone = mix(tcShadeTint() * mix(0.84, 1.0, b), vec3(1.0), a);
    tcSum += directLight.color; tcLit = max(tcLit, a);
    reflectedLight.directDiffuse += tone * directLight.color * BRDF_Lambert(material.diffuseColor);
  #endif
}
void RE_IndirectDiffuse_Toon(const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight) {
  tcSum += irradiance;
  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert(material.diffuseColor);
}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;

// 얼굴 좌표 vFace: x=머리 둘레를 따라 잰 가로(+는 인물의 왼쪽), y=턱에서 잰 높이, z=머리선 위로 올라간 정도. 단위는 머리뼈 높이.
const FACE_GLSL = /* glsl */`
varying vec3 vFace; varying vec2 vTurn;                                    // vTurn: 카메라가 머리 정면에서 돌아간 방향(sin, cos)
uniform vec4 uE1, uE2, uX1, uX2, uB1, uB2, uM1, uM2, uF1, uF2, uT;        // uT: 눈물 양, 오른눈 더 감기, 닦는 중, 시각(10.2초로 접음)
uniform vec3 uIris, uBrow, uHair, uLip;
#define TAU_ 6.2831853
float gPx = 0.001;                                                         // 화면 한 칸이 얼굴 좌표로 얼마인지
float cov(float f) { return clamp(0.5 - f / clamp(fwidth(f), gPx * 0.5, gPx * 2.2), 0.0, 1.0); }   // f<0이면 1. 끊긴 곳의 튀는 미분은 가둔다
float bump(float x) { return max(0.0, 1.0 - x * x); }
float softBlob(vec2 p, vec2 r) { return 1.0 - smoothstep(0.2, 1.0, length(p / r)); }

void tcEye(vec2 p, float s, inout vec3 col, vec3 skin) {
  vec2 q = vec2(p.x * s - uE1.x, p.y - uE1.y);
  float a = uE1.z, x = q.x / a;
  if (abs(x) > 1.6 || abs(q.y) > 0.16) return;
  float xc = clamp(x, -1.0, 1.0), k = 1.0 - xc * xc, o = xc * 0.5 + 0.5;
  float hU = uE1.w, hL = uE2.x, blink = s < 0.0 ? max(uX1.w, uT.y) : uX1.w;
  float base = mix(-uE2.y, uE2.y, o) - 0.004;
  float xs = xc + 0.20 * k;
  float cap = pow(max(1.0 - pow(abs(xs), 2.6), 0.0), 0.70);
  float slant = uX1.y;                                                    // +면 바깥쪽 눈꺼풀이 처지고, -면 안쪽이 눌린다
  float drop = slant > 0.0 ? slant * smoothstep(-0.7, 1.0, xc) : -slant * smoothstep(0.7, -1.0, xc);
  float yC = base - hL * 0.62 * k;
  float yL = base - hL * pow(k, 0.75) + uX1.z * hL * 1.15 * k;
  float yU = base + hU * cap * uX1.x * (1.0 - 0.62 * drop);
  yU = mix(max(yU, yL), yC, blink); yL = mix(yL, yC, blink);
  vec3 lineC = mix(vec3(0.030, 0.018, 0.020), uBrow * 0.25, 0.35);
  float inX = cov((abs(x) - 1.0) * a);
  float th0 = uE2.w * mix(0.55, 1.15, smoothstep(-0.9, 0.7, xc));

  // 눈두덩과 쌍꺼풀
  float crY = mix(yU + 0.020 + 0.006 * o, yC + 0.040, blink * 0.8) + (uX1.x - 1.0) * 0.008;
  float cr = cov(abs(q.y - crY) - 0.0022) * smoothstep(-0.95, -0.4, x) * (1.0 - smoothstep(0.75, 1.12, x));
  col = mix(col, skin * vec3(0.62, 0.42, 0.40), cr * 0.75 * uF2.x);
  // 눈 밑 그늘
  float un = cov(abs(q.y - (min(yL, yC) - 0.026 - 0.004 * k)) - 0.0022) * smoothstep(-0.8, -0.3, x) * (1.0 - smoothstep(0.0, 0.7, x));
  col = mix(col, skin * vec3(0.72, 0.50, 0.48), un * uF1.y);

  // 흰자
  float inside = cov(q.y - yU) * cov(yL - q.y) * inX;
  vec3 eye = vec3(0.93, 0.92, 0.925);
  eye = mix(eye, vec3(0.86, 0.66, 0.62), 0.55 * smoothstep(0.82, 1.0, abs(x)));
  // 홍채
  vec2 g = vec2(uX2.x * s, uX2.y);
  vec2 d = q - vec2(g.x - 0.004, base + (hU - hL) * 0.36 + g.y);
  float r = uE2.z, rr = length(d * vec2(1.0, 0.93));
  float up = clamp(d.y / r * 0.5 + 0.5, 0.0, 1.0);
  vec3 ir = mix(uIris * 1.75, uIris * 0.50, smoothstep(0.10, 0.85, up));
  ir = mix(ir, uIris * 2.6, 0.55 * softBlob(d - vec2(0.0, -r * 0.55), vec2(r * 0.62, r * 0.36)));
  ir = mix(ir, uIris * 0.16, cov(rr - r * uX2.z * 0.46));
  ir = mix(ir, uIris * 0.16, 1.0 - cov(rr - r * 0.84));
  eye = mix(eye, ir, cov(rr - r));
  // 눈꺼풀이 드리우는 그림자
  eye *= mix(vec3(0.62, 0.57, 0.66), vec3(1.0), smoothstep(0.012, 0.020, yU - q.y));
  // 하이라이트
  vec2 h1 = d - vec2(0.34 * s, 0.36) * r, h2 = d - vec2(-0.36 * s, -0.42) * r;
  eye = mix(eye, vec3(1.0), cov(length(h1 * vec2(1.0, 0.85)) - r * 0.25));
  eye = mix(eye, vec3(1.0), 0.75 * cov(length(h2) - r * 0.12));
  // 눈물막
  float tr = uX2.w;
  eye = mix(eye, vec3(0.95, 0.985, 1.0), tr * 0.85 * cov(q.y - (yL + 0.0062 + 0.002 * sin(x * 6.0))));
  if (uT.x > 0.0) {   // 고인 눈물: 아래 눈꺼풀을 따라 차올라 일렁인다
    float wet = uT.x * (s < 0.0 ? 1.0 - 0.6 * uT.z : 1.0), lv = yL + wet * (0.0135 + 0.0030 * sin(x * 7.0 + TAU_ * uT.w / 1.7) + 0.0025 * sin(TAU_ * uT.w / 3.4));
    eye = mix(eye, vec3(0.80, 0.92, 1.0), 0.80 * cov(q.y - lv)); eye = mix(eye, vec3(1.0), cov(abs(q.y - lv) - 0.0016) * smoothstep(0.02, 0.2, wet));
    eye = mix(eye, vec3(1.0), cov(length((d - vec2(-0.30 * s, -0.30) * r) * vec2(1.0, 1.3)) - r * 0.20 * wet));
  }
  col = mix(col, eye, inside);

  // 아래 속눈썹 선
  float lo = cov(abs(q.y - yL + 0.002) - 0.0024 * smoothstep(-0.75, 0.9, x)) * step(abs(x), 1.0) * smoothstep(-0.6, 0.6, x);
  col = mix(col, mix(skin * 0.35, lineC, 0.6), lo * 0.85 * (1.0 - blink));
  // 위 속눈썹
  float xo = max(x - 1.0, 0.0), xi = max(-1.0 - x, 0.0);
  float taper = max(0.0, 1.0 - xo / (0.02 + 0.20 * uF2.y)) * max(0.0, 1.0 - xi / 0.06);
  float yy = yU + xo * a * mix(0.55, -0.35, blink);
  float mid = yy + th0 * 0.30, half_ = th0 * 0.72 * taper;
  float up2 = cov(abs(q.y - mid) - half_) * step(0.001, taper);
  col = mix(col, lineC, up2);
  // 떨어질 듯한 눈물
  float dr = tr > 0.82 ? (tr - 0.82) / 0.18 : 0.0;
  vec2 td = q - vec2(-0.012, min(yL, yC) - 0.036 * dr);
  float tearD = length(td * vec2(1.35, 1.0 - 0.35 * step(0.0, td.y))) - 0.015 * dr;
  if (dr > 0.0) { col = mix(col, vec3(0.80, 0.91, 1.0), cov(tearD) * 0.9); col = mix(col, vec3(1.0), cov(length(td - vec2(0.004, 0.0)) - 0.0045 * dr)); }
}

// 뺨의 눈물 줄기. 줄기는 자리를 지키고, 그 위로 방울이 흘러내린다. 시각만의 함수다
void tcTears(vec2 p, float s, inout vec3 col, vec3 skin) {
  float A = uT.x * (s < 0.0 ? 1.0 - 0.45 * uT.z : 1.0); if (A <= 0.002) return;
  float X = p.x * s - uE1.x, blink = s < 0.0 ? max(uX1.w, uT.y) : uX1.w, hL = uE2.x, tm = uT.w / 1.7 + (s < 0.0 ? 0.37 : 0.0);
  float top = uE1.y - 0.004 + mix(-hL + uX1.z * hL * 1.15, -hL * 0.62, blink);
  col = mix(col, skin * vec3(1.0, 0.70, 0.66), 0.55 * A * softBlob(vec2(X, p.y - top + 0.020), vec2(0.115, 0.050)));   // 눈 밑이 붉다
  // 눈꺼풀을 넘친 물
  float br = 0.0085 * A * bump((X - 0.012) / 0.070); vec2 bq = vec2(X, p.y - top - 0.002);
  float brim = cov(-bq.y - br) * cov(bq.y) * step(abs(X - 0.012), 0.070);
  float len = 0.335 * smoothstep(0.05, 0.85, A), dn = top - p.y;
  float cx = 0.014 + 0.030 * smoothstep(0.0, 0.16, dn) - 0.030 * smoothstep(0.18, 0.34, dn);
  float w = (0.0115 + 0.0012 * sin(dn * 21.0 + s) + 0.0090 * (1.0 - smoothstep(0.0, 0.05, dn))) * smoothstep(0.0, 0.35, A) * (1.0 - 0.35 * smoothstep(0.75, 1.0, dn / max(len, 1e-3)));
  // 방울은 줄기가 부풀어 내려가는 모양으로: 줄기와 한 덩어리의 윤곽을 갖는다
  float u = fract(tm), e = u * u * (1.6 - 0.6 * u), by = len * e, sz = 0.0200 * smoothstep(0.0, 0.12, u) * smoothstep(0.2, 0.7, A);
  float bx = 0.014 + 0.030 * smoothstep(0.0, 0.16, by) - 0.030 * smoothstep(0.18, 0.34, by); vec2 b = vec2(X - bx, by - dn);
  float g = length(b * vec2(1.0, b.y > 0.0 ? 0.38 : 1.0)) - sz, f = max(length(vec2(X - cx, max(0.0, dn - len + w))) - w, -dn); g = max(g, 0.004 - dn);
  float h = clamp(0.5 + 0.5 * (g - f) / 0.010, 0.0, 1.0); f = mix(g, f, h) - 0.010 * h * (1.0 - h);   // 부드러운 합집합
  float body = max(cov(f), brim);
  col = mix(col, vec3(0.62, 0.84, 1.0), 0.74 * body);
  col = mix(col, vec3(0.30, 0.52, 0.76), 0.55 * cov(abs(f + 0.0012) - 0.0012) * step(0.004, dn));
  col = mix(col, vec3(1.0), 0.90 * cov(abs(X - cx + w * 0.25) - 0.0021) * step(0.02, dn) * cov(dn - len * 0.92) * step(0.30, fract(dn * 6.0 + s * 0.2)));
  if (sz > 0.001) col = mix(col, vec3(1.0), cov(length(b - vec2(-0.25, -0.05) * sz) - sz * 0.36));
}

void tcBrow(vec2 p, float s, inout vec3 col) {
  float x = (p.x * s - uE1.x - 0.006 + uB1.w) / uB2.y;
  if (abs(x) > 1.05) return;
  float o = x * 0.5 + 0.5, k = 1.0 - x * x;
  float y = uB2.x + mix(uB1.x, uB1.y, o) + uB1.z * (1.0 - pow(abs(x - 0.25) / 1.25, 2.0));
  float th = uB2.z * mix(0.92, 0.30, smoothstep(0.1, 1.0, x)) * smoothstep(-1.04, -0.80, x) * (1.0 - smoothstep(0.92, 1.05, x));
  col = mix(col, uBrow, cov(abs(p.y - y) - th));
}

vec3 tcFace(vec3 base) {
  vec2 p = vFace.xy; vec3 skin = base, col = base; gPx = max(length(dFdx(p)), length(dFdy(p))) + 1e-6;
  float front = step(abs(p.x), 0.52);
  float hz = vFace.z + (0.013 + 0.0035 * sin(p.x * 23.0) + 0.0025 * sin(p.x * 57.0 + 1.0)) * front;   // 바탕 머리의 끝단보다 조금 아래까지 칠해 격자 모서리를 덮는다
  // 머리선: 머리뼈 위에 머리색을 칠해 두피가 비치지 않게 하고, 그 아래에 앞머리 그림자
  col = mix(col, skin * vec3(0.83, 0.62, 0.59), smoothstep(-0.046, -0.038, vFace.z + 0.004 * sin(p.x * 23.0)) * front * uF2.w);
  // 볼
  float bl = softBlob(vec2(abs(p.x) - 0.215, p.y - 0.315), vec2(0.10, 0.060));
  col = mix(col, skin * vec3(1.0, 0.66, 0.62), bl * uF1.x);
  // 코: 콧날 그늘 한쪽 + 코끝 아래 그늘
  float ny = p.y - uF1.w;
  float un = cov(max(abs(p.x) - 0.030 * smoothstep(-0.020, 0.002, ny), max(ny - 0.004 + abs(p.x) * 0.22, -0.018 - ny)));
  col = mix(col, skin * vec3(0.70, 0.45, 0.41), un * 0.85 * front);
  float side = cov(abs(p.x + 0.020 + 0.010 * smoothstep(0.02, 0.12, ny)) - 0.0026 * smoothstep(0.14, 0.05, ny)) * step(0.0, ny) * step(ny, 0.14);
  col = mix(col, skin * vec3(0.78, 0.55, 0.51), side * 0.7);
  // 미간 주름
  float fr = cov(abs(abs(p.x) - 0.019 - (p.y - 0.53) * 0.10) - 0.0028 * bump((p.y - 0.545) / 0.040));
  col = mix(col, skin * vec3(0.62, 0.40, 0.38), fr * uB2.w * step(abs(p.y - 0.545), 0.040) * (1.0 - smoothstep(0.75, 0.95, abs(atan(vTurn.x, vTurn.y)))));

  // 입
  float mw = uM1.y, x = p.x / mw, xc = clamp(x, -1.0, 1.0), k = 1.0 - xc * xc;
  if (abs(x) < 1.35 && abs(p.y - uM1.x) < 0.22) {
    float open = uM2.x, O = uM2.y, I = uM2.z;
    float line0 = uM1.x + uM1.z * (xc * xc - 0.35) + uM1.w * 0.0058 * sin(xc * 5.6 + 0.5) * sqrt(k) - 0.0035 * exp(-xc * xc * 30.0) * clamp(1.0 - abs(uM1.z) * 40.0, 0.0, 1.0);
    float kk = pow(k, mix(0.62, 0.50, O));
    float hT = open * (0.018 + 0.022 * O + 0.004 * I), hB = open * mix(mix(0.112, 0.092, O), 0.046, I);
    float yT = line0 + hT * kk * (1.0 - 0.12 * exp(-xc * xc * 18.0) * clamp(1.0 - uM1.z * 40.0, 0.0, 1.0)), yB = line0 - hB * kk;
    // 입술 기운
    float lipU = cov(p.y - (yT + 0.016 * pow(k, 0.8) * (1.0 - 0.30 * exp(-xc * xc * 40.0)))) * cov(yT - p.y);
    float lipL = cov(p.y - yB) * cov(yB - 0.022 * pow(k, 0.7) - p.y);
    col = mix(col, mix(skin, uLip, 0.80), max(lipU, lipL) * uM2.w * step(abs(x), 1.0));
    float shade = cov(abs(p.y - (yB - 0.036)) - 0.0028 * bump(x / 0.42)) * step(abs(x), 0.42);
    col = mix(col, skin * vec3(0.74, 0.52, 0.48), shade * 0.8);
    // 입안
    float in_ = cov(p.y - yT) * cov(yB - p.y) * step(abs(x), 1.0);
    vec3 m = vec3(0.155, 0.030, 0.038);
    float tongue = cov((length((p - vec2(0.0, yB + 0.002)) / vec2(mw * 0.62, max(hB * 0.52, 1e-3))) - 1.0) * 0.03);
    m = mix(m, vec3(0.62, 0.17, 0.17), tongue * smoothstep(0.02, 0.06, hB));
    float teeth = cov((yT - p.y) - min(0.020, (hT + hB) * 0.40) * pow(k, 0.35)) * step(abs(x), 0.90);
    m = mix(m, vec3(0.90, 0.88, 0.86), teeth * (1.0 - O));
    col = mix(col, m, in_);
    // 윤곽선(가운데가 굵고 끝이 가늘다)
    vec3 lc = mix(vec3(0.085, 0.022, 0.024), skin * 0.25, 0.2);
    float tp = 0.0052 * (0.42 + 0.58 * k) * (1.0 - smoothstep(0.96, 1.03, abs(x)));
    float ed = max(cov(abs(p.y - yT) - tp), cov(abs(p.y - yB) - tp * 0.72));
    col = mix(col, lc, ed * step(abs(x), 1.03));
    // 입꼬리
    vec2 cn = vec2(abs(p.x) - mw * 1.0, p.y - (uM1.x + uM1.z * 0.65));
    col = mix(col, mix(lc, skin, 0.25), 0.7 * cov(length(cn * vec2(0.7, 1.0)) - 0.0036));
  }
  // 옆모습에 가까워지면 콧대 너머의 눈·눈썹은 가려져야 한다. 윤곽에 조각으로 걸리기 전에 지운다
  float turn = atan(vTurn.x, vTurn.y); vec3 c0 = col;
  if (p.x > 0.0) { tcEye(p, 1.0, col, skin); tcBrow(p, 1.0, col); } else { tcEye(p, -1.0, col, skin); tcBrow(p, -1.0, col); }
  if (uT.x > 0.0) tcTears(p, p.x > 0.0 ? 1.0 : -1.0, col, skin);
  col = mix(col, c0, smoothstep(0.92, 0.95, p.x > 0.0 ? -turn : turn));
  // 머리선 위
  col = mix(col, uHair * 0.80, cov(-hz));
  return col;
}
`;

const FINISH_GLSL = /* glsl */`
#ifndef TC_OUTLINE
{
  vec3 lv = tcSum * RECIPROCAL_PI;                                        // 장면 밝기. 조명이 어두워지면 역광·윤기도 같이 어두워진다
  vec3 V_ = normalize(vViewPosition); float nv = clamp(dot(normal, V_), 0.0, 1.0);
  if (vFx.y > 1.5 && vFx.y < 2.5) {                                       // 머리 윤기: 정수리를 두르는 띠
    vec3 H_ = normalize(V_ + normalize((viewMatrix * vec4(0.15, 1.0, 0.25, 0.0)).xyz) * 0.95);
    float s = dot(normal, H_) + 0.012 * sin(vFx.z * 9.0) + 0.010 * sin(vFx.z * 23.0);
    float w = fwidth(s) + 0.004;
    outgoingLight += diffuseColor.rgb * lv * 0.55 * smoothstep(0.955 - w, 0.955 + w, s) * mix(0.35, 1.0, tcLit);
  }
  if (vFx.y > 2.5) outgoingLight += lv * 0.10 * smoothstep(0.90, 0.93, dot(normal, normalize(V_ + vec3(0.35, 0.6, 0.2))));
  float upN = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).y * normal.y;
  float rim = smoothstep(0.66, 0.74, 1.0 - nv) * smoothstep(-0.35, 0.35, upN + abs(normal.x) * 0.55) * smoothstep(-0.5, -0.1, vFx.x);
  outgoingLight += (diffuseColor.rgb * 0.55 + vec3(0.050, 0.055, 0.065)) * lv * rim * (vFx.y > 0.5 && vFx.y < 1.5 ? 0.36 : 0.62);
}
#endif
#include <opaque_fragment>
`;

function toonMaterial({ outline = false, face = false, uniforms = {} }) {
  const m = new THREE.MeshToonMaterial({ vertexColors: true, side: outline ? THREE.BackSide : THREE.FrontSide });
  m.defines = { ...(m.defines || {}) }; if (outline) m.defines.TC_OUTLINE = 1; if (face) m.defines.TC_FACE = 1;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('varying vec3 vViewPosition;', `varying vec3 vViewPosition; varying vec4 vFx; attribute vec4 aFx; ${outline ? 'uniform vec3 uLine;' : ''} ${face ? 'attribute vec3 aFace; varying vec3 vFace; varying vec2 vTurn; uniform float uHead;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n vFx = aFx; ${face ? 'vFace = aFace;' : ''}`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n ${face && !outline ? `{
          mat4 hb = modelViewMatrix * bindMatrixInverse * getBoneMatrix(uHead) * bindMatrix; vec3 hx = normalize(hb[0].xyz), hz = normalize(hb[2].xyz);
          vec3 vd = projectionMatrix[3][3] == 0.0 ? -(hb * vec4(0.0, position.y, 0.0, 1.0)).xyz : vec3(0.0, 0.0, 1.0); vTurn = vec2(dot(vd, hx), dot(vd, hz)); }` : ''}`)
      .replace('#include <project_vertex>', outline ? /* glsl */`#include <project_vertex>
        { // 화면 비율로 잡은 굵기를 미터 한계 안에 가둔다: 접사에서는 가늘게, 멀어지면 뭉개지지 않게
          float persp = projectionMatrix[3][3] == 0.0 ? -mvPosition.z : 1.0;
          float w = clamp(uLine.x * 2.0 * persp / projectionMatrix[1][1], uLine.y, uLine.z) * aFx.w;
          mvPosition.xyz += normalize(-transformedNormal) * w * min(1.0, length(transformedNormal)); mvPosition.z -= w * 0.35 + (aFx.w < 0.01 ? 0.004 : 0.0);
          gl_Position = projectionMatrix * mvPosition;
        }` : '#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_toon_pars_fragment>', LIGHT_GLSL + (face && !outline ? FACE_GLSL : ''))
      .replace('#include <color_fragment>', outline ? '#include <color_fragment>\n diffuseColor.rgb = mix(vec3(0.030, 0.022, 0.030), diffuseColor.rgb * 0.16, 0.45);'
        : face ? '#include <color_fragment>\n diffuseColor.rgb = tcFace(diffuseColor.rgb);' : /* glsl */`#include <color_fragment>
        if (vFx.y > 1.5 && vFx.y < 2.5) {                                 // 머리결: 가닥 방향으로 흐르는 가는 선과 옅은 띠
          float z = vFx.z, fz = max(fwidth(z), 1e-5), q = abs(fract(z) - 0.5), lw = 0.035 + 0.025 * sin(z * 2.7);
          float vis = 1.0 - smoothstep(0.10, 0.45, fz);
          diffuseColor.rgb *= 1.0 - 0.42 * vis * clamp(0.5 + (lw - q) / fz, 0.0, 1.0);
          diffuseColor.rgb *= 1.0 + 0.10 * vis * smoothstep(-0.2, 0.2, sin(z * 5.3));
        }`)
      .replace('#include <opaque_fragment>', FINISH_GLSL);
  };
  m.userData.uniforms = uniforms;
  m.customProgramCacheKey = () => 'toon-cast:' + (outline ? 'o' : 'b') + (face ? 'f' : '');
  return m;
}

// 바닥 접지 그림자: 발 두 개와 몸 아래의 옅은 타원
function groundShadow(size) {
  const u = { uA: { value: new THREE.Vector4() }, uB: { value: new THREE.Vector4() }, uC: { value: new THREE.Vector4() }, uS: { value: 0.42 } };
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: u, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: 'varying vec2 q; void main(){ q = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`varying vec2 q; uniform vec4 uA, uB, uC; uniform float uS;
      float e(vec2 c, vec2 r, float k){ return k * (1.0 - smoothstep(0.35, 1.0, length((q - c) / r))); }
      void main(){ float a = 1.0 - (1.0 - e(uA.xy, vec2(0.52, 0.95) * uA.w, uA.z)) * (1.0 - e(uB.xy, vec2(0.52, 0.95) * uB.w, uB.z)) * (1.0 - e(uC.xy, vec2(1.25, 1.0) * uC.w, uC.z));
        gl_FragColor = vec4(0.015, 0.012, 0.03, a * uS); }`,
  });
  const g = new THREE.PlaneGeometry(size, size); g.rotateX(-PI / 2);
  const mesh = new THREE.Mesh(g, m); mesh.position.y = 0.0015; mesh.renderOrder = -1; mesh.name = 'groundShadow';
  return mesh;
}

/* ───────────────────────── 머리 ───────────────────────── */

// 머리뼈 표면. 단위는 머리뼈 높이(턱 끝 0, 정수리 1)
function headModel(spec, chinY) {
  const F = spec.face, H = spec.shape.skull, j = F.jaw, c = F.chin;
  const jw = (t) => lerp(j, 1, sm(0.12, 0.42, t)), cw = (t) => lerp(c, 1, sm(0.02, 0.16, t));
  const W = [[0, 0], [0.012, 0.062], [0.04, 0.112], [0.085, 0.160], [0.14, 0.208], [0.20, 0.250], [0.28, 0.292], [0.38, 0.328], [0.50, 0.352], [0.64, 0.360], [0.76, 0.342], [0.86, 0.290], [0.935, 0.205], [0.98, 0.110], [1, 0]];
  const Z = curve([   // t, 앞, 뒤, 중심, 지수
    [0, 0.245, 0.200, 0.222, 2], [0.012, 0.298, 0.130, 0.21, 2], [0.04, 0.322, 0.062, 0.185, 2.05], [0.085, 0.325, -0.020, 0.145, 2.1], [0.14, 0.316, -0.105, 0.10, 2.15], [0.20, 0.326, -0.185, 0.055, 2.2],
    [0.28, 0.326, -0.275, 0.015, 2.25], [0.38, 0.330, -0.355, -0.015, 2.25], [0.50, 0.332, -0.405, -0.03, 2.25], [0.64, 0.344, -0.415, -0.03, 2.2], [0.76, 0.326, -0.385, -0.03, 2.1], [0.86, 0.270, -0.310, -0.025, 2.05], [0.935, 0.185, -0.215, -0.02, 2], [0.98, 0.09, -0.115, -0.015, 2], [1, -0.012, -0.014, -0.013, 2]]);
  const tab = W.map(([t, w]) => { let [f, b, cz, n] = Z(t); f -= (F.chinZ || 0) * sm(0.22, 0.05, t) * sm(-0.004, 0.02, t); return [t, w * jw(t) * cw(t) * (F.wide || 1), f - cz, cz - b, cz, n]; });
  const S = new Surface(tab), noseP = curve([[0.0, 0], [F.nose - 0.055, 0], [F.nose - 0.022, 0.50], [F.nose + 0.012, 1], [F.nose + 0.05, 0.80], [F.nose + 0.12, 0.34], [F.nose + 0.20, 0.06], [1, 0]]);
  const g1 = (t, c, w) => exp(-pow((t - c) / w, 2)), mY = F.mouthY;
  const lips = (x, t) => (0.0125 * g1(t, mY + 0.022, 0.017) + 0.0105 * g1(t, mY - 0.024, 0.017) - 0.0095 * g1(t, mY - 0.066, 0.022) + 0.006 * g1(t, mY - 0.118, 0.030)) * exp(-pow(x / 0.075, 2)) * (F.lipZ ?? 1);
  // 얼굴 앞면의 도드라짐: 코 + 입술·턱
  const nose = (x, t) => 0.078 * F.noseH * noseP(t)[0] * exp(-pow(x / (0.036 + 0.020 * sm(F.nose + 0.1, F.nose, t)), 2)) + lips(x, t);
  const C = [0, 0.56, -0.03];
  // 머리 중심에서 (방위, 고도) 방향으로 쏘아 표면을 찾는다
  const dirOf = (az, el) => [sin(az) * cos(el), sin(el), cos(az) * cos(el)];
  const rayD = (d, off = 0) => {
    let a = 0.02, b = 0.95;
    for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (S.rho(C[0] + d[0] * m, C[1] + d[1] * m, C[2] + d[2] * m) < 1) a = m; else b = m; }
    return [C[0] + d[0] * (a + off), C[1] + d[1] * (a + off), C[2] + d[2] * (a + off)];
  };
  // 머리선: 방위별 높이
  const hl = curve({
    mop: [[0, 0.80], [0.6, 0.78], [0.95, 0.66], [1.15, 0.50], [1.3, 0.42], [1.55, 0.50], [1.8, 0.36], [2.15, 0.20], [2.6, 0.12], [PI, 0.10]],
    short: [[0, 0.862], [0.30, 0.852], [0.55, 0.806], [0.75, 0.740], [0.90, 0.66], [1.10, 0.62], [1.26, 0.46], [1.42, 0.40], [1.56, 0.52], [1.74, 0.49], [1.92, 0.35], [2.2, 0.22], [2.6, 0.11], [PI, 0.09]],
    ponytail: [[0, 0.872], [0.25, 0.862], [0.50, 0.815], [0.75, 0.735], [0.98, 0.65], [1.18, 0.56], [1.34, 0.47], [1.48, 0.51], [1.74, 0.49], [1.93, 0.33], [2.2, 0.20], [2.6, 0.11], [PI, 0.09]],
    lowbun: [[0, 0.860], [0.25, 0.856], [0.50, 0.820], [0.75, 0.745], [0.98, 0.65], [1.18, 0.56], [1.34, 0.50], [1.48, 0.52], [1.74, 0.49], [1.93, 0.33], [2.2, 0.20], [2.6, 0.12], [PI, 0.10]],
  }[spec.hair.style]);
  const hairT = (x, z) => hl(abs(atan2(x, z + 0.03)))[0];
  const w = (p) => [p[0] * H, chinY + p[1] * H, p[2] * H];
  return { S, H, C, nose, dirOf, rayD, hairT, w, chinY, ray: (az, el, off = 0) => rayD(dirOf(az, el), off), out: (p) => [p.x - C[0] * H, p.y - (chinY + C[1] * H), p.z - C[2] * H] };
}

function buildHead(m, spec, hm) {
  const { S, H, nose, hairT, w } = hm, skin = lin(spec.skin), ROW = 50, COL = 64;
  const ts = [];
  {   // 코·입 둘레가 촘촘하도록 밀도를 쌓아 높이를 나눈다
    const N = 800, D = [0]; for (let i = 0; i < N; i++) { const t = (i + 0.5) / N; D.push(D[i] + 1 / (sqrt(t * (1 - t)) + 0.05) + 3.4 * sm(0.06, 0.12, t) * sm(0.46, 0.34, t)); }
    for (let i = 0, q = 0; i < ROW; i++) { const w = D[N] * i / (ROW - 1); while (q < N - 1 && D[q + 1] < w) q++; ts.push(clamp((q + (w - D[q]) / (D[q + 1] - D[q])) / N)); }
    ts[0] = 0; ts[ROW - 1] = 1;
  }
  const th = (j) => { const u = j / COL * 2 - 1; return PI * (0.62 * u + 0.38 * u * u * u); };                              // 앞면을 촘촘히
  const raw = grid(ROW, COL, (i, j) => { const p = S.at(ts[i], th(j)); return p; }, true);
  // 법선은 코를 뺀 매끈한 면 + 타원체를 섞어 얼굴 그늘이 지저분해지지 않게 한다
  const part = { ...raw, P: [] };
  for (let i = 0; i < raw.P.length; i += 3) { const [x, y, z] = raw.P.slice(i, i + 3); part.P.push(...w([x, y, z + (z > 0.1 ? nose(x, y) : 0)])); }
  const eps = 0.004;
  m.add(part, {
    color: skin, mat: 1,
    skin: (x, y, z) => { const t = (y - hm.chinY) / H, j = sm(0.27, 0.05, t) * sm(-0.02, 0.18, z / H); return [['jaw', j], ['head', 1 - j]]; },
    normal: (x, y, z, nn, gi, gj) => {
      const t = ts[gi], g = S.at(t, th(gj)), gx = (S.rho(g[0] + eps, t, g[2]) - S.rho(g[0] - eps, t, g[2])), gz = (S.rho(g[0], t, g[2] + eps) - S.rho(g[0], t, g[2] - eps));
      const gy = (t > 0.02 && t < 0.98) ? (S.rho(g[0], t + eps, g[2]) - S.rho(g[0], t - eps, g[2])) : (t < 0.5 ? -0.05 : 0.05);
      const e = [g[0] / 0.16, (t - 0.50) / 0.30, (g[2] + 0.02) / 0.15], el = hypot(...e), l = hypot(gx, gy, gz) || 1, k = 0.55 * sm(-0.05, 0.15, g[2]);
      const q = [lerp(gx / l, e[0] / el, k), lerp(gy / l, e[1] / el, k), lerp(gz / l, e[2] / el, k)], ql = hypot(...q); return q.map((v) => v / ql);
    },
    ao: (i) => (ts[i] < 0.05 ? -0.35 * sm(0.05, 0.0, ts[i]) : 0),
    face: (x, y, z) => { const t = (y - hm.chinY) / H; const X = x / H, Zz = z / H - (z / H > 0.1 ? nose(X, t) : 0); return [atan2(X, Zz + 0.03) * 0.345, t, t - hairT(X, Zz)]; },
  });
}

function buildEar(m, spec, hm, s) {
  const { H } = hm, skin = lin(spec.skin), dark = [skin[0] * 0.80, skin[1] * 0.58, skin[2] * 0.55];
  const b = hm.S.at(0.44, PI / 2 + 0.10), c0 = [b[0] - 0.012, 0.445, b[2] - 0.018];
  const R = [[0, 0.016], [0.30, 0.016], [0.46, 0.020], [0.58, 0.030], [0.66, 0.031], [0.74, 0.028], [0.84, 0.036], [0.95, 0.034], [1.0, 0.024], [0.96, 0.008], [0.72, -0.02], [0.3, -0.04]];
  const lean = 0.34, K = 24, mid = mixc(dark, skin, 0.55);
  m.add(grid(R.length, K, (i, j) => {
    const a = j / K * TAU, [r, h0] = R[i], up = cos(a), bk = sin(a), h = h0 * (bk < 0 ? lerp(1, 0.45, -bk) : 1);        // 앞쪽은 볼에 붙고 뒤쪽 귓바퀴만 뜬다
    const oy = r * up * (up > 0 ? 0.080 : 0.074), ob = r * bk * (0.046 + 0.012 * up) - 0.014 * up - 0.010;                     // 위가 넓고 귓불이 좁다
    const x = c0[0] + 0.010 + h * cos(lean) + (ob + 0.040) * sin(lean), z = c0[2] - ob * cos(lean) + h * sin(lean) * 0.6 - oy * 0.18;
    return hm.w([s * x, c0[1] + oy, z]);
  }, true), { color: (i) => (i < 2 ? dark : i === 2 ? mid : i === 4 || i === 5 ? mixc(mid, skin, 0.35) : skin), mat: 1, skin: 'head', line: (i, j) => (i < 7 ? 0 : 0.6 * sm(-0.55, 0.05, sin(j / K * TAU))) });
}

/* ───────────────────────── 머리카락 ───────────────────────── */

function buildHair(m, spec, hm) {
  const base = lin(spec.hair.color), { S, H } = hm, style = spec.hair.style, out = hm.out;
  const tone = (k) => { const h = hash(k); return mulc(base, 0.90 + 0.22 * h); };
  const pt = (az, el, off) => hm.w(hm.ray(az, el, off));
  // 덩어리 하나. path: [방위, 고도, 뜬 높이]
  const lock = (k, path, wid, thick, o = {}) => {
    const c = tone(k), g = clump(path.map((p) => pt(...p)), wid * H, thick * H, out, { N: o.N || 9, K: o.K || 7, ...o });
    m.add(g, { color: (i, j) => mulc(c, (j / g.cols > 0.5 ? 0.86 : 1) * lerp(0.92, 1.08, i / (g.rows - 1))), mat: 2, skin: o.skin || 'head', gloss: (i, j) => hash(k + 5) * 7 + 1.35 * cos(j / g.cols * TAU), line: (i) => (i === 0 ? 0.3 : 1) });
  };
  // 바탕 머리: 한 점(가마/묶은 자리)에서 머리선까지 뻗는 결
  const tied = style === 'ponytail' || style === 'lowbun', pole = style === 'ponytail' ? hm.dirOf(PI, 0.50) : style === 'lowbun' ? hm.dirOf(PI, -0.26) : style === 'mop' ? hm.dirOf(PI, 1.30) : hm.dirOf(PI - 0.35, 1.12);
  const thick = tied ? (style === 'lowbun' ? 0.034 : 0.040) : style === 'mop' ? 0.075 : 0.060;
  const P0 = V(...pole), U = V(0, 1, 0).addScaledVector(P0, -P0.y).normalize(), W = V().crossVectors(P0, U);
  const dirPR = (ps, rh) => { const s = sin(rh), c = cos(rh), a = cos(ps) * s, b = sin(ps) * s; return [P0.x * c + U.x * a + W.x * b, P0.y * c + U.y * a + W.y * b, P0.z * c + U.z * a + W.z * b]; };
  const above = (d) => { const p = hm.rayD(d); return p[1] - hm.hairT(p[0], p[2]) > -0.004; };
  const PS = tied ? 96 : 72, RH = tied ? 22 : 19, lim = [], lobes = 11;
  for (let j = 0; j < PS; j++) {
    const ps = j / PS * TAU; let r = 0.10; while (r < 3.0 && above(dirPR(ps, r))) r += 0.04;
    let a = r - 0.04, b = r; for (let i = 0; i < 12; i++) { const q = (a + b) / 2; if (above(dirPR(ps, q))) a = q; else b = q; } lim.push(a);
  }
  const groove = (j, s) => { const x = j / PS * TAU, g = abs(sin(x * lobes / 2 + 0.7 * sin(x * 2 + 1))); return pow(1 - g, 4) * sm(0.05, 0.3, s) * sm(1.0, 0.8, s); };
  const cap = grid(RH + 2, PS + 1, (i, j0) => {
    const j = j0 % PS;
    const s = min(1, i / RH), rh = lim[j] * s, edge = i > RH ? 0 : sqrt(max(0, 1 - pow(s, 7)));
    const o = i > RH ? -0.03 : thick * (0.22 + 0.78 * edge) - (tied ? 0.011 * groove(j, s) : 0);
    return hm.w(hm.rayD(dirPR(j / PS * TAU, rh), o));
  });
  m.add(cap, { color: base, mat: 2, skin: 'head', from: hm.w(hm.C), gloss: (i, j) => j / PS * 34, ao: (i, j) => (tied ? -0.85 * groove(j, i / RH) : 0) - (i >= RH ? 0.2 : 0), line: 1 });

  // 목덜미: 머리뼈 밑에서 목 뒤로 내려앉는 짧은 결. 뒤에서 피부가 넓게 비지 않는다
  const nape = (a, t, off) => { const p = hm.w(S.at(t, a, off)), r = spec.shape.neckR * 1.04 + off * H, q = [r * sin(a), hm.chinY + t * H, -0.014 + r * cos(a)]; return hypot(q[0], q[2] + 0.014) > hypot(p[0], p[2] + 0.014) ? q : p; };
  const napeSkin = (x, y) => { const q = 0.6 * sm(0.26, 0.0, (y - hm.chinY) / H); return [['head', 1 - q], ['neck', q]]; };
  const napeRow = (k, n, span, t0, t1, wid, off) => { for (let i = 0; i < n; i++) { const u = i / (n - 1) * 2 - 1, a = PI + u * span, e = t1 + 0.10 * u * u + 0.035 * (hash(k + i) - 0.5), c = tone(k + i), pull = (hash(k + i + 7) - 0.5) * 0.10; const g = clump([0, 0.35, 0.7, 1].map((v) => nape(a + pull * v, lerp(t0, e, v), lerp(off, 0.012, v * v))), wid * H, 0.022 * H, out, { N: 7, K: 7, root: 0.8, peak: 0.4, sharp: 1.5 }); m.add(g, { color: (q, j) => mulc(c, j / 7 > 0.5 ? 0.80 : 0.94), mat: 2, skin: napeSkin, gloss: (q, j) => hash(k + i) * 7 + 1.2 * cos(j / 7 * TAU), line: (q) => (q === 0 ? 0 : 0.8) }); } };

  if (style === 'ponytail') {
    // 앞머리: 가르마에서 양옆으로 흘러 눈썹 바깥으로 빠진다
    const part = 0.20;
    const L = [
      [[part, 1.10, 0.030], [0.02, 0.98, 0.062], [-0.26, 0.74, 0.078], [-0.55, 0.42, 0.066], [-0.80, 0.10, 0.036], [-0.93, -0.12, 0.014]],
      [[part - 0.05, 1.18, 0.030], [-0.20, 1.02, 0.060], [-0.55, 0.74, 0.072], [-0.86, 0.36, 0.056], [-1.04, 0.00, 0.034], [-1.10, -0.30, 0.018]],
      [[part, 1.06, 0.028], [0.08, 0.92, 0.054], [-0.08, 0.72, 0.070], [-0.32, 0.46, 0.058], [-0.52, 0.27, 0.036]],
      [[part, 1.10, 0.030], [0.36, 0.95, 0.060], [0.58, 0.68, 0.070], [0.78, 0.36, 0.056], [0.92, 0.06, 0.032], [0.99, -0.14, 0.014]],
      [[part + 0.05, 1.18, 0.030], [0.52, 1.00, 0.058], [0.84, 0.66, 0.064], [1.02, 0.28, 0.046], [1.10, -0.06, 0.030], [1.12, -0.32, 0.018]],
    ];
    const fine = { N: 15, K: 8, sharp: 1.3 };
    lock(1, L[1], 0.080, 0.034, fine); lock(2, L[0], 0.076, 0.032, { ...fine, root: 0.4 }); lock(3, L[2], 0.050, 0.024, { ...fine, root: 0.4 });
    lock(4, L[4], 0.078, 0.034, fine); lock(5, L[3], 0.072, 0.032, { ...fine, root: 0.4 });
    lock(16, [[part + 0.02, 1.02, 0.030], [0.16, 0.86, 0.066], [0.10, 0.64, 0.074], [0.02, 0.44, 0.058], [-0.10, 0.27, 0.040]], 0.026, 0.014, { ...fine, root: 0.5 });
    lock(17, [[part + 0.03, 1.02, 0.030], [0.30, 0.86, 0.062], [0.40, 0.62, 0.066], [0.52, 0.40, 0.050], [0.66, 0.22, 0.034]], 0.030, 0.016, { ...fine, root: 0.5 });
    for (const s of [-1, 1]) {   // 귀 앞 옆머리
      lock(6 + s, [[s * 1.10, 0.36, 0.030], [s * 1.18, 0.02, 0.040], [s * 1.22, -0.34, 0.036], [s * 1.20, -0.66, 0.034], [s * 1.10, -0.92, 0.040]], 0.036, 0.020, { root: 0.6 });
      lock(9 + s, [[s * 1.24, 0.22, 0.018], [s * 1.32, -0.08, 0.026], [s * 1.34, -0.40, 0.026], [s * 1.30, -0.62, 0.030]], 0.020, 0.014);
    }
    // 묶은 머리
    const tie = hm.rayD(pole, 0.050), T = V(...hm.w(tie)), D = V(0, 0.55, -0.84).normalize();
    m.add(grid(9, 18, (i, j) => { const a = i / 8 * TAU, b = j / 18 * TAU, r = (0.066 + 0.026 * cos(a)) * H, h = 0.026 * H * sin(a); const u = V(1, 0, 0), v = V().crossVectors(D, u); return [T.x + D.x * h + (u.x * cos(b) + v.x * sin(b)) * r, T.y + D.y * h + (u.y * cos(b) + v.y * sin(b)) * r, T.z + D.z * h + (u.z * cos(b) + v.z * sin(b)) * r]; }, true), { color: lin(spec.hair.tie), skin: 'head', from: [T.x, T.y, T.z] });
    const outP = (p) => [p.x * 1.4, 0.2 * H, p.z - (T.z - 0.02 * H)];
    const skinP = (x, y, z) => { const d = hypot(x - T.x, y - T.y, z - T.z) / H, a = sm(0.05, 0.22, d), b = sm(0.30, 0.55, d), c = sm(0.62, 0.95, d); return [['head', 1 - a], ['pony1', a * (1 - b)], ['pony2', a * b * (1 - c)], ['pony3', a * b * c]]; };
    const tail = [[0, 0.00, 0.03, 0.115, 1.04], [-0.075, 0.00, 0.0, 0.092, 0.94], [0.077, -0.01, 0.0, 0.092, 0.98], [-0.035, 0.02, 0.055, 0.085, 0.84], [0.045, 0.02, 0.050, 0.082, 0.78], [0.00, -0.02, -0.055, 0.090, 0.90]];
    tail.forEach(([dx, dy, dz, wd, len], k) => {
      const q = [[dx * 0.35, -0.02, 0.010], [dx * 0.8, 0.040 + dy, -0.080 - dz * 0.6], [dx * 1.15, -0.030 + dy, -0.165 - dz], [dx * 1.35, -0.24 * len, -0.205 - dz], [dx * 1.25, -0.50 * len, -0.200 - dz], [dx * 0.8, -0.78 * len, -0.185 - dz * 0.6], [dx * 0.4 + 0.02 * (k % 2 ? 1 : -1), -0.98 * len, -0.215 - dz * 0.2]].map((v) => [T.x + v[0] * H, T.y + v[1] * H, T.z + v[2] * H]);
      const c = tone(30 + k), g = clump(q, wd * H, 0.098 * H, outP, { N: 18, K: 10, root: 0.66, peak: 0.36 });
      m.add(g, { color: (i, j) => mulc(c, (j / 10 > 0.5 ? 0.86 : 1) * lerp(0.92, 1.06, i / 18)), mat: 2, skin: skinP, gloss: (i, j) => hash(k) * 7 + 2.2 * cos(j / 10 * TAU) });
    });
    napeRow(300, 6, 0.62, 0.30, 0.11, 0.055, 0.024);
    return { tie: [T.x, T.y, T.z] };
  }

  if (style === 'lowbun') {   // 면접날: 옆가르마로 빗어 귀 뒤로 넘기고 목덜미에서 단정하게 말아 묶는다
    const part = 0.40, fine = { N: 15, K: 8, root: 0.45, peak: 0.45, sharp: 1.6 };
    lock(1, [[part + 0.04, 1.14, 0.022], [0.00, 1.06, 0.044], [-0.55, 0.88, 0.052], [-1.05, 0.62, 0.050], [-1.50, 0.38, 0.044], [-1.95, 0.14, 0.024]], 0.098, 0.026, fine);
    lock(2, [[part, 1.04, 0.022], [0.04, 0.95, 0.046], [-0.42, 0.76, 0.056], [-0.86, 0.50, 0.052], [-1.28, 0.27, 0.044], [-1.75, 0.08, 0.022]], 0.088, 0.026, fine);
    lock(3, [[part - 0.03, 0.96, 0.020], [0.12, 0.88, 0.040], [-0.26, 0.69, 0.052], [-0.66, 0.42, 0.048], [-1.02, 0.18, 0.038], [-1.36, 0.02, 0.020]], 0.060, 0.022, fine);
    lock(4, [[part + 0.02, 1.12, 0.022], [0.78, 0.98, 0.044], [1.12, 0.70, 0.048], [1.46, 0.42, 0.042], [1.92, 0.16, 0.024]], 0.094, 0.026, fine);
    lock(5, [[part + 0.02, 1.02, 0.020], [0.66, 0.84, 0.042], [0.92, 0.54, 0.046], [1.18, 0.28, 0.040], [1.60, 0.08, 0.020]], 0.080, 0.024, fine);
    for (const s of [-1, 1]) lock(8 + s, [[s * 1.28, 0.24, 0.022], [s * 1.36, 0.00, 0.026], [s * 1.41, -0.22, 0.016], [s * 1.43, -0.38, 0.006]], 0.034, 0.014, { N: 8, K: 6, root: 0.8, sharp: 1.2 });   // 귀 앞 짧은 구레나룻
    const c = hm.w(hm.rayD(pole, 0.098)), rb = [0.172 * H, 0.150 * H, 0.122 * H], D = V(0, -0.20, -0.98).normalize(), Ub = V().crossVectors(D, V(1, 0, 0)).normalize();
    const at = (x, y, z) => [c[0] + x * rb[0], c[1] + Ub.y * y * rb[1] + D.y * z * rb[2], c[2] + Ub.z * y * rb[1] + D.z * z * rb[2]];
    m.add(grid(16, 28, (i, j) => { const a = PI * i / 15, b = j / 28 * TAU; return at(sin(a) * cos(b), sin(a) * sin(b), cos(a) * 0.96); }, true), { color: tone(61), mat: 2, skin: 'head', gloss: (i, j) => i * 0.75 + (j > 14 ? 28 - j : j) * 0.10 });
    for (const [r, z, a0, k] of [[0.80, 0.42, 0.4, 62], [0.52, 0.76, 2.6, 63], [0.22, 0.95, 4.6, 64]]) {   // 말아 올린 결
      const g = clump([0, 1, 2, 3, 4, 5].map((i) => { const a = a0 + i * 0.92, q = r * (1 - 0.05 * i); return at(q * cos(a), q * sin(a), z); }), 0.042 * H, 0.026 * H, (p) => [p.x - c[0], p.y - c[1], (p.z - c[2]) * 1.6], { N: 16, K: 7, root: 0.4, tip: 0.1, peak: 0.45 });
      m.add(g, { color: mulc(tone(k), 1.02), mat: 2, skin: 'head', gloss: (i, j) => 1.4 * cos(j / 7 * TAU) + k, line: 0.7 });
    }
    const t = hm.w(hm.rayD(pole, 0.026)); m.add(grid(7, 26, (i, j) => { const a = i / 6 * TAU, b = j / 26 * TAU, r = 1 + 0.12 * cos(a); return [t[0] + rb[0] * 0.80 * r * cos(b), t[1] + (Ub.y * r * sin(b) * 0.80 + D.y * 0.16 * sin(a)) * rb[1], t[2] + (Ub.z * r * sin(b) * 0.80 + D.z * 0.16 * sin(a)) * rb[1]]; }, true), { color: lin(spec.hair.tie), skin: 'head', from: t });
    napeRow(320, 6, 0.62, 0.30, 0.13, 0.055, 0.020);
    return {};
  }

  if (style === 'short') {
    let k = 40; napeRow(340, 7, 0.80, 0.36, 0.05, 0.075, 0.040);
    // 뒤와 옆: 위에서 아래로 겹쳐 내려가는 층
    for (const [el, len, n, wd, off] of [[-0.10, 0.36, 9, 0.105, 0.040], [0.34, 0.66, 8, 0.150, 0.064]]) {
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1) * 2 - 1, az = PI + u * (PI - 1.80), side = abs(u) > 0.90, L = side ? len * 0.62 : len, e0 = side ? el + 0.20 : el, jt = (hash(++k) - 0.5) * 0.16;
        lock(k, [[az, e0 + 0.18, off * 0.6], [az + jt * 0.4, e0 - L * 0.30, off], [az + jt, e0 - L * 0.72, off * 0.80], [az + jt * 1.3, e0 - L * 1.05, off * 0.35 + 0.008]], wd, 0.020, { N: 8, K: 6, root: 0.75, peak: 0.45 });
      }
    }
    for (const s of [-1, 1]) {   // 구레나룻과 관자놀이
      lock(++k, [[s * 1.22, 0.50, 0.040], [s * 1.26, 0.20, 0.044], [s * 1.30, -0.08, 0.026], [s * 1.31, -0.30, 0.008]], 0.060, 0.022, { N: 7, K: 6, root: 0.8 });
      lock(++k, [[s * 1.42, 0.72, 0.050], [s * 1.47, 0.46, 0.056], [s * 1.52, 0.22, 0.040]], 0.070, 0.024, { N: 7, K: 6, root: 0.8 });
    }
    // 윗머리: 정수리에서 앞으로 짧게 내린 결. 끝을 가지런히 맞춘다
    for (const [n, e0, e1, wd, off] of [[11, 1.30, 0.36, 0.092, 0.066], [9, 1.50, 0.47, 0.118, 0.078]]) for (let i = 0; i < n; i++) {
      const az = (i / (n - 1) * 2 - 1) * 1.22, e = e1 + 0.17 * (hash(++k) - 0.5) - 0.10 * sm(0.7, 1.2, abs(az)), jt = 0.16 * (hash(k + 31) - 0.5);
      lock(k, [[PI - az * 0.45, 1.16, 0.084], [az * 0.6, 1.40, off + 0.036], [az * 0.85, lerp(e0, e, 0.40), off + 0.014], [az + jt, lerp(e0, e, 0.78), off * 0.92], [az + jt * 1.6, e, off * 0.45]], wd, 0.030, { N: 10, K: 7, root: 0.7, peak: 0.45, sharp: 1.8 });
    }
    for (let i = 0; i < 5; i++) { const az = PI + (i - 2) * 0.55; lock(++k, [[az * 0.5 + 0.8, 1.45, 0.070], [az, 1.15, 0.092], [az, 0.80, 0.088], [az, 0.50, 0.060]], 0.125, 0.034, { N: 7, root: 0.7 }); }
    return {};
  }

  // mop: 가마에서 사방으로 내려오는 부드러운 머리
  let k = 90; napeRow(360, 7, 0.80, 0.36, 0.07, 0.080, 0.045);
  for (const [n, e0, e1, wd, off, sh] of [[17, 0.80, -0.12, 0.092, 0.058, 0], [14, 1.10, 0.10, 0.108, 0.080, 0.5]]) {
    for (let i = 0; i < n; i++) {
      const az = ((i + sh) / n) * TAU, a = atan2(sin(az), cos(az)), f = sm(1.15, 0.65, abs(a)), bk = sm(1.7, 2.5, abs(a)), j = hash(++k) - 0.5;
      const end = lerp(lerp(e1, 0.31 + 0.10 * sh + 0.16 * j, f), e1 - 0.42, bk), sw = -0.12 * f + 0.20 * j;
      lock(k, [[a, e0 + 0.45, off * 0.5], [a + sw * 0.2, lerp(e0 + 0.45, end, 0.36), off], [a + sw * 0.6, lerp(e0 + 0.45, end, 0.72), off * 0.95], [a + sw, end, off * 0.45 + 0.012]], wd * lerp(1, 0.86, f), 0.034, { N: 11, root: 0.55, peak: 0.48, sharp: 1.6 });
    }
  }
  return {};
}

/* ───────────────────────── 뼈대 ───────────────────────── */

const FINGERS = [   // [길이방향, 엄지쪽, 손바닥쪽] 뿌리, 벌어진 각, 마디 길이, 굵기 — 손 길이 1 기준
  { b: [0.47, 0.158, 0.0], fan: 0.10, len: [0.225, 0.145, 0.100], r: [0.053, 0.049, 0.042] },
  { b: [0.50, 0.050, 0.0], fan: 0.02, len: [0.225, 0.150, 0.10], r: [0.055, 0.050, 0.043] },
  { b: [0.48, -0.058, 0.0], fan: -0.07, len: [0.205, 0.140, 0.095], r: [0.053, 0.048, 0.041] },
  { b: [0.44, -0.158, 0.0], fan: -0.17, len: [0.160, 0.105, 0.080], r: [0.047, 0.042, 0.036] },
];
const THUMB = { b: [0.115, 0.120, 0.035], dir: [0.70, 0.69, 0.18], len: [0.20, 0.165, 0.115], r: [0.078, 0.064, 0.051] };
const fingerDir = (f) => (f === 4 ? (() => { const d = THUMB.dir, l = hypot(...d); return d.map((v) => v / l); })() : [cos(FINGERS[f].fan), sin(FINGERS[f].fan), 0]);
const SIDES = [['L', 1], ['R', -1]];

function skeletonOf(spec) {
  const B = spec.shape, H = B.skull, chinY = B.height - B.hairTop - B.skull, J = {}, P = {};
  const add = (n, p, pos) => { J[n] = pos; P[n] = p; };
  const ankleY = 0.052 + 0.10 * B.foot, ball = B.foot * 0.36, heel = B.foot * 0.30;
  add('hips', null, [0, B.hipY, 0]); add('spine', 'hips', [0, B.waistY, 0]); add('chest', 'spine', [0, B.chestY, 0]);
  add('neck', 'chest', [0, B.shoulderY + 0.05 * B.height / 1.62, -0.014]); add('head', 'neck', [0, chinY + 0.17 * H, -0.010]);
  add('jaw', 'head', [0, chinY + 0.30 * H, -0.02]);
  const tie = [0, chinY + 0.80 * H, -0.40 * H];
  add('pony1', 'head', tie); add('pony2', 'pony1', [0, tie[1] - 0.18 * H, tie[2] - 0.20 * H]); add('pony3', 'pony2', [0, tie[1] - 0.52 * H, tie[2] - 0.20 * H]);
  add('bag', 'hips', [0.13, B.hipY + 0.05, -0.05]);
  for (const [s, k] of SIDES) {
    const sx = k * B.shoulderX, eY = B.shoulderY - B.arm[0], wY = eY - B.arm[1], h = B.hand;
    add('clav' + s, 'chest', [k * 0.025, B.shoulderY - 0.01, -0.01]); add('arm' + s, 'clav' + s, [sx, B.shoulderY, -0.008]);
    add('elb' + s, 'arm' + s, [sx, eY, -0.008]); add('fore' + s, 'arm' + s, [sx, eY, -0.008]); add('twist' + s, 'fore' + s, [sx, eY - B.arm[1] * 0.5, -0.008]); add('hand' + s, 'fore' + s, [sx, wY, -0.008]);
    for (let f = 0; f < 5; f++) {
      const F = f === 4 ? THUMB : FINGERS[f], d = fingerDir(f), q = [...F.b];
      for (let i = 0; i < 3; i++) { add(`f${s}${f}${i}`, i ? `f${s}${f}${i - 1}` : 'hand' + s, [sx - k * q[2] * h, wY - q[0] * h, -0.008 + q[1] * h]); for (let c = 0; c < 3; c++) q[c] += d[c] * F.len[i]; }
    }
    add('prop' + s, 'hand' + s, [sx - k * 0.13 * h, wY - 0.42 * h, -0.008]);
    const kY = ankleY + (B.hipY - ankleY) * 0.490;
    add('thigh' + s, 'hips', [k * B.hipX, B.hipY, 0]); add('knee' + s, 'thigh' + s, [k * B.hipX, kY, 0]); add('shin' + s, 'thigh' + s, [k * B.hipX, kY, 0]);
    add('foot' + s, 'shin' + s, [k * B.hipX, ankleY, 0]); add('toe' + s, 'foot' + s, [k * B.hipX, 0, ball]);
  }
  return { J, P, names: Object.keys(J), chinY, ankleY, ball, heel };
}

/* ───────────────────────── 몸·옷 ───────────────────────── */

const SKIN_AO = -0.5;

function buildBody(m, spec, sk, hm) {
  const B = spec.shape, J = sk.J, O = spec.outfit, S = new Surface(B.torso), skinC = lin(spec.skin), k0 = B.height / 1.62, kid = !!O.shorts, male = B.shoulderX > 0.16;
  const ax = [0, B.chestY, 0];
  // 몸통 무게: 골반→허리→가슴, 어깨 끝은 빗장뼈
  const wt = (x, y) => {
    const a = sm(B.waistY - 0.07 * k0, B.waistY + 0.05 * k0, y), b = sm(B.chestY - 0.06 * k0, B.chestY + 0.06 * k0, y), c = 0.75 * sm(0.45, 1.0, abs(x) / B.shoulderX) * sm(B.shoulderY - 0.09 * k0, B.shoulderY + 0.01, y);
    return [['hips', 1 - a], ['spine', a * (1 - b)], ['chest', a * b * (1 - c)], [x > 0 ? 'clavL' : 'clavR', a * b * c]];
  };
  const tSkin = (x, y) => wt(x, y);

  /* 옷감 껍질. 앞이 트인 옷은 gap(y)로 벌어진 각을 준다. 밑단·앞섶은 안으로 접혀 두께가 보인다 */
  function shell({ y0, y1, off, gap = null, th = 0.010, color, rows = 18, cols = 44, neck = true, dip = 0, bdip = 0, ao, line = 1 }) {
    const ys = [[y0 + 0.035, -th], [y0 + 0.001, -th], [y0, -th * 0.4], [y0 + 0.0015, 0], [y0 + 0.006, 0]];
    for (let i = 1; i <= rows; i++) { const s = i / rows; ys.push([y0 + 0.006 + (y1 - y0 - 0.006) * (1 - pow(1 - s, 1.75)), 0]); }
    if (neck) ys.push([y1 + 0.001, -th * 0.5], [y1 - 0.004, -th], [y1 - 0.02, -th]);
    const nC = gap ? cols + 4 : cols;
    const part = grid(ys.length, nC, (i, j) => {
      const [y, dy] = ys[i]; let t, e = 0;
      if (gap) { const g = gap(y), q = clamp((j - 2) / (cols - 1)); t = g + (TAU - 2 * g) * q; e = j < 2 ? (j === 0 ? -th : -th * 0.4) : j > nC - 3 ? (j === nC - 1 ? -th : -th * 0.4) : 0; } else t = j / cols * TAU;
      const yy = y - (dip * neckDip(t) + bdip * napeDip(t)) * sm(y1 - 0.10, y1, y); return S.at(yy, t, off(yy, t) + min(dy, e));
    }, !gap);
    m.add(part, { color: (i, j, x, y, z) => color(ys[i][0], j / nC, i, x, z), skin: tSkin, from: ax, ao: (i, j, x, y, z) => (ao ? ao(x, y, z) : 0) + (ys[i][1] < -0.003 ? -0.5 : 0), line: (i, j) => (ys[i][1] <= -th * 0.99 || (gap && (j === 0 || j === nC - 1)) ? 0 : line) });
  }
  const neckDip = (t) => pow(0.5 + 0.5 * cos(t), 2.2), napeDip = (t) => sm(-0.1, -0.6, cos(t));   // 앞목·뒷목이 파인 정도
  // 목둘레 띠: 껍질 윗단을 따라 두르는 둥근 테
  const neckBand = (y1, dip, off, r, col, bdip = 0, sw = 1.15, nb = 7) => m.add(grid(nb, 36, (i, j) => { const t = j / 36 * TAU, b = i / (nb - 1) * PI * sw - 0.25, y = y1 - dip * neckDip(t) - bdip * napeDip(t), p = S.at(y, t, off(y, t) - r * 0.2 + r * sin(b)); p[1] += r * 1.5 * cos(b); return p; }, true), { color: typeof col === 'function' ? col : col, skin: tSkin, from: [0, y1 - 0.05, -0.016], line: sw > 1.5 ? (i) => (i < nb * 0.55 ? 0.8 : 0) : 0.8 });
  // 옷 위에 얹는 조각(주머니·깃·라펠). map(s,t)→[각,높이]
  function patch(map, off, h, col, { nS = 7, nT = 7, edge = 0.10, line = lin('#2a2430'), skin = tSkin, lift = 0.0015, mat = 0 } = {}) {
    const ss = [0, 0.02, edge, edge + 0.001], S_ = [...ss]; for (let i = 1; i < nS; i++) S_.push(lerp(edge, 1 - edge, i / nS)); S_.push(...ss.map((v) => 1 - v).reverse());
    const T_ = [...ss]; for (let i = 1; i < nT; i++) T_.push(lerp(edge, 1 - edge, i / nT)); T_.push(...ss.map((v) => 1 - v).reverse());
    m.add(grid(T_.length, S_.length, (i, j) => { const [a, y, o = 0] = map(S_[j], T_[i]), b = i === 0 || j === 0 || i === T_.length - 1 || j === S_.length - 1; return S.at(y, a, off(y, a) + o + (b ? lift * 0.2 : lift + h)); }),
      { color: (i, j) => (i < 3 || j < 3 || i > T_.length - 4 || j > S_.length - 4 ? line : typeof col === 'function' ? col(S_[j], T_[i]) : col), skin, from: ax, line: 0, mat });
  }
  const seam = (pts, off, w = 0.0024, col = [0.02, 0.016, 0.024], N = 12, taper = true) => m.add(ribbon(pts.map(([a, y]) => S.at(y, a, off(y, a))), (p) => [p.x, 0, p.z - 0.0], w * k0, 0.0030, N, taper), { color: col, skin: tSkin, from: ax, line: 0 });
const disc = (a, y, r, off, col, mat = 0) => m.add(grid(5, 14, (i, j) => { const q = [1.0, 0.97, 0.80, 0.79, 0][i], b = j / 14 * TAU, yy = y + r * q * cos(b); return S.at(yy, a + r * q * sin(b) / S.f(yy)[0], off(yy, a) + [0, 0.003, 0.0036, 0.0036, 0.0042][i]); }, true), { color: (i) => (i < 3 ? mulc(col, 0.12) : col), mat, skin: tSkin, from: ax, line: 0 });

  /* 목 */
  // 깃이 없는 옷은 목에서 가슴 위까지 한 면으로 이어진 살, 깃이 있는 옷은 목기둥과 셔츠 앞판. 어느 쪽도 목과 옷 사이로 몸속이 보이지 않는다
  const nR = B.neckR, collared = O.top === 'knit' || O.top === 'suit', nk0 = S.hi - 0.055 * k0, nk1 = hm.chinY + 0.20 * hm.H, nq = collared ? 0 : 8;
  const flare = (i, a, k) => { const y = lerp(B.shoulderY - 0.012 * k0, S.hi - 0.004 * k0, i / (k - 1)), p = S.at(y, a), u = pow(i / (k - 1), 3) * 0.55; return [lerp(p[0], nR * sin(a), u), y, lerp(p[2], -0.016 + nR * cos(a), u)]; };
  m.add(grid(11 + nq, 32, (i, j) => { const a = j / 32 * TAU; if (i < nq) return flare(i, a, nq); const s = (i - nq) / 10, y = lerp(collared ? nk0 : S.hi + 0.004 * k0, nk1, s), r = nR * (1.10 - 0.16 * sin(PI * clamp(s * 1.1))) * (1 + 0.06 * pow(1 - s, 4)) * (collared ? lerp(0.86, 1, sm(0, 0.45, s)) : 1); return [r * sin(a), y, lerp(-0.016, -0.012, s) + r * 1.02 * cos(a)]; }, true), {
    color: skinC, mat: 1, ao: (i, j, x, y) => -1.25 * sm(hm.chinY - 0.045 * k0, hm.chinY - 0.020 * k0, y), line: (i) => (i < nq + 1 ? 0 : 1), from: [0, B.shoulderY, -0.014],
    skin: (x, y) => { const a = sm(nk0, J.neck[1] + 0.03 * k0, y), b = sm(J.neck[1], hm.chinY + 0.02, y); return [...wt(x, y).map(([n, w]) => [n, w * (1 - a)]), ['neck', a * (1 - b)], ['head', a * b]]; },
  });
  const knitTop = (a) => S.hi + 0.018 * k0 - 0.024 * k0 * pow(0.5 + 0.5 * cos(a), 1.6);   // 니트 안 셔츠 깃이 접히는 높이: 앞이 낮고 뒤가 높다
  if (collared) m.add(grid(9, 32, (i, j) => { const a = j / 32 * TAU, p = flare(i, a, 9); if (O.top === 'knit') { p[1] = min(p[1], knitTop(a) - 0.010 - 0.0004 * (8 - i)); const by = S.hi - 0.006 - 0.042 * neckDip(a), r = hypot(p[0], p[2] + 0.015), q = lerp(1, min(1, (nR + 0.001) / r), sm(by - 0.022, by - 0.008, p[1])); p[0] *= q; p[2] = -0.015 + (p[2] + 0.015) * q; } return p; }, true), { color: O.top === 'knit' ? mulc(lin(O.inner), 0.92) : lin(O.inner), ao: O.top === 'knit' ? -0.5 : -0.1, skin: tSkin, from: ax, line: 0 });

  /* 팔: 소매. keys: [진행(0어깨 1팔꿈치 2손목), 반지름] */
  function sleeve(s, k, keys, end, col, { cuff = 0, cuffCol = null, th = 0.007, cap = 0.040, cols = 26 } = {}) {
    const [sx, sy, sz] = J['arm' + s], eY = J['fore' + s][1], wY = J['hand' + s][1], f = curve(keys);
    const yOf = (q) => (q < 1 ? lerp(sy, eY, q) : lerp(eY, wY, q - 1)), rows = [];
    for (let i = 0; i < 8; i++) { const a = PI / 2 * i / 8; rows.push([sy + cap * k0 * cos(a), f(0)[0] * 0.87 * sin(a), 0, f(0)[0] * 0.5 * cos(a)]); }   // 위로 갈수록 목 쪽으로 기운다
    for (const q of [0, 0.05, 0.11, 0.18, 0.26, 0.38, 0.55, 0.74, 0.86, 0.94, 1.0, 1.06, 1.14, 1.28, 1.48, 1.66, 1.82].filter((v) => v < end - cuff - 0.03)) rows.push([yOf(q), f(q)[0] * lerp(0.87, 1, sm(-0.02, 0.24, q)), 0, 0]);
    const e = yOf(end), r = f(end)[0], c0 = yOf(end - cuff);
    if (cuff) { const h = (c0 - e); rows.push([c0 + 0.004, f(end - cuff)[0], 0, 0], [c0 + 0.001, r - 0.0015, 0, 0], [c0, r + 0.0035, 1, 0]); for (const u of [0.15, 0.5, 0.85]) rows.push([c0 - h * u, r + 0.0045, 1, 0]); } else rows.push([e + 0.010, r, 0, 0]);
    const R = r + (cuff ? 0.004 : 0); rows.push([e + 0.0015, R, cuff ? 1 : 0, 0], [e, R - th * 0.5, cuff ? 1 : 0, 0], [e + 0.001, R - th, 2, 0], [e + 0.030, R - th, 2, 0]);
    const g = grid(rows.length, cols, (i, j) => { const [y, rr, , sh] = rows[i], a = j / cols * TAU, w = y < sy ? 1.06 : 1; return [sx + rr * sin(a) - sh * k, y, sz + rr * w * cos(a)]; }, true);
    m.add(g, {
      color: (i, j) => (rows[i][2] === 1 ? (cuffCol ? cuffCol(j) : col) : rows[i][2] === 2 ? mulc(cuffCol && cuff ? cuffCol(0) : col, 0.45) : typeof col === 'function' ? col(rows[i][0]) : col), ao: (i) => (rows[i][2] === 2 ? -0.9 : 0),
      skin: (x, y) => limbW(s, y, eY, wY),
    });
    return { e, r: R };
  }
  const sy0 = B.shoulderY, limbW = (s, y, eY, wY) => {
    const d = clamp((y - eY) / (0.036 * k0), -1, 1), tw = sm(eY - 0.02, wY + 0.02, y) * (y < eY ? 1 : 0);
    const c = 0.65 * sm(sy0 - 0.015 * k0, sy0 + 0.035 * k0, y);   // 어깨 위쪽은 빗장뼈를 나눠 따라가 팔을 들어도 목선과 이어진다
    return [['clav' + s, c], ['arm' + s, max(d, 0) * (1 - c)], ['elb' + s, 1 - abs(d)], ['fore' + s, max(-d, 0) * (1 - tw)], ['twist' + s, max(-d, 0) * tw]];
  };
  // 소매 주름: 팔꿈치 안쪽의 짧은 선
  const foldsArm = (s, k, r) => { const [sx, , sz] = J['arm' + s], eY = J['fore' + s][1]; for (const [dy, a0, a1] of [[0.012, 0.2, 1.7], [-0.010, -0.5, 0.9]]) m.add(ribbon([0, 0.5, 1].map((u) => { const a = lerp(a0, a1, u) * k; return [sx + r * sin(a), eY + dy * k0 + 0.012 * k0 * (u - 0.5), sz + r * cos(a)]; }), (p) => [p.x - sx, 0, p.z - sz], 0.0028 * k0, 0.0030, 7), { color: [0.02, 0.016, 0.024], skin: (x, y) => limbW(s, y, eY, eY - 0.2), from: [sx, eY, sz], line: 0 }); };

  /* 바지·다리 */
  const pc = lin(O.bottomColor), hemY = kid ? J.shinL[1] + 0.022 : 0.045 * k0;
  m.add(grid(15, 36, (i, j) => { const s = i / 14, y = lerp(B.torso[0][0] + 0.001, B.waistY + 0.02 * k0, pow(s, 0.8)), p = S.at(y, j / 36 * TAU, 0.006); return p; }, true), { color: pc, skin: (x, y) => { const a = 0.55 * sm(B.hipY + 0.02, B.torso[0][0], y) * sm(0, 0.05, abs(x)); return [...wt(x, y).slice(0, 2).map(([n, w]) => [n, w * (1 - a)]), [x > 0 ? 'thighL' : 'thighR', a]]; }, line: 0.8 });
  for (const [s, k] of SIDES) {
    const hx = J['thigh' + s][0], hy = B.hipY, kY = J['shin' + s][1], aY = J['foot' + s][1], T = B.thigh, C = B.calf;
    const wide = kid ? 1.12 : male ? 1.06 : 1.0;
    const leg = curve(kid ? [[0, C * 1.10 * wide, 0], [aY, C * 1.06 * wide, 0], [lerp(aY, kY, 0.55), C * 1.09 * wide, -0.010 * k0], [kY, T * 0.80 * wide, 0.003], [lerp(kY, hy, 0.6), T * 0.98 * wide, 0], [hy, T * 0.95, -0.004], [hy + 0.05, T * 0.78, -0.004]]
      : [[0, C * 1.10 * wide, 0], [aY, C * 1.08 * wide, 0], [lerp(aY, kY, 0.55), C * 1.12 * wide, -0.002], [kY, T * 0.82 * wide, -0.004], [lerp(kY, hy, 0.6), T * 0.97 * wide, -0.004], [hy, T * 0.95, -0.005], [hy + 0.05, T * 0.78, -0.005]]);   // 바지는 옆에서 앞뒤 선이 모두 곧게 내려온다
    const legW = (x, y) => { const d = clamp((y - kY) / (0.05 * k0), -1, 1), h = 0.55 * sm(hy - 0.03, hy + 0.06, y); return [['thigh' + s, max(d, 0) * (1 - h)], ['hips', max(d, 0) * h], ['knee' + s, 1 - abs(d)], ['shin' + s, max(-d, 0)]]; };
    const ys = []; for (const q of [0.04, 0.02, 0]) ys.push([hy + q, 0]);
    for (const q of [0.15, 0.35, 0.55, 0.72, 0.85, 0.93, 1.0]) ys.push([lerp(hy, kY, q), 0]);
    for (const q of [0.07, 0.15, 0.3, 0.5, 0.7, 0.88]) ys.push([lerp(kY, aY, q), 0]);
    const Y = ys.filter((v) => v[0] > hemY + 0.012); Y.push([hemY + 0.010, 0], [hemY + 0.0015, 0.0005], [hemY, -0.004], [hemY + 0.0015, -0.008], [hemY + 0.03, -0.008]);
    const nY = Y.length;
    m.add(grid(nY, 26, (i, j) => { const [y, o] = Y[i], [r, cz] = leg(y), a = j / 26 * TAU, squ = i === 0 ? 0.3 : 1, x = r * sin(a) + o * sin(a); return [hx + x * squ * (x * k < 0 ? 0.90 : 1.0), y, cz + (r * 1.08 + o) * cos(a) * squ]; }, true), { color: (i) => (i >= nY - 2 ? mulc(pc, 0.5) : pc), skin: legW, ao: (i, j, x, y) => (i >= nY - 2 ? -0.9 : -0.35 * sm(0.02, -0.02, (x - hx) * k + 0.035) * sm(kY, lerp(kY, hy, 0.6), y) * sm(hy - 0.01, hy - 0.10, y)) });
    // 무릎·발목 주름과 옆솔기
    const on = (a, y) => { const [r, cz] = leg(y); return [hx + r * sin(a) * (sin(a) * k < 0 ? 0.9 : 1), y, cz + r * 1.08 * cos(a)]; };
    const fold = (a0, a1, y0, y1, w = 0.0026) => m.add(ribbon([0, 0.5, 1].map((u) => on(lerp(a0, a1, u) * k, lerp(y0, y1, u) - 0.006 * sin(PI * u))), (p) => [p.x - hx, 0, p.z], w * k0, 0.0026, 7), { color: mulc(pc, 0.22), skin: legW, from: [hx, kY, 0], line: 0 });
    if (!kid) { fold(-0.9, 0.3, kY + 0.010, kY + 0.024); fold(0.2, 1.2, kY - 0.016, kY - 0.004); fold(-0.7, 0.5, hemY + 0.050 * k0, hemY + 0.038 * k0); fold(0.1, 1.2, hemY + 0.026 * k0, hemY + 0.040 * k0); fold(-0.15, -1.0, hy - 0.035, hy - 0.012); } else {
      // 맨다리와 양말
      const sockY = aY + 0.045, lg = curve([[0, 0.027, 0], [aY, 0.0265, 0], [lerp(aY, kY, 0.6), 0.035, -0.006], [kY, 0.036, 0.002], [kY + 0.06, 0.044, 0]]), sockC = lin(O.inner);
      const L = [kY + 0.055, kY + 0.03, kY + 0.012, kY, kY - 0.012, kY - 0.03, lerp(aY, kY, 0.6), sockY + 0.012, sockY + 0.002, sockY, sockY - 0.001, sockY - 0.012, sockY - 0.013, aY, 0.03];
      m.add(grid(L.length, 16, (i, j) => { const [r, cz] = lg(L[i]), a = j / 16 * TAU, R = r + (i >= 9 ? 0.004 : 0); return [hx + R * sin(a), L[i], cz + R * cos(a)]; }, true), { color: (i) => (i >= 9 ? (i === 11 || i === 12 ? sockC : sockC) : skinC), mat: 1, skin: legW, ao: (i) => (i < 2 ? -0.9 : 0) });
    }
    shoe(s, k, hx);
  }

  /* 신발: 발 모양 바닥판 위에 얹은 갑피. 바닥은 정확히 y=0 */
  function shoe(s, k, hx) {
    const L = B.foot, bw = L * 0.185, zc = L * 0.17, hl = L * 0.5, loafer = O.shoe === 'loafer', uc = lin(O.shoeColor), sc = lin(O.soleColor), sh = (loafer ? 0.010 : 0.017) * k0;
    const foot = (a, r, o = 0) => { const c = cos(a), q = sin(a), z = c * hl, w = bw * lerp(0.80, 1.06, sm(-0.8, 0.45, c)) + 0.006 * (q * k < 0 ? sm(0.2, 0.9, c) : 0); return [hx + r * (w + o) * Math.sign(q) * pow(abs(q), 0.78) + k * 0.006 * c * r, zc + r * (z + o * c)]; };
    const top = curve([[-1, 0.16], [-0.75, 0.26], [-0.25, 0.26], [0.15, 0.22], [0.55, 0.145], [0.85, 0.12], [1, 0.095]]);
    const w2 = (x, y, z) => { const b = sm(sk.ball - 0.012 * k0, sk.ball + 0.012 * k0, z); return [['foot' + s, 1 - b], ['toe' + s, b]]; };
    const soleR = [[0, 0], [0.55, 0], [0.97, 0], [1, 0.004], [1, sh * 0.5], [1, sh], [0.98, sh + 0.0015]];
    const zz = 24;
    m.add(grid(soleR.length, zz, (i, j) => { const [r, y] = soleR[i], [x, z] = foot(j / zz * TAU, r, 0.004); return [x, y, z]; }, true), { color: sc, skin: w2, mat: 0 });
    const up = [1, 0.985, 0.94, 0.84, 0.66, 0.42, 0.15, 0];
    m.add(grid(up.length, zz, (i, j) => { const r = up[i], a = j / zz * TAU, [x, z] = foot(a, r, -0.001), h = top((z - zc) / hl)[0] * L; return [x, sh + h * pow(max(0, 1 - pow(r, 4.5)), 0.55), z]; }, true), { color: uc, skin: w2, mat: loafer ? 3 : 0, from: [hx, 0, zc] });
    const onTop = (x, z, l = 0.001) => { const q = (z - zc) / hl, h = top(q)[0] * L; let rr = hypot((x - hx) / (bw * lerp(0.80, 1.06, sm(-0.8, 0.45, q))), q); return [x, sh + h * pow(max(0, 1 - pow(min(rr, 1), 4.5)), 0.55) + l, z]; };
    const rib = (pts, w, c) => m.add(ribbon(pts.map(([x, z]) => onTop(hx + x * L, z * L)), () => [0, 1, 0.25], w * k0, 0.0016, 8), { color: c, skin: w2, line: 0, from: [hx, -0.2, zc] });
    if (loafer) rib([[-0.11, 0.30], [-0.06, 0.36], [0, 0.375], [0.06, 0.36], [0.11, 0.30]], 0.0035, mulc(uc, 0.3));
    else { for (const z of [0.26, 0.32, 0.38]) rib([[-0.075, z + 0.01], [0, z], [0.075, z + 0.01]], 0.009, kid ? lin(O.accent) : lin('#b9bcc4')); rib([[-0.13, 0.42], [-0.08, 0.475], [0, 0.49], [0.08, 0.475], [0.13, 0.42]], 0.003, mulc(uc, 0.35)); }
  }

  /* 윗옷 종류별 */
  const tc = lin(O.topColor), ic = lin(O.inner), dk = mulc(tc, 0.62), ink = mulc(tc, 0.20), topY = S.hi;
  const flat = (o) => () => o;
  // 접힌 깃. 목을 따라 서고(h) 접혀서 몸통 곡면 위로 drop(각)만큼 내려온다. th0: 앞이 벌어진 각, spread: 아래로 갈수록 더 벌어지는 정도
  function collar({ h, th0, spread = 0.3, drop, off, col, thick = 0.005, cols = 28, r0 = nR + 0.004, dip = 0 }) {
    const edgeC = mulc(col, 0.16);
    const QS = [0, 0.12, 0.35, 0.6, 0.85, 0.955, 0.96, 1], R = 4 + QS.length + 1, US = [0, 0.0055, 0.0056]; for (let j = 1; j < cols; j++) US.push(j / cols); US.push(1 - 0.0056, 1 - 0.0055, 1);
    const nU = US.length;
    m.add(grid(R + 3, nU, (i, j) => {   // 마지막 세 줄은 깃 안감: 밑에서 봐도 외곽선 면의 검은 뒷면이 보이지 않는다
      const u = US[j], q = i < 4 ? 0 : i >= R ? [0.92, 0.5, 0.06][i - R] : QS[min(QS.length - 1, i - 4)], g = th0 + spread * q, a = g + (TAU - 2 * g) * u, aa = min(a, TAU - a), ff = neckDip(a), D = drop(aa), y0 = topY - 0.012 - dip * ff, yt = topY - 0.012 - dip * ff * 0.75 + h, e = j === 0 || j === nU - 1;
      const neckPt = (y, r) => [(r0 + r) * sin(a), y, -0.016 + (r0 + r) * 1.04 * cos(a) + 0.004 * ff];
      if (i < 3) return neckPt([y0 - 0.008, lerp(y0, yt, 0.6), yt - 0.001][i], [0, 0, 0.0005][i]);
      if (i === 3) return neckPt(yt + 0.001, thick * 0.5);
      const y = lerp(yt - 0.001, y0 - D, q), low = min(y, topY), s2 = S.at(low, a, off + thick * (e && i > 4 ? 0.3 : 1) - (i >= R - 1 ? thick * 1.1 : 0)), n2 = neckPt(y, i >= R ? 0.0004 : thick + 0.001), k = sm(topY + 0.004, topY - 0.012, y);
      return [lerp(n2[0], s2[0], k), (i === R - 1 ? y + 0.0005 : y) + (s2[1] - low) * k, lerp(n2[2], s2[2], k)];
    }), { color: (i, j) => (i < 3 ? mulc(col, 0.88) : i >= R ? mulc(col, 0.80) : i > R - 4 || (i > 3 && (j < 2 || j > nU - 3)) ? edgeC : col), skin: (x, y) => [['chest', 0.88], ['neck', 0.12]], ao: (i) => (i < 3 ? -0.25 : 0), line: (i) => (i < 4 || i >= R ? 0 : 1), from: [0, topY - 0.06, -0.016] });
  }
  // 니트 안에 받쳐 입은 셔츠 깃: 목을 따라 서고 짧게 접혀, 끝은 니트 목둘레 안으로 들어간다. top(각)=접힌 자리의 높이, base(각)=니트 속 끝점
  function tuckCollar({ top, base, col, g0 = 0.022, g1 = 0.50, cols = 40 }) {
    const r0 = nR + 0.0026 * k0, th = 0.0028, pt = (a, r, y) => [r * sin(a), y, -0.015 + r * 1.03 * cos(a)], from = [0, topY - 0.05, -0.016], us = Array.from({ length: cols + 1 }, (_, j) => j / cols); us.splice(1, 0, 0.0050, 0.0052); us.splice(us.length - 1, 0, 0.9948, 0.9950);
    // 위쪽은 목을 어느 만큼 따라가 고개를 숙여도 살이 뚫지 않고, 니트 속 끝은 가슴에 붙어 있어 고개를 돌려도 니트를 뚫지 않는다
    const skin = (x, y, f = 1) => { const a = 0.60 * f * sm(nk0, J.neck[1] + 0.03 * k0, y); return [...wt(x, y).map(([n, w]) => [n, w * (1 - a)]), ['neck', a]]; };
    // 받침: 목 둘레를 빈틈없이 두르는 띠. 앞이 벌어진 자리에서는 이 띠가 보인다
    const BQ = [1, 0.75, 0.5, 0.25, 0.08, 0];
    m.add(grid(9, 40, (i, j) => {
      const a = j / 40 * TAU, y = top(a); if (i > 5) return pt(a, r0 + [0.0010, 0, -0.0004][i - 6], y + [0.0002, 0.0006, -0.030][i - 6]);
      const q = BQ[i], k = pow(q, 1.35), A = pt(a, r0 + 0.0024, y - 0.0006), Z = base(a); return [lerp(A[0], Z[0] - 0.0036 * sin(a), k), lerp(A[1], Z[1] - 0.002, q), lerp(A[2], Z[2] - 0.0036 * cos(a), k)];
    }, true), { color: (i) => mulc(col, i > 6 ? 0.80 : 0.86), ao: (i) => (i > 6 ? -0.5 : -0.1), skin: (x, y, z, i) => skin(x, y, i < 6 ? 1 - sm(0.15, 0.95, BQ[i]) : 1), from, line: 0 });
    const QS = [0, 0.12, 0.3, 0.5, 0.7, 0.88, 1], n = QS.length, R = 4 + n, qOf = (i) => (i < 4 ? 0 : i < R ? QS[i - 4] : [0.98, 0.5, 0.10][i - R]);
    m.add(grid(R + 3, us.length, (i, j) => {
      const q = qOf(i), g = lerp(g0, g1, pow(q, 0.9)), a = g + (TAU - 2 * g) * us[j], y = top(a), e = us[j] === 0 || us[j] === 1 ? 0 : 1;
      if (i < 4) return pt(a, r0 + [0.0020, 0.0018, 0.0030, 0.0052][i], y + [-0.012, -0.002, 0.0008, -0.0006][i]);
      const A = pt(a, r0 + 0.0064, y - 0.0030), Z = base(a), k = pow(q, 1.35), t = i < R ? 0 : th * e, p = [lerp(A[0], Z[0], k), lerp(A[1], Z[1], q), lerp(A[2], Z[2], k)], l = 0.0030 * sin(PI * min(1, q * 1.1)) * sm(1.3, 0.5, min(a, TAU - a));   // 앞쪽 깃 날은 살짝 도톰하게 떠서 받침과 갈라져 보인다
      return [p[0] - sin(a) * (t - l), p[1] - t * 0.3, p[2] - cos(a) * (t - l)];
    }), { color: (i, j) => (i < 2 || i >= R ? mulc(col, 0.80) : j < 2 || j > us.length - 3 ? mulc(col, 0.26) : col), ao: (i) => (i < 2 ? -0.2 : 0), skin: (x, y, z, i) => skin(x, y, 1 - sm(0.15, 0.95, qOf(i))), from, line: (i, j) => (i < 2 || i >= R ? 0 : j < 2 || j > us.length - 3 ? 0.3 : 0.5) });
    const L = [0.06, 0.3, 0.6, 1].map((q) => { const A = pt(0, r0 + 0.0030, top(0) - 0.0006), Z = base(0); return [0, lerp(A[1], Z[1] - 0.002, q), lerp(A[2], Z[2] - 0.0030, pow(q, 1.35))]; }); m.add(ribbon(L, () => [0, 0, 1], 0.0014, 0.0008, 6, false), { color: mulc(col, 0.40), skin: (x, y) => skin(x, y, 1 - sm(0.15, 0.95, (top(0) - y) / (top(0) - base(0)[1]))), from, line: 0 });
  }
  // 셔츠 깃 받침: 목을 두르는 띠와 앞 여밈선
  function collarStand(h, dip, col) {
    const y = (ff, u) => topY - 0.026 - dip * ff + (h + 0.012) * u, r = nR + 0.0035, at = (a, u, o) => { const ff = neckDip(a); return [(r + o) * sin(a), y(ff, u), -0.016 + (r + o) * 1.04 * cos(a) + 0.004 * ff]; };
    m.add(grid(4, 28, (i, j) => at(j / 28 * TAU, [0, 0.5, 1, 1.01][i], i === 3 ? -0.004 : 0), true), { color: col, ao: -0.05, skin: () => [['chest', 0.88], ['neck', 0.12]], from: [0, topY - 0.02, -0.016], line: 0 });
    m.add(ribbon([at(0.05, 0, 0), at(0.05, 0.5, 0), at(0.05, 0.98, 0)], () => [0, 0, 1], 0.0018, 0.0012, 4, false), { color: mulc(col, 0.3), skin: () => [['chest', 0.88], ['neck', 0.12]], from: [0, topY - 0.02, -0.016], line: 0 });
  }
  let garment = 0.012, offTop = () => 0.02, strapInfo = null;

  if (O.top === 'rainJacket' || O.top === 'suit') {
    const suit = O.top === 'suit';
    // 속옷(티/블라우스)
    shell({ y0: B.waistY - 0.05, y1: topY - (suit ? 0.004 : 0.022), off: flat(0.004), color: () => ic, th: 0.004, rows: 14, cols: 36, dip: suit ? 0.05 : 0.022, bdip: 0.030, line: suit ? 0 : 1 });
    if (suit) { collarStand(0.018, 0.030, ic); collar({ h: 0.018, th0: 0.05, spread: 0.40, drop: (a) => 0.008 + 0.042 * exp(-pow((a - 0.26) / 0.36, 2)), off: 0.008, col: ic, dip: 0.030 }); } else neckBand(topY - 0.022, 0.022, flat(0.004), 0.0055, mulc(ic, 0.90), 0.030);
    const y0 = suit ? B.hipY - 0.018 : B.hipY + 0.006, y1 = topY - (suit ? 0.010 : 0.024);
    const off = suit ? (y, t) => 0.013 + 0.016 * sm(B.waistY, y0, y) + 0.004 * sm(B.waistY, B.chestY + 0.05, y) + 0.004 * sm(0.6, 0, abs(t))
      : (y) => 0.020 + 0.018 * sm(B.waistY + 0.10, y0, y) + 0.016 * sm(B.chestY, B.waistY, y) * sm(y0 - 0.06, B.waistY, y) + 0.003 * sm(B.chestY, B.shoulderY, y) - 0.007 * sm(B.shoulderY, topY, y);
    garment = 0.030; offTop = off;
    const G = suit ? curve([[y0, 0.36], [B.hipY + 0.05, 0.16], [B.waistY - 0.03, 0.03], [B.waistY + 0.01, 0.02], [B.chestY + 0.02, 0.36], [B.shoulderY, 0.62], [y1, 0.95]])
      : curve([[y0, 0.36], [B.waistY, 0.33], [B.chestY, 0.34], [B.shoulderY - 0.02, 0.44], [B.shoulderY + 0.025, 0.66], [y1, 0.92]]);
    const gap = (y) => G(y)[0];
    shell({ y0, y1, off, gap, th: suit ? 0.007 : 0.011, color: () => tc, rows: 20, cols: 46 });
    if (!suit) {
      for (const k of [1, -1]) {
        // 앞섶 덧단, 똑딱단추, 주머니
        seam([0, 0.33, 0.66, 1].map((u) => { const y = lerp(y0 + 0.006, B.chestY + 0.030, u); return [k * (gap(y) + 0.165), y]; }), off, 0.0022, ink, 14, false);
        for (const y of [y0 + 0.035, B.waistY - 0.02, B.waistY + 0.065, B.chestY + 0.045]) disc(k * (gap(y) + 0.085), y, 0.0072, off, k > 0 ? lin('#fff3c4') : lin('#fff3c4'), 3);
        patch((u, v) => [k * lerp(0.86, 1.42, u), lerp(B.waistY - 0.105, B.waistY - 0.058, v) + 0.012 * (u - 0.5)], off, 0.004, tc, { nS: 6, nT: 3, line: ink, edge: 0.05 });
        seam([[k * 0.88, B.waistY - 0.108], [k * 0.90, y0 + 0.018], [k * 1.15, y0 + 0.012], [k * 1.40, y0 + 0.018], [k * 1.42, B.waistY - 0.096]], off, 0.0020, ink, 16, false);
      }
      seam([0, 0.5, 1, 1.5, 2].map((u) => [lerp(gap(y0) + 0.1, TAU - gap(y0) - 0.1, u / 2), y0 + 0.016]), off, 0.0018, ink, 40, false);
      // 뒤로 젖힌 모자
      const HR = 0.062;
      m.add(grid(26, 12, (i, j) => {
        const u = i / 25 * 2 - 1, a = PI + u * 2.32, w = pow(max(0, 1 - pow(abs(u), 3.2)), 0.6), b = j / 12 * TAU, back = 0.5 - 0.5 * cos(a);
        const rr = 0.010 + 0.030 * w * lerp(0.70, 1, 1 - sin(a) * sin(a)) * (0.55 + 0.45 * back), rh = rr * lerp(1.0, 1.55, back * w), cy = topY - 0.010 - 0.030 * back * w - 0.036 * (1 - back), R = HR + 0.026 * back + 0.010 - 0.022 * pow(abs(u), 8) - 0.012 * sin(a) * sin(a);
        const r = R + rr * cos(b); return [r * sin(a) * 1.02, cy + rh * sin(b), -0.016 + r * cos(a)];
      }, true), { color: (i, j) => (j > 3 && j < 7 ? dk : tc), ao: (i, j) => (j > 3 && j < 7 ? -0.6 : 0), skin: (x, y) => [['chest', 0.85], ['neck', 0.15]] });
    } else {
      // 라펠과 윗깃, 단추, 주머니 덮개
      const yB = B.waistY + 0.012, yT = B.shoulderY + 0.012, yN = B.shoulderY - 0.030;
      for (const k of [1, -1]) {
        patch((u, v) => { const y = lerp(yB, yN, v), wd = (0.10 + 0.52 * pow(v, 0.75)) * (1 - 0.0 * v); return [k * (gap(y) - 0.02 + wd * u), y + 0.018 * u * v, 0.002]; }, off, 0.005, tc, { nS: 5, nT: 12, edge: 0.035, line: mulc([1, 1, 1], 0.012) });
        patch((u, v) => { const y = lerp(yN + 0.004, yT + 0.020, v); return [k * (gap(y) - 0.02 + lerp(0.60, 0.72, v) * u), y + 0.012 * u * (1 - v), 0.002]; }, off, 0.006, tc, { nS: 5, nT: 5, edge: 0.05, line: mulc([1, 1, 1], 0.012) });
        patch((u, v) => [k * lerp(0.72, 1.28, u), lerp(B.waistY - 0.108, B.waistY - 0.084, v) + 0.006 * (u - 0.5)], off, 0.003, tc, { nS: 5, nT: 2, line: mulc([1, 1, 1], 0.010), edge: 0.06 });
        seam([[k * 0.62, B.chestY + 0.01], [k * 0.70, B.waistY], [k * 0.80, B.waistY - 0.08]], off, 0.0020, mulc(tc, 0.3));
      }
      disc(0.02, B.waistY - 0.004, 0.0085, off, lin('#4a4a54'), 3);
      collar({ h: 0.010, th0: 0.98, spread: -0.05, drop: () => 0.032, off: 0.018, col: tc, r0: nR + 0.016 });
    }
    for (const [s, k] of SIDES) {
      const r = B.sleeve;
      if (suit) { const q = sleeve(s, k, [[0, r * 1.02], [0.5, r * 0.95], [1, r * 0.88], [1.5, r * 0.82], [2, r * 0.78]], 1.84, tc, { th: 0.006, cap: 0.043 }); shirtCuff(s, q.e, r * 0.70, 0.012); } else sleeve(s, k, [[0, r * 1.12], [0.5, r * 1.10], [1, r * 1.05], [1.5, r * 0.95], [1.8, r * 0.86], [2, r * 0.82]], 1.80, tc, { cuff: 0.17, cap: 0.047, th: 0.010, cuffCol: () => mulc(tc, 0.96) });
      foldsArm(s, k, suit ? r * 0.89 : r * 1.06);
    }
  }
  function shirtCuff(s, e, r, h) { const [sx, , sz] = J['arm' + s]; const R = [[e + 0.02, 0], [e - h + 0.002, 0], [e - h, -0.002], [e - h + 0.001, -0.004], [e + 0.01, -0.004]]; m.add(grid(5, 16, (i, j) => { const a = j / 16 * TAU, q = r + R[i][1]; return [sx + q * sin(a), R[i][0], sz + q * cos(a)]; }, true), { color: ic, skin: (x, y) => limbW(s, y, J['fore' + s][1], J['hand' + s][1]), ao: (i) => (i > 2 ? -0.8 : 0) }); }

  if (O.top === 'knit') {
    const y0 = B.hipY + 0.030, off = (y) => 0.014 + 0.012 * sm(B.waistY + 0.06, B.waistY - 0.03, y) * sm(y0 - 0.02, y0 + 0.06, y) - 0.004 * sm(B.shoulderY, topY, y);
    const offN = (y, a = 0) => off(y) - 0.013 * k0 * sm(topY - 0.036 * k0, topY - 0.004, y) * pow(abs(sin(a)), 2);   // 목둘레 옆을 목 쪽으로 좁힌다
    garment = 0.020;
    shell({ y0: y0 - 0.016, y1: y0 + 0.06, off: flat(0.0175), color: () => ic, th: 0.004, rows: 3, cols: 40, neck: false });   // 셔츠 밑단
    const kn1 = topY - 0.004, kDip = 0.042; offTop = off; shell({ y0: y0 + 0.041, y1: kn1, dip: kDip - 0.004, off: offN, color: () => tc, rows: 20, cols: 56, th: 0.009 });
    shell({ y0: B.chestY, y1: topY - 0.032, off: flat(0.003), color: () => ic, th: 0.004, rows: 8, cols: 40, dip: 0.030, line: 0 });   // 니트 속 셔츠
    // 시보리: 옷감 위에 얹은 선이 아니라 골이 진 띠 하나
    const RB = [[0.030, -0.009], [0.001, -0.009], [0, -0.004], [0.002, 0], [0.012, 0.001], [0.024, 0.001], [0.036, 0.001], [0.043, 0], [0.046, -0.005], [0.046, -0.012]], NB = 112;
    m.add(grid(RB.length, NB, (i, j) => { const y = y0 + RB[i][0]; return S.at(y, j / NB * TAU, off(y0 + 0.045) + RB[i][1] - (j % 2 ? 0.0012 : 0)); }, true), { color: (i, j) => (i < 2 ? dk : mulc(tc, j % 2 ? 0.66 : 1)), ao: (i) => (i < 2 ? -0.6 : 0), skin: tSkin, from: ax, line: (i) => (i < 2 || i > 6 ? 0 : 1) });
    // 목둘레와 셔츠 깃
    neckBand(kn1 - 0.002, kDip, (y, a) => offN(y, a) - 0.002, 0.0062, (i, j) => mulc(tc, j % 2 ? 0.92 : 0.78), 0, 2.0, 12);   // 안쪽까지 감아 깃과의 사이로 옷 속이 보이지 않게 한다
    tuckCollar({ col: ic, top: knitTop, base: (a) => { const y = kn1 - 0.001 - kDip * neckDip(a); return S.at(y, a, offN(y, a) - 0.0050); } });
    for (const [s, k] of SIDES) { const r = B.sleeve; sleeve(s, k, [[0, r * 1.06], [0.5, r * 0.96], [1, r * 0.84], [1.5, r * 0.70], [2, r * 0.50]], s === 'L' ? 1.70 : 1.86, tc, { cuff: 0.13, cuffCol: (j) => mulc(tc, j % 2 ? 1 : 0.66), th: 0.007, cols: 32 }); foldsArm(s, k, r * 0.87); }
  }
  if (O.top === 'hoodie') {
    const y0 = B.hipY - 0.004, gold = lin(O.accent), off = (y) => 0.014 + 0.014 * sm(B.waistY + 0.06, B.waistY - 0.02, y) * sm(y0 - 0.02, y0 + 0.05, y) - 0.004 * sm(B.shoulderY, topY, y);
    garment = 0.024; offTop = off;
    shell({ y0, y1: topY - 0.010, dip: 0.012, off, color: (y) => (y < y0 + 0.024 ? mulc(tc, 0.86) : tc), rows: 18, cols: 40, th: 0.008 });
    seam([0, 0.25, 0.5, 0.75, 1].map((u) => [u * TAU, y0 + 0.026]), off, 0.0030, ink, 40, false);
    // 가슴의 금빛 별
    const R1 = 0.040, cy = B.chestY + 0.022, star = (a) => { const q = abs(frac(a / (TAU / 5) + 0.5) * 2 - 1) * PI / 5, r = 0.48; return r * sin(PI / 5) / (sin(q) + r * sin(PI / 5 - q)); };
    const ring = [[0, 0.0060], [0.45, 0.0055], [0.86, 0.0050], [0.865, 0.0050], [1.0, 0.0036], [1.02, -0.001]];
    m.add(grid(ring.length, 40, (i, j) => { const a = j / 40 * TAU, r = ring[i][0] * R1 * star(a), x = r * sin(a), y = cy + r * cos(a); return S.at(y, x / S.f(y)[0] * 0.98, off(y) + ring[i][1]); }, true), { color: (i) => (i < 3 ? gold : mulc(gold, 0.18)), mat: 3, skin: tSkin, from: ax, line: 0 });
    // 주머니
    seam([[-0.62, y0 + 0.032], [-0.52, y0 + 0.075], [0, y0 + 0.079], [0.52, y0 + 0.075], [0.62, y0 + 0.032]], off, 0.0030, ink, 18, false);
    // 모자와 끈
    m.add(grid(29, 12, (i, j) => { const a = PI + (i % 28) / 28 * TAU, b = j / 12 * TAU, back = 0.5 - 0.5 * cos(a), rr = 0.012 + 0.014 * back, rh = rr * lerp(1, 1.5, back), r = nR + 0.018 + 0.012 * back + rr * cos(b); return [r * sin(a) * 1.05, topY - 0.012 - 0.014 * (1 - back) + 0.004 * back + rh * sin(b), -0.010 + r * cos(a)]; }, true), { color: (i, j) => (j > 3 && j < 8 ? ic : tc), ao: (i, j) => (j > 3 && j < 8 ? -0.4 : 0), skin: () => [['chest', 0.85], ['neck', 0.15]] });
    for (const k of [1, -1]) { const q = [[k * 0.22, B.shoulderY + 0.004, 0.006], [k * 0.25, B.shoulderY - 0.03, 0.004], [k * 0.24, B.shoulderY - 0.066, 0.004]].map(([a, y, o]) => S.at(y, a, off(y) + o)); m.add(clump(q, 0.0042, 0.0042, (p) => [p.x * 0.2, 0, 1], { N: 7, K: 6, root: 1, tip: 0.9 }), { color: (i) => (i > 5 ? gold : ic), skin: tSkin, line: 0.7 }); }
    for (const [s, k] of SIDES) { const r = B.sleeve; sleeve(s, k, [[0, r * 1.10], [0.5, r * 1.06], [1, r * 1.0], [1.5, r * 0.98], [2, r * 0.78]], 1.88, tc, { cuff: 0.16, cuffCol: () => mulc(tc, 0.86), th: 0.007 }); foldsArm(s, k, r * 1.01); }
  }

  /* 손 */
  for (const [s, k] of SIDES) hand(s, k);
  function hand(s, k) {
    const [wx, wy, wz] = J['hand' + s], h = B.hand, W = (l, w, n) => [wx - k * n * h, wy - l * h, wz + w * h];
    const caps = []; let q;
    for (let f = 0; f < 5; f++) { const F = f === 4 ? THUMB : FINGERS[f], d = fingerDir(f); q = [...F.b]; for (let i = 0; i < 3; i++) { const e = q.map((v, c) => v + d[c] * F.len[i]); caps.push([q, e, F.r[i] * (i ? 1 : 1.03), F.r[min(2, i + 1)], f]); q = e; } }
    // 손바닥 단면: [길이, 반너비, 반두께, 가로중심]
    const pw = male ? 1.06 : 1, palm = curve([[-0.75, 0.150, 0.135, 0], [-0.40, 0.135, 0.115, 0], [-0.10, 0.122 * pw, 0.098, 0], [0.03, 0.128 * pw, 0.092, 0], [0.16, 0.176 * pw, 0.092, 0.006], [0.34, 0.208 * pw, 0.084, 0.002], [0.46, 0.212 * pw, 0.068, 0.0], [0.535, 0.188 * pw, 0.050, 0], [0.560, 0.150, 0.026, 0]]);
    const sdPalm = (p) => { const l = clamp(p[0], -0.75, 0.55), [a, b, c] = palm(l), x = (p[1] - c) / a, y = p[2] / b, r = pow(pow(abs(x), 2.6) + pow(abs(y), 2.6), 1 / 2.6); const d2 = (r - 1) * min(a, b) * (1.0); const e = p[0] - 0.545; return e > 0 ? hypot(max(d2, 0), e) + min(d2, 0) * 0 : d2; };
    const sdCap = (p, [a, b, r0, r1]) => { const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], t = clamp(((p[0] - a[0]) * bx + (p[1] - a[1]) * by + (p[2] - a[2]) * bz) / (bx * bx + by * by + bz * bz)); return hypot(p[0] - a[0] - bx * t, p[1] - a[1] - by * t, p[2] - a[2] - bz * t) - lerp(r0, r1, t); };
    const smin = (a, b, r) => { const g = clamp(0.5 + 0.5 * (b - a) / r); return lerp(b, a, g) - r * g * (1 - g); };
    // 손가락 f와 손바닥만 매끄럽게 섞는다(손가락끼리는 붙지 않게)
    const field = (p, f) => { let d = sdPalm(p); let t = 9; for (const c of caps) if (f < 0 ? true : c[4] === f) { const v = sdCap(p, c); if (f < 0) d = smin(d, v, c[4] === 4 ? 0.075 : 0.035); else t = min(t, v); } return f < 0 ? d : smin(d, t, f === 4 ? 0.075 : 0.035); };
    const gradF = (p, f) => { const e = 0.004, g = [0, 1, 2].map((c) => { const a = [...p], b = [...p]; a[c] += e; b[c] -= e; return field(a, f) - field(b, f); }), l = hypot(...g) || 1; return g.map((v) => v / l); };
    const project = (p, f) => { for (let i = 0; i < 4; i++) { const d = clamp(field(p, f), -0.03, 0.03), g = gradF(p, f); p = p.map((v, c) => v - g[c] * d * 0.9); } return p; };
    const toW = (n) => { const v = [-k * n[2], -n[0], n[1]], l = hypot(...v) || 1; return v.map((x) => x / l); };
    const handSkin = (l) => { const a = sm(-0.09, 0.05, l), eY = J['fore' + s][1]; return l > 0.05 ? [['hand' + s, 1]] : [['hand' + s, a], ...limbW(s, wy - l * h, eY, wy).map(([n, w]) => [n, w * (1 - a)])]; };
    // 관절선은 따로 띄우지 않고 손가락 면의 정점색으로 넣는다. 면 자체라서 윤곽 밖으로 나갈 수 없다
    const ink2 = [skinC[0] * 0.78, skinC[1] * 0.58, skinC[2] * 0.54];
    // 손바닥 끝은 가까운 손가락 뿌리를 따라간다. 안 그러면 주먹을 쥘 때 손바닥 끝만 남아 손마디 밖으로 솟는다
    const palmSkin = ([l, w]) => {
      const g = 0.80 * sm(0.40, 0.55, l); if (!g) return handSkin(l);
      let f = 0; while (f < 2 && w < FINGERS[f + 1].b[1]) f++; const u = clamp((FINGERS[f].b[1] - w) / (FINGERS[f].b[1] - FINGERS[f + 1].b[1]));
      return [['hand' + s, 1 - g], [`f${s}${f}0`, g * (1 - u)], [`f${s}${f + 1}0`, g * u]];
    };
    // 손바닥(손목 위 소매 속까지)
    const pl = [-0.60, -0.40, -0.25, -0.12, -0.04, 0.04, 0.12, 0.20, 0.28, 0.36, 0.43, 0.49, 0.53, 0.555, 0.56], pc_ = 32, pq = [];
    m.add(grid(pl.length, pc_, (i, j) => {
      const l = pl[i], [a, b, c] = palm(l), t = j / pc_ * TAU, e = 2 / 2.6, r = i === pl.length - 1 ? 0 : 1; let p = [l, c + r * a * Math.sign(cos(t)) * pow(abs(cos(t)), e), r * b * Math.sign(sin(t)) * pow(abs(sin(t)), e)];
      if (l > 0 && r) p = project(p, -1); if (l > 0.42 && r) { const g = gradF(p, -1), q = 0.034 * sm(0.41, 0.50, l); p = p.map((v, c) => v - g[c] * q); } pq.push(p);   // 손마디에서는 살짝 들어가 손가락 면이 겉이 된다
      return W(...p);
    }, true), { color: skinC, mat: 1, skin: (x, y, z, i, j) => palmSkin(pq[i * pc_ + j]), normal: (x, y, z, nn, i, j) => (pl[i] > 0.02 && i < pl.length - 1 ? toW(gradF(pq[i * pc_ + j], -1)) : nn), ao: (i, j) => (pl[i] < -0.35 ? -0.6 : 0), line: (i, j) => (pl[i] > 0.4 ? 0 : cos(j / pc_ * TAU) > 0.15 && pl[i] > 0 && pl[i] < 0.34 ? 0 : 0.8) });   // 손마디 쪽 선은 손가락이 그린다
    // 손가락
    for (let f = 0; f < 5; f++) {
      const F = f === 4 ? THUMB : FINGERS[f], d = fingerDir(f), tot = F.len[0] + F.len[1] + F.len[2], rt = F.r[2], K = 14;
      const side = f === 4 ? (() => { const a = [-d[1], d[0], 0], l = hypot(...a); return a.map((v) => v / l); })() : [-d[1], d[0], 0], nor = [d[1] * side[2] - d[2] * side[1], d[2] * side[0] - d[0] * side[2], d[0] * side[1] - d[1] * side[0]];
      const j1 = F.len[0], j2 = F.len[0] + F.len[1], st = [-0.07, -0.02, 0.03, j1 * 0.60, j1 * 0.86, j1 - 0.009, j1, j1 + 0.009, j1 * 1.18, lerp(j1, j2, 0.5), lerp(j1, j2, 0.82), j2 - 0.008, j2, j2 + 0.008, lerp(j2, tot, 0.5), tot, tot + rt * 0.45, tot + rt * 0.80, tot + rt * 0.97, tot + rt];
      const rad = (x) => (x < j1 ? lerp(F.r[0], F.r[1], x / j1) : x < j2 ? lerp(F.r[1], F.r[2] * 1.04, (x - j1) / (j2 - j1)) : x < tot ? F.r[2] * 1.02 : rt * sqrt(max(0, 1 - pow((x - tot) / rt, 2)))), pp = [];
      m.add(grid(st.length, K, (i, j) => {
        const x = st[i], r = max(rad(x), i === st.length - 1 ? 0 : 0.004) * (i === 0 ? 0.8 : 1), a = j / K * TAU;
        let p = [0, 1, 2].map((c) => F.b[c] + d[c] * x + r * (side[c] * cos(a) * 1.0 + nor[c] * sin(a) * 0.94));
        if (i > 0 && x < j1 * 0.9) p = project(p, f); pp.push(p); return W(...p);
      }, true), {
        color: (i, j) => (f < 4 && (i === 6 || i === 12) && (j === 10 || j === 11) ? ink2 : skinC), mat: 1,
        skin: (X, Y, Z, i) => { const x = st[i], b0 = sm(-0.05, 0.06, x), b1 = sm(j1 - 0.045, j1 + 0.045, x), b2 = sm(j2 - 0.035, j2 + 0.035, x); return [['hand' + s, 1 - b0], [`f${s}${f}0`, b0 * (1 - b1)], [`f${s}${f}1`, b0 * b1 * (1 - b2)], [`f${s}${f}2`, b0 * b1 * b2]]; },
        normal: (X, Y, Z, nn, i, j) => { if (st[i] > j1 * 0.8) return nn; const p = i ? pp[i * K + j] : project(pp[j], -1), g = gradF(p, f), a = gradF(p, -1), u = sm(0, 0.11, st[i]); return toW(g.map((v, c) => lerp(a[c], v, u))); }, line: (i) => (f === 4 ? [0, 0, 0.45][i] ?? 0.8 : [0, 0, 0.65][i] ?? 0.8),
      });
      // 손톱
      const nl = rt * 1.55, nw = rt * 0.74, dn = [nor, side], top = -1;
      m.add(grid(6, 7, (i, j) => { const u = i / 5, v = j / 6 * 2 - 1, x = tot + rt * 0.62 - nl * (1 - u), wv = nw * v * (1 - 0.35 * pow(abs(u * 2 - 1), 4)), rr = rad(x) + (abs(v) > 0.9 || i === 0 ? 0.0005 : 0.0050), hh = 0.94 * sqrt(max(0, rr * rr - wv * wv)); return W(...[0, 1, 2].map((c) => F.b[c] + d[c] * x + dn[1][c] * wv + dn[0][c] * hh * top)); }),
        { color: (i, j) => (i === 0 || j === 0 || j === 6 ? [skinC[0] * 0.70, skinC[1] * 0.48, skinC[2] * 0.45] : i === 5 ? [0.93, 0.84, 0.80] : [skinC[0] * 1.02, skinC[1] * 0.80, skinC[2] * 0.78]), mat: 1, skin: `f${s}${f}2`, line: 0, from: W(...[0, 1, 2].map((c) => F.b[c] + d[c] * tot)) });
    }
  }
  /* 서류 가방과 끈 */
  if (O.bag) {
    const bc = lin(O.bag);
    const c = [0.205, B.hipY - 0.045, -0.085], ry = -0.95, cr = cos(ry), sr = sin(ry), L = (x, y, z) => [c[0] + x * cr + z * sr, c[1] + y, c[2] - x * sr + z * cr];
    // 끈: 가방 앞고리 → 앞가슴 → 오른 어깨 → 등 → 가방 뒷고리. 옷 겉면 위에서 팽팽하게 당긴 곡선을 구한다
    const suit = O.top === 'suit', lay = suit ? 0.0075 : 0.0020, sc = O.strap ? lin(O.strap) : mulc(bc, 1.25), Np = 104, LINK = 12, HW = 0.0125;
    const [ax_, ay_, az_] = J.armR, cr0 = B.sleeve * (suit ? 1.02 : 1.12) * 0.90, ch0 = (suit ? 0.043 : 0.047) * k0;
    const dT = (x, y, z, o) => (S.rho(x, y, z, offTop(y, 1) + o) - 1) * 0.10;                                         // 몸통 옷까지(부호 거리 비슷한 값)
    const dC = (x, y, z, o) => { const t = clamp((y - ay_) / ch0), q = hypot(x - ax_ - 0.5 * cr0 * t, z - az_) / (cr0 + o), e = max(0, y - ay_) / (ch0 + o); return (hypot(q, e) - 1) * 0.045; };   // 오른 소매 윗부분까지
    const dist = (p, o) => min(dT(p.x, p.y, p.z, o), dC(p.x, p.y, p.z, o)), gr = (p, o) => { const e = 0.0015, a = (x, y, z) => dist({ x: p.x + x, y: p.y + y, z: p.z + z }, o); return V((a(e, 0, 0) - a(-e, 0, 0)) / (2 * e), (a(0, e, 0) - a(0, -e, 0)) / (2 * e), (a(0, 0, e) - a(0, 0, -e)) / (2 * e)); };
    const settle = (p, o, pushOnly) => { for (let q = 0; q < 6; q++) { const d = dist(p, o); if (pushOnly && d >= 0) return; const g = gr(p, o), l = g.lengthSq(); if (l < 1e-6) return; p.addScaledVector(g, -clamp(d / l, -0.02, 0.02)); } };
    const ends = [V(...L(0.055, 0.104, 0.024)), V(...L(-0.065, 0.104, 0.024))], top = V(-0.121 * k0, B.shoulderY + 0.05 * k0, -0.012), mid = Np / 2, path = [];
    settle(top, lay + 0.001);
    for (let i = 0; i <= Np; i++) { const f = i < mid, E = f ? ends[0] : ends[1], u = f ? 1 - i / mid : (i - mid) / mid, w = 0.5 - 0.5 * cos(PI * u); path.push(V(lerp(top.x, E.x, w), lerp(top.y, E.y, w), lerp(top.z, E.z, u) + (f ? 0.13 : -0.13) * sin(PI * u))); }
    const air = ends.map((E) => { const g = gr(E, lay); return max(0, dist(E, lay) / g.length()); });                 // 고리가 옷에서 떨어진 거리: 끝에서만 서서히 벌어진다
    for (let it = 0; it < 160; it++) {
      const old = path.map((p) => p.clone()), pin = it < 150;
      for (let i = 1; i < Np; i++) { if (pin && i === mid) continue; path[i].addScaledVector(old[i - 1].clone().add(old[i + 1]).multiplyScalar(0.5).sub(old[i]), 0.9); const n = min(i, Np - i), o = air[i < mid ? 0 : 1] * pow(clamp(1 - n / LINK), 1.6); settle(path[i], lay + o); }
    }
    const nor = path.map((p, i) => gr(p, lay).normalize()), first = m.p.length / 3;
    // 지금까지의 곡선은 겉옷 두께만큼 뜬 매끈한 면 위에 있다. 실제로 놓인 옷 삼각형에 내려 앉힌다: 앞섶이 벌어진 곳은 셔츠까지 내려가고 깃은 넘어간다
    const byI = Object.fromEntries(Object.entries(m.bi).map(([n, i]) => [i, n])), wear = /^(hips|spine|chest|clav[LR]|armR)$/, P3 = (i) => V(m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2]), tris = [];
    for (let t = 0; t < m.ix.length; t += 3) { const a = m.ix[t], b = m.ix[t + 1], c = m.ix[t + 2]; if (m.fx[a * 4 + 1] === 1 || ![a, b, c].every((i) => wear.test(byI[m.si[i * 4]]))) continue; const A = P3(a); if (path.some((p) => p.distanceToSquared(A) < 0.01)) tris.push([A, P3(b), P3(c), a, b, c]); }
    const ray = new THREE.Ray(), hitP = V(), high = [], under = [];
    path.forEach((p, i) => {
      const T = V().subVectors(path[min(Np, i + 1)], path[max(0, i - 1)]).normalize(), W = V().crossVectors(T, nor[i]).normalize(); let h = -1, who = null, mid_ = -1;
      for (const w of [0, -1, -0.5, 0.5, 1]) { ray.origin.copy(p).addScaledVector(W, w * HW).addScaledVector(nor[i], 0.014); ray.direction.copy(nor[i]).negate(); for (const t of tris) if (ray.intersectTriangle(t[0], t[1], t[2], false, hitP)) { const q = 0.014 - hitP.distanceTo(ray.origin); if (q < -0.05) continue; if (q > h) h = q; if (!w && q > mid_) { mid_ = q; who = t; } } }
      high.push(h); const acc = {}; if (who) for (const v of who.slice(3)) for (let k = 0; k < 4; k++) if (m.sw[v * 4 + k] > 0) acc[byI[m.si[v * 4 + k]]] = (acc[byI[m.si[v * 4 + k]]] || 0) + m.sw[v * 4 + k] / 3; under.push(who ? acc : null);
    });
    let sit = path.map((_, i) => { let o = -1; for (let j = max(LINK, i - 12); j <= min(Np - LINK, i + 12); j++) if (high[j] > -1) o = max(o, high[j] - 0.0040 * abs(i - j)); return (o > -1 ? o + 0.0024 + (suit ? 0.0070 : 0.0010) * exp(-pow((i - mid + 3) / 4, 2)) : 0) * sm(0, LINK, min(i, Np - i)); });   // 어깨 위는 팔을 들 때 소매가 솟으므로 조금 더 띄운다
    for (let q = 0; q < 6; q++) sit = sit.map((o, i) => { const e = min(i, Np - i); return e < 1 ? 0 : max((sit[i - 1] + o + sit[i + 1]) / 3, high[i] > -1 && e > 2 ? high[i] + 0.0024 : -1); });   // 꺾임을 펴되 옷 밑으로는 내려가지 않는다
    path.forEach((p, i) => p.addScaledVector(nor[i], sit[i]));
    const ride = path.map((_, i) => { const w = {}; let n = 0; for (let j = max(0, i - 3); j <= min(Np, i + 3); j++) if (under[j]) { n++; for (const b in under[j]) w[b] = (w[b] || 0) + under[j][b]; } return n ? Object.entries(w).map(([b, e]) => [b, e / n]) : wt(path[i].x, path[i].y); });
    m.add(grid(Np + 1, 6, (i, j) => {
      const p = path[i], T = V().subVectors(path[min(Np, i + 1)], path[max(0, i - 1)]).normalize(), O_ = nor[i].clone(); O_.addScaledVector(T, -O_.dot(T)).normalize(); const W = V().crossVectors(T, O_);
      const [w, o] = [[-1, -0.001], [-0.9, 0.0032], [0.9, 0.0032], [1, -0.001], [0.9, -0.002], [-0.9, -0.002]][j]; return [p.x + W.x * w * HW + O_.x * o, p.y + W.y * w * HW + O_.y * o, p.z + W.z * w * HW + O_.z * o];
    }, true), { color: sc, skin: (x, y, z, i) => {   // 바로 밑의 옷과 같은 뼈를 따라가고, 고리 가까이에서만 가방을 따라간다
      const q = sm(LINK, 1, min(i, Np - i)), w = ride[i].map(([n, e]) => [n, e * (1 - q)]);
      w.push(['bag', q]); return w;
    }, line: 0.8 });
    strapInfo = { first, rows: Np + 1, cols: 6, link: LINK };
    for (const e of ends) m.add(rbox([e.x, e.y - 0.004, e.z], [0.017, 0.007, 0.007], ry, 0.4, 7, 12), { color: lin('#c9ccd4'), mat: 3, skin: 'bag', line: 0.6 });
    m.add(rbox(c, [0.142, 0.100, 0.036], ry, 0.22, 10, 24), { color: bc, skin: 'bag', mat: 0 });
    for (const sd of [1, -1]) {   // 덮개, 버클
      const z0 = 0.0375 * sd, quad = (pts, col) => m.add(ribbon(pts.map((p) => L(p[0], p[1], z0)), () => [sr * sd, 0, cr * sd], 0.0035, 0.0012, 10, false), { color: col, skin: 'bag', line: 0, from: c });
      quad([[-0.128, 0.014], [0, 0.010], [0.128, 0.014]], [0.12, 0.12, 0.14]);
      m.add(rbox(L(0, 0.008, z0), [0.013, 0.010, 0.004], ry, 0.3, 6, 10), { color: lin('#c9ccd4'), mat: 3, skin: 'bag', line: 0.6 });
    }
    m.add(clump([L(-0.04, 0.094, 0), L(-0.032, 0.122, 0), L(0.032, 0.122, 0), L(0.04, 0.094, 0)], 0.0065, 0.0065, () => [sr, 0, cr], { N: 8, K: 6, root: 1, tip: 1, peak: 0.5 }), { color: bc, skin: 'bag', line: 0.8 });
  }

  /* 전화기(prop 뼈의 크기로 나타났다 사라진다) */
  for (const [s, k] of SIDES) { if (s === 'L') continue; const [x, y, z] = J['prop' + s]; m.add(rbox([x, y, z], [0.0045, 0.068, 0.034], 0, 0.22, 8, 16), { color: lin('#23252e'), mat: 3, skin: 'prop' + s }); m.add(rbox([x - k * 0.0046, y, z], [0.0008, 0.062, 0.030], 0, 0.2, 6, 12), { color: lin('#58708c'), mat: 3, skin: 'prop' + s, line: 0 }); m.add(rbox([x + k * 0.005, y + 0.045, z + 0.012], [0.0015, 0.012, 0.012], 0, 0.3, 6, 10), { color: lin('#0f1015'), skin: 'prop' + s, line: 0 }); }

  return { S, garment, tSkin, strap: strapInfo, bagBox: O.bag ? { c: [0.205, B.hipY - 0.045, -0.085], h: [0.142, 0.100, 0.036], ry: -0.95 } : null };
}

/* ───────────────────────── 동작 ─────────────────────────
   동작 = 시간의 순수 함수. 모두 dur초(걸음은 travel)마다 처음 자세로 되돌아와 이음매가 없다.
   팔 목표는 어깨 기준(x 바깥쪽, y 위, z 앞)이고 팔 길이를 1로 잰다. ha>0이면 머리 기준(h*는 머리뼈 높이 1, j*는 손 길이 1로 재어 더한다). */

const ARM0 = { x: 0.14, y: -0.955, z: 0.05, ex: 0.30, ey: -0.2, ez: -1, fx: 0, fy: -1, fz: 0.12, nx: -1, ny: 0, nz: -0.25, w: 0.8, fist: 0, flat: 0, point: 0, ha: 0, hx: 0, hy: 0, hz: 0, jx: 0, jy: 0, jz: 0, tip: 0, kn: 0 };   // tip=1이면 h*는 손목이 아니라 검지 끝(kn=1이면 검지 둘째 관절)의 자리다. 이때 hx·hy는 눈 가운데에서 잰 거리, hz는 얼굴 겉면에서 뜬 거리
const BODY0 = { hx: 0, hy: 0, hz: 0, hyaw: 0, hpit: 0, hrol: 0, sp: 0, sy: 0, sr: 0, np: 0, ny: 0, nr: 0, shL: 0, shR: 0, sfL: 0, sfR: 0, phone: 0, gx: 0, gy: 0, lid: 0, lidR: 0, cry: 0, wipe: 0, sob: 0 };
const FOOT0 = { x: 0, z: 0.004, y: 0, p: 0, yaw: 0.16, on: 1 };
const newPose = () => ({ b: { ...BODY0 }, L: { ...ARM0 }, R: { ...ARM0 }, fL: { ...FOOT0 }, fR: { ...FOOT0 } });
const osc = (t, per, ph = 0) => sin(TAU * (t / per + ph));
// 부드러운 키프레임 [[시간,값]...]
const kf = (t, k) => { if (t <= k[0][0]) return k[0][1]; for (let i = 0; i < k.length - 1; i++) if (t <= k[i + 1][0]) return lerp(k[i][1], k[i + 1][1], sm(k[i][0], k[i + 1][0], t)); return k[k.length - 1][1]; };
const rise = (t, a, b, c, d) => sm(a, b, t) * (1 - sm(c, d, t));
const armTo = (A, B, k) => { for (const q in B) A[q] = lerp(A[q], B[q], k); };

function breathe(p, t, amt = 1, per = 3.2) {   // 숨: 가슴이 오르고 어깨가 따라 오른다
  const b = osc(t, per) * amt; p.b.sp += -0.010 * b; p.b.shL += 0.022 * b; p.b.shR += 0.022 * b; p.b.np += 0.007 * b; p.L.x += 0.006 * b; p.R.x += 0.006 * b;
}

const HOLD = { x: 0.20, y: -0.60, z: 0.42, ex: 0.5, ey: -1, ez: -0.35, fx: -0.35, fy: 0.05, fz: 1, nx: -0.9, ny: -0.3, nz: 0, w: 0.3 };   // 배 앞에 든 손

export const ACTIONS = {
  idle: { dur: 6.4, fn(p, t) {
    const w = osc(t, 6.4); breathe(p, t);
    Object.assign(p.b, { hx: 0.022 * w, hrol: 0.020 * w, hyaw: 0.02 * w }); p.b.sr -= 0.026 * w; p.b.sy -= 0.02 * w; p.b.nr += 0.012 * osc(t, 6.4, -0.08); p.b.ny += 0.03 * osc(t, 6.4, 0.2);
    p.L.z += 0.012 * osc(t, 6.4, -0.1); p.R.z += 0.012 * osc(t, 6.4, 0.35);
  } },
  look: { dur: 6.0, fn(p, t) {
    breathe(p, t, 1.4, 2.0);
    const y = kf(t, [[0, 0], [0.18, -0.06], [0.62, 0.62], [1.75, 0.58], [2.02, 0.66], [2.55, -0.55], [3.5, -0.60], [3.72, -0.50], [4.2, 0.22], [4.75, 0.18], [5.4, 0], [6, 0]]), yl = kf(t - 0.12, [[0, 0], [0.62, 0.62], [1.75, 0.58], [2.55, -0.55], [3.5, -0.6], [4.2, 0.2], [5.4, 0], [5.88, 0]]);
    p.b.ny += y; p.b.sy += yl * 0.22; p.b.gx += clamp((y - yl) * 2.5, -1, 1); p.b.np += kf(t, [[0, 0.02], [1, -0.05], [2.6, 0.05], [3.6, -0.06], [4.3, 0.14], [5.2, 0.05], [6, 0.02]]);
    p.b.shL += 0.10; p.b.shR += 0.10; p.b.hx += 0.012 * osc(t, 6, 0.1); p.b.sp += 0.03;
    armTo(p.R, { ...HOLD, x: 0.02, y: -0.50, z: 0.40, fx: -1, fy: 0.25, fz: 0.45, nx: -0.3, ny: -0.2, nz: -1, fist: 0.45 }, 1);
    armTo(p.L, { ...HOLD, x: 0.02, y: -0.60, z: 0.36, fx: -1, fy: 0.1, fz: 0.5, nx: -0.2, ny: 0.4, nz: -1, fist: 0.35 }, 1);
    p.R.y += 0.010 * osc(t, 2); p.L.y += 0.010 * osc(t, 2);
  } },
  nod: { dur: 2.6, fn(p, t) {
    breathe(p, t, 1, 2.6);
    const n = kf(t, [[0, 0], [0.16, -0.06], [0.44, 0.30], [0.74, 0.02], [1.02, 0.20], [1.40, -0.01], [1.8, 0], [2.6, 0]]);
    p.b.np += n; p.b.sp += kf(t, [[0, 0], [0.22, -0.012], [0.52, 0.045], [1.1, 0.035], [1.7, 0], [2.6, 0]]);
  } },
  ask: { dur: 3.8, fn(p, t) {
    breathe(p, t, 1, 3.8);
    const e = rise(t, 0.10, 0.62, 2.5, 3.4), prep = rise(t, 0, 0.12, 0.12, 0.34), bt = e * (0.030 * osc(t, 0.95) * sm(0.6, 0.9, t) * (1 - sm(2.2, 2.6, t)));
    for (const s of ['L', 'R']) { armTo(p[s], { x: 0.36, y: -0.58 + bt, z: 0.46, ex: 0.55, ey: -1, ez: -0.45, fx: 0.30, fy: 0.12, fz: 1, nx: -0.25, ny: 1, nz: 0.05, w: 0.25, flat: 0.7 }, e * (s === 'L' ? 0.94 : 1)); p[s].y -= 0.015 * prep; }
    p.b.shL += 0.09 * e; p.b.shR += 0.09 * e; p.b.sp += 0.055 * e - 0.02 * prep; p.b.np += -0.05 * e; p.b.nr += 0.085 * e; p.b.hz += 0.008 * e;
  } },
  argue: { dur: 2.8, fn(p, t) {
    const beat = (a) => { const u = t - a; return u < -0.22 || u > 0.55 ? 0 : u < 0 ? -0.45 * sin(PI * (u + 0.22) / 0.22) : sin(PI * pow(u / 0.55, 0.55)); }, c = beat(0.42) + beat(1.06) + 0.75 * beat(1.72), h = 0.62 + 0.38 * rise(t, 0.0, 0.35, 2.0, 2.7);
    armTo(p.R, { x: 0.13, y: -0.44 - 0.13 * c, z: 0.62 + 0.06 * c, ex: 0.75, ey: -0.9, ez: -0.2, fx: -0.12, fy: 0.42 - 0.42 * c, fz: 1, nx: -1, ny: 0.1, nz: 0, w: 0.15, flat: 0.95 }, h);
    armTo(p.L, { x: 0.20, y: -0.94, z: -0.02, fist: 0.8 }, 1);
    p.b.sp += 0.075 + 0.035 * c; p.b.sy += 0.10 * h; p.b.hyaw += 0.05; p.b.np += -0.03 + 0.055 * c; p.b.nr -= 0.03; p.b.ny -= 0.10; p.b.hz += 0.012 + 0.006 * c; p.b.shR += 0.05; p.b.hy -= 0.004 * max(c, 0);
  } },
  yell: { dur: 2.6, fn(p, t) {
    const e = 0.55 + 0.45 * rise(t, 0.12, 0.42, 1.65, 2.5), pr = rise(t, 0, 0.12, 0.14, 0.34), q = (e - 0.55) * 2.2, tr = q * 0.006 * osc(t, 0.13);
    p.b.sp += 0.20 * e - 0.07 * pr + tr; p.b.hpit += 0.07 * e; p.b.hz += -0.020 * e; p.b.hy -= 0.014 * e; p.b.np += -0.16 * e + 0.05 * pr; p.b.shL += 0.12 * e; p.b.shR += 0.12 * e; p.b.sfL -= 0.06 * e; p.b.sfR -= 0.06 * e;
    for (const s of ['L', 'R']) armTo(p[s], { x: 0.26, y: -0.88, z: -0.12 + tr, ex: 0.7, ey: 0, ez: -1, fist: 1, w: 1, nx: -1, nz: 0.1 }, e);
  } },
  react: { dur: 3.4, fn(p, t) {
    const e = sm(0.06, 0.26, t) * (1 - 0.35 * sm(0.34, 0.8, t)) * (1 - sm(2.0, 3.2, t)), pr = rise(t, 0, 0.06, 0.06, 0.16);
    p.b.sp += -0.20 * e + 0.025 * pr; p.b.hz += -0.010 * e; p.b.hy -= 0.012 * e; p.b.np += 0.13 * e; p.b.shL += 0.20 * e; p.b.shR += 0.20 * e; p.b.sy += -0.09 * e; p.b.ny += 0.06 * e;
    armTo(p.R, { x: 0.12, y: -0.36, z: 0.44, ex: 0.7, ey: -1, ez: -0.3, fx: -0.25, fy: 1, fz: 0.25, nx: -0.25, ny: 0.05, nz: 1, w: 0.1, flat: 0.55 }, e); armTo(p.L, { x: 0.22, y: -0.62, z: 0.36, ex: 0.6, ey: -1, ez: -0.4, fx: -0.2, fy: 0.55, fz: 0.8, nx: -0.4, ny: -0.2, nz: 1, w: 0.2, flat: 0.4 }, e * 0.92);
    breathe(p, t, 0.8 + 1.4 * e, 3.4 / 3);
  } },
  button: { dur: 3.2, fn(p, t) {
    const e = rise(t, 0.12, 0.72, 2.05, 2.85), pr = rise(t, 0, 0.14, 0.16, 0.40), push = rise(t, 0.78, 0.92, 1.12, 1.34);
    armTo(p.R, { x: 0.02, y: -0.16, z: 0.83 + 0.055 * push, ex: 0.55, ey: -1, ez: -0.1, fx: -0.02, fy: 0.02, fz: 1, nx: -0.30, ny: -1, nz: 0, w: 0.2, point: 1 }, e);
    p.R.z -= 0.03 * pr; p.b.sp += 0.030 * e - 0.02 * pr + 0.012 * push; p.b.sy += 0.13 * e - 0.03 * pr; p.b.ny -= 0.11 * e; p.b.sfR += 0.12 * e + 0.04 * push; p.b.np += 0.06 * e; p.b.hz += 0.006 * e; breathe(p, t, 0.7, 3.2);
  } },
  phone: { dur: 6.0, fn(p, t) {
    breathe(p, t, 1, 3); const n = kf(t, [[0, 0], [1.2, 0.04], [2.0, 0.10], [2.4, 0.03], [3.6, 0], [4.4, 0.06], [6, 0]]);
    p.b.phone = 1; p.b.nr -= 0.07; p.b.np += 0.04 + n; p.b.ny += 0.05 * osc(t, 6); p.b.shR += 0.06; p.b.hx += 0.015 * osc(t, 6, 0.3); p.b.hrol += 0.014 * osc(t, 6, 0.3);
    armTo(p.R, { ha: 1, x: 0.2, y: -0.2, z: 0.5, hx: 0.383, hy: 0.445, hz: 0, jx: 0.22, jy: -0.75, jz: 0.14, ex: 0.42, ey: -1, ez: 0.10, fx: -0.02, fy: 1, fz: -0.30, nx: -1, ny: -0.10, nz: 0.12, w: 0, fist: 0.36 }, 1);
    armTo(p.L, { x: 0.12, y: -0.70, z: 0.34, ex: 0.7, ey: -1, ez: -0.4, fx: -0.9, fy: 0.05, fz: 0.5, nx: -0.4, ny: 0, nz: -1, w: 0.2, fist: 0.25 }, 0.0);
  } },
  cry: { dur: 4.8, fn(p, t) {   // 살짝 쥔 오른손 검지의 등으로 눈 밑을 안쪽에서 바깥쪽으로 훔친다. 왼팔은 내린다
    const sob = (0.5 + 0.5 * osc(t, 0.40)) * (rise(t, 0.3, 0.6, 1.4, 1.8) + 0.8 * rise(t, 2.7, 3.0, 3.7, 4.1)), wipe = rise(t, 1.45, 1.75, 2.35, 2.75), go = kf(t, [[0, 1], [1.05, 1], [1.55, 0], [1.75, 0], [2.45, 1], [4.8, 1]]);
    p.b.sp += 0.10 + 0.012 * sob; p.b.np += 0.14 + 0.02 * osc(t, 4.8); p.b.shL += 0.05 + 0.085 * sob; p.b.shR += -0.10 + 0.050 * sob; p.b.hy -= 0.006; p.b.nr += 0.05; p.b.ny -= 0.04; p.b.lid += 0.06 + 0.12 * sob; p.b.lidR += 0.45 + 0.50 * wipe; p.b.sfL += 0.06; p.b.sfR += 0.08; p.b.cry = 1; p.b.wipe = wipe; p.b.sob = sob;
    armTo(p.R, { ha: 1, tip: 1, x: 0.05, y: -0.1, z: 0.4, hx: lerp(-0.034, 0.086, go), hy: lerp(-0.055, -0.035, go), hz: 0.004, kn: 1, ex: 0.22, ey: -1, ez: 0.10, fx: -0.70, fy: 0.62, fz: -0.28, nx: -0.30, ny: -0.68, nz: -0.60, w: 0, fist: 0.80 }, 1);
    armTo(p.L, { x: 0.10, y: -0.955, z: 0.09 }, 1); p.L.y += 0.010 * sob;
  } },
  happy: { dur: 2.4, fn(p, t) {
    const h = pow(max(0, osc(t, 0.8)), 1.4) * rise(t, 0.0, 0.3, 1.3, 1.9), e = 0.80 + 0.20 * rise(t, 0, 0.3, 1.5, 2.2);
    p.fL.p = p.fR.p = 0.30 * h; p.b.hy += 0.030 * h; p.b.np += -0.05 + 0.03 * h; p.b.nr += 0.07 * osc(t, 2.4); p.b.sr += 0.03 * osc(t, 2.4); p.b.shL += 0.10 * e; p.b.shR += 0.10 * e; p.b.sp -= 0.03; breathe(p, t, 1, 2.4);
    for (const s of ['L', 'R']) armTo(p[s], { x: -0.02, y: -0.36 + 0.02 * h, z: 0.47, ex: 0.8, ey: -1, ez: -0.15, fx: -0.45, fy: 1, fz: 0.25, nx: -0.8, ny: -0.1, nz: -0.55, w: 0.15, fist: 0.72 }, e);
  } },
  present: { dur: 5.0, fn(p, t) {
    breathe(p, t, 1, 2.5); const e = 0.72 + 0.28 * rise(t, 0.05, 0.6, 3.6, 4.7), b = rise(t, 0.7, 0.95, 1.05, 1.5) + rise(t, 2.1, 2.35, 2.45, 2.9), g = rise(t, 0.35, 0.8, 1.7, 2.2);
    armTo(p.R, { x: 0.70, y: -0.20 + 0.03 * b, z: 0.36 + 0.02 * b, ex: 0.3, ey: -1, ez: -0.5, fx: 0.92, fy: 0.25, fz: 0.45, nx: 0.12, ny: 0.55, nz: 1, w: 0.3, flat: 1 }, e);
    armTo(p.L, { ...HOLD, x: -0.02, y: -0.62, z: 0.36, fx: -0.9, fy: 0.0, fz: 0.5, nx: -0.4, ny: 0, nz: -1, fist: 0.18 }, 0.85);
    p.b.sy -= 0.13 * e; p.b.ny += -0.34 * g + 0.10 * e; p.b.nr += 0.03; p.b.hx += -0.010 * e; p.b.hrol -= 0.012 * e; p.b.shR += 0.05 * e; p.b.np += 0.02 * b; p.b.gx -= 0.3 * g;
  } },
  wave: { dur: 2.4, fn(p, t) {
    const e = 0.80 + 0.20 * rise(t, 0, 0.3, 1.9, 2.4), w = osc(t, 0.6) * rise(t, 0.02, 0.25, 1.9, 2.35); breathe(p, t, 1, 2.4);
    armTo(p.R, { x: 0.40 + 0.07 * w, y: 0.26, z: 0.30, ex: 0.75, ey: -1, ez: -0.25, fx: 0.10 + 0.30 * w, fy: 1, fz: 0.05, nx: -0.10, ny: 0.05, nz: 1, w: 0.1, flat: 1 }, e); p.b.nr -= 0.05; p.b.sr += 0.03; p.b.shR += 0.10 * e; p.b.hx -= 0.008;
  } },
  walk: { gait: { stride: 1.10, duty: 0.62, lift: 0.075, dir: 1, roll: 0.62, toe: 0.30 }, fn(p, t, u) {
    const a = sin(TAU * u), a2 = cos(TAU * 2 * u);   // u=0에서 왼발이 앞에 닿는다
    const c = cos(TAU * (u - 0.02)); p.b.hy += -0.020 - 0.011 * cos(TAU * 2 * (u - 0.06)); p.b.hyaw += -0.075 * c; p.b.sy += 0.150 * c; p.b.ny += -0.075 * c; p.b.hx += 0.016 * a; p.b.hrol += -0.022 * sin(TAU * (u - 0.06)); p.b.sr += 0.022 * sin(TAU * (u - 0.06)); p.b.sp += 0.030; p.b.np += -0.010 + 0.010 * a2;
    p.L.z += -0.03 - 0.30 * c; p.R.z += -0.03 + 0.30 * c; p.L.y += 0.055 - 0.02 * -c; p.R.y += 0.055 - 0.02 * c; p.L.w = p.R.w = 0.92; p.L.x = p.R.x = 0.15;
  } },
  run: { gait: { stride: 2.05, duty: 0.34, lift: 0.26, dir: 1, roll: 0.75, toe: 0.05, kick: 1.0 }, fn(p, t, u) {
    const c = cos(TAU * (u - 0.04)), s = sin(TAU * u); p.b.hy += -0.075 - 0.030 * cos(TAU * 2 * (u - 0.17)); p.b.hyaw += -0.13 * c; p.b.sy += 0.26 * c; p.b.ny += -0.13 * c; p.b.sp += 0.13; p.b.hpit += 0.07; p.b.np -= 0.13; p.b.hrol -= 0.02 * s; p.b.shL += 0.05; p.b.shR += 0.05;
    for (const [q, k] of [[p.L, -1], [p.R, 1]]) Object.assign(q, { x: 0.10 - 0.07 * k * c, y: -0.55 + 0.10 * k * c, z: 0.20 + 0.38 * k * c, ex: 0.42, ey: -0.45, ez: -1, w: 1, fist: 0.85, nx: -1, ny: 0, nz: 0 });
  } },
  back: { gait: { stride: 0.78, duty: 0.66, lift: 0.055, dir: -1, roll: 0.40, toe: 0 }, fn(p, t, u) {
    const c = cos(TAU * u), s = sin(TAU * u); p.b.hy += -0.030 - 0.006 * cos(TAU * 2 * (u - 0.1)); p.b.hyaw += 0.05 * c; p.b.sy -= 0.06 * c; p.b.sp += -0.035; p.b.np += 0.05; p.b.hx += 0.016 * s; p.b.shL += 0.09; p.b.shR += 0.09; p.b.ny += 0.02 * c;
    armTo(p.L, { x: 0.24, y: -0.72, z: 0.30 + 0.03 * c, ex: 0.6, ey: -0.8, ez: -0.7, fx: -0.05, fy: -0.15, fz: 1, nx: -0.6, ny: -0.8, nz: 0, w: 0.5, flat: 0.3 }, 0.9); armTo(p.R, { x: 0.22, y: -0.66, z: 0.36 - 0.03 * c, ex: 0.6, ey: -0.8, ez: -0.7, fx: -0.05, fy: 0.1, fz: 1, nx: -0.6, ny: -0.8, nz: 0, w: 0.5, flat: 0.3 }, 0.9);
  } },
};

// 걸음: travel(미터)이 위상을 정한다. 딛는 발은 root가 나아간 만큼 뒤로 물러나 월드에서 멈춘다
function gaitFeet(p, g, u, L) {
  const st = g.stride, h = g.duty * st / 2;
  for (const [f, ph] of [[p.fL, 0], [p.fR, 0.5]]) {
    const q = frac(u + ph);
    if (q < g.duty) {
      const s = q / g.duty; f.z = g.dir * (h - st * q); f.on = 1; f.y = 0;
      f.p = g.dir > 0 ? g.roll * pow(sm(0.55, 1.0, s), 1.5) : g.roll * (1 - sm(0, 0.40, s));
    } else {
      const w = (q - g.duty) / (1 - g.duty), v = min(1, w / 0.86), e = v * v * (3 - 2 * v); f.on = 0;
      f.z = g.dir * (-h + st * e - st * (q - g.duty)); f.y = g.lift * pow(sin(PI * v), 1.4) * (g.kick ? 1.25 - 0.5 * v : 1);
      f.p = g.dir > 0 ? (g.roll + (g.kick || 0) * sin(PI * min(1, v * 1.35))) * (1 - sm(0, 0.62, v)) - g.toe * sm(0.45, 0.92, v) * (1 - sm(0.86, 1, w)) : g.roll * sm(0.5, 0.95, v);
    }
    f.yaw = 0.10; f.x = -0.12 * 0.1; f.z *= 1; f.L = L;
  }
}

/* ───────────────────────── 표정 ─────────────────────────
   눈썹·눈꺼풀·입꼬리의 변화량. 입 벌림(mouth)과는 따로 논다 */
const EXPR = {
  neutral: {},
  happy: { bi: 0.010, bo: 0.006, bm: 0.008, lu: -0.10, ll: 0.62, mc: 0.034, mw: 0.22, blush: 0.32, op: 0.05 },
  sad: { bi: 0.040, bo: -0.026, bm: -0.004, bx: 0.006, lu: -0.26, sl: 0.62, ll: 0.10, gy: -0.020, mc: -0.0165, mw: -0.12, frown: 0.45, tear: 0.62, under: 0.75, my: -0.004 },
  surprised: { bi: 0.040, bo: 0.036, bm: 0.012, lu: 0.30, ll: -0.25, ir: -0.22, mw: -0.30, op: 0.22, O: 0.6 },
  angry: { bi: -0.036, bo: 0.022, bm: -0.006, bx: 0.018, lu: -0.10, sl: -0.72, ll: 0.30, ir: -0.10, mc: -0.022, mw: 0.02, frown: 1.0, under: 0.35 },
  relaxed: { bi: 0.004, bo: -0.006, bm: 0.004, lu: -0.34, ll: 0.10, mc: 0.017, mw: 0.04, blush: 0.12, gy: -0.004 },
  worried: { bi: 0.036, bo: -0.004, bm: -0.010, bx: 0.020, lu: 0.14, sl: 0.10, ll: 0.10, ir: -0.18, mc: -0.012, mw: -0.20, wave: 1.0, frown: 0.85, under: 0.55 },
};
export const EXPRESSIONS = Object.keys(EXPR);
// 우는 동작이 얼굴에 얹는 찡그림. 부르는 쪽 표정과 섞는다
const SOB = { bi: 0.058, bo: -0.030, bm: -0.010, bx: 0.018, lu: -0.22, sl: 0.40, ll: 0.26, gy: -0.012, mc: -0.036, mw: 0.10, wave: 0.55, frown: 1.0, tear: 0.62, under: 0.6, blush: 0.34, op: 0.26, my: 0.002 };

/* ───────────────────────── 인물 만들기 ───────────────────────── */

const TUCK = [1.60, 1.95, 1.20], AIM = [0.02, 0.03, 0.02], AIM_LEN = 1.10, AIM_W = 0.95;   // point: 접은 손가락, 뻗은 검지, 검지 길이·굵기 배율
const FIST = [1.50, 1.90, 1.15], FLAT = [0.05, 0.08, 0.05];
const I_Q = new THREE.Quaternion();

export function createCharacter(specIn) {
  const spec = resolveSpec(specIn), B = spec.shape, sk = skeletonOf(spec), { J, P: parent, names, chinY } = sk, H = B.skull;
  const bi = Object.fromEntries(names.map((n, i) => [n, i]));
  const hm = headModel(spec, chinY), mb = new Mesher(bi), mh = new Mesher(bi);
  buildHead(mh, spec, hm); buildEar(mb, spec, hm, 1); buildEar(mb, spec, hm, -1); buildHair(mb, spec, hm);
  const { S: torso, garment, bagBox, strap } = buildBody(mb, spec, sk, hm);
  const [gBody, lBody] = mb.build(), [gHead, lHead] = mh.build();

  const root = new THREE.Object3D(); root.name = 'toon:' + spec.id;
  const bone = {}, bones = names.map((n) => { const b = new THREE.Bone(); b.name = n; bone[n] = b; return b; });
  for (const n of names) { const p = parent[n], a = J[n], o = p ? J[p] : [0, 0, 0]; bone[n].position.set(a[0] - o[0], a[1] - o[1], a[2] - o[2]); (p ? bone[p] : root).add(bone[n]); }
  root.updateMatrixWorld(true);
  const inverses = names.map((n) => new THREE.Matrix4().makeTranslation(-J[n][0], -J[n][1], -J[n][2])), skel = new THREE.Skeleton(bones, inverses);

  const F = spec.face, uv4 = () => ({ value: new THREE.Vector4() }), col = (h) => ({ value: new THREE.Color(h) }), hairC = new THREE.Color(spec.hair.color);
  const U = { uE1: uv4(), uE2: uv4(), uX1: uv4(), uX2: uv4(), uB1: uv4(), uB2: uv4(), uM1: uv4(), uM2: uv4(), uF1: uv4(), uF2: uv4(), uT: uv4(), uIris: col(spec.iris), uBrow: { value: hairC.clone().multiplyScalar(0.55) }, uHair: { value: hairC.clone() }, uLip: col(spec.lipColor), uHead: { value: bi.head } };
  U.uE1.value.set(F.eyeX, F.eyeY, F.eyeW, F.lidUp); U.uE2.value.set(F.lidLow, F.tilt, F.iris, F.lash); U.uF2.value.set(F.crease, F.wing, 0, 1);
  const line = { uLine: { value: new THREE.Vector3(spec.lineWidth || 0.00155, 0.0005, 0.0034 * B.height / 1.62) } };
  const mats = [toonMaterial({}), toonMaterial({ face: true, uniforms: U }), toonMaterial({ outline: true, uniforms: line })];
  const meshes = [[gBody, mats[0], 'body'], [gHead, mats[1], 'head'], [lBody, mats[2], 'bodyLine'], [lHead, mats[2], 'headLine']].map(([g, m, n]) => {
    const s = new THREE.SkinnedMesh(g, m); s.name = n; s.frustumCulled = false; s.castShadow = !n.endsWith('Line'); s.bind(skel, new THREE.Matrix4()); root.add(s); return s;
  });
  const shadow = groundShadow(B.height * 0.9); root.add(shadow);

  /* ── 자세 계산 ── */
  const v = (a = 0, b = 0, c = 0) => new THREE.Vector3(a, b, c), qn = () => new THREE.Quaternion(), D = (a, b) => v(J[b][0] - J[a][0], J[b][1] - J[a][1], J[b][2] - J[a][2]);
  const armL = B.arm[0] + B.arm[1], legU = J.thighL[1] - J.shinL[1], legD = J.shinL[1] - J.footL[1], legL = legU + legD;
  const eul = (x, y, z, o = 'YXZ') => qn().setFromEuler(new THREE.Euler(x, y, z, o));
  const basis = (x, y, z) => qn().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  const palmEff = [0.33, 0, 0.09], tipEff = (() => {   // point 자세의 검지 뼈를 그대로 따라가 실제 손끝을 구한다(왼손 기준, 손 길이 1)
    const f = FINGERS[0], d = fingerDir(0), q = qn(), p = v(0, -f.b[0], f.b[1]), sc = v(AIM_W, AIM_LEN, AIM_W);
    for (let i = 0; i < 3; i++) { q.multiply(eul(i ? 0 : f.fan * 0.9, 0, -AIM[i], 'ZXY')); const l = f.len[i] + (i === 2 ? f.r[2] : 0); p.add(v(0, -d[0] * l, d[1] * l).multiply(sc).applyQuaternion(q)); }
    return [-p.y, p.z, -p.x];
  })();
  const shares = (sp) => { const tot = max(1, sp.fist + sp.flat + sp.point), wf = sp.fist / tot, wl = sp.flat / tot, wp = sp.point / tot; return [wf, wl, wp, max(0, 1 - wf - wl - wp)]; };
  const tipNow = (k, sp) => {   // 지금 손 모양에서 검지 끝(kn=1이면 둘째 관절)의 자리(손목 기준)
    let kn = null;
    const f = FINGERS[0], d = fingerDir(0), [wf, wl, wp, wr] = shares(sp), q = qn(), p = v(0, -f.b[0], f.b[1]), sc = v(lerp(1, AIM_W, wp), lerp(1, AIM_LEN, wp), lerp(1, AIM_W, wp));
    for (let i = 0; i < 3; i++) { q.multiply(eul(i ? 0 : f.fan * (wr * 0.75 + wf * 0.95 + wl * 0.45 + wp * 0.9), 0, -(wr * [0.15, 0.30, 0.18][i] + wf * FIST[i] + wl * FLAT[i] + wp * AIM[i]), 'ZXY')); const l = f.len[i] + (i === 2 ? f.r[2] : 0); p.add(v(0, -d[0] * l, d[1] * l).multiply(sc).applyQuaternion(q)); if (!i) kn = p.clone(); }
    p.lerp(kn, sp.kn || 0); return v(k * p.x, p.y, p.z).multiplyScalar(B.hand);
  };
  const faceZ = (x, y) => { const [w, f, , c, n] = hm.S.f(y); return c + f * pow(max(0, 1 - pow(min(1, abs(x) / w), n)), 1 / n); };   // 얼굴 앞면의 깊이(머리뼈 높이 1)
  const effOf = (k, pt) => { const e = palmEff.map((q, i) => lerp(q, tipEff[i], pt)); return v(-k * e[2], -e[0], e[1]).multiplyScalar(B.hand); };
  const gaitLen = (a) => ACTIONS[a].gait.stride * legL;
  let last = null;

  function poseOf(name, t, travel) {
    const A = ACTIONS[name] || ACTIONS.idle, p = newPose();
    if (A.gait) { const u = travel / (A.gait.stride * legL); A.fn(p, t, u); gaitFeet(p, { ...A.gait, stride: A.gait.stride * legL, lift: A.gait.lift * legL }, u, legL); p.b.hy -= 0.008; } else { A.fn(p, ((t % A.dur) + A.dur) % A.dur, 0); const r = p.b.hrol * 0.95; p.b.hrol -= r; p.b.sr += r; }   // 서 있을 때 골반이 1mm만 기울어도 한쪽 무릎이 10°나 굽는다. 기울기는 허리가 대신 받는다
    if (spec.outfit.bag && p.L.ha === 0) { const free = sm(-0.7, -0.93, p.L.y); p.L.x += 0.050 * free; p.L.z += 0.09 * free; }   // 가방을 피해 왼팔을 조금 앞으로
    return p;
  }
  // 이전→현재를 섞는다. 몸통이 먼저, 팔과 손이 조금 늦게 따라가고 살짝 지나쳤다 돌아온다
  function mixPose(a, b, k) {
    if (k >= 1) return b; if (k <= 0) return a;
    const e = (x) => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); }, kb = e(k * 1.12), ka = e(k * 1.08 - 0.08) + 0.045 * sin(PI * k) * k * k, o = newPose();
    for (const q in o.b) o.b[q] = lerp(a.b[q], b.b[q], q === 'phone' ? e(k * 2 - 0.5) : kb);
    for (const s of ['L', 'R']) {
      for (const q in o[s]) o[s][q] = lerp(a[s][q], b[s][q], ['fist', 'flat', 'point'].includes(q) ? clamp(ka) : ka);
      const fa = a['f' + s], fb = b['f' + s], fo = o['f' + s], d = hypot(fa.x - fb.x, fa.z - fb.z) + abs(fa.y - fb.y);
      if (d > 0.012) { const kf_ = s === 'L' ? clamp(k / 0.52) : clamp((k - 0.48) / 0.52), q = e(kf_); for (const c of ['x', 'y', 'z', 'p', 'yaw']) fo[c] = lerp(fa[c], fb[c], q); fo.y += min(0.05, d * 0.22) * sin(PI * kf_); fo.p += 0.25 * sin(PI * kf_); fo.on = kf_ <= 0 ? fa.on : kf_ >= 1 ? fb.on : 0; } else { for (const c of ['x', 'y', 'z', 'p', 'yaw']) fo[c] = lerp(fa[c], fb[c], kb); fo.on = min(fa.on, fb.on); }
    }
    o.b.hy -= 0.010 * sin(PI * k);   // 바뀌는 순간의 작은 준비
    return o;
  }
  const sample = (st, dt) => {
    const act = st.action || 'idle', k = st.blend ?? 1, t = (st.actionTime ?? st.t ?? 0) - dt, tr = (st.travel || 0) - dt * 0.9, cur = poseOf(act, t, tr);
    return k < 1 && st.prevAction ? mixPose(poseOf(st.prevAction, (st.prevTime ?? st.t ?? 0) - dt, tr), cur, clamp(k)) : cur;
  };

  // 두 마디 역기구학. 닿지 않으면 늘이지 않고 뻗기만 한다
  function solve2(a, target, l1, l2, pole, front, full = 0.9994) {
    const d = v().subVectors(target, a); let len = d.length(); if (len < 1e-6) { d.set(0, -1, 0); len = 1e-6; } d.divideScalar(len);
    const r = clamp(len, abs(l1 - l2) + 0.02 * (l1 + l2), (l1 + l2) * full), c = clamp((l1 * l1 + r * r - l2 * l2) / (2 * l1 * r), -1, 1), s = sqrt(1 - c * c);
    const n = pole.clone().addScaledVector(d, -pole.dot(d)); if (n.lengthSq() < 1e-8) n.set(0, 0, front).addScaledVector(d, -front * d.z); n.normalize();
    const mid = a.clone().addScaledVector(d, l1 * c).addScaledVector(n, l1 * s), end = a.clone().addScaledVector(d, r), u1 = v().subVectors(mid, a).normalize(), u2 = v().subVectors(end, mid).normalize();
    const X = v().crossVectors(d, n).multiplyScalar(-front).normalize();   // 관절축은 두 마디가 함께 쓴다
    const mk = (u) => { const Y = u.clone().negate(), Z = v().crossVectors(X, Y).normalize(); return basis(X, Y, Z); };
    return { mid, end, q1: mk(u1), q2: mk(u2), u2 };
  }
  const handBasis = (f, n, k) => { const Y = f.clone().normalize().negate(), X = n.clone().multiplyScalar(-k); X.addScaledVector(Y, -X.dot(Y)); if (X.lengthSq() < 1e-6) X.set(0, 0, 1).addScaledVector(Y, -Y.z); X.normalize(); return basis(X, Y, v().crossVectors(X, Y)); };

  function update(state = {}) {
    const st = state || {}, t = st.t || 0; root.updateWorldMatrix(true, false);
    const inv = root.matrixWorld.clone().invert(), p = sample(st, 0), lag = sample(st, 0.11), b = p.b, rq = {};
    const hy = clamp(st.headYaw || 0, -1.35, 1.35), hp = clamp(st.headPitch || 0, -0.8, 0.9);
    const set = (n, w) => { const pq = parent[n] ? rq[parent[n]] : I_Q; rq[n] = w; bone[n].quaternion.copy(pq).invert().multiply(w); };
    const loc = (n, q) => { bone[n].quaternion.copy(q); rq[n] = (parent[n] ? rq[parent[n]] : I_Q).clone().multiply(q); };

    /* 몸통과 머리 */
    const hipP = v(J.hips[0] + b.hx * legL, J.hips[1] + b.hy * legL, J.hips[2] + b.hz * legL);
    loc('hips', eul(b.hpit, b.hyaw, b.hrol)); loc('spine', eul(b.sp * 0.5, (b.sy - b.hyaw * 0.3) * 0.5 + hy * 0.05, b.sr * 0.5)); loc('chest', eul(b.sp * 0.5, b.sy * 0.5 + hy * 0.07, b.sr * 0.5));
    loc('neck', eul(b.np * 0.42 + hp * 0.42, b.ny * 0.40 + hy * 0.36, b.nr * 0.4)); loc('head', eul(b.np * 0.58 + hp * 0.58, b.ny * 0.60 + hy * 0.52, b.nr * 0.6));

    /* 발과 다리: 딛는 발이 떨어지지 않게 골반을 먼저 낮춘다 */
    const feet = {};
    for (const [s, k] of SIDES) {
      const f = p['f' + s], yaw = eul(0, k * f.yaw, 0), px = J['foot' + s][0] + k * f.x * legL, on = f.p >= 0, piv = on ? sk.ball : -sk.heel;
      const g = v(0, 0, piv).applyQuaternion(yaw).add(v(px, f.y, f.z)), q = yaw.clone().multiply(eul(f.p, 0, 0)), ank = v(0, sk.ankleY, -piv).applyQuaternion(q).add(g), ballPt = on ? g : v(0, 0, sk.ball + sk.heel).applyQuaternion(q).add(g);
      feet[s] = { q, ank, ballPt, on: f.on, yaw, p: f.p };
    }
    let drop = 0; const Lm = legL * 0.9998;
    for (const [s] of SIDES) { const h = D('hips', 'thigh' + s).applyQuaternion(rq.hips).add(hipP), a = feet[s].ank, dx = h.x - a.x, dz = h.z - a.z, lim = a.y + sqrt(max(1e-4, Lm * Lm - dx * dx - dz * dz)); drop = min(drop, lim - h.y); }
    hipP.y += drop; bone.hips.position.copy(hipP);
    for (const [s] of SIDES) {
      const f = feet[s], h = D('hips', 'thigh' + s).applyQuaternion(rq.hips).add(hipP), pole = v(0, 0, 1).applyQuaternion(f.yaw).add(v(0, 0, 0.8).applyQuaternion(rq.hips)), r = solve2(h, f.ank, legU, legD, pole, 1, 0.99995);
      set('thigh' + s, r.q1); set('shin' + s, r.q2); loc('knee' + s, qn().slerpQuaternions(I_Q, bone['shin' + s].quaternion, 0.5)); set('foot' + s, f.q); loc('toe' + s, eul(f.p > 0 ? -f.p : 0, 0, 0));
    }

    /* 팔 */
    const pos = (n, base, bp) => D(base, n).applyQuaternion(rq[base]).add(bp), spP = pos('spine', 'hips', hipP), chP = pos('chest', 'spine', spP), nkP = pos('neck', 'chest', chP), hdP = pos('head', 'neck', nkP);
    const shape = {};
    for (const [s, k] of SIDES) {
      const a = { ...p[s] }, R = st.reach && (st.reach.hand || 'R') === s && st.reach.target ? clamp(st.reach.weight ?? 1) : 0; let tw = null;
      if (R) tw = v().copy(st.reach.target).applyMatrix4(inv);
      let up = b['sh' + s] + 0.16 * sm(-0.35, 0.35, a.ha ? lerp(a.y, 0.1, a.ha) : a.y), fw = b['sf' + s];
      const cl0 = pos('clav' + s, 'chest', chP);
      if (tw) { const d = v().subVectors(tw, pos('arm' + s, 'chest', chP)).applyQuaternion(rq.chest.clone().invert()); up += R * 0.28 * sm(-0.1, 0.9, d.y / armL); fw += R * 0.22 * sm(0.5, 1.1, d.z / armL); }
      loc('clav' + s, eul(0, -k * fw, k * up));
      const sh = D('clav' + s, 'arm' + s).applyQuaternion(rq['clav' + s]).add(cl0), cd = (x, y, z) => v(x * k, y, z).applyQuaternion(rq.chest), hd = (x, y, z) => v(x * k, y, z).applyQuaternion(rq.head);
      let T = cd(a.x, a.y, a.z).multiplyScalar(armL).add(sh), fD = cd(a.fx, a.fy, a.fz).normalize(), nD = cd(a.nx, a.ny, a.nz).normalize(), pole = cd(a.ex, a.ey, a.ez).normalize();
      if (a.ha > 0) { const ex = a.hx + a.tip * F.eyeX, ey = a.hy + a.tip * F.eyeY, ez = a.hz + (a.tip ? a.tip * (faceZ(ex, ey) + 0.040 * B.hand / H) : 0); T.lerp(hd(ex, ey, ez).multiplyScalar(H).addScaledVector(hd(a.jx, a.jy, a.jz), B.hand).add(v(0, chinY - J.head[1], -J.head[2]).applyQuaternion(rq.head)).add(hdP), a.ha); fD.lerp(hd(a.fx, a.fy, a.fz).normalize(), a.ha).normalize(); nD.lerp(hd(a.nx, a.ny, a.nz).normalize(), a.ha).normalize(); if (a.tip > 0) T.addScaledVector(tipNow(k, a).applyQuaternion(handBasis(fD, nD, k)), -a.tip * a.ha); }
      // 손이 옷 속으로 들어가지 않게 몸통 밖으로 민다
      { const c = T.clone().sub(chP).applyQuaternion(rq.chest.clone().invert()), y = c.y + J.chest[1], cz = torso.f(y)[3], of = garment + 0.20 * B.hand, z = c.z + J.chest[2], rh = torso.rho(c.x, clamp(y, torso.lo, torso.hi), z, of), wy = sm(torso.hi + 0.02, torso.hi - 0.06, y) * sm(torso.lo - 0.12, torso.lo, y);
        if (rh < 1 && wy > 0) { const m = lerp(1, 1 / max(rh, 0.2), wy); c.x *= m; c.z = cz + (z - cz) * m - J.chest[2]; T = c.applyQuaternion(rq.chest).add(chP); } }
      // 왼손이 멘 가방을 통과하지 않게 가방 앞면보다 앞으로 민다(골반 기준)
      if (bagBox && s === 'L') {
        const q = T.clone().sub(hipP).applyQuaternion(rq.hips.clone().invert()), x = q.x + J.hips[0] - bagBox.c[0], y = q.y + J.hips[1] - bagBox.c[1], z = q.z + J.hips[2] - bagBox.c[2], cr = cos(bagBox.ry), sr = sin(bagBox.ry), uu = x * cr - z * sr, vv = x * sr + z * cr;
        const near = sm(0.27, 0.17, y) * sm(-0.30, -0.20, y) * sm(0.24, 0.15, abs(uu)), gap = 0.068 - vv, m = 0.5 * (gap + sqrt(gap * gap + 0.0006)) * near;
        q.z += m / cr; T = q.applyQuaternion(rq.hips).add(hipP);
      }
      let pt = a.point, sp = { fist: a.fist, flat: a.flat, point: a.point }, w = a.w;
      if (R) {
        const hs = st.reach.handShape || 'point', isP = hs === 'point' ? 1 : 0, d = v().subVectors(tw, sh).normalize(), f2 = d.clone().add(cd(-0.10, 0, 0.35)).normalize(), n2 = cd(-0.45, hs === 'flat' ? -0.35 : -1, hs === 'flat' ? 0.8 : 0.1).normalize();
        if (hs === 'flat') { f2.copy(d).add(cd(0, 0.55, 0)).normalize(); n2.copy(d).add(cd(-0.2, 0, 0)).normalize(); }
        for (const q in sp) sp[q] = lerp(sp[q], q === hs ? 1 : 0, R); pt = lerp(pt, isP, R); w = lerp(w, 0, R);
        const q2 = handBasis(f2, n2, k), T2 = tw.clone().sub(effOf(k, isP).applyQuaternion(q2));
        T.lerp(T2, R); fD.lerp(f2, R).normalize(); nD.lerp(n2, R).normalize(); pole.lerp(cd(0.55, -1, -0.15).normalize(), R).normalize();
      }
      let r = solve2(sh, T, B.arm[0], B.arm[1], pole, -1);
      // 손목은 1.15rad까지만 꺾인다. reach 중에 걸리면 손 방향을 고친 뒤 손끝이 목표에 오도록 손목 자리를 다시 푼다
      const bend = (f, u) => { const g = f.angleTo(u), mx = 1.15; if (g <= mx) return f.clone(); const ax = v().crossVectors(u, f); return ax.lengthSq() < 1e-9 ? u.clone() : u.clone().applyAxisAngle(ax.normalize(), mx); };
      const want = fD.clone(), T0 = T.clone(), tp = a.tip * a.ha, E = max(R, tp), ef = tp ? tipNow(k, { ...sp, kn: a.kn }).lerp(effOf(k, pt), R) : effOf(k, pt), e0 = E ? ef.clone().applyQuaternion(handBasis(want, nD, k)) : null;
      for (let q = 0; ; q++) { fD = bend(want.clone().lerp(r.u2, w).normalize(), r.u2); if (!E || q >= 40) break; const T1 = T0.clone().addScaledVector(e0.clone().sub(ef.clone().applyQuaternion(handBasis(fD, nD, k))), E); if (T1.distanceTo(T) < 1e-4) break; T.lerp(T1, 0.55); r = solve2(sh, T, B.arm[0], B.arm[1], pole, -1); }
      set('arm' + s, r.q1); set('fore' + s, r.q2); loc('elb' + s, qn().slerpQuaternions(I_Q, bone['fore' + s].quaternion, 0.5));
      set('hand' + s, handBasis(fD, nD, k)); const hq = bone['hand' + s].quaternion; let ty = 2 * atan2(hq.y, hq.w); if (ty > PI) ty -= TAU; if (ty < -PI) ty += TAU; loc('twist' + s, eul(0, ty * 0.75, 0));
      // 손가락
      const [wf, wl, wp, wr] = shares(sp);
      for (let f = 0; f < 4; f++) for (let i = 0; i < 3; i++) {
        const rel = [0.15 + 0.030 * f, 0.30 + 0.02 * f, 0.18][i], cu = wr * rel + wf * FIST[i] + wl * FLAT[i] + wp * (f === 0 ? AIM : TUCK)[i], fan = i ? 0 : FINGERS[f].fan * (wr * 0.75 + (wf + (f ? wp : 0)) * (f > 1 ? 1.7 : 0.95) + wl * 0.45 + (f ? 0 : wp * 0.9));
        loc(`f${s}${f}${i}`, eul(fan, 0, -k * cu, 'ZXY')); if (!f && !i) bone[`f${s}00`].scale.set(lerp(1, AIM_W, wp), lerp(1, AIM_LEN, wp), lerp(1, AIM_W, wp));
      }
      const T3 = (r0, f0, l0, p0) => wr * r0 + wf * f0 + wl * l0 + wp * p0;
      loc(`f${s}40`, eul(T3(0.34, 0.58, 0.16, 0.56), 0, -k * T3(0.22, 0.56, 0.05, 0.58), 'ZXY')); loc(`f${s}41`, eul(T3(0.16, 0.85, 0.05, 0.95), 0, -k * T3(0.08, -0.15, 0.0, -0.10), 'ZXY')); loc(`f${s}42`, eul(T3(0.18, 0.45, 0.02, 0.70), 0, -k * T3(0.04, -0.32, 0, -0.20), 'ZXY'));
      loc('prop' + s, I_Q); bone['prop' + s].scale.setScalar(s === 'R' ? max(1e-3, b.phone) : 1e-3); shape[s] = pt;
    }

    /* 따라 흔들리는 것: 조금 전 자세와의 차이로 늦게 온다(상태를 쌓지 않는다) */
    const lb = lag.b, vy = clamp((b.ny + b.sy + b.hyaw) - (lb.ny + lb.sy + lb.hyaw), -0.6, 0.6), vp = clamp((b.np + b.sp) - (lb.np + lb.sp), -0.4, 0.4), vh = clamp((b.hy - lb.hy) * legL, -0.05, 0.05), vx = clamp((b.hx - lb.hx) * legL, -0.05, 0.05), run = p.b.hpit > 0.03 && (ACTIONS[st.action] || {}).gait ? 0.22 : 0;
    const lean = (b.np + hp + b.sp + b.hpit), sx = 0.8 * vp + 5.0 * vh - run + 0.012 * osc(t, 3.7), sz = -0.75 * vy - 4.0 * vx + 0.018 * osc(t, 4.3);
    loc('jaw', eul(0.13 * clamp((st.mouth || 0) + (st.expression?.mouth || 0)) * (st.mouthShape === 'i' ? 0.35 : st.mouthShape === 'o' ? 0.7 : 1), 0, 0));
    loc('pony1', eul(clamp(-lean * 0.55, -0.35, 0.6) + sx * 0.5, 0, -b.nr * 0.6 + sz * 0.6)); loc('pony2', eul(-0.10 * lean + sx * 0.8, 0, sz * 0.9)); loc('pony3', eul(sx * 0.9, 0, sz * 1.1));
    loc('bag', eul(-b.hpit * 0.9 - 0.6 * vp + 0.8 * vh, 0, -b.hrol * 0.8 - 1.5 * vx));

    face(st, b, hy, t);
    /* 접지 그림자 */
    const us = shadow.material.uniforms;
    for (const [s, un] of [['L', us.uA], ['R', us.uB]]) { const q = feet[s].ballPt; un.value.set(q.x, q.z - sk.ball * 0.45, clamp(1 - q.y / 0.10) * 0.95, B.foot * 0.62); }
    us.uC.value.set(hipP.x, hipP.z, 0.55, B.shoulderX * 1.35);
    root.updateMatrixWorld(true); last = { feet, shape };
  }

  function face(st, b, hy, t) {
    const ex = st.expression || {}, a = { bi: 0, bo: 0, bm: 0, bx: 0, lu: 0, sl: 0, ll: 0, gy: 0, ir: 0, mc: 0, mw: 0, my: 0, wave: 0, frown: 0, tear: 0, under: 0, blush: 0, op: 0, O: 0 };
    let tot = 0; for (const n in ex) if (EXPR[n]) tot += max(0, ex[n]); const sc = tot > 1 ? 1 / tot : 1;
    for (const n in ex) if (EXPR[n]) for (const q in EXPR[n]) a[q] += EXPR[n][q] * max(0, ex[n]) * sc;
    if (b.cry > 0) for (const q in a) a[q] = lerp(a[q], SOB[q] || 0, 0.85 * b.cry); if (b.cry > 0) a.op += 0.22 * b.sob;
    const tears = clamp(max(ex.tears || 0, b.cry)); U.uT.value.set(tears, clamp(b.lidR), clamp(b.wipe), ((t % 10.2) + 10.2) % 10.2);
    let bl = st.blink; if (bl === undefined) { const k = floor(t / 3.4), t0 = 0.5 + hash(k + 3) * 2.2, d = t - k * 3.4 - t0; bl = d > 0 && d < 0.20 ? sin(PI * d / 0.20) : 0; }
    bl = clamp(bl + (ex.blink || 0)); bl = max(bl, clamp(b.lid)); const op = clamp((st.mouth || 0) + (ex.mouth || 0)), sh = st.mouthShape || 'a', O = max(sh === 'o' ? 1 : 0, a.O * (1 - op)), I = sh === 'i' ? 1 : 0, open = clamp(op + a.op * (1 - op) * 0.9);
    const gx = clamp(Math.tanh(hy * 1.9) * 0.034 + b.gx * 0.022, -0.036, 0.036);
    U.uX1.value.set(clamp(1 + a.lu, 0.3, 1.4), a.sl, clamp(a.ll, -0.5, 1), bl); U.uX2.value.set(gx, clamp(a.gy + b.gy - 0.010 * clamp(st.headPitch || 0, -1, 1), -0.03, 0.03), 1 + a.ir, a.tear);
    U.uE2.value.z = F.iris * (1 + a.ir * 0.22); 
    U.uB1.value.set(a.bi, a.bo, 0.010 + a.bm, a.bx); U.uB2.value.set(F.browY - 0.010 * bl, F.browLen, F.browThick, a.frown);
    U.uM1.value.set(F.mouthY + a.my, F.mouthW * (1 + a.mw) * lerp(1, lerp(lerp(0.96, 0.62, O), 1.10, I), open > 0 ? min(1, open * 2.5) : 0), a.mc, a.wave * (1 - 0.6 * open)); U.uM2.value.set(open, O, I, F.lip);
    U.uF1.value.set(F.blush + a.blush, a.under, 0, F.nose - 0.012);
  }

  const NAMED = {
    head: () => bone.head.localToWorld(v(0, chinY + 0.5 * H - J.head[1], 0)), chest: () => bone.chest.localToWorld(v(0, B.shoulderY - 0.08 * B.height / 1.62 - J.chest[1], 0)),
    eyes: () => bone.head.localToWorld(v(0, chinY + F.eyeY * H - J.head[1], 0.32 * H)),
    handL: () => bone.handL.localToWorld(effOf(1, last ? last.shape.L : 0)), handR: () => bone.handR.localToWorld(effOf(-1, last ? last.shape.R : 0)),
  };
  const api = {
    root, height: B.height, spec, bones: bone, skeleton: skel, meshes, update, torso: { surface: torso, chestY: J.chest[1] }, strap, bagBox: bagBox && { ...bagBox, joint: J.bag },
    worldOf(name, out = v()) { root.updateWorldMatrix(true, true); if (!NAMED[name]) throw new Error('모르는 이름: ' + name); return out.copy(NAMED[name]()); },
    contacts() { if (!last) update({}); root.updateWorldMatrix(true, false); return SIDES.filter(([s]) => last.feet[s].on).map(([s]) => ({ foot: s, point: last.feet[s].ballPt.clone().applyMatrix4(root.matrixWorld) })); },
    stride: (a) => (ACTIONS[a] && ACTIONS[a].gait ? gaitLen(a) : 0),   // 두 걸음 길이(m)
    stats() { let tri = 0; for (const m of [...meshes, shadow]) tri += m.geometry.index.count / 3; return { triangles: tri, drawCalls: meshes.length + 1 }; },
    dispose() { for (const m of meshes) m.geometry.dispose(); shadow.geometry.dispose(); shadow.material.dispose(); mats.forEach((m) => m.dispose()); skel.dispose(); root.removeFromParent(); },
  };
  update({});
  return api;
}
