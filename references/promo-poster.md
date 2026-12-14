# Poster mode — one photo → a 3D poster with the headline behind the subject

Output: an mp4 with a slow parallax camera, and a still PNG you can drop onto a slide as a cover.

## Flow
1. **Source photo.** Most of the quality is decided here: one clear subject, empty space (sky, wall) where the
   headline goes, good light. A close-up with no headroom cannot be fixed by any setting.
2. **Cut out the subject** to a transparent PNG with exactly the same pixel size as the photo:
   - default: `npx -y hyperframes remove-background photo.jpg -o cut.png` (local, under a second)
   - macOS, when a white subject touches white letters: `swiftc -O scripts/poster/cutout.swift -o cutout && ./cutout photo.jpg cut.png` (Vision framework, crisper edge)
   - Do not ask an image model to *redraw* layers — they drift from the photo. `check` fails when the mean RGB
     difference inside the opaque area is above 12.
3. **Write `poster.json`** in a work folder: `layers` (far → near, first = photo), `headline` (`\n` for a line
   break), `headline_top` (0–1), `headline_size` (px), `headline_behind`, `copy[{text,pos}]` (pos =
   `top-left|top-right|bottom-left|bottom-right`), `canvas` (`16:9|9:16|source`), `fonts{display,body}`,
   `duration`, `fps`, `depth` (`low|medium|high`), `theme`. Korean/CJK fallback fonts are always appended.
4. **Run** (`python3` with pillow and numpy):
   ```
   python3 scripts/poster/build_poster.py check DIR    # layer gate, exit 1 on failure, writes DIR/qa/layers.png
   python3 scripts/poster/build_poster.py build DIR    # DIR/index.html (HyperFrames composition)
   cd DIR && npx -y hyperframes render --fps 30 --output output/poster.mp4
   python3 scripts/poster/build_poster.py still DIR --still 4   # output/still.png, original aspect
   python3 scripts/poster/build_poster.py sheet DIR    # keyframe sheet, aspect kept (portrait too)
   ```
5. **Slides:** insert `still.png` full-bleed on the cover. To change the words, edit `poster.json` and rebuild —
   the text is not editable inside the slide.

## Quality rules (measured)
- Let the subject cover each headline letter by **20–30% at most**. Expect 2–3 tries of `headline_top`,
  `headline_size` and line breaks per photo. Lighthouse sample: the lantern still hides most of "GH" (vision score 7/10).
- White subject against white letters blurs the edge — change the letter colour or use the Vision cutout.
- Small captions over a busy area lose contrast; place them over sky or plain background.
- Rendering downloads GSAP and Google Fonts from their CDNs, so it needs a network connection.

## Tests
`cd scripts/poster && python3 -m pytest -q` (pillow, numpy, pytest) → 6 passed. Covered: aligned layer passes;
a layer shifted 120 px fails; an opaque layer fails; all 7 of 7 layers are checked; Korean, `<script>` and `&` in
text are escaped; a 9:16 sheet keeps its ratio.

## Example `poster.json` (the lighthouse sample)
```json
{"layers":["photo.jpg","cut.png"],"headline":"NORTH\nLIGHT","headline_top":0.02,"headline_size":300,
 "copy":[{"text":"바다를 지키는 빛","pos":"top-left"},{"text":"사진 한 장, 레이어 두 장","pos":"bottom-left"}],
 "canvas":"source","fonts":{"display":"Anton","body":"Noto Sans KR"},"duration":6,"fps":30,"depth":"medium","theme":"dark"}
```
Sample photo: "Happisburgh Lighthouse up close", Wikimedia Commons, CC0.
