# Scroll film

`scroll_film.py` turns a short clip into a web page whose film moves with the page scroll. Python cuts the clip into
still pictures beforehand; the page draws the right still for the scroll position. The result is one HTML file plus a
`frames/` folder: no `<video>`, no library, no build step, no outside requests.

**Use it for** a page people visit once or twice and should remember: a product, a place, a launch, a company story.
**Do not use it for** pages opened daily, dashboards, documentation, shops where people compare items, or email
(mail programs run no scripts). It costs up to 9 MB on desktop and 4 MB on phones, and it asks for a lot of scrolling.

## Requirements
- Python 3.9+ with Pillow (`python3 -m pip install Pillow`), `ffmpeg` and `ffprobe` on PATH.
- Tests only: `websocket-client` and Chrome. Set `CHROME` to its path if it is not found.

## Commands
```
python3 scripts/scrollfilm/scroll_film.py FILM.mp4 page.json OUT_DIR [--max-mb 9 --max-mb-phone 4]
python3 scripts/scrollfilm/test_scroll_film.py
```
Open `OUT_DIR/index.html` by double-clicking, or upload the whole folder. In a sandbox Chrome may need extra flags for
the tests: `CHROME_FLAGS=--no-sandbox python3 scripts/scrollfilm/test_scroll_film.py`.

For a second language, build again into the same OUT_DIR with the same film, focus and limits and another `file`: both
pages share one set of frames. Bad input exits 1 with one line and leaves the existing page as it was.

## page.json
| field | meaning |
|---|---|
| `title` | required; page title |
| `stops` | required; list in rising order of `at` |
| `file` | page name, default `index.html`; letters, digits, `.`, `_`, `-` only |
| `lang` | default `ko`; also sets the language of the scroll cue (Korean, otherwise English) |
| `description`, `canonical`, `image` | for search and link previews; the last two are absolute addresses |
| `brand` | short name at the top left |
| `accent` | `#rrggbb`, default `#e0a078`; too dark a colour is lightened until it can be seen |
| `focus` | 0..1, default 0.5: horizontal place of the subject. Phones are cropped around it; from 0.5 up the words go left, below it right |
| `alternate` | `{"en": "en.html"}`: links to other languages |
| `after` | HTML file, relative to page.json, placed after the walk. It is **not** escaped: only use HTML you trust |

A stop has `at` (seconds in the film) and `title`, and may have `kicker`, `body` and `link` (`text`, `href`).
Links may be http, https, mailto, `#...` or relative. All other text is escaped.

## Choosing stops
1. Look at the clip as a contact sheet: `ffmpeg -i FILM.mp4 -vf "select='not(mod(n,24))',scale=640:-1,tile=2x3" -frames:v 1 sheet.png`
2. Put a stop where the picture says what the words say, and where the side for the words is calm.
3. The sample uses four stops in 5 s, about 1.6 s apart. Stops with almost no film between them feel stuck.
4. One idea per stop: a short title and one to three sentences. If words do not fit a screen the type shrinks a little;
   if they still do not fit, that screen gets the plain page (picture, then all text) instead of the walk.
5. Start at 0 unless the opening is weak. Film before the first and after the last stop is never shown.

## Size
Each build prints the total of both sets and picks the best picture quality that fits. The 5 s, 1600x900, 30 fps test clip
gave 8.71 MB (desktop, 1600x900) and 3.87 MB (phone, 780x900). If even the lowest quality is too big the build
stops with the numbers: shorten the clip, lower its frame rate, choose a calmer clip, or raise the limit.

## Before publishing
- Scroll slowly and fast, up and down, on a real phone and a desktop. Turn the phone.
- Read every stop at 390x844, 375x667, 844x390 and 1440x900: is the subject visible, are the words clear of it?
- Tab through all links. Try the page with reduced motion and with JavaScript off.
- Look at the finest detail in the picture; raise the limits if it looks soft.
- Let the server cache `frames/` for long: folder names change whenever the pictures change.
- Delete folders in `frames/` that no page uses any more; the tool never deletes old sets.

## For coding agents
The stage element carries `data-walk` (`on` or `off`), `data-want` (film frame the scroll asks for) and `data-shown`
(frame drawn). After scrolling, wait until the last two are equal. They are absent until the walk is on.

## Limits
- Tested in headless Chrome on macOS only; not in Safari, Firefox or on a real phone.
- The page needs inline script and style, so a policy that forbids those leaves plain or unstyled text.
- Pictures are never enlarged: a small clip stays soft. HDR film is only warned about; convert it to SDR first.
- No sound. Long clips quickly pass the size limit, because every film frame is kept.
