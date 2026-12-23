// build.mjs — 작품 하나를 HTML 한 파일로 묶는다. node build.mjs
import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const WORK = 'cheonggye';                                  // 다음 작품은 이 이름만 바꾼다
const dir = fileURLToPath(new URL('.', import.meta.url));
export const HTML = dir + WORK + '.html';

export async function bundle() {
  const r = await build({ entryPoints: [`${dir}${WORK}.js`], bundle: true, format: 'esm', minify: true, write: false, loader: { '.otf': 'dataurl' }, target: 'chrome120', legalComments: 'none' });
  const js = r.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
  await writeFile(HTML, `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${WORK}</title><style>html,body{margin:0;height:100%;background:#111;display:grid;place-items:center}canvas{height:100vh}</style><body><script type="module">${js}</script></body></html>`);
}
// 크롬에서 연 페이지. 페이지 오류는 errors에 모인다. before는 페이지 스크립트보다 먼저 도는 함수
export const launch = () => puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 3600000, args: [...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), '--enable-gpu', '--ignore-gpu-blocklist', '--allow-file-access-from-files', '--disable-background-timer-throttling'] });
export async function open(browser, before) {
  const page = await browser.newPage(), errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' || /THREE\./.test(m.text())) errors.push(m.text().slice(0, 1500)); });
  if (before) await page.evaluateOnNewDocument(before);
  await page.goto('file://' + HTML); 
  try { await page.waitForFunction('window.ready || window.failed', { timeout: 180000 }); } catch (e) { errors.push(String(e)); }
  const bad = await page.evaluate('window.failed'); if (bad) errors.push(bad);
  return { page, errors };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { await bundle(); console.log('묶음 완료:', HTML.split('/').pop()); }
