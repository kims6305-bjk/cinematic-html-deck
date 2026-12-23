// test.mjs — node test.mjs. 검사마다 멀쩡한 작품은 통과하고, 일부러 망가뜨린 작품은 걸리는지 함께 본다.
import { mkdir, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { bundle, launch, open } from './build.mjs';
import { exportVideo, probe, check } from './export.mjs';

let pass = 0, fail = 0; const ok = (name, good, info = '') => { good ? pass++ : fail++; console.log(`${good ? '통과' : '실패'}  ${name}${info ? '  — ' + info : ''}`); };
const lines = JSON.parse(await readFile('lines.json', 'utf8')), facts = await readFile('facts.md', 'utf8');
const spy = () => { window.drawn = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (s, ...a) { window.drawn.push(String(s)); return f.call(this, s, ...a); }; };
await mkdir('tmp', { recursive: true }); await bundle(); const browser = await launch(); const fresh = async () => { const o = await open(browser, spy); if (o.errors.length) throw new Error(o.errors.join('\n')); return o; };

try {
  /* 1. 같은 t는 같은 화면 */
  const A = await fresh(), B = await fresh(), C = await fresh(), T = [0, 1.4, 3.6, 7.1, 9.4, 14.8, 17.2, 19.6, 21.9, 25.3, 28.4, 31.5, 33.9, 36.8, 39.2, 41.9, 45.2, 49.9];
  const grab = (p, t) => p.page.evaluate((q) => { const c = window.renderAt(q), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = ''; for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode(...d.subarray(i, i + 32768)); return btoa(s); }, t);
  const worst = async (p, q, list) => { const a = new Map(), n = [...list].reverse(); for (const t of list) a.set(t, Buffer.from(await grab(p, t), 'base64')); let m = 0, at = 0; for (const t of n) { const x = a.get(t), y = Buffer.from(await grab(q, t), 'base64'); for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); if (d > m) { m = d; at = t; } } } return { m, at }; };
  let r = await worst(A, B, T); ok(`1 새 페이지 두 개, 거꾸로 된 순서, ${T.length}개 시각`, r.m <= 2, `채널 최대 차이 ${r.m}`);
  await C.page.evaluate(() => { let n = 0; const s = window.doc.stage, f = s.draw.bind(s); s.draw = (...a) => { s.cam.position.x += 0.004 * n++; return f(...a); }; }); r = await worst(A, C, [1.4, 9.4, 28.4]); ok('1x 앞선 호출을 기억하는 화면은 걸린다', r.m > 2, `최대 차이 ${r.m}`); await C.page.close();

  /* 2. 자막 */
  const subs = (p, want) => p.page.evaluate((w) => { const bad = []; w.forEach((l) => l.words.forEach((q) => { window.drawn.length = 0; const t = Math.min((q.start + q.end) / 2, l.end); window.renderAt(t); const extra = window.doc.words(t).filter((o) => o.kind !== 'sub' && o.a > 0.003).map((o) => o.text), got = window.drawn.slice(0, window.drawn.length - extra.length).join(' '); if (got !== l.text) bad.push(`${t}: ${got}`); if (window.doc.words(t).filter((o) => o.on).map((o) => o.text).join() !== q.w) bad.push(`${t}: 강조가 ${q.w}가 아니다`); })); return bad; }, want);
  let bad = await subs(A, lines.lines); ok(`2 그려진 자막 = lines.json, 말하는 단어 강조 (${lines.lines.length}줄)`, !bad.length, bad[0]);
  const D = await fresh(), odd = [{ ...lines.lines[0], text: '전체의 1/2, 길이 5.6킬로미터 (약 3.5%) A-1.', words: ['전체의', '1/2,', '길이', '5.6킬로미터', '(약', '3.5%)', 'A-1.'].map((w, i) => ({ w, start: 0.4 + i * 0.4, end: 0.8 + i * 0.4 })) }];
  await D.page.evaluate((l) => { window.doc.data.lines[0] = l; }, odd[0]); bad = await subs(D, odd); ok('2 1/2·5.6·% 표기가 그대로다', !bad.length, bad[0]);
  await D.page.evaluate(() => { const l = window.doc.data.lines; l[4] = { ...l[4], text: l[4].text.replace('5.6', '5,6') }; }); bad = await subs(D, lines.lines.slice(4, 5)); ok('2x 5.6이 5,6으로 바뀌면 걸린다', bad.length > 0, bad[0]);

  const stale = (p) => p.page.evaluate(() => { const d = window.doc, o = []; d.cuts.forEach((c, i) => { if (!i || c.line === d.cuts[i - 1].line) return; for (let t = c.t0; t < c.t0 + 0.6; t += 1 / 60) for (const q of d.words(t)) if (q.kind === 'sub' && q.line < c.line && q.a > 0.003) o.push(`컷 ${i + 1} t=${t.toFixed(2)} 앞 줄 ${q.text}`); }); return o; });
  bad = await stale(A); ok('2 다음 줄의 컷에 앞 줄 자막이 남지 않는다', !bad.length, bad[0]); await D.page.evaluate(() => { const w = window.doc.words; window.doc.words = (t) => w(t - 0.1); }); bad = await stale(D); ok('2x 자막이 0.1초 늦게 사라지면 걸린다', bad.length > 0, bad[0]);

  // 글자만 다시 그리게 해, 실제로 찍힌 글자·바탕의 투명도와 자리를 1/30초 떨어진 두 순간끼리 견준다. 안 보이는 것(투명도 0.003 이하)의 자리는 보지 않는다
  const jumps = (p) => p.page.evaluate(() => {
    const d = window.doc, P = CanvasRenderingContext2D.prototype, text = P.fillText, rect = P.fillRect, o = [], top = { a: 0, move: 0 }; let now = null, frames = 0;
    P.fillText = function (s, x, y) { const n = [...now.keys()].filter((k) => k.startsWith('글자 ' + s + '#')).length; now.set(`글자 ${s}#${n}`, { a: this.globalAlpha, x, y }); }; P.fillRect = function (x, y) { now.set('바탕', { a: this.globalAlpha, x, y }); };
    const at = (t) => { now = new Map(); d.letter(t); return now; };
    for (let j = 0; j / 60 + 1 / 30 <= d.data.duration; j++) { const t = j / 60, A = at(t), B = at(t + 1 / 30); frames++; for (const k of new Set([...A.keys(), ...B.keys()])) { const u = A.get(k), v = B.get(k), da = Math.abs((u?.a ?? 0) - (v?.a ?? 0)), mv = u && v && Math.min(u.a, v.a) > 0.003 ? Math.hypot(u.x - v.x, u.y - v.y) : 0; top.a = Math.max(top.a, da); top.move = Math.max(top.move, mv); if (da > 0.4 || mv > 6) o.push(`${t.toFixed(2)} ${k} 투명도 ${da.toFixed(2)} 이동 ${mv.toFixed(0)}px`); } }
    P.fillText = text; P.fillRect = rect; return { o, top, frames };
  });
  let jp = await jumps(A); ok(`2 글자·바탕·안내 문구가 1/30초 사이에 뛰지 않는다 (${jp.frames}쌍)`, !jp.o.length && jp.top.a > 0.05, jp.o[0] || `가장 큰 변화 투명도 ${jp.top.a.toFixed(2)}, 이동 ${jp.top.move.toFixed(1)}px`);
  const J = await fresh(); await J.page.evaluate(() => { const f = window.doc.shadeOf; window.doc.shadeOf = (T) => { const s = f(T); return s && { ...s, a: 1 }; }; }); jp = await jumps(J); ok('2x 바탕을 한 프레임에 켜면 걸린다', jp.o.length > 0 && jp.o.every((s) => s.includes('바탕')), jp.o[0]);
  await J.page.close();

  /* 3. 숫자 */
  const nums = (s) => s.match(/\d+(?:[.,/]\d+)*/g) || [], allow = new Set(nums(facts + '\n' + JSON.stringify(lines.lines.map((l) => l.text)))), E = await fresh();
  const all = async (p) => { const s = await p.page.evaluate((d) => { for (let t = 0; t <= d; t += 0.2) window.renderAt(t); return [...new Set(window.drawn)]; }, lines.duration); return { s, bad: s.flatMap(nums).filter((n) => !allow.has(n)) }; };
  let n = await all(E); ok('3 화면(간판 포함)에 나온 숫자가 모두 근거에 있다', !n.bad.length && n.s.some((q) => nums(q).length), n.bad.join() || `글자 ${n.s.length}종, 숫자 ${[...new Set(n.s.flatMap(nums))].join(' ')}`);
  await E.page.evaluate(() => { const l = window.doc.data.lines; l[6] = { ...l[6], text: l[6].text.replace('2003', '2002') }; window.drawn.length = 0; }); n = await all(E); ok('3x 근거 없는 연도 2002는 걸린다', n.bad.includes('2002'), n.bad.join());

  /* 4. 컷과 카메라 */
  const gaps = (c) => { const o = []; if (c[0].t0 !== 0) o.push('처음이 0이 아니다'); if (Math.abs(c.at(-1).t1 - lines.duration) > 1e-6) o.push('끝이 모자란다'); c.forEach((q, i) => { if (!(q.t1 - q.t0 > 0.5)) o.push(`컷 ${i + 1} 길이 ${q.t1 - q.t0}`); if (i && Math.abs(q.t0 - c[i - 1].t1) > 1e-6) o.push(`컷 ${i} 뒤가 비었다`); }); return o; };
  const cuts = await A.page.evaluate(() => window.doc.cuts.map((c) => ({ t0: c.t0, t1: c.t1 }))); ok(`4 컷 ${cuts.length}개가 0~${lines.duration}초를 빈틈없이 덮는다`, !gaps(cuts).length, gaps(cuts)[0]);
  ok('4x 컷 사이를 0.1초 벌리면 걸린다', gaps(cuts.map((c, i) => (i === 5 ? { ...c, t0: c.t0 + 0.1 } : c))).length > 0);
  const eye = (p, step) => p.page.evaluate((s) => { const o = []; let m = 9, k = 0; window.doc.cuts.forEach((c, i) => { for (let t = c.t0; t < c.t1; t += s) { window.doc.setup(t); const r = window.doc.probe(window.doc.camera()); k++; m = Math.min(m, r.near); if (r.inside || r.near < 0.12) o.push(`컷 ${i + 1} t=${t.toFixed(2)} 안=${r.inside} 거리=${r.near.toFixed(2)}`); } }); return { o, m, k }; }, step);
  let e = await eye(A, 0.2); ok(`4 카메라가 물체 안에 없다 (${e.k}곳)`, !e.o.length, e.o.slice(0, 3).join(' / ') || `가장 가까운 면 ${e.m.toFixed(2)}m`);
  await D.page.evaluate(() => { const c = window.doc.cuts[9].cam; window.doc.cuts[9].cam = { ...c, from: [0, 3, -27], to: [0, 3, -27] }; }); e = await eye(D, 0.5); ok('4x 카메라를 교각 속에 넣으면 걸린다', e.o.some((q) => q.includes('안=true')) && e.o.every((q) => q.startsWith('컷 10')), e.o.find((q) => q.includes('안=true')));

  /* 5. 발 */
  const feet = (p, only) => p.page.evaluate((pick) => {
    const o = [], d = window.doc; let gap = 0, slip = 0, steps = 0; d.cuts.forEach((c, i) => { if (pick && pick !== i + 1) return; for (const k in c.acts || {}) { const a = c.acts[k], hold = {}; for (let t = c.t0 + 1e-4; t < c.t1; t += a.speed ? 1 / 30 : 0.5) { d.setup(t); const on = d.actors[k].contacts(), seen = {}; for (const f of on) { const q = f.point, y = d.floor([q.x, q.y, q.z]), g = q.y - y; if (Math.abs(g) > Math.abs(gap)) gap = g; if (Math.abs(g) > 0.02) o.push(`컷 ${i + 1} ${k} t=${t.toFixed(2)} 바닥과 ${(g * 100).toFixed(1)}cm`); if (a.speed) { seen[f.foot] = 1; if (!hold[f.foot]) { hold[f.foot] = [q.x, q.z]; steps++; } const s = Math.hypot(q.x - hold[f.foot][0], q.z - hold[f.foot][1]); slip = Math.max(slip, s); if (s > 0.02) o.push(`컷 ${i + 1} ${k} t=${t.toFixed(2)} 미끄러짐 ${(s * 100).toFixed(1)}cm`); } } for (const f of ['L', 'R']) if (!seen[f]) hold[f] = null; } } }); return { o, gap, slip, steps };
  }, only);
  let f = await feet(A); ok(`5 딛는 발이 바닥 ±2cm, 미끄러짐 없음 (디딤 ${f.steps}번)`, !f.o.length && f.steps > 10, f.o.slice(0, 3).join(' / ') || `최대 틈 ${(f.gap * 100).toFixed(2)}cm, 최대 미끄러짐 ${(f.slip * 100).toFixed(2)}cm`);
  const G = await fresh(); await G.page.evaluate(() => { const a = window.doc.actors.father, u = a.update; a.update = (s) => u({ ...s, travel: s.travel * 0.7 }); }); f = await feet(G, 8); ok('5x 걸음과 이동이 어긋나면 걸린다', f.o.some((q) => q.includes('father') && q.includes('미끄러짐')), f.o[0]);
  await G.page.evaluate(() => { const a = window.doc.cuts[3].acts.kid; a.at = [a.at[0], 0.06, a.at[2]]; }); f = await feet(G, 4); ok('5x 6cm 뜬 발은 걸린다', f.o.some((q) => q.includes('컷 4 kid') && q.includes('바닥')), f.o.find((q) => q.includes('바닥')));

  /* 덧붙인 검사: 글자 자리, 얼굴, 몸, 똑같은 사람 */
  const place = (p, only) => p.page.evaluate((pick) => { const o = [], d = window.doc; let faces = 0, big = {}; for (let j = 0, t = 0; t <= d.data.duration; t = ++j * 0.1) { const i = d.cuts.findIndex((c) => t >= c.t0 && t < c.t1) + 1; if (pick && !pick.includes(i)) continue; const w = d.words(t).filter((q) => q.a > 0.02), F = d.faces(t); if (w.filter((q) => q.kind === 'title').length > 1) o.push(`${t.toFixed(1)} 큰 글자 둘`); for (const q of w) { const y0 = q.y - q.size * 0.8, y1 = q.y + q.size * 0.2; if (y0 < d.safe.top || y1 > d.safe.bottom || q.x < 20 || q.x + q.w > 1060) o.push(`${t.toFixed(1)} 자리 밖 ${q.text}`); for (const f of F) { const dx = Math.max(q.x - f.x, 0, f.x - q.x - q.w), dy = Math.max(y0 - f.y, 0, f.y - y1); if (Math.hypot(dx, dy) < f.r * 0.95) o.push(`${t.toFixed(1)} ${f.who} 얼굴 위 ${q.text}`); } } for (const f of F) { faces++; if (f.r > 95 && f.facing > 0.45 && f.x > 60 && f.x < 1020 && f.y > 60 && f.y < 1500) big[i] = 1; } if (j % 3 === 0 && i) for (const k in d.cuts[i - 1].acts || {}) for (const b of ['head', 'chest', 'hips', 'handL', 'handR']) { const m = d.actors[k].bones[b].matrixWorld.elements; if (d.probe([m[12], m[13], m[14]]).inside) o.push(`${t.toFixed(1)} ${k}의 ${b}가 세트 속`); } } return { o, faces, big: Object.keys(big) }; }, only);
  let q = await place(A); ok(`+ 안전 구역, 얼굴 위 글자, 세트를 뚫는 몸 (얼굴 ${q.faces}번)`, !q.o.length, [...new Set(q.o)].slice(0, 4).join(' / ')); ok('+ 얼굴이 크게 읽히는 컷이 셋 이상', q.big.length >= 3, '컷 ' + q.big.join(' '));
  await G.page.evaluate(() => { const c = window.doc.cuts[9]; c.acts.youth.at = [-7.6, 1.6, -2.5]; window.doc.cuts[18].acts.elder.at = [-19, 0, -9]; }); q = await place(G, [10, 19]); ok('+x 얼굴 앞의 글자·벽 속의 몸은 걸린다', q.o.some((s) => s.includes('얼굴 위')) && q.o.some((s) => s.includes('세트 속')), [q.o.find((s) => s.includes('얼굴 위')), q.o.find((s) => s.includes('세트 속'))].join(' / '));
  const twins = (l) => l.length - new Set(l).size, who = await A.page.evaluate(() => Object.values(window.doc.actors).map((a) => { const { id, ...s } = a.spec; return JSON.stringify(s); })); ok(`+ 배역 ${who.length}명의 생김새가 모두 다르다`, twins(who) === 0); ok('+x 같은 생김새 둘은 걸린다', twins([...who, who[0]]) > 0);
  const eng = await readFile('doc3d.js', 'utf8'); ok('+ 엔진에 작품 이름이 없다', !/청계|cheonggye/i.test(eng)); const errs = [A, B, D, E, G].flatMap((o) => o.errors); ok('+ 페이지 오류 없음', !errs.length, errs[0]);

  /* 6. 내보내기 */
  const F1 = 'tmp/test.mp4', F2 = 'tmp/mute.mp4', v = await exportVideo(F1, 0, 2); ok('6 2초 내보내기: 60프레임, 1080×1920, 음성', check(v, 60) === null, JSON.stringify(v));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', F1, '-an', '-c', 'copy', F2]); ok('6x 음성을 뺀 파일은 걸린다', check(probe(F2), 60) !== null, check(probe(F2), 60)); ok('6x 한 프레임 모자라면 걸린다', check(v, 61) !== null, check(v, 61));
  await rm(F1); await rm(F2);
} catch (err) { fail++; console.log('실패  검사가 멈췄다 —', err.stack); } finally { await browser.close(); }
console.log(`\n통과 ${pass}, 실패 ${fail}`); process.exit(fail || !pass ? 1 : 0);
