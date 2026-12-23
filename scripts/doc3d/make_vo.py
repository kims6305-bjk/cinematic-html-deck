"""Narration -> vo.mp3 + lines.json, both local. Apple silicon: pip install mlx-audio soundfile numpy
Usage: python3 make_vo.py script.json [--out DIR] [--voice sohee] [--lang korean] [--stt WHISPER_DIR]

script.json: [{"text": shown on screen, "say": spoken form if it differs (same number of words), "gap": silence after, s}]
Without --stt, word times are spread by word length and the reading is NOT checked: listen to it.
With --stt (an mlx-whisper folder that includes its tokenizer files), word times are measured and each line is transcribed
and compared; a line below 0.9 fails. On-screen text always comes from script.json, never from the transcript.
Recording your own voice instead? Write lines.json by hand in the same shape and export vo.mp3."""
import argparse, difflib, json, re, subprocess, sys, tempfile
from pathlib import Path
import numpy as np, soundfile as sf
from mlx_audio.tts.utils import load_model as load_tts

ap = argparse.ArgumentParser()
ap.add_argument('script'); ap.add_argument('--out', default='.'); ap.add_argument('--voice', default='sohee'); ap.add_argument('--lang', default='korean')
ap.add_argument('--stt'); ap.add_argument('--model', default='Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice')
ap.add_argument('--style', default='Calm, serious documentary narrator, steady pace.')
a = ap.parse_args(); D = Path(a.out); SR = 24000
S = json.loads(Path(a.script).read_text(encoding='utf-8'))
for l in S: assert len(l['text'].split()) == len(l.get('say', l['text']).split()), f"text and say need the same number of words: {l['text']}"
tts = load_tts(a.model); stt = None
if a.stt:
    from mlx_audio.stt.utils import load_model as load_stt
    stt = load_stt(a.stt)
norm = lambda s: re.sub(r'\W', '', s).lower()
code = {'korean': 'ko', 'english': 'en', 'japanese': 'ja', 'chinese': 'zh'}.get(a.lang)
out, rows, at, weak = [np.zeros(int(0.4 * SR), np.float32)], [], 0.4, 0
for l in S:
    text, say, best = l['text'], l.get('say', l['text']), None
    for _ in range(4 if stt else 1):
        w = np.concatenate([np.asarray(r.audio) for r in tts.generate(text=say, voice=a.voice, instruct=a.style, lang_code=a.lang)])
        nz = np.where(np.abs(w) > 0.01)[0]; assert len(nz), f'silent line: {text}'
        w = w[max(nz[0] - 240, 0):nz[-1] + 1200]; score, heard = None, []
        if stt:
            with tempfile.TemporaryDirectory() as t:
                sf.write(f'{t}/l.wav', w, SR); r = stt.generate(f'{t}/l.wav', language=code, word_timestamps=True)
            score = max(difflib.SequenceMatcher(None, norm(x), norm(r.text)).ratio() for x in (text, say))
            heard = [(float(q['start']), float(q['end'])) for g in r.segments for q in (g.get('words') or [])]
        if best is None or score > best[0]: best = (score, w, heard)
        if score is None or score >= 0.95: break
    score, w, T = best; dur = len(w) / SR; W = text.split()
    if len(T) != len(W):
        # ponytail: spread by word length; use a forced aligner if the highlight visibly drifts
        n = [max(len(norm(x)), 1) for x in say.split()]; c = np.cumsum([0] + n) / sum(n) * dur; T = list(zip(c[:-1], c[1:]))
    T = [(min(max(x, 0), dur), min(y, dur)) for x, y in T]; T[0] = (0, T[0][1])
    rows.append(dict(text=text, start=round(at, 3), end=round(at + dur, 3),
                     words=[dict(w=q, start=round(float(at + x), 3), end=round(float(at + max(y, x + .05)), 3)) for q, (x, y) in zip(W, T)]))
    weak += score is not None and score < 0.9
    print(f"{at:6.2f} {dur:5.2f} {'unchecked' if score is None else f'{score:.2f}'} | {text}", flush=True)
    gap = l.get('gap', 0.6); out += [w, np.zeros(int(gap * SR), np.float32)]; at += dur + gap
v = np.concatenate(out)
with tempfile.TemporaryDirectory() as t:
    sf.write(f'{t}/v.wav', v / np.abs(v).max() * 0.8, SR)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', f'{t}/v.wav', '-ar', '48000', '-af', 'loudnorm=I=-14:TP=-1.5', '-b:a', '192k', str(D / 'vo.mp3')], check=True)
(D / 'lines.json').write_text(json.dumps(dict(duration=round(len(v) / SR, 3), lines=rows), ensure_ascii=False, indent=1), encoding='utf-8')
assert rows and all(p['end'] <= q['start'] for p, q in zip(rows, rows[1:]))
print(f'{len(rows)} lines, {len(v) / SR:.1f} s, {weak} misread'); sys.exit(1 if weak else 0)
