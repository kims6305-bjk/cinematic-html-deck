# Film opening — a rendered 5-second drone shot as scene 1

Output: a photoreal-style mp4 rendered in Blender (a factory complex at sunrise, wet road, long shadows) and a deck whose
first scene is that film. The deck stays one HTML file. Models, materials and fog are all code; no external images.

## Requirements
Tested on one machine only: macOS on Apple silicon (M4, 16 GB) with Blender 5.3 in `/Applications`, plus ffmpeg. The render
uses the METAL GPU and stops if there is none. Windows and Linux are not supported by `film.sh`.
`film_to_deck.py` alone needs only Python and ffmpeg, so any mp4 can be used as an opening on other systems.

## Flow
Results are written next to the scripts (`work/`), so copy the folder into your project first.
```bash
cp -R scripts/film /path/to/project/film && cd /path/to/project/film
./film.sh still still.png                  # 1600x900, about 20 s (the first GPU run can look frozen for 4+ minutes)
./film.sh regrade still.png                # fog and colour only, about 3 s, no re-render
./film.sh video film.mp4                   # 150 frames, about 25 min; rerun the same command to resume
./film.sh check work/video-film/frames     # exit 1 on missing, broken, magenta or black frames, or a one-frame flash
python3 film_to_deck.py film.mp4 DECK.html NEW.html --title "Title" --kicker 2026
```
Look at the still and settle it before starting the 25-minute video.

`film_to_deck.py` **replaces scene 1** of a deck built on the baseline engine (`assets/baseline.html`). For any other engine,
free-mode and simple-mode decks included, it plays the clip **in front of** scene 1 and leaves the deck's code alone.

## Motion-graphics opening
Use any mp4 instead of the rendered shot: type, data or shapes, about 5 seconds, 16:9.
```bash
python3 scripts/film/film_to_deck.py CLIP.mp4 DECK.html NEW.html --title "" --notes "[ILLUSTRATIVE] ..."
python3 scripts/deck_record.py NEW.html out.mp4 --seconds TOTAL --vt --sfx --lead CLIP.mp4 [--bed music.wav]
```
- **Free- and simple-mode decks:** leave out `--title` and `--notes`. While the clip plays, the deck's clock, timers and CSS
  animations wait, so scene 1 starts from its beginning. Autoplay gets longer by the clip plus 0.4 s. A key or click skips the clip,
  and `?scene`, `?beat` and `?seek` never show it. Tried on four decks with four different engines.
- In those decks the clip has sound in the HTML when the browser allows it. Chrome mutes it by default in a file that was just
  opened.
- **Baseline-engine decks:** `--title ""` hides the deck's title, counter and shade during the clip. In every case the next caption waits until the
  transition is half over.
- In baseline-engine decks the clip is silent in the HTML. For any deck, `--lead` puts its sound in the mp4 from 0 s; `--bed` starts when the clip ends.
- Clear the clip's words about 0.1 s before it ends and leave something moving on a dark frame. An empty black last frame
  makes the change to 3D look like a break.
- Inverting large colour areas every half second passes three flashes a second, which is unsafe for some viewers. Keep one
  background colour and dim any grid that fills the screen.
- End on a question that the deck's first caption answers. Put any assumption behind a number on screen and in the notes.

## What you can change
- `film.json`: sign text (Korean or Latin), sun, fog, colour, length, size, and small camera moves.
- A large camera move shows ground that was never built. Check the frames at 0, 2.5 and 5 s at low resolution first.
- There is **one location**, the factory. Another place means writing a new `scene.py`.

## What made the picture work
- Low camera (about 16 m), sun ahead of the camera, a broadly wet road and one large silhouette. A high camera mostly
  adds empty ground.
- Puddles with hard edges read as floating plates. Vary roughness smoothly over the whole road instead.
- A list of defects alone makes the picture worse: fixing reflections once also removed the wet road and the backlight.
  Say what must be kept before what must go.
- Keep the lower left dark and simple; the deck title sits there.

## Limits
Trucks look angular when enlarged. The shot is a render of a place that does not exist: say so when the deck could be
read as showing a real site (the default speaker note does).

## Tests
- `/Applications/Blender.app/Contents/Resources/5.3/python/bin/python3.13 -B scripts/film/test_film.py` → 26 tests, no render.
- `python3 scripts/film/test_film_to_deck.py` burns frame numbers and a tone into a video, records the deck, reads the frames back in order
  and checks the opening sound and pixel format; then does the same with a small deck that has its own engine
  (Chrome, ffmpeg, numpy, websocket-client).
