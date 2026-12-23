// cheonggye.js — 첫 작품: 청계천. 하나의 물길이 덮이고, 길이 얹히고, 걷히고, 다시 열린다.
// 단위 미터. 물길은 z축을 따라 흐르고 화면 안쪽이 -z다. 길바닥은 y=0, 물길은 |x|<6.2.
import * as THREE from 'three';
import { ACTIONS } from './toon-cast.js';
import { createDoc, encode, Model, rng, track, sm, clamp, lerp } from './doc3d.js';
import lines from './lines.json';

const EDGE = 6.2, WATER = -2.62, WALK = -2.35, FAR = -176, NEAR = 26;
const SPOT = [-7.05, 0, -4];                                      // 아이가 살던 자리. 마지막에 어른이 같은 곳에 선다
const TREE = [-11.7, 0, -9.5], LEAVE = 0.72;                    // 떠나는 가족의 걸음(m/s)

/* ───────── 장소의 상태: 이야기 시각(연도) → 숫자 ───────── */
function place(y) {
  return {
    laid: track(y, [[1958.0, -230], [1958.1, -46], [1958.27, -27], [1958.28, -2.83], [1958.32, -2.02], [1958.335, 6], [1958.6, 7], [1958.9, 34]]),   // 덮개가 놓인 앞머리의 z
    lid: Math.max(0, (y - 2004) / 0.08), open: y > 2004.2,   // 물길 어귀의 덮개가 들린 정도(0이면 아직 길이다). open이면 덮개가 다 걷혔다
    razed: track(y, [[1958.0, -130], [1958.1, -64], [1958.27, -50], [1958.28, -17], [1958.32, -11], [1958.34, -7.5], [1958.42, 0.5], [1958.62, 9], [1958.8, 40]]), // 판잣집이 헐린 앞머리의 z
    deck: track(y, [[1970.6, -400], [1970.98, -26.4], [1971.4, -22.4], [1971.42, -22.2], [1971.6, 45]]),   // 고가도로가 놓인 앞머리의 z
    undeck: track(y, [[2003.5, 48], [2003.52, -13.5], [2003.6, -16.5], [2003.62, -16.6], [2003.84, -230]]),   // 고가도로가 걷힌 앞머리의 z
    wear: track(y, [[1972, 0], [1985, 0.35], [1993, 1], [2003.5, 1], [2003.84, 0.6], [2004.2, 0]]),
    pave: track(y, [[1960, 0], [1966, 1]]),
    restored: y > 2003.7, rail: y > 2004.5, green: sm(2004.4, 2005.6, y), wood: y < 1962,
    cars: track(y, [[1964, 0], [1970, 1], [2003.45, 1], [2003.5, 0]]),
    year: y,
  };
}

/* ───────── 세트 ───────── */
const WOOD = ['#96765a', '#a98c6c', '#7d6852', '#b39a76', '#8a7462'], TIN = ['#96a09c', '#8296a0', '#b09a78', '#9c8f86'];
const pick = (r, a) => a[Math.floor(r() * a.length)];

function build(kit) {
  const { scene, actors } = kit, on = [];                          // on: 상태가 바뀔 때마다 부르는 함수들
  const add = (o, parent = scene) => { parent.add(o); return o; };
  const show = (o, f) => { on.push((s, c) => { o.visible = f(s, c); }); return o; };

  /* 땅: 언제나 있는 길과 집터 */
  const ground = new Model(), L = NEAR - FAR, zc = (NEAR + FAR) / 2;
  for (const s of [-1, 1]) {
    ground.box([2.6, 0.4, L], [s * 7.5, -0.4, zc], { color: '#b99c74', pat: 'paving', seed: 0, uv0: [s * 7.5, zc] });
    ground.box([3.2, 0.4, L], [s * 10.4, -0.4, zc], { color: '#ad8f68', pat: 'road', seed: 0, uv0: [0, zc] });
    ground.box([48, 0.4, L], [s * 36, -0.4, zc], { color: '#b99c74', pat: 'paving', seed: 0, uv0: [s * 36, zc] });
  }
  const mat = add(ground.mesh()).material;

  /* 옛 물길: 흙과 돌로 된 둔치 */
  const old = new Model(), rb = rng(3), wob = Array.from({ length: 140 }, () => rb()), W1 = (z, k) => { const q = z * k + 200, i = Math.floor(q); return lerp(wob[i % 140], wob[(i + 1) % 140], sm(0, 1, q - i)) - 0.5; };
  const prof = [[EDGE + 0.05, 0], [5.95, -0.35], [5.45, -1.15], [4.95, -1.95], [4.2, -2.5], [2.9, -2.85], [0, -3.3]];
  for (const s of [-1, 1]) {
    old.sheet(102, prof.length, (i, j) => { const z = NEAR - i * 2, [x, y] = prof[j], k = j === 0 ? 0 : j === 6 ? 0.2 : 1; return [s * (x + k * (W1(z + s * 31, 0.23) * 1.5 + W1(z + j * 9, 0.7) * 0.5)), y + k * W1(z + j * 17, 0.5) * 0.35, z]; }, [0, 0, 0], { color: '#a3865f', pat: 'earth', flip: s < 0, uv: (p) => [p[2], p[1] * 1.3 + Math.abs(p[0])] });
    for (let z = NEAR; z > -120; z -= 0.8 + rb() * 1.6) { const r = 0.14 + rb() * 0.34; old.ball(r, [s * (3.0 + rb() * 1.7), WATER - 0.02 + rb() * 0.12, z], { color: pick(rb, ['#9a9284', '#857d70', '#b0a690']), squash: 0.6, seg: 7, rows: 5 }); }
    for (let z = 10; z > -110; z -= 7 + rb() * 6) old.box([0.35, 1.9, 3 + rb() * 2.4], [s * 5.75, -1.95, z], { color: '#a39a88', pat: 'rubble', rot: [0, 0, s * -0.16] });
  }
  add(show(old.mesh(), (s) => !s.restored));
  const weeds = new Model(); for (let z = NEAR; z > -90; z -= 1.3) for (const s of [-1, 1]) if (rb() < 0.6) weeds.blades([s * (4.3 + rb() * 1.0), WATER + 0.05 + rb() * 0.5, z], 0.5 + rb() * 0.4, 16, 0.35, rb, { color: pick(rb, ['#7d8a45', '#96913f', '#6d7a41']) });
  add(show(weeds.mesh('leaf'), (s) => !s.restored));

  /* 새 물길: 돌벽, 산책로, 여울돌, 난간 */
  const fresh = new Model(), plants = new Model(), rail = new Model(), bridge = new Model(), rn = rng(8);
  for (const s of [-1, 1]) {
    fresh.box([0.5, 3.4, L], [s * (EDGE + 0.25), -3.42, zc], { color: '#c2b49a', pat: 'ashlar' }); fresh.box([0.75, 0.142, L], [s * (EDGE + 0.2), -0.13, zc], { color: '#d3c8b2', pat: 'plain' });
    fresh.box([2.2, 1, L], [s * 5.1, WALK - 1, zc], { color: '#c9b795', pat: 'paving', faces: { side: { pat: 'ashlar' } }, uv0: [s * 5.1, zc] });
    for (let z = NEAR; z > -130;) { const l = 0.7 + rn() * 0.9; fresh.box([0.55 + rn() * 0.25, 0.62 + rn() * 0.14, l], [s * (3.95 + rn() * 0.08), WATER - 0.28, z], { color: pick(rn, ['#a9a496', '#bcb3a0', '#96948b', '#b2a792']), pat: 'plain', taper: [0.8, 0.86], fade: 0.7, rot: [0, (rn() - 0.5) * 0.2, 0] }); z -= l + 0.06; }
    for (let z = NEAR; z > -110; z -= 0.9) { if (rn() < 0.72) plants.blades([s * (4.0 + rn() * 0.35), WATER + 0.1, z], 0.45 + rn() * 0.55, 20, 0.34, rn, { color: pick(rn, ['#6f9a3c', '#86a944', '#5c8a45', '#a3ad4c']) }); if (rn() < 0.55) plants.leaves([s * (5.92 - rn() * 0.12), WALK + 0.2 + rn() * 0.2, z], 0.26 + rn() * 0.2, 60, rn, { color: pick(rn, ['#5f8f45', '#7aa04a', '#4f7f4a']), size: 0.10 }); if (rn() < 0.22) plants.leaves([s * (5.9 - rn() * 0.1), WALK + 0.42, z], 0.2, 16, rn, { color: pick(rn, ['#f4e3a0', '#e9e6f2', '#d9b6d8']), size: 0.06 }); }
    for (let z = NEAR - 1; z > -120; z -= 2) rail.box([0.13, 1.02, 0.13], [s * (EDGE + 0.2), 0, z], { color: '#7f7a72', pat: 'plain' });
    for (const y of [0.36, 0.68, 1.0]) rail.box([y > 0.9 ? 0.12 : 0.05, y > 0.9 ? 0.07 : 0.05, 146], [s * (EDGE + 0.2), y, NEAR - 73], { color: y > 0.9 ? '#8f6f4e' : '#8d8a84', pat: 'plain' });
  }
  for (let i = 0; i < 9; i++) fresh.box([0.74, 0.7, 0.92], [-3.28 + i * 0.82, WALK - 0.7, -12 + 0.10 * Math.sin(i * 2.1)], { color: '#bdb4a2', pat: 'plain', taper: [0.94, 0.94], fade: 0.7 });
  // 멀리 놓인 돌다리
  { const a = []; for (let i = 0; i <= 12; i++) { const t = Math.PI * i / 12; a.push([4.6 * Math.cos(t), -2.6 + 2.35 * Math.sin(t)]); } const top = Array.from({ length: 9 }, (_, i) => { const x = -6.4 + 1.6 * i; return [x, 0.72 - 0.70 * (x / 6.4) ** 2]; }); bridge.prism([...a, [-6.4, -2.6], ...top, [6.4, -2.6]], 4.4, [0, 0, -46], { color: '#c6baa4', pat: 'ashlar' }); for (const z of [-43.9, -48.1]) for (let i = 0; i < 9; i++) { const x = -6.2 + 1.55 * i; bridge.box([0.2, 0.95, 0.2], [x, 0.7 - 0.7 * (x / 6.4) ** 2, z], { color: '#d2c8b4' }); if (i) { const x0 = x - 1.55, y = (q) => 0.7 - 0.7 * (q / 6.4) ** 2 + 0.86; bridge.tube([[x0, y(x0), z], [x, y(x), z]], 0.07, { color: '#d2c8b4' }); } } }
  add(show(fresh.mesh(), (s) => s.restored)); add(show(bridge.mesh(), (s) => s.open)); add(show(rail.mesh(), (s) => s.rail));
  const pl = add(show(plants.mesh('leaf'), (s) => s.green > 0.02)); pl.position.y = 0;

  const water = kit.water(12.4, L); water.mesh.position.set(0, WATER, zc);
  on.push((s) => { water.mesh.visible = s.restored || s.laid < 24; water.color.set(s.restored ? '#38909f' : '#77794f'); water.u.uShore.value = s.restored ? 3.72 : 0; water.u.uMirror.value = s.restored ? 0.72 : 0.62; water.u.uFlow.value = 1.0; });

  /* 시대를 넘어 남는 것 1: 물가의 큰 나무 */
  const trunk = new Model(), rt = rng(21), [tx, , tz] = TREE;
  trunk.tube([[tx + 0.1, -0.1, tz], [tx, 0.8, tz], [tx + 0.1, 1.9, tz + 0.06], [tx, 2.7, tz], [tx, 3.4, tz]], [0.62, 0.47, 0.42, 0.43, 0.36], { color: '#8b7560', pat: 'bark', seg: 14 });
  const crown = [[-1.7, 5.6, 0.5, 1.7], [1.5, 5.3, 0.9, 1.6], [0.1, 6.9, 0, 1.9], [-0.6, 5.5, -1.7, 1.6], [0.7, 5.6, 1.9, 1.5], [1.4, 6.5, -1.2, 1.4], [-1.8, 6.9, -0.6, 1.3]], leaf = new Model();
  for (const [x, y, z, r] of crown) { trunk.tube([[tx, 2.6, tz], [tx + x * 0.14, 3.2, tz + z * 0.14], [tx + x * 0.42, 4.1, tz + z * 0.45], [tx + x * 0.85, y - 0.3, tz + z * 0.85]], [0.20, 0.22, 0.14, 0.05], { color: '#8b7560', pat: 'bark' }); leaf.leaves([tx + x, y, tz + z], r, 2600, rt, { color: '#6f9440', size: 0.125 }).leaves([tx + x * 1.25, y - 0.5, tz + z * 1.25], r * 0.6, 700, rt, { color: '#658a3e', size: 0.12 }); }
  for (let i = 0; i < 5; i++) trunk.tube([[tx, 0.35, tz], [tx + 0.7 * Math.cos(i * 1.3), 0.06, tz + 0.7 * Math.sin(i * 1.3)], [tx + 1.15 * Math.cos(i * 1.3 + 0.2), -0.05, tz + 1.15 * Math.sin(i * 1.3 + 0.2)]], [0.22, 0.13, 0.04], { color: '#8b7560', pat: 'bark' });
  add(trunk.mesh()); const crownMesh = add(leaf.mesh('leaf')); on.push((s) => { const k = 0.94 + 0.06 * sm(1955, 2005, s.year); crownMesh.scale.set(1, k, 1); });
  const kerb = new Model(); for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; kerb.box([0.6, 0.3, 0.26], [tx + 1.5 * Math.cos(a), 0, tz + 1.5 * Math.sin(a)], { color: '#aca391', rot: [0, -a + Math.PI / 2, 0], taper: [0.94, 0.8] }); } add(kerb.mesh());

  /* 남는 것 2: 길모퉁이의 뾰족지붕 벽돌집 */
  const hall = new Model(), hx = 14.6, hz = -64; hall.box([7, 8, 12], [hx + 1.4, 0, hz], { color: '#a8785a', pat: 'brick' }).prism([[-4.2, 0], [4.2, 0], [0, 3.6]], 12.4, [hx + 1.4, 8, hz], { color: '#6d8f83', pat: 'tile', ends: { color: '#a8785a', pat: 'brick' } });
  hall.box([4.4, 14, 4.4], [hx - 2.3, 0, hz + 5.4], { color: '#b07f5e', pat: 'brick' }).box([4.8, 0.4, 4.8], [hx - 2.3, 14, hz + 5.4], { color: '#d8cbb2' }).box([5, 7.2, 5], [hx - 2.3, 14.4, hz + 5.4], { color: '#5f9284', pat: 'tile', taper: [0.02, 0.02] });
  for (const y of [3.2, 7.4, 11.2]) { hall.box([1.1, 1.9, 0.12], [hx - 2.3, y, hz + 7.62], { color: '#d8cbb2' }).box([0.8, 1.6, 0.14], [hx - 2.3, y + 0.15, hz + 7.65], { color: '#2c3742' }).box([0.12, 1.9, 1.1], [hx - 4.52, y, hz + 5.4], { color: '#d8cbb2' }).box([0.14, 1.6, 0.8], [hx - 4.55, y + 0.15, hz + 5.4], { color: '#2c3742' }); }
  add(hall.mesh());

  /* 판잣집: 조각마다 따로 무너진다 */
  function shack(seed, s, z, w, two) {
    const r = rng(seed), g = new THREE.Group(), h = (two ? 4.3 : 2.25) + r() * 0.3, hb = h - 0.35 - r() * 0.3, x0 = -1.5, x1 = 1.55 + r() * 0.65, parts = [], skin = [], wall = () => { const t = r() < 0.7, o = { color: pick(r, t ? WOOD : TIN), pat: t ? 'plank' : 'tin', fade: 0.78 }; skin.push(o); return o; };
    const part = (at, fn, spin) => { const m = new Model(); fn(m); const q = add(m.mesh(), g); q.position.set(...at); parts.push({ q, at, spin, d: r() * 0.35, sx: (r() - 0.3) * 1.2 }); };
    part([0, 0, 0], (m) => {                                       // 마루와 물에 박은 기둥
      m.box([x1 - x0 + 0.3, 0.14, w + 0.2], [(x0 + x1) / 2, 0.02, 0], { color: '#7c6550', pat: 'plank' });
      for (const px of [x1 - 0.12, x1 - 1.0]) for (const pz of [-w / 2 + 0.15, 0, w / 2 - 0.15]) m.tube([[px + (r() - 0.5) * 0.3, -3.2, pz + (r() - 0.5) * 0.2], [px + (r() - 0.5) * 0.12, -1.5, pz], [px, 0.05, pz]], [0.085, 0.075, 0.07], { color: pick(r, WOOD), pat: 'bark' });
      m.tube([[x1 - 0.1, -1.9, -w / 2 + 0.15], [x1 - 0.1, -0.2, w / 2 - 0.15]], 0.045, { color: '#7c6550', pat: 'bark' });
      if (r() < 0.6) m.box([0.75, 0.07, w * 0.7], [x1 + 0.35, 0.0, 0], { color: '#8c745c', pat: 'plank' }).tube([[x1 + 0.68, 0.05, -w * 0.33], [x1 + 0.68, 0.72, -w * 0.33], [x1 + 0.68, 0.74, w * 0.33], [x1 + 0.68, 0.05, w * 0.33]], 0.03, { color: '#7c6550' });
    }, [0, 0, 0.12]);
    part([x1, 0.14, 0], (m) => {                                   // 물 쪽 벽과 창
      m.box([0.08, h - 0.14, w], [0, 0, 0], wall()); if (r() < 0.8) m.box([0.05, 0.7 + r() * 0.5, w * (0.25 + r() * 0.2)], [0.06, 0.05, (r() - 0.5) * w * 0.5], { color: pick(r, TIN), pat: 'tin' });
      for (let f = 0; f < (two ? 2 : 1); f++) { const zz = (r() - 0.5) * w * 0.35, yy = 0.95 + f * 2.05; m.box([0.12, 0.86, 1.06], [0.03, yy, zz], { color: '#5f4c3b' }).box([0.13, 0.72, 0.92], [0.035, yy + 0.07, zz], { color: r() < 0.6 ? '#e9d9b0' : '#4a4138' }); for (let k = -1; k <= 1; k++) m.box([0.15, 0.72, 0.03], [0.035, yy + 0.07, zz + k * 0.23], { color: '#5f4c3b' }); m.box([0.15, 0.03, 0.92], [0.035, yy + 0.42, zz], { color: '#5f4c3b' }); if (r() < 0.6) m.box([0.5, 0.04, 1.2], [0.28, yy + 0.92, zz], { color: pick(r, TIN), pat: 'tin', rot: [0, 0, -0.35] }); }
      if (two) m.box([0.14, 0.12, w + 0.1], [0.02, 2.05, 0], { color: '#6d5844' });
    }, [0, 0, -1.35]);
    for (const k of [-1, 1]) part([0, 0.14, k * (w / 2 - 0.04)], (m) => { m.prism([[x0, 0], [x1, 0], [x1, h - 0.14], [x0, hb - 0.14]], 0.07, [0, 0, 0], wall()); if (r() < 0.75) { const y = two ? 2.6 : 0.95; m.box([0.8, 0.75, 0.12], [0.2, y, 0], { color: '#5f4c3b' }).box([0.64, 0.6, 0.14], [0.2, y + 0.07, 0], { color: '#e3d1a6' }).box([0.03, 0.6, 0.16], [0.2, y + 0.07, 0], { color: '#5f4c3b' }); } }, [k * 1.3, 0, 0]);
    part([x0, 0.14, 0], (m) => { m.box([0.08, hb - 0.14, w], [0, 0, 0], wall()).box([0.12, 1.75, 0.8], [-0.03, 0, -w * 0.18], { color: '#6b543f', pat: 'plank' }); }, [0, 0, 1.3]);
    part([(x0 + x1) / 2, (h + hb) / 2 + 0.03, 0], (m) => {         // 지붕: 함석과 루핑, 눌러 둔 돌
      const a = Math.atan2(h - hb, x1 - x0), l = (x1 - x0) / Math.cos(a) + 0.8, tin = r() < 0.55; m.box([l, 0.08, w + 0.5], [0, 0, 0], { color: tin ? pick(r, TIN) : '#6b6259', pat: tin ? 'tin' : 'plank', rot: [0, 0, a], faces: tin ? {} : { side: { pat: 'plain' } } });
      for (let k = 0; k < 5; k++) { const x = (r() - 0.5) * l * 0.8; m.ball(0.10 + r() * 0.07, [x, 0.13 + x * Math.tan(a), (r() - 0.5) * w * 0.9], { color: '#a39b8d', squash: 0.7, seg: 7, rows: 5 }); } m.box([l * 0.5, 0.03, 0.8], [0.2, 0.09 + 0.2 * Math.tan(a), (r() - 0.5) * w * 0.4], { color: pick(r, WOOD), pat: 'plank', rot: [0, 0.1, a] });
      if (r() < 0.7) { const x = -0.6, zz = w * 0.28; m.cyl(0.075, 0.075, 1.0, [x, 0.0 + x * Math.tan(a), zz], { color: '#7b7672' }).cyl(0.13, 0.05, 0.12, [x, 1.0 + x * Math.tan(a), zz], { color: '#6a6562' }); }
    }, [0.3, 0.2, 0.5]);
    add(g); g.position.set(s * 7.0, 0, z); g.rotation.y = s > 0 ? Math.PI : 0;
    // 헐릴 때 보이는 조각들: 널, 창틀, 지붕널, 기둥. 저마다 다른 때에 떨어져 다른 자리에 눕는다
    const heap = add(new THREE.Group(), g), bits = [], q = rng(seed + 900), rows = two ? 2 : 1, HH = h - 0.2, mx = (x0 + x1) / 2;
    const bit = (size, at, o, d, spin, out = [0, 0]) => { const m = add(new Model().box(size, [0, 0, 0], { ...o, fade: 1, center: true, taper: [0.86 + 0.14 * q(), 1] }).mesh(), heap); bits.push({ m, at, d, spin, rest: [at[0] + out[0] + (q() - 0.5) * 1.5, 0.12 + 0.55 * q() * q(), at[2] + out[1] + (q() - 0.5) * 1.5] }); };
    if (z > -70) {
      const flat = () => (q() < 0.5 ? -1 : 1) * (1.35 + 0.35 * q()), yaw = () => (q() - 0.5) * 1.6;
      for (const [x, o, dir] of [[x1, skin[0], 1], [x0, skin[3], -1]]) { const n = Math.round(w / 0.55); for (let f = 0; f < rows; f++) for (let k = 0; k < n; k++) bit([0.07, HH / rows, w / n - 0.02], [x, 0.14 + HH * (f + 0.5) / rows, ((k + 0.5) / n - 0.5) * w], o, 0.06 + 0.42 * q() + (f ? 0 : 0.14), [0.4 * (q() - 0.5), yaw(), flat()], [dir * 0.6, 0]); }
      for (const [k0, o] of [[-1, skin[1]], [1, skin[2]]]) { const l = x1 - x0, n = Math.round(l / 0.5); for (let f = 0; f < rows; f++) for (let k = 0; k < n; k++) bit([l / n - 0.02, HH / rows, 0.07], [x0 + (k + 0.5) / n * l, 0.14 + HH * (f + 0.5) / rows, k0 * (w / 2 - 0.04)], o, 0.04 + 0.44 * q() + (f ? 0 : 0.14), [flat(), yaw(), 0.4 * (q() - 0.5)], [0, k0 * 0.7]); bit([0.85, 0.8, 0.1], [0.2, two ? 3.0 : 1.35, k0 * (w / 2 + 0.03)], { color: '#5f4c3b' }, 0.12, [flat(), 0.4, 0.3], [0, k0 * 1.1]); }
      for (let k = 0; k < 4; k++) bit([(x1 - x0 + 0.8) / 2, 0.07, (w + 0.5) / 2], [mx + (k % 2 - 0.5) * (x1 - x0 + 0.8) / 2, h + 0.03, (k > 1 ? 1 : -1) * (w + 0.5) / 4], { color: pick(q, TIN), pat: 'tin' }, 0.02 + 0.2 * q(), [(q() - 0.5) * 1.5, yaw(), (q() - 0.5) * 1.5]);
      for (const x of [x0, x1]) for (const k of [-1, 1]) bit([0.12, HH, 0.12], [x, 0.14 + HH / 2, k * (w / 2 - 0.08)], { color: '#6d5844', pat: 'plank' }, 0.55 + 0.35 * q(), [k * (1.2 + 0.3 * q()), 0, (q() - 0.5)], [0, k * 0.8]);
    }
    on.push((st) => {                                              // d: 0 멀쩡 → 1 무너짐 → 그 뒤 치워짐
      const d = (st.razed - z) / 9, away = sm(1.5, 2.15, d); g.visible = d < 2.2; if (!g.visible) return; heap.visible = d > 0;
      parts.forEach((p, i) => { p.q.visible = d <= 0 || !i; const e = i ? 0 : clamp((d - 0.4) / 0.8) ** 2; p.q.position.set(p.at[0], p.at[1] - away * 1.4, p.at[2]); p.q.rotation.set(0, 0, p.spin[2] * e); });
      if (d > 0) for (const b of bits) { const k = clamp((d - b.d) / 0.40), e = k * k, sag = 0.10 * sm(0, b.d + 0.01, d) * (1 - e); b.m.position.set(lerp(b.at[0], b.rest[0], k), lerp(b.at[1], b.rest[1], e) - away * 1.6, lerp(b.at[2], b.rest[2], k)); b.m.rotation.set(b.spin[0] * (e + sag), b.spin[1] * e, b.spin[2] * (e + sag)); }
    });
  }
  { const r = rng(5); let z = 19; for (let i = 0; i < 26; i++) { const w = 3.1 + r() * 1.3; z -= w / 2; const skip = z < 2.8 && z > -7.6; if (!skip) shack(100 + i, -1, z, w, r() < 0.5); z -= w / 2 + 0.25 + r() * 0.5; } z = 20; for (let i = 0; i < 27; i++) { const w = 3.0 + r() * 1.5; z -= w / 2; shack(200 + i, 1, z, w, r() < 0.55); z -= w / 2 + 0.2 + r() * 0.5; } }

  /* 아이네 마당: 빨래, 장독, 땔감 */
  const yard = new Model(), cloths = new Model(), ry = rng(44);
  for (const z of [-7.6, -1.2]) yard.tube([[-8.75, 0, z], [-8.7, 2.25, z]], [0.06, 0.045], { color: '#8a7058', pat: 'bark' }); yard.tube([[-8.7, 2.2, -7.6], [-8.68, 2.08, -4.4], [-8.7, 2.2, -1.2]], 0.012, { color: '#4a4038' });
  [['#f3ecdc', 0.95, 1.2], ['#7f9db0', 0.7, 0.85], ['#e4d3a4', 1.05, 1.35], ['#f6f1e6', 0.6, 0.7], ['#8fa883', 0.8, 1.0]].forEach(([color, w, h], i) => cloths.cloth(w, h, [-8.69, 2.13, -6.9 + i * 1.22], { color, rot: [0, Math.PI / 2, 0], seed: i * 1.7 }));
  const jar = (m, x, z, k) => m.lathe([[0.001, 0], [0.16, 0], ...new THREE.SplineCurve([[0.17, 0.01], [0.27, 0.22], [0.29, 0.42], [0.21, 0.62]].map((p) => new THREE.Vector2(...p))).getPoints(12).map((p) => [p.x, p.y]), [0.235, 0.65], [0.235, 0.69], [0.14, 0.74], [0.001, 0.76]].map((p) => [p[0] * k, p[1] * k]), [x, 0, z], { color: '#6e4632', seg: 28 });
  jar(yard, -9.7, -6.2, 1.15); jar(yard, -10.0, -5.4, 0.9); jar(yard, -9.45, -5.5, 0.7); jar(yard, -10.3, -6.4, 0.75);
  for (let i = 0; i < 11; i++) yard.tube([[-9.9, 0.08 + 0.13 * Math.floor(i / 4), -2.6 + (i % 4) * 0.16], [-9.1, 0.08 + 0.13 * Math.floor(i / 4), -2.62 + (i % 4) * 0.16 + ry() * 0.05]], 0.065, { color: pick(ry, WOOD), pat: 'bark' });
  yard.lathe([[0.001, 0.02], [0.26, 0.02], [0.36, 0.2], [0.38, 0.2], [0.27, 0], [0.001, 0]], [-7.9, 0, -5.9], { color: '#a9b0ae', seg: 18 });
  add(show(yard.mesh(), (s) => s.razed < 8)); add(show(cloths.mesh('thin'), (s) => s.razed < -9));
  // 물길 위를 가로지르는 빨랫줄 둘
  const lineM = new Model(), lineC = new Model(); for (const [z, k] of [[-13, 0], [-25, 5]]) { lineM.tube([[-4.8, 2.0, z], [0, 1.45, z], [4.8, 2.0, z]], 0.014, { color: '#4a4038', seg: 5 }); ['#f0e7d2', '#89a3b3', '#e2cf9f', '#f5efe2', '#9aa988', '#d9c3a6'].forEach((c, i) => { const x = -3.4 + i * 1.32; lineC.cloth(0.75 + 0.25 * ((i + k) % 3) / 2, 0.8 + 0.35 * ((i * 2 + k) % 3) / 2, [x, 1.45 + 0.55 * (x / 4.8) ** 2, z], { color: c, seed: i + k }); }); } add(show(lineM.mesh(), (s) => s.laid < -60)); add(show(lineC.mesh('thin'), (s) => s.laid < -60));
  // 나무다리
  const foot = new Model(); foot.box([13, 0.14, 1.7], [0, 0.05, -36], { color: '#8d7359', pat: 'plank' }); for (const x of [-3.6, 0, 3.6]) for (const z of [-36.7, -35.3]) foot.tube([[x, -3.3, z], [x, 0.95, z]], 0.1, { color: '#7c6550', pat: 'bark' }); for (const z of [-36.7, -35.3]) foot.tube([[-6, 0.9, z], [6, 0.9, z]], 0.05, { color: '#7c6550' }); add(show(foot.mesh(), (s) => s.laid < -60 && !s.restored));

  /* 전봇대: 나무 → 콘크리트 */
  const pole = (m, x, z, h, color, pat) => { m.cyl(0.15, 0.10, h, [x, 0, z], { color, pat }).box([1.5, 0.12, 0.12], [x, h - 0.7, z], { color }).box([1.1, 0.1, 0.1], [x, h - 1.25, z], { color }); for (const k of [-0.65, -0.25, 0.25, 0.65]) m.cyl(0.05, 0.035, 0.14, [x + k, h - 0.58, z], { color: '#e6e1d4', seg: 7 }); };
  const wires = (m, x, z0, z1, h) => { for (const k of [-0.65, 0.25, 0.65]) m.tube([0, 0.25, 0.5, 0.75, 1].map((u) => [x + k, h - 0.45 - 2.0 * u * (1 - u), lerp(z0, z1, u)]), 0.013, { color: '#2e2a2c', seg: 4 }); };
  const pw = new Model(), pc = new Model(); for (const s of [-1, 1]) { for (let i = 0; i < 8; i++) { const z = 14 - i * 19; pole(pw, s * 9.3, z, 6.6, '#80674f', 'bark'); if (i) wires(pw, s * 9.3, z + 19, z, 6.6); } for (let i = 0; i < 7; i++) { const z = 9 - i * 22; pole(pc, s * 12.6, z, 8.6, '#aaa69c', 'concrete'); if (i) wires(pc, s * 12.6, z + 22, z, 8.6); } }
  add(show(pw.mesh(), (s) => s.wood)); add(show(pc.mesh(), (s) => s.year > 1965 && s.year < 2004.3));

  /* 길가 건물: 터마다 낮은 집 → 상가 → 유리 건물 */
  const lot = (s, z, x, era, fn) => { const g = new THREE.Group(); fn(g); g.position.set(s * x, 0, z); g.rotation.y = s > 0 ? Math.PI : 0; add(g); on.push((st) => { const k = sm(era[0], era[0] + 0.9, st.year) * (1 - sm(era[1] - 0.6, era[1], st.year)); g.visible = k > 0.01; g.scale.y = Math.max(k, 0.01); }); };
  const house = (seed, w) => (g) => {
    const r = rng(seed), m = new Model(), h = 2.7 + r() * 0.5, up = r() < 0.35; m.box([5, h, w - 0.5], [-2.6, 0, 0], { color: pick(r, ['#d8c8a6', '#c9b591', '#dccdb0']), fade: 0.72 }); for (let k = 0; k <= 3; k++) m.box([0.18, h, 0.18], [-0.08, 0, (k / 3 - 0.5) * (w - 0.7)], { color: '#6b5240' });
    for (let k = 0; k < 3; k++) { const z = ((k + 0.5) / 3 - 0.5) * (w - 0.7), b = (w - 0.7) / 3 - 0.35, door = k === 1; m.box([0.1, door ? 2.0 : 1.1, b], [-0.06, door ? 0.1 : 0.95, z], { color: '#6b5240' }).box([0.12, door ? 1.85 : 0.95, b - 0.16], [-0.05, door ? 0.17 : 1.02, z], { color: door ? '#8d7055' : '#eadbb4', pat: door ? 'plank' : 'plain' }); if (!door) for (let q = -2; q <= 2; q++) m.box([0.14, 0.95, 0.025], [-0.05, 1.02, z + q * b / 6], { color: '#6b5240' }); }
    const roof = [[-6.2, h - 0.25], [-6.2, h - 0.05], [-2.6, h + 2.0], [0.95, h - 0.02], [0.95, h - 0.22]]; m.prism(roof, w + 0.3, [0, 0, 0], { color: up ? '#8b7a5c' : '#66717a', pat: 'tile', ends: { color: '#c9b591', pat: 'plain' } }).box([0.5, 0.3, w + 0.5], [-2.6, h + 1.85, 0], { color: '#565f66' }); add(m.mesh(), g);
  };
  const SIGNS = ['양복', '다방', '약국', '철물', '공구', '시계', '식당', '문구', '이발', '전파', '사진', '구두', '책방', '빵집'], SC = [['#23566b', '#f6efdc'], ['#e5b73f', '#2a2430'], ['#f0e8d3', '#23465a'], ['#2f6b55', '#f7efd8'], ['#6a4a78', '#f6ecd8'], ['#e9e2cf', '#2f6b55']];
  let si = 0; const shop = (seed, w, floors) => (g) => {
    const r = rng(seed), m = new Model(), H = 3.5 + floors * 3, wall = pick(r, ['#cdbfa5', '#b9ab95', '#a9b0a8', '#c7a988', '#d5cdb8', '#9fa8ae']); m.box([9, H, w], [-4.5, 0, 0], { color: wall, pat: r() < 0.25 ? 'brick' : 'shop', faces: { right: { pat: 'shop' }, top: { pat: 'concrete' } } }).box([9.4, 0.35, w + 0.12], [-4.45, H, 0], { color: wall }).box([0.35, 0.9, w], [-0.18, H + 0.3, 0], { color: wall, pat: 'concrete' });
    m.box([0.3, 0.3, w], [0.1, 3.42, 0], { color: '#8f887a' }); const n = Math.max(2, Math.round(w / 3.4)), b = w / n;
    for (let k = 0; k < n; k++) { const z = (k + 0.5) * b - w / 2, t = r(); m.box([0.1, 2.5, b - 0.4], [0.02, 0, z], { color: '#4b4744' }); if (t < 0.25) m.box([0.12, 2.4, b - 0.6], [0.04, 0, z], { color: '#8f9da2', pat: 'tin' }); else { for (let q = 0; q < 3; q++) m.box([0.12, 1.75, (b - 0.7) / 3 - 0.06], [0.04, 0.55, z + (q - 1) * (b - 0.7) / 3], { color: t < 0.6 ? '#3b4a52' : '#d6c08a' }); m.box([0.13, 0.42, b - 0.7], [0.04, 0.06, z], { color: '#6d6358', pat: 'plank' }); if (t > 0.45) { const c = pick(r, ['#3f7a74', '#d9a441', '#5a7a9a', '#d8cdb4']); m.box([1.25, 0.06, b - 0.3], [0.62, 2.35, z], { color: c, rot: [0, 0, -0.32] }).box([0.03, 0.24, b - 0.3], [1.22, 1.95, z], { color: c, pat: 'cloth' }); } }
      const [bg, fg] = SC[(si * 5 + 1) % SC.length], sg = kit.sign(SIGNS[si++ % SIGNS.length], b - 0.35, 0.78, bg, fg); m.box([0.16, 0.86, b - 0.27], [0.12, 2.63, z], { color: '#4b4744' }); sg.position.set(0.215, 3.06, z); sg.rotation.y = Math.PI / 2; add(sg, g); }
    if (floors > 1) { const [bg, fg] = SC[(si * 3 + 2) % SC.length], z = (r() < 0.5 ? 1 : -1) * (w / 2 - 0.35), h = 2.6, y = 4.6; m.box([1.0, h + 0.1, 0.24], [0.62, y - h / 2 - 0.05 + 1.2, z], { color: '#4b4744' }); const tx_ = SIGNS[si++ % SIGNS.length]; for (const k of [1, -1]) { const sg = kit.sign(tx_, 0.9, h, bg, fg, true); sg.position.set(0.62, y + 1.2, z + k * 0.13); sg.rotation.y = k > 0 ? 0 : Math.PI; add(sg, g); } }
    if (r() < 0.7) { const z = (r() - 0.5) * w * 0.5; for (const a of [-0.7, 0.7]) for (const c of [-0.7, 0.7]) m.box([0.1, 1.2, 0.1], [-3 + a, H, z + c], { color: '#6f6a64' }); m.cyl(1.0, 1.0, 1.7, [-3, H + 1.2, z], { color: pick(r, ['#5f8496', '#c9b98f']), seg: 14 }).cyl(1.05, 0.2, 0.35, [-3, H + 2.9, z], { color: '#7f8a8c', seg: 14 }); }
    add(m.mesh(), g);
  };
  const tower = (seed, w, h) => (g) => { const r = rng(seed), m = new Model(), c = pick(r, ['#7396ab', '#7fa09b', '#8f9fb0', '#a59c8f', '#6d8799']); m.box([12, h, w], [-6.4, 0, 0], { color: c, pat: 'glass' }).box([0.4, h + 1.5, 0.5], [-0.2, 0, w / 2 - 0.25], { color: '#d4d0c6' }).box([0.4, h + 1.5, 0.5], [-0.2, 0, -w / 2 + 0.25], { color: '#d4d0c6' }).box([12.4, 1.3, w + 0.2], [-6.4, h, 0], { color: '#b9bbb8' }).box([7, 2.6, w * 0.6], [-6.4, h + 1.3, 0], { color: '#a7abab', pat: 'concrete' }); m.box([1.6, 0.25, w * 0.8], [0.5, 3.5, 0], { color: '#dcd8cd' }).box([0.1, 3.3, w * 0.8], [-0.36, 0, 0], { color: '#86a0a3', pat: 'plain', fade: 0.72 }).box([0.12, 0.5, w * 0.8], [-0.35, 0, 0], { color: '#6f7a7c' }).box([0.14, 0.09, w * 0.8], [-0.33, 2.45, 0], { color: '#5d6468' }).box([0.115, 0.7, w * 0.8], [-0.35, 2.54, 0], { color: '#dfc88f' }); for (let k = 0; k < 9; k++) m.box([0.16, 3.4, 0.14], [-0.3, 0, (k / 8 - 0.5) * w * 0.8], { color: '#5d6468' }); add(m.mesh(), g); };
  { const r = rng(12); for (const s of [-1, 1]) { let z = NEAR, i = 0; while (z > FAR + 14) { const w = 8.6 + r() * 4.4, c = z - w / 2, tree = s < 0 && c < TREE[2] + 9 && c > TREE[2] - 8, hall_ = s > 0 && Math.abs(c - hz) < 12, x = 13.7 + (tree ? 4.4 : 0) + r() * 0.5; if (!hall_) { const seed = 300 + (s > 0 ? 50 : 0) + i, glassy = r() < 0.5 || tree, sh = 1963 + r() * 6, up = 1994 + r() * 6; if (w > 10.2) { lot(s, c + w / 4, x, [1940, sh - 0.5], house(seed, w / 2)); lot(s, c - w / 4, x + 0.3, [1940, sh - 0.5], house(seed + 500, w / 2)); } else lot(s, c, x, [1940, sh - 0.5], house(seed, w)); lot(s, c, x, [sh, glassy ? up : 2100], shop(seed + 100, w - 0.15, 1 + Math.floor(r() * 3.2))); if (glassy) lot(s, c, x, [up, 2100], tower(seed + 200, w - 0.4, 18 + r() * 22)); } z -= w; i++; } }
    // 뒤에 솟는 높은 건물들
    for (let i = 0; i < 16; i++) { const s = i % 2 ? 1 : -1, z = 4 - i * 11, up = 1978 + r() * 20; lot(s, z, 30 + r() * 10, [up, 2100], tower(700 + i, 13 + r() * 5, 34 + r() * 40)); } }

  /* 크레인: 궤도 차체, 운전실, 격자 붐, 줄. 고리의 자리를 주면 붐이 그 위로 뻗는다 */
  const UP = new THREE.Vector3(0, 1, 0), ropeG = new Model().tube([[0, 0, 0], [0, 1, 0]], 0.035, { color: '#2b262c', seg: 5 }).geometry(), solid = (geo, parent = scene) => { const m = add(new THREE.Mesh(geo, mat), parent); m.castShadow = m.receiveShadow = true; m.userData.kind = 'solid'; return m; };
  const rope = () => { const m = solid(ropeG); return (a, b, seen) => { m.visible = seen; const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), l = Math.max(0.01, d.length()); m.position.set(...a); m.scale.set(1, l, 1); m.quaternion.setFromUnitVectors(UP, d.divideScalar(l)); }; };
  const BOOM = 27, crane = (body) => {
    const g = add(new THREE.Group()), top = add(new THREE.Group(), g), low = new Model(), m = new Model(), b = new Model(), dark = '#3b3c42';
    for (const x of [-1.3, 1.3]) { low.prism([[-2.3, 0.3], [-1.95, 0], [1.95, 0], [2.3, 0.3], [2.3, 0.75], [1.95, 1.02], [-1.95, 1.02], [-2.3, 0.75]], 0.62, [x, 0, 0], { rot: [0, Math.PI / 2, 0], color: dark }); for (let k = -2; k <= 2; k++) low.cyl(0.29, 0.29, 0.70, [x + 0.35, 0.5, k * 0.78], { rot: [0, 0, Math.PI / 2], color: '#77736c', seg: 16 }); } low.box([2.0, 0.4, 2.2], [0, 0.6, 0], { color: dark });
    m.box([2.9, 0.22, 4.0], [0, 1.08, -0.6], { color: dark }).box([2.8, 1.45, 2.7], [0, 1.3, -1.15], { color: body }).box([2.6, 0.12, 2.5], [0, 2.75, -1.15], { color: dark }).box([2.9, 1.15, 0.75], [0, 1.25, -2.85], { color: dark }); for (let k = 0; k < 5; k++) for (const x of [-1.42, 1.42]) m.box([0.05, 0.75, 0.12], [x, 1.65, -2.0 + k * 0.3], { color: dark });
    m.box([1.05, 1.8, 1.55], [-0.92, 1.3, 1.0], { color: body, taper: [1, 0.9] }).box([0.86, 0.85, 0.06], [-0.92, 2.1, 1.72], { color: '#33424c' }); for (const x of [-1.46, -0.38]) m.box([0.05, 0.85, 1.05], [x, 2.1, 1.0], { color: '#33424c' }); for (const x of [-0.75, 0.75]) m.tube([[x, 2.8, -2.2], [x * 0.7, 5.0, -1.4], [x, 2.8, 0.2]], 0.07, { color: body });
    const wd = (u) => (u < 0.1 ? lerp(0.22, 0.5, u / 0.1) : u > 0.82 ? lerp(0.5, 0.16, (u - 0.82) / 0.18) : 0.5), U = [0, 0.1, 0.46, 0.82, 1]; for (const x of [-1, 1]) for (const z of [-1, 1]) b.tube(U.map((u) => [x * wd(u), u * BOOM, z * wd(u)]), 0.055, { color: body, seg: 5 });
    for (let k = 0; k < 22; k++) { const u0 = 0.02 + k * 0.0445, u1 = u0 + 0.0445, a = wd(u0), c = wd(u1), f = k % 2 ? 1 : -1; for (const e of [-1, 1]) b.tube([[f * a, u0 * BOOM, e * a], [-f * c, u1 * BOOM, e * c]], 0.03, { color: body, seg: 4 }).tube([[e * a, u0 * BOOM, f * a], [e * c, u1 * BOOM, -f * c]], 0.03, { color: body, seg: 4 }); }
    solid(low.geometry(), g); solid(m.geometry(), top); const boom = solid(b.geometry(), top); boom.position.set(0, 1.7, 1.3); const block = solid(new Model().box([0.5, 0.62, 0.34], [0, 0, 0], { color: '#d9a441' }).box([0.16, 0.3, 0.16], [0, -0.28, 0], { color: dark }).geometry()), line = rope(), stay = [rope(), rope()];
    return (at, hook, seen) => { g.visible = block.visible = seen; const dx = hook[0] - at[0], dz = hook[2] - at[2], l = Math.hypot(dx, dz) || 1, X = dx / l, Z = dz / l, a = Math.asin(clamp((l - 1.3) / BOOM, 0, 0.95)), R = 1.3 + BOOM * Math.sin(a), tip = [at[0] + X * R, 1.7 + BOOM * Math.cos(a), at[2] + Z * R]; g.position.set(...at); top.rotation.y = Math.atan2(dx, dz); boom.rotation.x = a; block.position.set(...hook); line([hook[0], hook[1] + 0.6, hook[2]], tip, seen); stay.forEach((f, i) => { const e = (i ? 1 : -1) * 0.5; f([at[0] - X * 1.4 + Z * e, 5.0, at[2] - Z * 1.4 - X * e], tip, seen); }); };
  };
  const oldCrane = crane('#73836b'), newCrane = crane('#e3a637'), sling = (x, z, h) => { const m = new Model(); for (const a of [-x, x]) for (const c of [-z, z]) m.tube([[a, 0, c], [a * 0.03, h, c * 0.05]], 0.03, { color: '#2b262c', seg: 5 }); return m.geometry(); };

  /* 덮개: 한 장씩 매달려 내려와 물을 가리고, 한 장씩 들려 나간다 */
  const HANG = 4.2, slabSling = sling(5.2, 1.5, HANG), slabY = (p) => 15 * Math.pow(1 - clamp(p / 0.72), 1.5);
  // 2004년에는 어귀의 다섯 장을 한 판으로 떼어 든다. 자리는 lid 하나로 정해져 컷이 바뀌어도 이어진다: 곧게 올린 뒤(1까지) 옆으로 돌린다
  const LID = { z: -8, half: 10, hang: 7, crane: -28 }, lid = add(new THREE.Group()); solid(sling(5.2, 8.6, LID.hang), lid);
  on.push((s) => { lid.visible = s.restored && !s.open; const y = Math.min(13.5, 13 * Math.max(0, s.lid - 0.03) ** 1.7), k = Math.min(1, y / 4), a = 0.6 * sm(0.95, 1.8, s.lid), R = LID.z - LID.crane; lid.position.set(R * Math.sin(a), y, LID.crane + R * Math.cos(a)); lid.rotation.set(-0.02 * k, 0.03 * k + a, 0.012 * k); });
  // 양옆에 판잣집이 서 있는 동안에는 집 사이에 들어가는 좁은 판을 놓는다
  for (let i = 0; i < 50; i++) {
    const z = 24 - i * 4, m = new Model(); m.box([12.4, 0.42, 3.97], [0, -0.42, 0], { color: '#bdb6a8', pat: 'concrete', faces: { top: { pat: 'road', seed: 1 } }, uv0: [0, z] }); for (const x of [-4.6, -1.6, 1.6, 4.6]) m.box([0.45, 0.42, 3.9], [x, -0.83, 0], { color: '#a59e90', pat: 'concrete' });
    const q = add(m.mesh()), w = solid(slabSling, q), inLid = Math.abs(z - LID.z) < LID.half; q.position.z = z; if (inLid) { const p = add(m.mesh(), lid); p.position.z = z - LID.z; }
    on.push((s) => { const p = clamp((s.laid - z + 2) / 4), y = slabY(p), k = Math.min(1, y / 3), h = hash(i) - 0.5; q.visible = p > 0 && !(s.restored && (s.open || inLid)); q.position.y = y; q.scale.x = s.year < 1958.275 ? 0.73 : 1; q.rotation.set(h * 0.10 * k, h * 0.16 * k, (hash(i + 9) - 0.5) * 0.08 * k); w.visible = p > 0 && p < 0.78; });
  }

  /* 고가도로: 교각이 먼저 서고, 교각과 교각 사이에 상판을 세 쪽씩 얹는다 */
  const LEN = 15, GAP = 10.96, piers = [], spans = [], rust = '#7a4a33';
  const deckPart = (m, x, w, len, z) => { m.box([w, 0.45, len], [0, 8.0, 0], { color: '#bab3a4', pat: 'concrete', faces: { top: { pat: 'road', seed: 1 } }, uv0: [x, z] }); for (const g of [-6.7, -4, -1.35, 1.35, 4, 6.7]) if (Math.abs(g - x) < w / 2) m.box([0.55, 0.96, len - 0.04], [g - x, 7.05, 0], { color: '#aaa393', pat: 'concrete' }); for (const e of [-7.85, 7.85]) if (Math.abs(e - x) < w / 2 + 0.1) m.box([0.3, 1.25, len], [e * 1.004 - x, 7.98, 0], { color: '#c6bfae', pat: 'concrete' }).box([0.5, 0.14, len], [e - x, 9.25, 0], { color: '#d3ccbb' }).box([0.09, 0.09, len + 0.04], [e - x, 9.62, 0], { color: '#7f8a88' }); return m; };
  const rebar = (m, x0, x1, z, dir, r) => { for (let x = x0 + 0.2; x < x1; x += 0.42) for (const y of [8.1, 8.34]) { const l = 0.35 + 0.55 * r(); m.tube([[x, y, z], [x + 0.05 * (r() - 0.5), y, z + dir * l * 0.6], [x + 0.25 * (r() - 0.5), y - 0.3 * r(), z + dir * l]], 0.028, { color: rust, seg: 4 }); } m.box([x1 - x0 - 0.1, 0.40, 0.05], [(x0 + x1) / 2, 8.02, z + dir * 0.01], { color: '#6f675e' }); };
  const chunks = (m, cx, cz, R, n, r, big = 1) => { for (let k = 0; k < n; k++) { const a = r() * 6.28, d = R * Math.sqrt(r()), sz = (0.18 + 0.75 * r() * r()) * big, y = 0.55 * R * 0.45 * Math.max(0, 1 - d / R) * r(); m.box([sz * (0.8 + r()), sz * 0.7, sz * (0.7 + 0.6 * r())], [cx + d * Math.cos(a), y - 0.04, cz + d * Math.sin(a)], { color: pick(r, ['#b3ab9c', '#9f978a', '#c3bbab', '#8d867b']), rot: [(r() - 0.5) * 0.9, r() * 3, (r() - 0.5) * 0.9], taper: [0.6 + 0.4 * r(), 0.7 + 0.3 * r()] }); if (r() < 0.22) { const x = cx + d * Math.cos(a), z = cz + d * Math.sin(a); m.tube([[x, y, z], [x + 0.3 * big * (r() - 0.5), y + big * (0.5 + 0.4 * r()), z + 0.3 * big * (r() - 0.5)], [x + 0.9 * big * (r() - 0.5), y + big * (0.7 + 0.4 * r()), z + 0.9 * big * (r() - 0.5)]], 0.022 * Math.sqrt(big), { color: rust, seg: 4 }); } } };
  for (let i = 0; i < 13; i++) {
    const z = 18 - i * LEN, base = new Model(), left = new Model(), r = rng(400 + i); base.box([2.4, 0.3, 3.4], [0, 0, 0], { color: '#a8a294', pat: 'concrete' }).box([1.7, 5.7, 2.0], [0, 0, 0], { color: '#b8b1a2', pat: 'concrete', taper: [1.08, 1] }).prism([[-1.0, 5.4], [1.0, 5.4], [7.3, 6.45], [7.3, 7.05], [-7.3, 7.05], [-7.3, 6.45]], 1.9, [0, 0, 0], { color: '#b4ad9e', pat: 'concrete' });
    deckPart(base, 0, 16, LEN - GAP - 0.06, z); for (const s of [-1, 1]) base.tube([[s * 7.85, 9.2, 0], [s * 7.85, 14.2, 0], [s * 7.3, 15.0, 0], [s * 5.9, 15.1, 0]], [0.09, 0.07, 0.055, 0.05], { color: '#8b9694' }).box([0.9, 0.14, 0.3], [s * 5.6, 15.02, 0], { color: '#d9d5c8' });
    left.box([1.7, 0.9, 2.0], [0, 0, 0], { color: '#a8a294', pat: 'concrete', taper: [0.7, 0.8] }); for (let k = 0; k < 14; k++) { const x = -0.6 + 0.2 * (k % 7), zz = k < 7 ? -0.55 : 0.55; left.tube([[x, 0.8, zz], [x + 0.1 * (r() - 0.5), 1.3, zz], [x + 0.7 * (r() - 0.5), 1.5 + 0.5 * r(), zz + 0.6 * (r() - 0.5)]], 0.026, { color: rust, seg: 4 }); } chunks(left, 0, 0, 2.6, 46, r);
    const cutEnds = [1, -1].map((d) => { const m = new Model(); rebar(m, -7.9, 7.9, d * 2.0, d, r); return add(m.mesh()); }), b = add(base.mesh()), l = add(left.mesh()); for (const q of [b, l, ...cutEnds]) q.position.z = z;
    on.push((s) => { const up = s.year > 1970.6 && s.year < 2003.84, down = z - s.undeck > 14; b.visible = up && !down; l.visible = up && down; cutEnds.forEach((q, k) => { q.visible = up && !down && s.year > 2003.5 && z + (k ? -7.5 : 7.5) - 5 > s.undeck; }); });
  }
  const spanSling = sling(2.1, 4.2, 5), layY = (p) => 13 * Math.pow(1 - clamp(p / 0.75), 1.5), dropY = (q) => 0.6 * sm(0.15, 0.32, q) - 6.35 * sm(0.34, 0.96, q);
  for (let i = -1; i < 13; i++) for (const j of [-1, 0, 1]) {
    const z = 18 - i * LEN - LEN / 2, x = j * 5.335, m = add(deckPart(new Model(), x, 5.31, GAP, z).mesh()), r = rng(600 + i * 3 + j), saw = new Model(), w = solid(spanSling, m); w.position.y = 8.45; for (const d of [1, -1]) rebar(saw, -2.6, 2.6, d * GAP / 2, d, r); const ends = add(saw.mesh(), m); m.position.set(x, 0, z); spans.push({ x, z, lay: z + j * 5, off: z - j * 5 });
    on.push((s) => { const p = clamp((s.deck - z - j * 5 + 2.5) / 5), q = clamp((z - j * 5 + 2.5 - s.undeck) / 5), y = p < 1 ? layY(p) : dropY(q), k = Math.min(1, Math.abs(y) / 3); m.visible = p > 0 && q < 1; m.position.y = y; m.rotation.set(0, (0.05 + 0.05 * hash(i + 3)) * k * (j || 1), 0.004 * k); w.visible = (p > 0 && p < 0.8) || (q > 0.1 && q < 1); ends.visible = s.year > 2003.5; });
  }
  // 잘라 낸 상판을 싣는 긴 짐차, 깨진 콘크리트, 가림대
  const bed = new Model(); bed.box([2.5, 0.28, 12], [0, 0.98, 0], { color: '#4a4c52' }).box([2.4, 2.2, 1.9], [0, 0.55, -7.4], { color: '#3f6f8c', taper: [0.94, 0.86] }).box([2.0, 0.7, 0.08], [0, 1.75, -8.22], { color: '#33424c' }); for (const z of [4.9, 3.8, 2.7, -4.6, -7.4]) for (const x of [-1, 1]) bed.cyl(0.46, 0.46, 0.4, [x * 1.0 + 0.2, 0.46, z], { rot: [0, 0, Math.PI / 2], color: '#26242a', seg: 18 }); const lorry = add(bed.mesh());
  const rub = new Model(), rr2 = rng(91); chunks(rub, -3.6, -9.2, 1.7, 70, rr2, 0.8); chunks(rub, -2.4, -15.5, 2.2, 60, rr2); chunks(rub, 1.5, -4.5, 2.4, 60, rr2); add(show(rub.mesh(), (s) => s.year > 2003.5 && s.year < 2003.84));
  const fence = (m, x, z, ry) => { const c = Math.cos(ry), n = Math.sin(ry); for (let k = 0; k < 8; k++) m.box([0.22, 0.26, 0.05], [x + (k - 3.5) * 0.22 * c, 0.72, z - (k - 3.5) * 0.22 * n], { color: k % 2 ? '#f3ede0' : '#e07a2c', rot: [0, ry, 0] }); for (const k of [-0.7, 0.7]) m.box([0.07, 1.0, 0.07], [x + k * c, 0, z - k * n], { color: '#8a857c' }).box([0.09, 0.05, 0.55], [x + k * c, 0, z - k * n], { color: '#8a857c', rot: [0, ry, 0] }); };
  const f1 = new Model(), f2 = new Model(); for (const x of [-4.6, -2.3, 0, 2.3, 4.6]) fence(f1, x, 3.0, 0); for (const z of [-1.2, 0.9]) fence(f2, -5.7, z, Math.PI / 2); add(show(f1.mesh(), (s) => s.restored && !s.open)); add(show(f2.mesh(), (s) => s.year > 2003.5 && s.year < 2003.7));

  // 장비는 지금 옮기는 한 장을 따라다닌다
  const layOrder = [...spans].sort((a, b) => a.lay - b.lay), offOrder = [...spans].sort((a, b) => b.off - a.off), mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k)), BX = -10.8;
  on.push((s) => {
    let oldOn = false, newOn = false; lorry.visible = false;
    if (s.year < 1959 && s.laid > -168 && s.laid < 26) { const n = Math.floor((s.laid + 174) / 4), z = -172 + 4 * n, p = (s.laid + 2 - z) / 4, k = sm(0.76, 1, p); oldOn = true; oldCrane([0, 0, z - 12 + 4 * k], [0, HANG + slabY(p) + 15 * k, z + 4 * k], true); }
    if (s.year > 1970.7 && s.year < 1971.5) { const n = layOrder.findIndex((q) => s.deck < q.lay + 2.5), a = layOrder[n], b = layOrder[n + 1] || a, p = clamp((s.deck - a.lay + 2.5) / 5), k = sm(0.8, 1, p); oldOn = true; oldCrane([BX, 0, lerp(a.z, b.z, k)], mix([a.x, 13.45 + layY(p), a.z], [b.x, 26.45, b.z], k), true); }
    if (s.year > 2003.51 && s.year < 2003.84) { const n = offOrder.findIndex((q) => s.undeck > q.off - 2.5), a = offOrder[n]; if (a) { const q = clamp((a.off + 2.5 - s.undeck) / 5); newOn = true; newCrane([BX, 0, a.z], [a.x, 13.45 + 6 * (1 - sm(0, 0.12, q)) + dropY(q), a.z], true); lorry.visible = true; lorry.position.set(a.x, 0, a.z); } }
    if (lid.visible) { newOn = true; newCrane([0, 0, LID.crane], [lid.position.x, LID.hang + lid.position.y, lid.position.z], true); }
    if (!oldOn) oldCrane([0, 0, 0], [0, 9, 9], false); if (!newOn) newCrane([0, 0, 0], [0, 9, 9], false);
  });

  /* 차 */
  const CAR = ['#d8d2c2', '#3f6f7c', '#d9a441', '#4a4f5c', '#7fa08c', '#b9c2c4'], wheel = (m, x, z, r) => m.lathe([[0.001, -0.1], [r, -0.1], [r, 0.1], [0.001, 0.1]], [x, r, z], { color: '#26242a', rot: [0, 0, Math.PI / 2], seg: 24 }).lathe([[0.001, -0.115], [r * 0.5, -0.115], [r * 0.5, 0.115], [0.001, 0.115]], [x, r, z], { color: '#c9c6bd', rot: [0, 0, Math.PI / 2], seg: 18 });
  const sedan = (color, late) => { const m = new Model(), w = late ? 1.72 : 1.56, l = 2.1, b = late ? [[-l, 0.28], [l, 0.28], [l + 0.06, 0.55], [l - 0.05, 0.74], [1.05, 0.9], [-1.5, 0.94], [-l, 0.86]] : [[-l, 0.32], [l, 0.32], [l, 0.78], [l - 0.12, 0.86], [0.95, 0.9], [-1.25, 0.9], [-l + 0.05, 0.86]], c = late ? [[1.0, 0.88], [0.25, 1.4], [-1.0, 1.42], [-1.65, 0.92]] : [[0.85, 0.88], [0.45, 1.42], [-0.85, 1.44], [-1.2, 0.88]], o = { rot: [0, -Math.PI / 2, 0] }; m.prism(b, w, [0, 0, 0], { ...o, color }).prism(c, w - 0.14, [0, 0, 0], { ...o, color: '#33424c', pinch: [0.88, 0.36] }).prism([[c[1][0] - 0.02, 1.37], [c[1][0] - 0.06, 1.47], [c[2][0] + 0.05, 1.49], [c[2][0], 1.4]], w - 0.13, [0, 0, 0], { ...o, color, pinch: [0.88, 0.36] }); m.prism([[c[1][0] * 0.35, 0.88], [c[1][0] * 0.35 - 0.08, 0.88], [c[1][0] * 0.35 - 0.08, 1.42], [c[1][0] * 0.35, 1.42]], w - 0.12, [0, 0, 0], { ...o, color, pinch: [0.88, 0.36] }).box([w * 0.46, 0.17, 0.05], [0, 0.56, l + 0.03], { color: '#8f9294' }).box([w + 0.03, 0.05, 3.6], [0, 0.62, 0], { color: '#c4c3bd' });
    for (const x of [-1, 1]) { for (const z of [-1.3, 1.3]) wheel(m, x * (w / 2 - 0.09), z, 0.33); m.box([0.26, 0.2, 0.08], [x * (w / 2 - 0.26), 0.55, l + 0.02], { color: '#fff0c4', pat: 'glow' }).box([0.24, 0.16, 0.06], [x * (w / 2 - 0.24), 0.58, -l - 0.01], { color: '#c96a2c' }); } for (const z of [-l - 0.05, l + 0.05]) m.box([w, 0.13, 0.12], [0, 0.34, z], { color: '#c4c3bd' }); return m; };
  const bus = (c1, c2) => { const m = new Model(); m.box([2.3, 1.05, 8.4], [0, 0.45, 0], { color: c2 }).box([2.3, 1.25, 8.4], [0, 1.5, 0], { color: c1, taper: [0.94, 0.985] }).box([2.16, 0.16, 8.2], [0, 2.75, 0], { color: c1, taper: [0.8, 0.96] }).box([2.34, 0.08, 8.42], [0, 1.44, 0], { color: '#c9c4b4' }).box([2.36, 0.2, 8.5], [0, 0.42, 0], { color: '#5a5c60' }).box([1.2, 0.3, 0.05], [0, 0.72, 4.2], { color: '#8f9294' }); for (const x of [-1, 1]) { for (let k = 0; k < 6; k++) m.box([0.05, 0.72, 1.05], [x * 1.125, 1.68, -3.3 + k * 1.28], { color: '#33424c' }); for (const z of [-2.7, 2.6]) wheel(m, x * 1.06, z, 0.46); m.box([0.3, 0.22, 0.06], [x * 0.8, 0.75, 4.22], { color: '#fff0c4', pat: 'glow' }); } m.box([1.95, 0.85, 0.06], [0, 1.65, 4.17], { color: '#33424c' }).box([1.9, 0.7, 0.06], [0, 1.75, -4.17], { color: '#33424c' }); return m; };
  const truck = (color) => { const m = new Model(); m.box([1.6, 0.12, 2.5], [0, 0.62, -0.75], { color: '#7c6550', pat: 'plank' }); for (const x of [-0.78, 0.78]) m.box([0.06, 0.5, 2.5], [x, 0.7, -0.75], { color, pat: 'plank' }); m.box([1.6, 0.5, 0.06], [0, 0.7, -2.0], { color, pat: 'plank' }).box([1.5, 1.35, 1.1], [0, 0.45, 1.1], { color, taper: [0.88, 0.8] }).box([1.2, 0.5, 0.1], [0, 1.15, 1.58], { color: '#33424c', rot: [-0.12, 0, 0] }).box([0.7, 0.4, 0.5], [0, 0.42, 1.75], { color, taper: [0.8, 0.8] }); wheel(m, 0, 1.75, 0.32); wheel(m, 0.7, -1.2, 0.34); wheel(m, -0.7, -1.2, 0.34); for (let k = 0; k < 4; k++) m.box([0.55, 0.5, 0.55], [(k % 2 - 0.5) * 0.66, 0.74, -1.3 + Math.floor(k / 2) * 0.8], { color: pick(ry, ['#c2a377', '#b08f63', '#d0b88f']) }); return m; };
  const early = [...CAR.slice(0, 5).map((c) => sedan(c)), bus('#e8dcc0', '#3f7a74'), truck('#4f7f86'), truck('#c9a24e')].map((m) => m.geometry()), later = [...CAR.map((c) => sedan(c, true)), bus('#e6e4dc', '#4f7596')].map((m) => m.geometry());
  // 1994년(컷 14)부터는 앞 컷에 지나간 차가 다시 나오지 않도록 차들의 때와 색을 옮긴다
  for (const [deck, lanes, n, gap] of [[0, [-4.9, -2.75, 2.75, 4.9], 7, 17], [1, [-5.8, -2.7, 2.7, 5.8], 9, 15]]) lanes.forEach((x, li) => { for (let i = 0; i < n; i++) { const m = add(new THREE.Mesh(early[0], mat)), h = hash(i * 7 + li * 31 + deck * 101), dir = x > 0 ? -1 : 1, span = n * gap; m.castShadow = m.receiveShadow = true; m.userData.kind = 'solid'; m.rotation.y = dir > 0 ? 0 : Math.PI; on.push((s, { t }) => { const v = (deck ? 11 : 6.5) * (Math.abs(x) > 4 ? 0.88 : 1), q = i * gap + h * 7 + v * (t + (s.year < 1994 ? 0 : x > 0 ? 12.5 : 5)), w = q - Math.floor(q / span) * span, z = dir > 0 ? -110 + w : 30 - w, set = s.year < 1985 ? early : later; const n0 = Math.floor(h * 97) % set.length; m.geometry = set[s.year < 1994 || n0 > 5 ? n0 : (n0 + 2 + i) % 6]; m.position.set(x, deck ? 8.45 : 0, z); m.visible = s.cars > 0.5 && z < NEAR - 1 && (deck ? s.deck - z > 18 : s.year < 2003.5 && (x > 0 || s.deck > 44)); }); } });

  /* 되살아난 물가의 어린 나무 */
  const yt = new Model(), yl = new Model(), rr = rng(77); yt.tube([[0, 0, 0], [0.05, 1.5, 0.02], [0, 3.2, 0]], [0.11, 0.085, 0.05], { color: '#8b7763', pat: 'bark' }); for (const [x, y, z, r] of [[0, 3.9, 0, 0.95], [-0.85, 3.35, 0.4, 0.7], [0.9, 3.55, -0.3, 0.72], [0.15, 4.95, 0.1, 0.72], [-0.45, 4.4, -0.7, 0.62], [0.5, 3.1, 0.75, 0.55], [-0.5, 4.75, 0.45, 0.5]]) { yt.tube([[0, 2.0, 0], [x * 0.5, 0.5 * (y + 2.2), z * 0.5], [x, y, z]], [0.05, 0.035, 0.015], { color: '#8b7763', pat: 'bark', seg: 5 }); yl.leaves([x, y, z], r, 420, rr, { color: '#7fa646', size: 0.10 }); }
  const yg = yt.geometry(), lg = yl.geometry(), leafMat = yl.mesh('leaf').material; for (const s of [-1, 1]) for (let i = 0; i < 13; i++) { const z = 18 - i * 9.5 + (s > 0 ? 4 : 0); if (s < 0 && z < 3 && z > -14) continue; const g = new THREE.Group(), a = add(new THREE.Mesh(yg, mat), g), b = add(new THREE.Mesh(lg, leafMat), g); a.userData.kind = 'solid'; b.userData.kind = 'leaf'; for (const q of [a, b]) q.castShadow = q.receiveShadow = true; add(g); g.position.set(s * 8.5, 0, z); g.rotation.y = i * 2.1; on.push((st) => { g.visible = st.green > 0.02; g.scale.setScalar(Math.max(0.02, st.green) * (0.9 + 0.25 * hash(i * 3 + s))); }); }

  /* 먼지와 파편 */
  const smokeG = new THREE.PlaneGeometry(2, 2), dust = Array.from({ length: 46 }, (_, i) => {
    const m = add(new THREE.Mesh(smokeG, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uC: { value: new THREE.Color() }, uA: { value: 0 }, uS: { value: hash(i + 11) * 60 }, uT: { value: 0 } },
      vertexShader: 'varying vec2 v; void main(){ v = position.xy; vec4 p = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); p.xy += position.xy * length(modelMatrix[0].xyz); gl_Position = projectionMatrix * p; }',
      fragmentShader: 'varying vec2 v; uniform vec3 uC; uniform float uA, uS, uT; float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 4375.5); } float n(vec2 p){ vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); } void main(){ vec2 q = v * 1.7 + uS + vec2(0.0, -uT * 0.25); float k = 0.62 * n(q) + 0.38 * n(q * 2.3 + 7.0), d = 1.0 - length(v) - 0.62 * (1.0 - k), a = smoothstep(0.0, 0.30, d); float l = smoothstep(-0.1, 0.5, v.y * 0.6 - v.x * 0.3 + k - 0.45); gl_FragColor = vec4(uC * mix(0.74, 1.0, l), a * uA); }' })));
    m.renderOrder = 5; return m;
  });
  const bits = Array.from({ length: 22 }, (_, i) => { const m = add(new Model().box([0.10, 0.07, 0.09], [0, 0, 0], { color: '#8f8778', center: true, taper: [0.7, 0.8] }).mesh()); m.scale.setScalar(0.5 + hash(i) * 1.6); return m; }), slabBit = add(new Model().box([0.62, 0.26, 0.5], [0, 0, 0], { color: '#a59c8c', center: true, taper: [0.7, 0.8] }).tube([[0.1, 0, 0.1], [0.35, 0.12, 0.3], [0.5, 0.05, 0.5]], 0.02, { color: '#7a4a33', seg: 4 }).mesh());
  const fell = new Model(), rf = rng(71); chunks(fell, 5.6, 1.6, 0.9, 22, rf, 0.42); chunks(fell, 6.2, -3.5, 1.1, 26, rf, 0.6); add(show(fell.mesh(), (s) => s.year > 1988 && s.year < 2003));
  on.push((s, { t, tc }) => {
    dust.forEach((m, i) => {
      const h = hash(i + 40), h2 = hash(i + 90), h3 = hash(i + 140), u = frac(t * 0.30 + h); let c = null, sp = [1, 1, 1], r = 1.5, col = '#d9c4a0', a = 0.55;
      if (s.year > 1958.09 && s.year < 1958.85) { c = [i % 3 ? -6.9 : 6.9, 0.2, Math.min(s.razed - 5, -8.5)]; sp = [1.9, 1.3, 4]; r = 1.7; }
      else if (s.year > 2003.5 && s.year < 2003.7) { c = [-1, 0.1, -9]; sp = [5, 0.8, 7]; r = 1.8; col = '#d5cfc3'; a = 0.22; }
      m.visible = !!c; if (!c) return; m.position.set(c[0] + (h2 - 0.5) * 2 * sp[0], c[1] + u * 1.6 * sp[1] + h3 * 0.8, c[2] + (h3 - 0.5) * 2 * sp[2]); m.scale.setScalar(r * (0.5 + 0.7 * h2) * (0.5 + 0.7 * u)); m.material.uniforms.uC.value.set(col).multiplyScalar(1.7); m.material.uniforms.uA.value = a * Math.sin(Math.PI * Math.pow(u, 0.6)); m.material.uniforms.uT.value = t;
    });
    const crumbling = s.year > 1988 && s.year < 2003; bits.forEach((m, i) => { m.visible = crumbling; if (!m.visible) return; const u = frac(t * 0.55 + hash(i + 7)), y = 7.0 - 7.2 * u * u * 1.4; m.visible = y > 0.02; m.position.set(4.4 + 3.4 * hash(i + 21), y, 1.0 - 12 * hash(i + 33)); m.rotation.set(t * 3 + i, t * 2.2 + i * 2, 0); });
    slabBit.visible = s.year >= 1994 && s.year < 2003; const f = clamp((tc + 0.15) / 0.95); slabBit.position.set(6.15, Math.max(0.11, 7.0 - 7.0 * f * f), 3.3); slabBit.rotation.set(f * 2.4, 0.6, f * 1.5 + 0.1);
  });

  /* 인물이 드는 것: 이고 진 보따리 */
  const bundle = (parent, at, k, color) => { const m = new Model().ball(0.24 * k, [0, 0, 0], { color, squash: 0.8, seg: 28, rows: 16 }).ball(0.07 * k, [0, 0.21 * k, 0], { color, seg: 8, rows: 5 }); for (const s of [-1, 1]) m.tube([[0, 0.2 * k, 0], [s * 0.09 * k, 0.29 * k, 0.02], [s * 0.15 * k, 0.24 * k, 0.03]], [0.035 * k, 0.045 * k, 0.012], { color }); const q = m.mesh(); q.position.set(...at); parent.add(q); return q; };
  const loads = [bundle(actors.mother.bones.head, [0, 0.415, -0.03], 1.0, '#c9b98a'), bundle(actors.kid.bones.chest, [0, 0.04, -0.17], 0.62, '#d8c9a4')];
  // 아버지가 끄는 손수레: 이불, 솥, 돗자리, 뒤집어 실은 밥상
  const cart = new Model(), wh = new Model(), wood = { color: '#8a6f55', pat: 'plank' }; cart.box([1.06, 0.07, 1.9], [0, 0.62, -1.9], wood).box([0.06, 0.07, 1.9], [0, 0.55, -1.9], wood); for (const s of [-1, 1]) { cart.box([0.05, 0.24, 1.9], [s * 0.52, 0.69, -1.9], wood).tube([[s * 0.36, 0.64, -1.2], [s * 0.36, 0.68, -0.6], [s * 0.34, 0.78, 0.10]], 0.032, wood); }
  cart.box([0.92, 0.20, 1.05], [0, 0.69, -2.2], { color: '#8799a8', pat: 'cloth', taper: [0.96, 0.94] }).box([0.88, 0.20, 1.0], [0.02, 0.88, -2.2], { color: '#d9c79c', pat: 'cloth', taper: [0.96, 0.94] }).box([0.86, 0.18, 0.95], [-0.02, 1.07, -2.2], { color: '#9a6f58', pat: 'cloth', taper: [0.94, 0.9] }).ball(0.27, [0.06, 1.42, -2.2], { color: '#b9b08e', squash: 0.8, seg: 24, rows: 12 }).ball(0.23, [-0.2, 0.86, -1.35], { color: '#3a3838', squash: 0.75, seg: 22, rows: 10 }).cyl(0.1, 0.1, 1.5, [0.42, 0.98, -2.7], { color: '#c9a868', rot: [Math.PI / 2, 0, 0], seg: 14 }).box([0.6, 0.05, 0.42], [0.16, 0.92, -1.36], wood); for (const x of [-0.08, 0.4]) for (const z of [-1.52, -1.2]) cart.box([0.045, 0.26, 0.045], [x, 0.96, z], wood);
  for (const x of [-0.64, 0.64]) { wh.lathe([[0.40, -0.03], [0.46, -0.03], [0.46, 0.03], [0.40, 0.03], [0.40, -0.03]], [x, 0, 0], { color: '#4b3d33', rot: [0, 0, Math.PI / 2], seg: 28 }).cyl(0.07, 0.07, 0.14, [x + 0.07, 0, 0], { color: '#6d5844', rot: [0, 0, Math.PI / 2] }); for (let k = 0; k < 4; k++) wh.box([0.035, 0.84, 0.045], [x, 0, 0], { color: '#7c6550', center: true, rot: [k * Math.PI / 4, 0, 0] }); }
  const pull = add(new THREE.Group(), actors.father.root), wheels = solid(wh.geometry(), pull); add(cart.mesh(), pull); wheels.position.set(0, 0.46, -1.95);
  on.push((s, { tc }) => { for (const l of loads) l.visible = s.year > 1958.95 && s.year < 1960; pull.visible = s.year > 1958.95 && s.year < 1960; wheels.rotation.x = tc * LEAVE / 0.46; });

  return (state, ctx) => { for (const f of on) f(state, ctx); };
}
const frac = (x) => x - Math.floor(x), hash = (i) => frac(Math.sin(i * 57.31 + 4.7) * 7919.3);

/* ───────── 배역 ─────────
   지어낸 가족이다. 주홍은 이 아이(그리고 자란 그 사람)에게만 쓴다 */
const RED = '#cb372b', plain = { inner: '#efe6d2', bag: null, accent: '#cdbb93' };
const cast = {
  kid: { base: 'child', skin: '#f0c6a6', iris: '#4a3022', hair: { style: 'mop', color: '#2a2224' }, outfit: { ...plain, top: 'knit', topColor: RED, bottomColor: '#6c5d4c', shorts: true, shoeColor: '#34302f', soleColor: '#2a2626' } },
  mother: { base: 'woman', skin: '#f0cbb0', hair: { style: 'lowbun', color: '#2b2428', tie: '#7fa08c' }, outfit: { ...plain, top: 'knit', topColor: '#ece2ca', bottomColor: '#57606c', shoe: 'loafer', shoeColor: '#e9e4d8', soleColor: '#d8d0be' } },
  father: { base: 'man', skin: '#dcae8b', hair: { style: 'short', color: '#262226' }, outfit: { ...plain, top: 'knit', topColor: '#b7a98a', bottomColor: '#5d564c', shoeColor: '#34302f', soleColor: '#262222' } },
  youth: { base: 'man', skin: '#ecc2a2', iris: '#4a3022', hair: { style: 'short', color: '#2a2224' }, outfit: { ...plain, inner: '#f4eee0', top: 'knit', topColor: RED, bottomColor: '#5b6470', shoeColor: '#4a372c' } },
  elder: { base: 'man', skin: '#e6bc9d', iris: '#4a3022', hair: { style: 'short', color: '#a3a8b4' }, outfit: { ...plain, inner: '#f7f3ea', top: 'knit', topColor: RED, bottomColor: '#5a5650', shoeColor: '#4a3a30' } },
  citizen: { base: 'woman', skin: '#f3cfb8', hair: { style: 'ponytail', color: '#3a2a26', tie: '#2f3a52' }, outfit: { ...plain, top: 'suit', inner: '#f3efe6', topColor: '#5f7f8c', bottomColor: '#4a5262', shoe: 'loafer', shoeColor: '#2c2a30' } },
  walker: { base: 'man', skin: '#e2b592', hair: { style: 'short', color: '#3a3130' }, outfit: { ...plain, top: 'suit', inner: '#eee7d8', topColor: '#6d6a5c', bottomColor: '#57554c', bag: '#4b3a2e', shoeColor: '#2c2624' } },
  visitor: { base: 'woman', skin: '#f6d3bf', hair: { style: 'ponytail', color: '#6b4230', tie: '#3f7a74' }, outfit: { ...plain, top: 'rainJacket', inner: '#ffffff', topColor: '#8ccfc0', bottomColor: '#4d5f86', shoeColor: '#f2efe8' } },
  child: { base: 'child', skin: '#fbdccb', hair: { style: 'mop', color: '#5a3a2c' }, outfit: { ...plain, inner: '#ffffff', top: 'knit', topColor: '#f1cf57', bottomColor: '#4a6a9c', shorts: true, shoeColor: '#ffffff', soleColor: '#5a8fc0' } },
  stroller: { base: 'man', skin: '#ecc3a5', hair: { style: 'short', color: '#4a3a34' }, outfit: { ...plain, top: 'hoodie', inner: '#ffffff', accent: '#ffffff', topColor: '#7d97c4', bottomColor: '#6a6d74', shoeColor: '#e9e6de' } },
};

/* ───────── 몸짓 ─────────
   인물 모듈의 동작과 같은 꼴: b는 몸통·머리·어깨, L·R은 팔(어깨 기준, 팔 길이 1) */
const breath = (p, t, a = 1, per = 3.4) => { const b = Math.sin(t / per * Math.PI * 2) * a; p.b.sp -= 0.012 * b; p.b.shL += 0.026 * b; p.b.shR += 0.026 * b; p.b.np += 0.008 * b; };
const body = (p, o) => { for (const k in o) p.b[k] += o[k]; }, arm = (p, k, o) => Object.assign(p[k], o);
const HANG_ARM = { x: 0.15, y: -0.93, z: 0.10, fist: 0.35 }, CHEST = { x: -0.10, y: -0.34, z: 0.40, ex: 0.7, ey: -1, ez: -0.25, fx: -1, fy: 0.42, fz: 0.05, nx: 0, ny: 0, nz: -1, w: 0.1, flat: 0.55 };
const step = (t) => t * 2 * Math.PI / 4.2;
const poses = {
  moved: { dur: 6.8, fn(p, t) { breath(p, t, 1.3); body(p, { sp: 0.15, np: 0.05, shR: 0.08, nr: 0.05, hx: 0.012 }); arm(p, 'R', CHEST); arm(p, 'L', HANG_ARM); } },                  // 믿기지 않아 가슴에 손
  clutch: { dur: 6.8, fn(p, t) { breath(p, t, 1.5, 1.7); body(p, { shL: 0.20, shR: 0.20, sp: 0.09, np: 0.02, nr: -0.05 }); for (const k of ['L', 'R']) arm(p, k, { x: -0.05, y: -0.40, z: 0.42, ex: 0.8, ey: -1, ez: -0.15, fx: -0.6, fy: 1, fz: 0.2, nx: -0.8, ny: -0.1, nz: -0.55, w: 0.15, fist: 0.8 }); p.L.y += 0.05; } },   // 두 손을 모아 쥐고 움츠림
  gasp: { dur: 6.8, fn(p, t) { breath(p, t, 1.6, 1.7); body(p, { sp: 0.13, np: 0.16, nr: 0.08, shL: 0.13, shR: 0.13, sfL: 0.10, sfR: 0.10 }); arm(p, 'R', { ha: 1, x: 0.05, y: -0.1, z: 0.4, hx: 0.02, hy: 0.16, hz: 0.50, jx: 0.30, jy: -0.70, jz: 0.12, ex: 0.35, ey: -1, ez: 0.1, fx: -0.45, fy: 1, fz: -0.15, nx: -0.25, ny: 0, nz: -1, w: 0, flat: 0.5 }); arm(p, 'L', { x: -0.22, y: -0.62, z: 0.36, ex: 0.7, ey: -1, ez: -0.3, fx: -1, fy: 0.1, fz: 0.15, nx: 0, ny: 0.1, nz: -1, w: 0.2, flat: 0.3 }); } },   // 손으로 입을 막음
  hold: { dur: 6.4, fn(p, t) { breath(p, t); body(p, { nr: 0.09, sp: 0.03, hx: 0.02, sr: -0.03 }); for (const k of ['L', 'R']) arm(p, k, { x: -0.16, y: -0.66, z: 0.34, ex: 0.6, ey: -1, ez: -0.4, fx: -1, fy: -0.05, fz: 0.35, nx: -0.1, ny: 0.2, nz: -1, w: 0.2, fist: 0.2 }); p.L.y += 0.03; p.L.z += 0.05; } },   // 앞에 두 손을 포갬
  bitter: { dur: 6.8, fn(p, t) { breath(p, t, 1.4, 3.4); body(p, { sp: 0.10, np: 0.0, shL: 0.05, shR: 0.05, sfL: 0.14, sfR: 0.14 }); for (const k of ['L', 'R']) arm(p, k, { x: 0.07, y: -0.93, z: 0.06, ex: 0.2, ey: -0.2, ez: -1, w: 1, fist: 1 }); } },   // 주먹을 쥐고 참음
  behind: { dur: 6.8, fn(p, t) { breath(p, t, 1.2); body(p, { sp: 0.16, np: -0.06, sfL: -0.10, sfR: -0.10 }); for (const k of ['L', 'R']) arm(p, k, { x: -0.30, y: -0.78, z: -0.34, ex: 0.45, ey: -0.2, ez: -1, fx: -1, fy: -0.25, fz: -0.1, nx: 0, ny: 0, nz: 1, w: 0.1, fist: 0.4 }); p.L.y += 0.05; } },   // 뒷짐
  letgo: { dur: 6.8, fn(p, t) { const b = Math.sin(step(t)); body(p, { sp: 0.13 - 0.03 * b, np: 0.02, shL: -0.03 + 0.05 * b, shR: -0.03 + 0.05 * b, nr: -0.07 }); arm(p, 'R', { ...CHEST, y: -0.38 }); arm(p, 'L', HANG_ARM); } },   // 가슴에 손을 얹고 숨을 내쉼
  shield: { dur: 6.8, fn(p, t) { breath(p, t, 1.6, 1.4); body(p, { sp: 0.20, sy: 0.10, sr: -0.08, np: 0.16, nr: -0.10, shL: 0.30, shR: 0.30, hy: -0.07, hz: -0.03 }); for (const k of ['L', 'R']) arm(p, k, { ha: 1, x: 0.2, y: 0.4, z: 0.2, hx: 0.45, hy: 0.93, hz: 0.12, ex: 1, ey: 0.05, ez: 0.75, fx: -1, fy: 0.45, fz: -0.25, nx: -0.45, ny: -1, nz: 0, w: 0, flat: 0.5 }); } },   // 놀라 웅크리며 두 손으로 머리를 감쌈
  rail: { dur: 6.8, fn(p, t) { breath(p, t, 1.2); body(p, { sp: 0.17, np: -0.02, shL: 0.05, shR: 0.05 }); for (const k of ['L', 'R']) arm(p, k, { x: 0.10, y: -0.21, z: 0.84, ex: 0.7, ey: -0.8, ez: -0.4, fx: -0.25, fy: -0.25, fz: 1, nx: 0, ny: -1, nz: 0.1, w: 0, fist: 0.55 }); } },   // 난간에 두 손을 얹음
  home: { dur: 6.8, fn(p, t) { const b = Math.sin(step(t)); body(p, { sp: 0.10 - 0.03 * b, np: 0.0, nr: 0.07, shL: 0.03 + 0.03 * b, shR: 0.03 * b, hx: 0.015 }); arm(p, 'L', { x: 0.56, y: -0.31, z: 0.24, ex: 0.7, ey: -0.6, ez: -0.8, fx: 0.55, fy: -0.25, fz: 1, nx: 0, ny: -1, nz: 0, w: 0, fist: 0.6 }); arm(p, 'R', { ...CHEST, y: -0.36 }); } },   // 한 손은 난간에, 한 손은 가슴에
  point: { dur: 2.4, fn(p, t) { breath(p, t, 1, 2.4); body(p, { sp: 0.12, np: -0.10, shR: 0.10 }); arm(p, 'R', { x: 0.62, y: -0.42, z: 0.60, ex: 0.4, ey: -1, ez: -0.2, fx: 0.5, fy: -0.5, fz: 0.8, nx: -0.4, ny: -1, nz: 0, w: 0.1, point: 1 }); arm(p, 'L', { x: 0.16, y: -0.55, z: 0.22, ex: 0.9, ey: -0.6, ez: -0.6, fx: -0.6, fy: -0.6, fz: 0.4, nx: -0.2, ny: 0, nz: -1, w: 0.2, flat: 0.2 }); } },   // 몸을 숙여 물을 가리킴
};
const gait = (more) => ({ gait: ACTIONS.walk.gait, fn(p, t, u) { ACTIONS.walk.fn(p, t, u); more(p, u); } });
Object.assign(poses, {
  pull: gait((p) => { body(p, { sp: 0.24, np: -0.02 }); for (const k of ['L', 'R']) arm(p, k, { x: 0.20, y: -0.90, z: -0.06, ex: 0.4, ey: -0.2, ez: -1, w: 0.9, fist: 1 }); }),                       // 손수레를 끎
  carry: gait((p) => { p.b.sy *= 0.4; arm(p, 'R', { ha: 1, x: 0.4, y: 0.6, z: 0.1, hx: 1.05, hy: 1.75, hz: 0.05, ex: 1, ey: -0.3, ez: 0.1, fx: -0.3, fy: 1, fz: 0, nx: -1, ny: -0.1, nz: 0, w: 0, flat: 0.8 }); }),   // 머리에 인 짐을 한 손으로 붙듦
  trudge: gait((p) => { body(p, { sp: 0.10, np: 0.03, sy: -0.30, ny: -0.26, shL: 0.09, shR: 0.09, sfL: 0.10, sfR: 0.10 }); for (const k of ['L', 'R']) { p[k].fist = 0.8; p[k].z *= 0.5; } }),   // 움츠리고 뒤를 돌아보며 터벅터벅
});

/* ───────── 빛 ───────── */
let prev = {}; const L = (year, o) => (prev = { ...prev, ...o, year });           // 적지 않은 값은 앞 시기의 것을 잇는다
const looks = [
  L(1955, { sun: [-0.62, 0.52, 0.42], sunColor: '#ffd9a0', sunPower: 3.3, ambSky: '#c3cfe0', ambGround: '#a88f70', amb: 1.15, top: '#7fa9c4', horizon: '#f6dcae', glow: '#ffbe6a', cloud: '#fff1d6', ridge: '#7d93a6', cover: 0.42, fog: '#efd3a3', fogSun: 0.10, density: 0.0125, fogStart: 14, exposure: 1.12, sat: 1.0, tint: '#fffaf0', lift: '#3a2a22', bloom: 0.35, rays: 0 }),
  L(1955.05, {}), L(1955.1, { sun: [0.62, 0.55, 0.52], sunColor: '#ffe0b0', sunPower: 3.7 }),
  L(1958, { sun: [-0.5, 0.62, 0.5], sunColor: '#ffe6c4', sunPower: 3.4, ambSky: '#c9d2da', ambGround: '#a39a86', amb: 1.3, top: '#8fa9b5', horizon: '#e6dcc4', glow: '#e8c894', cloud: '#eee8da', ridge: '#8796a0', cover: 0.75, fog: '#dccfb2', fogSun: 0.08, density: 0.0085, fogStart: 18, exposure: 1.16, sat: 0.98, tint: '#fdfaf2', lift: '#2e2a28', bloom: 0.3, rays: 0 }),
  L(1958.7, { sun: [-0.5, 0.55, 0.5], sunColor: '#ffdcb4', sunPower: 3.5, ambSky: '#bcc4d4', ambGround: '#9c8f80', amb: 1.2, top: '#7f93ab', horizon: '#e8cfae', glow: '#ecb27a', cloud: '#eadccb', ridge: '#7b88a0', cover: 0.7, fog: '#d8c0a0', fogSun: 0.12, density: 0.0100, fogStart: 14, exposure: 1.16, sat: 1.0, tint: '#fff8f0', lift: '#2c2830', bloom: 0.3, rays: 0 }),
  L(1959.1, { sun: [0.55, 0.24, 0.62], sunColor: '#ffb27a', sunPower: 3.0, ambSky: '#9aa3cc', ambGround: '#8a7488', amb: 1.15, top: '#5b6c9c', horizon: '#f3b487', glow: '#ff9a56', cloud: '#f7c3a2', ridge: '#66689a', cover: 0.6, fog: '#d9a08c', fogSun: 0.2, density: 0.0140, fogStart: 12, exposure: 1.12, sat: 0.98, tint: '#fff4ee', lift: '#2a2444', bloom: 0.45, rays: 0.2 }),
  L(1971, { sun: [0.55, 0.78, 0.42], sunColor: '#fff4d8', sunPower: 3.5, ambSky: '#bcd6ea', ambGround: '#a59d8c', amb: 1.2, top: '#3f93bf', horizon: '#cfe6dc', glow: '#ffe6b0', cloud: '#ffffff', ridge: '#5f8f9c', cover: 0.4, fog: '#c3dcd4', fogSun: 0.10, density: 0.0085, fogStart: 20, exposure: 1.14, sat: 1.10, tint: '#fffcf0', lift: '#1c3038', bloom: 0.3, rays: 0 }),
  L(1980, { sun: [0.5, 0.75, 0.4], sunColor: '#fff0d0', sunPower: 3.2, ambSky: '#bccbd6', ambGround: '#a09a8c', amb: 1.15, top: '#6f9db5', horizon: '#d6dccc', glow: '#f3dcae', cloud: '#f4f0e6', ridge: '#74919c', cover: 0.55, fog: '#c9d0c2', fogSun: 0.10, density: 0.011, fogStart: 16, exposure: 1.12, sat: 1.0, tint: '#fdfcf4', lift: '#24302f', bloom: 0.3, rays: 0 }),
  L(1993, { sun: [0.62, 0.55, 0.36], sunColor: '#e6ddb8', sunPower: 3.0, ambSky: '#a9b6b8', ambGround: '#939386', amb: 1.75, top: '#8a9a99', horizon: '#c6c8b4', glow: '#d8ca98', cloud: '#c9cabc', ridge: '#7f8e8e', cover: 0.95, fog: '#aeb5a6', fogSun: 0.06, density: 0.0200, fogStart: 9, exposure: 1.42, sat: 0.74, tint: '#f6fbef', lift: '#26302c', bloom: 0.25, rays: 0 }),
  L(2003.5, { sun: [0.42, 0.62, -0.66], sunColor: '#fff0cc', sunPower: 3.3, ambSky: '#b4c6d6', ambGround: '#9c9588', amb: 1.3, top: '#6f9fc0', horizon: '#efe2c2', glow: '#ffdf9c', cloud: '#fff6e2', ridge: '#7893a4', cover: 0.5, fog: '#d8d2be', fogSun: 0.22, density: 0.0150, fogStart: 10, exposure: 1.12, sat: 0.98, tint: '#fffdf4', lift: '#28303c', bloom: 0.5, rays: 0.9 }),
  L(2004.1, { sun: [0.50, 0.95, 0.42], sunColor: '#fff0cc', sunPower: 3.9, ambSky: '#b8d0e4', ambGround: '#9aa09c', amb: 1.3, top: '#5fa0cc', horizon: '#e6ecdc', glow: '#ffe8b4', cloud: '#ffffff', ridge: '#7097ac', cover: 0.42, fog: '#cde2ec', fogSun: 0.18, density: 0.0065, fogStart: 26, exposure: 1.12, sat: 1.06, tint: '#fdfefa', lift: '#1e3040', bloom: 0.5, rays: 0 }),
  L(2005.75, { sun: [-0.52, 0.66, 0.46], sunColor: '#fff2d2', sunPower: 3.5, ambSky: '#b9d6f2', ambGround: '#9ba68c', amb: 1.25, top: '#3c8fd0', horizon: '#d3ebf0', glow: '#ffeec0', cloud: '#ffffff', ridge: '#5e92aa', cover: 0.36, fog: '#c6e0ea', fogSun: 0.12, density: 0.0070, fogStart: 24, exposure: 1.14, sat: 1.12, tint: '#fefefa', lift: '#16304a', bloom: 0.4, rays: 0 }),
  L(2005.8, { sun: [0.60, 1.05, 0.62], sunColor: '#ffe9c8', sunPower: 3.5, ambSky: '#bccdea', ambGround: '#a8987c', amb: 1.2, top: '#5a9acb', horizon: '#fbe3b8', glow: '#ffc672', cloud: '#fff0d4', ridge: '#7095ad', cover: 0.42, fog: '#ecd9b6', fogSun: 0.18, density: 0.0075, fogStart: 22, exposure: 1.14, sat: 1.08, tint: '#fffaf0', lift: '#2c2c3c', bloom: 0.45, rays: 0 }),
];

/* ───────── 컷 ───────── */
const at = (dx, dz, y = 0) => [SPOT[0] + dx, y, SPOT[2] + dz];
const HOME = { look: at(-0.15, -0.2, 0.86), fov: 32 };
const OLD_HOME = { from: at(-1.5, 4.6, 1.75), to: at(-1.4, 4.35, 1.75), look: [-5.6, 3.6, -13], fov: 58 };   // 떠나온 집터에서 고가도로를 보는 눈. 놓일 때(1971)와 걷힐 때(2003)가 같다
// 컷마다 앞에 적은 한 문장이 그 사람의 마음이다. 표정·시선·몸짓은 거기서 나온다
const cuts = [
  { line: 0, still: 0.55, story: [2004, 2004.08], cam: { from: [0.9, 9.4, 12.6], to: [0.5, 8.6, 11.2], look: [0, -0.4, -5.5], fov: 62 } },
  // "저 아래 물이 그대로 있었구나"
  { line: 0, word: 4, at: -0.1, still: 0.6, story: [2004.08, 2004.144], cam: { from: at(-1.15, 2.95, 1.95), to: at(-1.0, 2.6, 1.9), look: at(0.62, -1.0, 1.12), fov: 42 }, blur: 1.5, focus: 'elder', shadow: 26, acts: { elder: { at: SPOT, face: 12, do: 'moved', look: [-3.4, -0.3, 1.8], mood: [[0, { surprised: 0.9, mouth: 0.12 }], [1.1, { surprised: 0.35, sad: 0.65 }]] } } },
  { line: 1, at: -0.15, story: [1955, 1955.05], cam: { from: [0.7, 2.2, 19], to: [0.2, 0.5, 11], look: [-0.2, 0.7, -14], lookTo: [-0.3, 0.2, -14], fov: 62 } },
  // 아이 "여기가 우리 집이에요" / 어머니 "저 녀석 신났네"
  { line: 1, word: 3, at: -0.1, story: [1955.1, 1955.12], cam: { ...HOME, from: at(2.4, 2.6, 0.95), to: at(2.15, 2.35, 0.95) }, blur: 5, focus: 'kid', shadow: 20, acts: { kid: { at: SPOT, face: 42, do: 'wave', look: at(2.6, 2.9, 1.1), mood: { happy: 1, mouth: 0.35 } }, mother: { at: at(-1.0, -1.35), face: 52, do: 'hold', look: at(0.3, 0.2, 0.95), mood: { happy: 0.9 } } } },
  { line: 2, at: -0.15, still: 0.72, story: [1958.10, 1958.27], cam: { from: [1.0, 6.6, -19.4], to: [0.7, 6.4, -20.2], look: [0, 1.4, -44], fov: 60 } },
  // "저게 우리 집까지 오는 거야?"
  { line: 2, word: 3, at: -0.1, still: 0.86, story: [1958.28, 1958.32], cam: { from: [-6.95, 1.0, 0.25], to: [-6.9, 1.0, -0.1], look: [-5.75, 1.05, -6], fov: 48 }, blur: 2, focus: 'kid', shadow: 30, acts: { kid: { at: [-6.75, 0, -2.6], face: 34, do: 'clutch', look: [[0, [-4.6, 1.5, 1.2]], [0.75, [-6.7, 1.0, 1.5]]], mood: [[0, { surprised: 1, mouth: 0.2 }], [0.9, { worried: 1 }]] } } },
  // 아이 "우리 집이…" / 어머니는 차마 보지 못한다
  { line: 3, at: -0.15, still: 0.62, story: [1958.335, 1958.40], cam: { from: [-6.25, 1.35, 2.3], to: [-6.3, 1.35, 2.0], look: [-7.1, 1.75, -6], fov: 56, shake: 0.02 }, shadow: 30, acts: { kid: { at: [-6.45, 0, -1.7], face: 190, do: 'bitter', look: [-7.4, 1.6, -9], mood: { sad: 1 } }, mother: { at: [-7.15, 0, -1.0], face: 40, do: 'gasp', look: [-6.2, 0.75, 2.2], mood: { sad: 1, tears: 0.5 } } } },
  // 아이 "자꾸 뒤를 돌아보게 된다" / 부모는 앞만 보고 짐을 끈다
  { line: 3, word: 2, at: -0.1, still: 0.5, story: [1959.1, 1959.11], cam: { from: [0.35, 1.0, 2.2], to: [0.55, 1.15, 3.1], look: [0.42, 1.0, -1.2], fov: 54, ease: false }, follow: 'kid', blur: 1.5, focus: 'kid', shadow: 30, acts: { kid: { at: [-0.9, 0, -3.2], face: 150, speed: LEAVE, do: 'trudge', look: [2.5, 0.75, 2.5], mood: { sad: 1, tears: 0.35 } }, mother: { at: [0.72, 0, -5.7], face: 172, speed: LEAVE, step: 0.5, do: 'carry', mood: { sad: 0.8 } }, father: { at: [-0.25, 0, -8.3], face: 172, speed: LEAVE, step: 0.2, do: 'pull', mood: { sad: 0.6 } } } },
  // "돌아가고 싶어"
  { line: 3, word: 5, at: -0.1, story: [1959.12, 1959.13], cam: { from: [-0.4, 0.98, -0.2], to: [-0.62, 0.98, -0.45], look: [-1.5, 0.88, -2.5], fov: 30 }, blur: 6, focus: 'kid', shadow: 22, acts: { kid: { at: [-1.45, 0, -2.4], face: 20, look: [[0, [-9, 1.6, -6]], [1.0, [0.6, 0.7, 1]]], mood: [[0, { sad: 0.8, tears: 0.3 }], [1.4, { sad: 1, tears: 0.85 }]] } } },
  // 청년: 집이 있던 자리에 길이 놓이는 것을 본다
  { line: 4, at: -0.15, still: 0.5, story: [1970.98, 1971.4], cam: OLD_HOME, tone: { sun: [0.60, 0.80, 0.30] }, shadow: 48, acts: { youth: { at: SPOT, face: 168, do: 'bitter', look: [-3.5, 7.5, -18], mood: { sad: 0.6, angry: 0.3 } } } },
  // "저기가 우리 마당이었는데"
  { line: 4, word: 3, at: 0.2, still: 0.72, story: [1971.4, 1971.42], cam: { from: at(1.35, -1.75, 1.36), to: at(1.22, -1.6, 1.38), look: at(-0.05, 0.05, 1.50), fov: 36 }, blur: 5, focus: 'youth', shadow: 24, tone: { sun: [0.72, 0.62, -0.30] }, acts: { youth: { at: SPOT, face: 150, do: 'bitter', look: [[0, [-2.5, 7.5, -16]], [1.1, at(1.6, -3.2, 0.55)]], mood: [[0, { angry: 0.45, sad: 0.55 }], [1.7, { sad: 1, tears: 0.12 }]] } } },
  { line: 4, word: 5, at: -0.15, story: [1971.7, 1971.72], cam: { from: [6.6, 14.5, 25], to: [4.4, 12.2, 17], look: [-0.4, 6.4, -30], lookTo: [-0.6, 7.2, -36], fov: 50 }, shadow: 60 },
  { line: 5, at: -0.15, story: [1992.5, 1994], cam: { from: [7.0, 1.3, 13], to: [6.8, 1.5, 11.2], look: [-0.6, 5.4, -3], fov: 62 }, acts: { walker: { at: [7.3, 0, 0], face: 0, speed: 0.95, mood: { worried: 0.6 } } } },
  // "머리 위가 무너진다"
  { line: 5, word: 3, at: -0.1, still: 0.5, story: [1994, 1994.2], cam: { from: [8.55, 1.0, 5.1], to: [8.4, 1.0, 4.85], look: [6.75, 1.95, 1.4], fov: 46 }, blur: 1.5, focus: 'citizen', shadow: 26, acts: { citizen: { at: [7.2, 0, 2.0], face: 12, look: [[0, [6.6, 6.0, 5.2]], [0.7, [7.3, 1.25, 4.4]]], do: [[0, 'idle'], [0.25, 'shield']], mood: [[0, { surprised: 0.8 }], [0.8, { worried: 1, mouth: 0.25 }]] } } },
  // 같은 자리, 희끗해진 그 사람: 그 길이 내려앉는 것을 본다
  { line: 6, at: -0.15, still: 0.8, story: [2003.52, 2003.6], cam: OLD_HOME, tone: { sun: [0.60, 0.80, 0.30], rays: 0 }, shadow: 48, acts: { elder: { at: SPOT, face: 168, do: 'behind', look: [-3.5, 5.0, -18], mood: { sad: 0.4, relaxed: 0.5 } } } },
  // "이제야 걷히는구나"
  { line: 6, word: 1, at: 0.6, still: 0.7, story: [2003.6, 2003.62], cam: { from: at(0.75, -1.95, 1.60), to: at(0.68, -1.75, 1.60), look: at(0.02, 0.05, 1.56), fov: 34 }, blur: 5, focus: 'elder', shadow: 24, tone: { sun: [-0.05, 0.80, -0.60], rays: 0, amb: 2.0 }, acts: { elder: { at: SPOT, face: 160, do: 'letgo', look: [[0, [-3.5, 4.5, -18]], [0.6, [-4.5, 0.8, -14]]], mood: [[0, { sad: 0.7, surprised: 0.2 }], [1.0, { relaxed: 0.55, happy: 0.3, sad: 0.35 }]] } } },
  { line: 7, at: -0.15, story: [2005.75, 2005.75], cam: { from: [2.4, 3.6, 13], to: [1.2, -0.7, 4], look: [-0.4, -1.4, -14], lookTo: [-0.6, -1.2, -14], fov: 58 }, acts: { visitor: { at: [-0.82, WALK, -12.0], face: 10, look: [0, -1.4, -6], mood: { happy: 0.8 } }, child: { at: [0.0, WALK, -11.95], face: -15, do: 'happy', look: [-0.6, -1.0, -8], mood: { happy: 1 } }, stroller: { at: [-5.0, WALK, -24], face: 0, speed: 1.05, mood: { relaxed: 1 } } } },
  // 아이 "물고기다!" / 어른 "어디?"
  { line: 7, word: 3, at: -0.1, story: [2005.75, 2005.75], cam: { from: [0.9, -0.35, -7.5], to: [0.75, -0.45, -7.9], look: [-0.38, -1.62, -12], fov: 37 }, blur: 2.5, focus: 'child', shadow: 26, acts: { visitor: { at: [-0.86, WALK, -11.95], face: 28, do: 'hold', look: [0.1, -1.5, -11.2], mood: { happy: 0.9 } }, child: { at: [0.0, WALK, -11.93], face: 12, do: 'point', look: [[0, [0.7, -2.6, -9.9]], [1.1, [0.9, -1.0, -8]]], mood: { happy: 0.75, surprised: 0.35, mouth: 0.6 } }, stroller: { at: [-5.0, WALK, -30], face: 0, speed: 1.0, mood: { relaxed: 1 } } } },
  // 아이였을 때 덮개를 보던 바로 그 눈높이와 자리(컷 6)
  { line: 8, at: -0.15, still: 0.6, story: [2005.8, 2005.8], cam: { from: [-7.9, 2.0, 0.3], to: [-7.8, 2.0, 0.0], look: [-4.9, 0.95, -7], fov: 50 }, shadow: 34, acts: { elder: { at: [-6.88, 0, -3.1], face: 78, do: 'rail', look: [-1.6, -1.6, -0.6], mood: { sad: 0.4, relaxed: 0.6 } }, visitor: { at: [-0.86, WALK, -11.95], face: 40, do: 'hold', look: [0.4, -2.5, -10.2], mood: { happy: 0.9 } }, child: { at: [0.0, WALK, -11.93], face: 12, do: 'point', look: [0.7, -2.6, -9.9], mood: { happy: 1 } } } },
  // "돌아왔구나. 너도, 나도"
  { line: 8, word: 3, at: -0.1, still: 0.72, story: [2005.8, 2005.8], cam: { from: at(-1.6, 2.7, 2.2), to: at(-1.2, 2.2, 2.0), look: at(0.62, -1.0, 1.24), lookTo: at(0.50, -0.5, 1.40), fov: 42, fovTo: 35 }, tone: { sun: [-0.12, 0.72, 0.80] }, blur: 1.2, focus: 'elder', shadow: 26, acts: { elder: { at: [-6.88, 0, -4], face: 22, do: 'home', look: [[0, at(0.95, 3.3, 0.85)], [2.0, at(-0.3, 3.4, 1.3)]], mood: [[0, { sad: 0.75, relaxed: 0.3 }], [2.2, { happy: 0.85, sad: 0.2, tears: 0.16 }]] } } },
];

const titles = [
  { line: 1, word: 0, hold: 2.6, text: '1950년대' }, { line: 2, word: 0, hold: 2.4, text: '1958년' }, { line: 4, word: 0, hold: 2.4, text: '1971년' },
  { line: 4, word: 6, hold: 1.8, text: '5.6km', size: 230 }, { line: 6, word: 0, hold: 1.5, text: '2003년' }, { line: 7, word: 0, hold: 1.3, text: '2005년 10월 1일' },
];

const work = { lines, cast, poses, build, place, looks, cuts, titles, note: { text: '이해를 돕기 위한 재현 영상입니다', last: 4.2 } };
window.encodeRange = (from, to) => encode(window.doc, from, to, window.sendChunk);
createDoc(work).then((d) => { d.canvas.id = 'film'; document.body.append(d.canvas); d.renderAt(0); window.ready = true; }).catch((e) => { window.failed = String(e.stack || e); });
