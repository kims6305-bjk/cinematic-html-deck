"""Card names and cameras must stay in step: every card in shot-cards.md has one camera and one stage in board.html.
Run: python3 scripts/shots/test_board.py"""
import re
from pathlib import Path

root = Path(__file__).resolve().parents[2]
md = (root / 'references/shot-cards.md').read_text(encoding='utf-8')
js = (Path(__file__).parent / 'board.html').read_text(encoding='utf-8')
cards = re.findall(r'^### (\d\d) (\w+)\n- Framing: .+\n- Light: .+\n- Move: .+\n- Good for: .+', md, re.M)
names = [n for _, n in cards]
cams = re.findall(r"\{ id: '(\w+)',\s+cam:", js)
stages = re.findall(r'^  (\w+)\(s, L\) \{', js, re.M)
assert [int(i) for i, _ in cards] == list(range(1, 13)), cards
assert names == cams == stages, (names, cams, stages)
print(f'PASS {len(names)} cards: text, camera and stage match')
