// shoot.mjs — 정지 화면. sheets/still_NN.png(컷마다 한 장)와 sheets/cuts.png(모든 컷의 처음·중간·끝)
// node shoot.mjs [컷 번호 ...]  번호를 주면 그 컷의 스틸만 다시 찍는다
import { mkdir, writeFile } from 'node:fs/promises';
import { bundle, launch, open } from './build.mjs';

const only = process.argv.slice(2).map(Number); await bundle(); await mkdir('sheets', { recursive: true });
const browser = await launch(); let code = 0;
try {
  const { page, errors } = await open(browser); if (errors.length) throw new Error(errors.join('\n'));
  const cuts = await page.evaluate(() => window.doc.cuts.map((c) => ({ t0: c.t0, t1: c.t1, line: c.line, still: c.still ?? 0.6 }))), png = async (f, js, ...a) => writeFile(f, Buffer.from((await page.evaluate(js, ...a)).split(',')[1], 'base64'));
  const T0 = Date.now(); let n = 0;
  for (let i = 0; i < cuts.length; i++) { if (only.length && !only.includes(i + 1)) continue; const c = cuts[i], t = c.t0 + (c.t1 - c.t0) * c.still; await png(`sheets/still_${String(i + 1).padStart(2, '0')}.png`, (q) => window.renderAt(q).toDataURL('image/png'), t); n++; console.log(`still_${String(i + 1).padStart(2, '0')}.png  컷 ${i + 1}  줄 ${c.line + 1}  t=${t.toFixed(2)}`); }
  if (!only.length) {
    await png('sheets/cuts.png', (cs) => {
      const w = 216, h = 384, cols = 9, rows = Math.ceil(cs.length / 3), o = document.createElement('canvas'); o.width = cols * w + 40; o.height = rows * (h + 8); const g = o.getContext('2d'); g.fillStyle = '#222'; g.fillRect(0, 0, o.width, o.height); g.imageSmoothingQuality = 'high';
      cs.forEach((c, i) => [0.02, c.t0 === 0 ? 0.5 : 0.5, 0.98].forEach((k, j) => { const v = window.renderAt(c.t0 + (c.t1 - c.t0) * k); g.drawImage(v, (i % 3) * (3 * w + 20) + j * w, Math.floor(i / 3) * (h + 8), w - 2, h); })); return o.toDataURL('image/png');
    }, cuts); console.log('cuts.png  컷', cuts.length, '개 × 처음·중간·끝');
  }
  if (errors.length) throw new Error(errors.join('\n')); console.log(`스틸 ${n}장, ${((Date.now() - T0) / 1000).toFixed(1)}초`);
} catch (e) { console.error('실패:', e.message); code = 1; } finally { await browser.close(); }
process.exit(code);
