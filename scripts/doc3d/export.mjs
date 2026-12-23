// export.mjs — node export.mjs out.mp4 [--from 초 --to 초]
// 페이지 안에서 H.264로 묶고, 받은 조각을 로컬 ffmpeg에 흘려 vo.mp3와 합친다.
import { spawn, execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { bundle, launch, open } from './build.mjs';

const FPS = 30, W = 1080, H = 1920;
export async function exportVideo(out, from, to) {
  await bundle(); const browser = await launch(); let ff;
  try {
    const { page, errors } = await open(browser); if (errors.length) throw new Error(errors.join('\n'));
    const dur = await page.evaluate(() => window.doc.data.duration); to = Math.min(to ?? dur, dur); if (!(from >= 0 && to > from)) throw new Error(`잘못된 구간 ${from}~${to}`);
    const want = Math.round(to * FPS) - Math.round(from * FPS), len = want / FPS; let log = '';
    ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'h264', '-r', String(FPS), '-i', 'pipe:0', '-ss', String(Math.round(from * FPS) / FPS), '-t', String(len), '-i', 'vo.mp3', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'pipe'] });
    ff.stderr.on('data', (d) => { log += d; }); ff.stdin.on('error', () => {}); const done = new Promise((r) => ff.on('close', r));
    await page.exposeFunction('sendChunk', (s) => { if (!ff.stdin.write(Buffer.from(s, 'base64'))) return Promise.race([new Promise((r) => ff.stdin.once('drain', r)), done]); });
    const t0 = Date.now(), r = await page.evaluate((a, b) => window.encodeRange(a, b), from, to); ff.stdin.end(); const code = await done;
    if (errors.length) throw new Error(errors.join('\n')); if (code) throw new Error('ffmpeg ' + code + '\n' + log); if (r.got !== want) throw new Error(`프레임 누락: ${r.got}/${want}`);
    const p = probe(out), bad = check(p, want); if (bad) throw new Error(bad); return { ...p, want, seconds: (Date.now() - t0) / 1000 };
  } catch (e) { ff?.kill(); await rm(out, { force: true }); throw e; } finally { await browser.close(); }
}
export function probe(f) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', f])), v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio');
  return { codec: v?.codec_name, width: v?.width, height: v?.height, fps: v?.r_frame_rate, frames: Number(v?.nb_read_frames), color: v?.color_space, videoSec: Number(v?.duration), audio: a?.codec_name ?? null, audioSec: a ? Number(a.duration) : 0 };
}
export function check(p, want) { if (p.frames !== want) return `프레임 수 ${p.frames} ≠ ${want}`; if (p.width !== W || p.height !== H) return `해상도 ${p.width}×${p.height}`; if (p.fps !== `${FPS}/1`) return `프레임률 ${p.fps}`; if (!p.audio) return '음성이 없다'; if (Math.abs(p.audioSec - want / FPS) > 0.1) return `음성 길이 ${p.audioSec}`; return null; }

if (process.argv[1]?.endsWith('export.mjs')) {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i < 0 ? d : Number(a[i + 1]); }, out = a[0];
  if (!out || out.startsWith('--')) { console.error('쓰는 법: node export.mjs out.mp4 [--from 초 --to 초]'); process.exit(1); }
  try { console.log(JSON.stringify(await exportVideo(out, opt('--from', 0), opt('--to', undefined)))); } catch (e) { console.error('실패:', e.message); process.exit(1); }
}
