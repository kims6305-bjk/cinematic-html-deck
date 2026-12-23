# 3D documentary: one place that changes through time

A vertical film (1080×1920, 30 fps, mp4) told by a narrator. The set is one 3D place whose state changes as the story
moves; cartoon people live in it. Use it for the history of a place, a building, a street, a factory or a product line.
Not for exact charts, not for a clickable presentation, and not for realistic footage.

Everything is in `scripts/doc3d/`. The sample there is Cheonggyecheon, a stream in Seoul that was covered with concrete in
1958, got an elevated road on top, and was opened again in 2005.

## Files

| File | Role |
|---|---|
| `scripts/doc3d/doc3d.js` | Engine: place models, light, cuts, camera, captions, encoder. Knows nothing about the topic |
| `scripts/doc3d/cheonggye.js` | The film: the place, its states over time, people, cuts. Write a new one for each topic |
| `scripts/doc3d/toon-cast.js` | Cartoon people made only of code: `woman`, `man`, `child`, with your own hair, clothes and colours |
| `scripts/doc3d/script.json` → `make_vo.py` → `vo.mp3`, `lines.json` | The lines, the voice, and the time of every word |
| `scripts/doc3d/facts.md` | Every number, year and name allowed on screen, with sources |
| `build.mjs` `shoot.mjs` `export.mjs` `test.mjs` `motion_check.py` in the same folder | Bundle, stills, mp4, checks, motion check of the finished mp4 |

## Procedure

1. **Facts.** Write `facts.md` from sources you opened. Keep it short: dates, lengths, what happened to whom. If people
   appear, say they are invented, and put the reconstruction notice in the last cut.
2. **Voice first.** Write 8–10 short lines in `script.json`; `say` holds the spoken form of numbers. Run `make_vo.py`, or
   record your own voice and write `lines.json` by hand. Let the user hear it now: every cut hangs on these times, so this
   is the cheapest moment to change a sentence.
3. **One place.** List the parts that change (cover, road, houses, water, trees) and give each a value over story time.
   Keep two or three landmarks fixed in every period. Do not build a new set for each scene.
4. **Cuts.** A cut names its line, its camera and the moment of the story it shows. Open with a glimpse of the decisive
   moment, then go back to the beginning. In at least three cuts a face must be large enough to read, and one colour should
   follow the main character through the years. Write one sentence per cut saying what that person feels.
5. **Stills.** `node shoot.mjs` writes one still per cut and a sheet with the start, middle and end of every cut. Look at them
   and fix until they hold up. Do not render the film before the user has approved the stills.
6. **Film.** `node export.mjs film.mp4`, then `python3 motion_check.py film.mp4 0,2.5,4.4,…` with the start second of every
   cut. Then look at three frames per second in order.

## What stills do not show

The sample passed its still review and still had these when it was first rendered:

- The dark band behind the captions switched on and off in one frame while the text faded.
- The caption moved up when the notice below it appeared.
- One slab was lifted twice across a cut, and a covered stream was open again in the next cut.
- Cars went back to where they had been one cut earlier.
- A hand meant to protect the head looked like a salute.

`test.mjs` and `motion_check.py` catch the first two. The rest needs eyes: read the cuts in order and ask whether time only
moves forward.

## Run it

```bash
cp -R scripts/doc3d ~/my-film && cd ~/my-film
npm install                      # three, esbuild, puppeteer-core
node test.mjs                    # the bundled sample, about a minute or two
node shoot.mjs                   # sheets/*.png
node export.mjs film.mp4         # needs ffmpeg
```

For a new film, write `mytopic.js` next to `cheonggye.js` and change `WORK` in `build.mjs`. `test.mjs` names a few cuts and
people of the sample in its broken-on-purpose cases; point those at your own film. Set `CHROME` if Chrome is somewhere else.

## Limits

- One film has been made with it. Nobody has tested whether a second topic is as easy.
- Run on macOS (Apple silicon, Chrome) only. Windows and Linux have not been tried.
- `make_vo.py` needs an Apple silicon Mac. Its default voice is a preset of Qwen3-TTS (Apache 2.0). Elsewhere, bring your own
  recording.
- People have no wrinkles, no bent backs and no period costumes: the 1950s family wears plain knitwear. Test messages, code
  comments and the sample's text are in Korean.
- Write new films from public or invented material, or keep the output private: the result is a video that travels easily.
