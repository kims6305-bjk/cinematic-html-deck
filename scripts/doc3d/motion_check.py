"""Motion check of a finished film: python3 motion_check.py film.mp4 0,2.5,4.4   (start second of every cut)
Finds single frames that change far more than their neighbours inside a cut, and stretches that stand still.
A caption fade spreads over 3-4 frames (up to 3.6 per frame in the sample), so counting starts at 4.
Control: one swapped frame must be caught, or the check itself fails."""
import subprocess, sys
W, H, FPS = 108, 192, 30
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", sys.argv[1], "-vf", f"scale={W}:{H},format=gray", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
S = W * H; F = [raw[i:i+S] for i in range(0, len(raw), S)]; cuts = {round(float(x) * FPS) for x in sys.argv[2].split(",")}
near = lambda i: any(abs(i - c) <= 1 for c in cuts)
def scan(F):
    d = [0] + [sum(abs(a - b) for a, b in zip(F[i][::3], F[i-1][::3])) / (S / 3) for i in range(1, len(F))]
    jump = []
    for i in range(1, len(F)):
        if near(i): continue
        nb = sorted(d[j] for j in range(max(1, i-6), min(len(F), i+7)) if j != i and not near(j))
        if nb and d[i] > 4 and d[i] > 3 * nb[len(nb)//2]: jump.append((round(i / FPS, 2), round(d[i], 1), round(nb[len(nb)//2], 1)))
    still, run = [], 0
    for i, x in enumerate(d[1:], 1):
        run = run + 1 if x < 0.02 else 0
        if run == 15: still.append(round(i / FPS, 2))
    return jump, still
j, s = scan(F); print("frames", len(F), "| jumps (s, change, neighbours)", j, "| still for 0.5 s", s)
G = list(F); k = next(i for i in range(len(F) // 8, len(F)) if not any(abs(i - c) < 9 for c in cuts)); G[k] = F[(k + len(F) // 2) % len(F)]
new = [x for x in scan(G)[0] if abs(x[0] - k / FPS) < 0.05]; assert new and not any(abs(x[0] - k / FPS) < 0.05 for x in j), "control not caught"; print("control caught", new)
sys.exit(1 if j or s else 0)
