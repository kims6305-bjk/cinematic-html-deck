# Build brief (baseline mode)

Give the builder trust and latitude on taste, and add only the contract below.

```
[Topic]
Build a presentation on <topic>. Do not anchor on ordinary slide decks. Use graphics, motion and transitions as
ambitiously as you can; the visual decisions are yours.

[Contract]
- Copy <BASELINE_HTML>. Rewrite only the data and the scene builders. Keep the engine, transitions and HUD.
  Output: a single HTML file that opens in Chrome from file://.
- Compositions already chosen: <scene → card and camera from references/shot-cards.md, or "none">. Keep them.
- Build scenes 1–2 first. Decide: first frame / the transition that breaks the frame / the object that changes in
  the new space / camera move / light and silhouette / the conclusion that must be readable.
  Do not build further scenes until these two pass review.
- URL parameters: ?scene=N, ?beat=N, ?seek=S (jump to the state at S seconds and hold), ?auto=1.
- Keys: →/Space next, ← back, N notes, O overview, A autoplay, F fullscreen.
- 8–13 scenes. Scene 1 is a deliberately dull template, scene 2 breaks it, the last scene returns to the first
  with a twist.
- One physical metaphor per scene. The change the caption describes must happen measurably on screen.
- Choose transitions to continue the next scene's object and direction, not to hide a weak connection.
  Camera moves reveal depth; light separates subject from background.
- Text: 8% safe area top and bottom; text over 3D gets a scrim or shadow. Key hint on the first scene only.
- Speaker notes: a sentence per beat + honesty tag
  [MEASURED|TREND|REPORTED|SPECULATION|FRAMING|ILLUSTRATIVE] + source name.
- Machine check: python3 <SKILL>/scripts/deck_verify.py <OUT>/index.html <N> --cinematic
- Do not: external image files, runtime network dependencies, resources behind a login.
  Offline decks inline the three.js bundle and fonts and block external requests with a CSP.
```

## Report back

- Per scene: `caption / on-screen change / transition / note tag`
- Raw output of deck_verify.py
- Unfinished items (which scenes are skeleton only)

## Polish rounds

```
Keep the original. In a candidate file, fix at most three scenes. Leave other scenes, the URL contract and keys.
Per scene state: current defect / what must be visible at 0 s / what must be visible at 6 s / area kept clear of text.
Capture with: python3 scripts/deck_verify.py candidate.html N --start N --seek S --out DIR   (S = 0 and 6, separate DIR)
A pixel difference only shows that something changed; pass means the promised change is recognizable.
```
