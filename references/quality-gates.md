# Quality gates (all must be yes before saying "done")

## Machine checks
- [ ] `deck_verify.py DECK N --cinematic` passed: 0 blank frames, 0 console errors, scenes run = N.
      A source-structure check is not visual evidence.
- [ ] Each edited scene was re-rendered at `--seek 0` and `--seek 6` into separate folders. Different end frames
      prove change only; claims about speed or continuity need mid frames or playback. Check that a carried-over
      object is still visible after the shader transition ends.
- [ ] When tempo is in question: `?auto=1` ran to the end without acceleration — scene order, real seconds per
      scene, total time, auto-stop, JS exceptions.
- [ ] Video only: mp4 length within ±1 s of the request, `js_errors=0`.
- [ ] One HTML file. Offline decks make no network requests.

## Visual review
- [ ] In each edited pair the stated change is recognizable. For graph scenes keep axes and the zero line with the
      data object; with captions hidden, a mid frame must show the object's side, occlusion or parallax. If a flat
      2D line would look the same, it fails. Depth must not blur sign or size comparisons; bars read as height keep
      their zero baseline.
- [ ] Scores, when asked for, compare original and candidate with the same judge, grid size and rubric:
      caption–metaphor/change cue 4, text and composition 3, light and depth 2, opening–ending link 1.
- [ ] Before building all scenes, the opening → first break was compared with the baseline at the same size:
      a new space opens, camera movement shows depth, light separates the subject, the object's change is visible
      with captions covered.
- [ ] No scene where text and 3D objects collide.
- [ ] Scene 1 is dull, scene 2 breaks it, the last scene returns with a twist.
- [ ] No body text outside the 8% safe areas.

OCR text, pixel differences and object logs are proxies. Label a score built on them "provisional"; they do not
replace a person looking at the frames.

## Content
- [ ] Every numeric sentence in the notes has an honesty tag and a source name.
- [ ] Financial decks: zero mismatches against source cells; units, period basis and comparison scope are on screen.
- [ ] Public decks contain no confidential numbers, counterparties or personal data.

## Ordinary request
- A three-scene deck does not get recording and hosting bolted on. Deliver the form that was asked for.
