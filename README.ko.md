# cinematic-html-deck

![cinematic-html-deck](docs/images/cover.png)

[English](README.md) | **한국어**

> **새 기능:** 모션그래픽 오프닝 — 직접 만든 빠르고 강한 5초 영상으로 덱을 열고 3D 장면으로 넘어갑니다. 이제 자유 모드 덱에도
> 됩니다. 붙일지는 시작하기 전에 에이전트가 물어봅니다. [모션그래픽 오프닝](#모션그래픽-오프닝--새로-추가) 참고.

![개요: 기준·자유·심플·홍보영상 접사·포스터 모드와 영화형 오프닝, 모션그래픽 오프닝, 3D 다큐, 구도 카드, 검증 스크립트 네 개](docs/images/overview.ko.png)

Claude Code, Hermes처럼 `SKILL.md`를 읽는 에이전트용 스킬입니다. 발표 자료를 **3D 장면으로 이루어진 HTML 파일
하나**로 만듭니다. 자막이 단계별로 넘어가고, 장면은 셰이더 전환으로 바뀌며, 결과물은 Chrome에서 바로 열거나
mp4로 녹화합니다. 폴더 하나만 복사하면 설치가 끝나고, 스크립트는 덱을 읽어 캡처와 영상만 만듭니다.

![함께 들어 있는 기준 덱의 12장면](docs/images/baseline-scenes.png)

*함께 들어 있는 기준 덱(`assets/baseline.html`)입니다. 주제와 숫자는 시연용입니다.*

## 왜 만들었나

슬라이드 도구는 슬라이드를 만듭니다. 그런데 어떤 자료는 짧은 영화처럼 보여 주고 싶을 때가 있습니다. 지루한 첫
장이 깨지고, 곡선이 벽이 되고, 숫자가 커질수록 도시에 불이 켜지는 식으로요. 좋은 모델은 이걸 코드로 짤 수
있지만 그냥 시키면 두 가지가 어긋납니다. 장면마다 완성도가 들쭉날쭉하고, 숫자가 화면으로 가는 길에 슬쩍
바뀝니다. 이 스킬은 그 두 가지를 잡는 절차와 검사입니다.

## 언제 유용한가

| 이럴 때 | 스킬이 하는 일 | 상태 |
|---|---|---|
| 집중해서 보게 만들어야 하는 발표·사내 브리핑 | 들어 있는 엔진 위에 3D 장면 8~13장을 만들고 장면마다 물리 비유 하나를 둠 | ✅ 사용함 |
| "할 수 있는 최고로", 소리까지 | 자유 모드: 사실만 고정하고 나머지는 모델에게 맡겨 길게 한 번 실행 | ✅ 덱 2건에 사용 |
| 화면의 숫자가 원문과 달라지면 안 될 때 | 프레임을 캡처해 OCR로 읽고 사실 목록과 양방향 대조 | ✅ 사용함(OCR 스크립트는 macOS 전용) |
| "요점만" 빠르게 | 심플 모드: 핵심 3~5개를 골라 장면 하나씩, `flat`·`3d`·`cinematic` 중 한 모습으로 | ✅ 시험 5회(새 기능) |
| 장소·건물·거리의 역사를 세로 영상으로 | 3D 다큐: 내레이션에 맞춰 3D 장소 하나가 세월에 따라 변함 | ✅ 한 편 제작(새 기능) |
| 첫 5초에 시선을 잡아야 할 때 | 모션그래픽 오프닝: 직접 만든 mp4로 덱을 열고, 소리는 녹화본에 담김 | ✅ 샘플 한 편 제작, 자유·심플 모드 덱 4개에도 시험(새 기능) |
| 영상 파일이 필요할 때 | 자동재생을 mp4로 녹화(1600×900, 30fps) | ✅ macOS에서 사용 |
| 폰으로 열어 볼 덱 | 폰 크기 프레임 캡처, 터치·가로 회전 안내 추가 | ✅ 실제 폰에서 정상 표시(회사 동료·다른 사용자 테스트) |
| 기존 PPTX·엑셀로 덱 만들기 | 파일 내용을 넣으면 시네마틱 덱으로 다시 구성 | ✅ 회사 동료·다른 사용자 테스트 |
| Windows·Linux | Chrome 탐색과 경로는 처리해 둠 | ✅ Windows 11: 덱 재생·mp4 녹화 동작(회사 동료·다른 사용자 테스트). 기준 덱 12/12 렌더, 자동재생 검사는 `--gpu` 권장(소프트웨어 렌더에서는 장면이 늦어질 수 있음). 자유 모드는 Git Bash로 한 번 실행(한계 항목 참고). Linux는 미실행 |

맞지 않는 경우: 차트 위주 보고서, 나중에 사람이 손으로 고쳐야 하는 덱.

## 어떻게 만들어지나

<img src="docs/tour/tour.gif" alt="발표를 짧은 영화처럼 만드는 스킬 — AI가 3D 장면으로 발표를 만들고, 숫자가 틀리지 않았는지 검사한다" width="960">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/tour/map-dark.png">
  <img src="docs/tour/map-light.png" alt="발표를 짧은 영화처럼 만드는 스킬 — AI가 3D 장면으로 발표를 만들고, 숫자가 틀리지 않았는지 검사한다">
</picture>

## 자유 모드 샘플

![자유 모드 샘플 덱의 16장면](docs/images/voyager-scenes.png)

*보이저 탐사선을 다룬 한국어 덱 [`examples/voyager/deck.html`](examples/voyager/deck.html)의 장면별 마지막
프레임입니다. GitHub에서는 HTML이 소스로 보이므로, 파일을 내려받아 Chrome에서 열거나 온라인으로 재생하세요:
[한국어](https://kims6305-bjk.github.io/demo/voyager.html) · [English](https://kims6305-bjk.github.io/demo/voyager-en.html).*

같은 폴더에 있는 입력 두 개로 자유 모드를 한 번 돌려 만들었습니다. 사실 목록
[`facts.md`](examples/voyager/facts.md)는 NASA 공개 임무 페이지의 수치이고, 지시문
[`brief.md`](examples/voyager/brief.md)는 틀의 빈칸 네 곳을 채운 것입니다. 만든 뒤 사람이 손대지 않았으므로
결함도 그대로 있습니다. 6번·9번 장면에서 궤도선과 자기력선이 제목 뒤를 지나갑니다.

[`deck.en.html`](examples/voyager/deck.en.html)은 같은 덱의 자막만 영어로 옮긴 판입니다. 장면·타이밍·시각 요소는
그대로이고, 자막의 숫자는 렌더된 화면을 OCR로 읽어 모두 대조했습니다.

![같은 사실 목록으로 자유 모드를 두 번 실행한 결과: macOS 한 번, Windows 11 한 번](docs/images/test-runs.ko.png)

그림의 숫자는 `docs/test-runs.json`에서 가져옵니다.

## 심플 모드 — 새로 추가

![3d 심플 모드 샘플의 6장면](docs/images/voyager-simple-3d.png)

*같은 보이저 사실 목록으로 만든 심플 모드 `Look: 3d` 덱:
[`examples/voyager-simple/3d/deck.html`](examples/voyager-simple/3d/deck.html). `flat` 판은
[`examples/voyager-simple/flat/`](examples/voyager-simple/flat/deck.html)에, `cinematic` 판은
[`examples/voyager-simple/cinematic/`](examples/voyager-simple/cinematic/deck.html)에 있습니다.*

**새 모드입니다.** 자유 모드가 짧은 영화라면 심플 모드는 짧은 요약입니다. 모델이 사실 목록에서 핵심 3~5개를 먼저
고르고, 요약 1장·핵심마다 1장·결론 1장으로 6~7장면을 만듭니다. 소리는 없습니다. 모습은 세 가지입니다.
`flat`(HTML·SVG 차트, 약 6~8분), `3d`(장면마다 숫자를 보여 주는 3D 요소 하나, 약 8~10분), `cinematic`(핵심마다
3D 비유 장면과 움직이는 카메라, 지금까지 한 번 돌려 약 37분). 자세한 내용과 시험 결과:
[`references/simple-mode.md`](references/simple-mode.md).

## 홍보영상 접사 모드 — 새로 추가

| 접사 (0.4초) | 와이드 (7.6초) |
|---|---|
| ![가상 LCD 서브픽셀 접사](docs/images/promo-sample-macro.jpg) | ![기울인 와이드로 풀백](docs/images/promo-sample.jpg) |

*매일 AI 소식을 모아 주는 [AI떡밥](https://aitteokbap.vercel.app/) 화면 한 장으로 만든 8초 제품샷:
[`examples/promo/sample-small.mp4`](examples/promo/sample-small.mp4).*

웹앱 화면 한 장을 가상 LCD 위에 띄우고, 서브픽셀 접사에서 와이드로 빠지는 카메라를 mp4로 녹화합니다. 새 판은
지금까지 이긴 판(챔피언)과 나란히 놓고 vision 모델이 블라인드로 판정합니다. 라운드당 3회 이상 판정하고, 이긴 판만
승격합니다. 판정 모델은 동봉한 보정 시트로 먼저 확인합니다. 절차·점수 규칙·함정:
[`references/promo-macro.md`](references/promo-macro.md).

## 포스터 모드 — 새로 추가

![등대 포스터: 제목이 탑 뒤로 지나감](docs/images/poster-sample.jpg)

*CC0 사진 한 장("Happisburgh Lighthouse up close", 위키미디어 공용)과 그 누끼로 만들었습니다. 6초 움직이는 판:
[`examples/poster/sample-small.mp4`](examples/poster/sample-small.mp4).*

사진 한 장 → 주인공 오려내기(`npx hyperframes remove-background` 또는 macOS Vision 스크립트) → `poster.json` →
사진과 누끼 사이에 제목을 끼운 HyperFrames 컴포지션(느린 패럴랙스 카메라). `check`는 원본과 어긋난 레이어(예: 이미지
모델이 다시 그린 것)나 투명하지 않은 레이어를 거부하고, 레이어가 몇 장이든 전부 검사합니다. `still`은 사진 비율 그대로
PNG를 뽑아 슬라이드 표지에 넣을 수 있게 합니다. 품질은 대부분 사진이 정합니다. 제목 들어갈 여백이 있어야 하고, 글자마다
20~30% 이하만 가리게 맞춥니다. 절차와 한계: [`references/promo-poster.md`](references/promo-poster.md).

## 영화형 오프닝 — 새로 추가

![코드로 만들어 Blender로 렌더한 해 뜰 녘 공장 단지](docs/images/film-sample.jpg)

*들어 있는 장면의 한 프레임입니다. 실제로 있는 곳이 아니며, 모델과 재질은 모두 코드입니다. 영상에서 기준 덱으로 넘어가는
9초 샘플: [`examples/film/sample-small.mp4`](examples/film/sample-small.mp4).*

해 뜰 녘 공장 위를 나는 드론 영상으로 덱을 열고, 다음 3D 장면으로 넘어갑니다. 덱은 여전히 HTML 파일 하나입니다. 간판
문구, 해, 안개, 색은 설정으로 바꾸고, 안개와 색은 다시 렌더하지 않고 약 3초 만에 고칩니다. M4 맥에서 정지 그림은 약 20초,
5초 영상은 약 25분 걸립니다. **한계:** 장소는 아직 하나이고, 렌더는 Blender 5.3을 설치한 macOS에서만 됩니다. 기준 모드
덱에서는 첫 장면을 바꾸고, 자유 모드 덱에서는 앞에 붙습니다. 다른 OS에서는 가지고 있는 mp4를 첫 장면으로 넣을 수 있습니다.
절차: [`references/film-opening.md`](references/film-opening.md).

## 모션그래픽 오프닝 — 새로 추가

![오프닝 영상의 다섯 장면과 이어지는 덱의 첫 3D 장면](docs/images/opening-sample.jpg)

*소리가 있는 11초 샘플의 장면입니다: [`examples/opening/sample-small.mp4`](examples/opening/sample-small.mp4). 오프닝은 이해를 돕기
위해 정확히 해마다 4배로 그렸고, 이어지는 덱은 실제 추세인 약 4~5배로 적습니다.*

mp4라면 무엇이든 덱의 첫 장면이 될 수 있습니다. `film_to_deck.py --title ""`로 심으면 영상이 나오는 동안 덱의 글자를 숨기고, 영상이
절반쯤 사라진 뒤에 다음 자막을 띄웁니다. 그래서 두 글자가 겹치지 않습니다. 이 방식에서는 HTML 안의 영상에 소리가 없습니다. 같은 파일을
`deck_record.py --lead`에 주면 그 소리를 mp4 맨 앞에 넣고, 장면 효과음·배경 음악과 함께 섞습니다.

```bash
python3 scripts/film/film_to_deck.py examples/opening/opening.mp4 assets/baseline.html deck.html --title ""
python3 scripts/deck_record.py deck.html out.mp4 --vt --seconds 11 --sfx --lead examples/opening/opening.mp4
```

**자유·심플 모드 덱**은 덱마다 엔진이 다릅니다. 그래서 덱 코드는 건드리지 않고 첫 장면 앞에서 영상을 틉니다. 영상이 사라질 때까지
덱의 시계를 멈춰 두므로 첫 장면은 처음부터 나옵니다. 키를 누르거나 클릭하면 영상을 건너뜁니다.

```bash
python3 scripts/film/film_to_deck.py clip.mp4 deck.html deck.opening.html
```

**한계:** 오프닝 영상 자체는 이 스킬이 만들지 않습니다. 샘플은 별도의 모션그래픽 도구로, 코드로 그렸습니다. HTML로 직접 발표할
때는 오프닝 소리가 안 난다고 보는 편이 맞습니다. 기준 모드 덱은 소리가 없고, 다른 덱은 Chrome이 기본으로 음소거합니다. 영상 만들 때의 요령:
[`references/film-opening.md`](references/film-opening.md#motion-graphics-opening).

## 스크롤 필름 — 새로 추가

![같은 페이지의 네 위치. 스크롤할수록 카메라가 공장 안쪽으로 들어감](docs/images/scroll-film-sample.jpg)

*실제 페이지: [한국어](https://kims6305-bjk.github.io/cinematic/ko.html) · [English](https://kims6305-bjk.github.io/cinematic/).*

짧은 영상을 스크롤에 맞춰 움직이는 웹페이지로 만듭니다. 프로젝트, 제품, 장소를 소개하는 첫 화면에 맞습니다. Python이 영상을 미리
그림으로 뽑아 두고, 페이지는 스크롤 위치에 맞는 그림을 보여 줍니다. JavaScript 라이브러리도, 다른 서버로 보내는 요청도 없습니다.
JavaScript가 꺼져 있거나 그림을 못 불러와도 글과 링크는 모두 읽을 수 있습니다.

```bash
python3 scripts/scrollfilm/scroll_film.py FILM.mp4 page.json OUT_DIR
```

**한계:** 영상 자체는 만들지 않습니다. 5초 샘플이 PC에서 약 8.8MB, 폰에서 약 3.9MB라 매일 여는 화면에는 맞지 않습니다. macOS의
헤드리스 Chrome에서만 시험했고 Safari, Firefox, 실제 폰에서는 아직 돌려 보지 않았습니다. 설정과 확인할 것:
[`references/scroll-film.md`](references/scroll-film.md).

## 3D 다큐 — 새로 추가

![청계천 예시 영상의 여덟 장면](docs/images/doc3d-sample.jpg)

*예시 영상의 장면입니다. 1958년에 본격적으로 덮이기 시작해 2005년에 다시 열린 서울 청계천 이야기입니다. 50초 영상:
[`examples/doc3d/sample-small.mp4`](examples/doc3d/sample-small.mp4) · 사실과 출처:
[`examples/doc3d/facts.md`](examples/doc3d/facts.md). 가족은 지어낸 인물이고, 건물 모습은 실제 고증이 아닙니다.*

한 장소가 어떻게 변해 왔는지 보여 주는 세로 영상입니다. 3D 장소 하나가 세월에 따라 바뀌고, 만화풍 인물이 그 안에서 살아가며,
컷은 내레이션에 맞춰 넘어갑니다. 다른 모드와 달리 결과물은 덱이 아니라 mp4입니다.

![만드는 순서: 음성부터, 장소는 하나, 컷은 데이터로, 정지 화면 먼저, 브라우저가 mp4로](docs/images/doc3d-flow.ko.png)

화면에 나오는 것은 전부 코드입니다. 내려받은 3D 모델도, AI가 생성한 그림도 없습니다. Chrome이 직접 영상을 인코딩해서 50초짜리를
M4 맥에서 약 70초에 뽑습니다. 새 작품을 만드는 시간은 훨씬 깁니다. 예시는 첫 판과 두 번의 수정에 에이전트가 한 시간 반쯤 걸렸습니다.

**한계:** 지금까지 만든 작품은 한 편이고, macOS와 Chrome에서만 돌려 봤습니다. 주제마다 장소를 코드로 새로 지어야 합니다. 인물에
주름이나 시대 의상은 없습니다. 음성 스크립트는 애플 실리콘 맥이 필요하며, 다른 환경에서는 직접 녹음한 음성을 쓰면 됩니다. 절차와
처음에 틀렸던 것들: [`references/doc3d.md`](references/doc3d.md).

## 구도 카드

![밤 창고의 화물 로봇이라는 한 장면을 열두 구도로 그린 그림](docs/images/shot-cards.jpg)

*같은 문장에 카드 열두 장을 하나씩 적용해 한 장씩 뽑은 AI 생성 이미지입니다. 로봇 모양은 그림마다 달라지므로 구도와 빛만
비교하세요.*

장면을 먼저 만들고 구도를 나중에 잡으면 주인공이 화면 한가운데에 놓이기 쉽습니다. 카드 열두 장은 구도, 빛, 카메라 움직임을
쉬운 말로 적어 둔 것입니다. 가장 중요한 두세 장면을 서로 다른 카드 세 장으로 미리 그려 보고, 하나를 고르면 그 카메라를 3D
장면에 옮깁니다.

![대역 인물 하나를 열두 카메라로 찍은 three.js 화면](docs/images/shot-board.jpg)

*같은 열두 구도를 실제 three.js 카메라로 옮긴 판입니다. [`scripts/shots/board.html`](scripts/shots/board.html)을 Chrome에서
열면 됩니다. 이미지 모델이 없어도 되고, 밖으로 보내는 것도 없습니다.*

**한계:** 카드마다 한 장면으로 시험했고, 약했던 네 장은 문구를 고쳐 한 번 더 시험했습니다. 이미지 모델은 구도를 따르지만 비율까지
정확히 맞추지는 못합니다. 미리 그려 보면 완성된 덱이 더 좋아지는지는 아직 재지 않았습니다. 절차와 카드:
[`references/shot-cards.md`](references/shot-cards.md).

## 준비물

- 스킬을 읽는 에이전트(Claude Code, Hermes 등)
- Chrome 또는 Edge. 자동으로 못 찾으면 환경변수 `CHROME`에 실행 파일 경로를 넣습니다.
- Python 3.9 이상과 `pip install pillow websocket-client`
- ffmpeg(mp4 녹화, 영화형 오프닝, 스크롤 필름, 3D 다큐에만)
- Node.js 20 이상(3D 다큐에만. `npm install`이 three.js, esbuild, puppeteer-core를 받습니다)
- 애플 실리콘 맥과 Blender 5.3(영화형 오프닝을 렌더할 때만)
- macOS(`scripts/ocr.swift`에만 필요, 다른 OS는 다른 OCR 사용)
- 자유 모드: 본인 계정으로 로그인한 Claude Code CLI와 bash

## 설치

이 폴더를 에이전트의 스킬 폴더에 `cinematic-html-deck`이라는 이름으로 복사합니다.

```bash
git clone https://github.com/kims6305-bjk/cinematic-html-deck.git
cp -R cinematic-html-deck ~/.claude/skills/cinematic-html-deck          # Claude Code
cp -R cinematic-html-deck ~/.hermes/skills/cinematic-html-deck          # Hermes
```

잘 되는지 확인:

```bash
cd ~/.claude/skills/cinematic-html-deck
python3 scripts/deck_verify.py assets/baseline.html 12 --cinematic --out /tmp/shots
# → ALL PASS (12/12)
```

## 사용법

에이전트에게 평소 말로 요청하면 됩니다. 모드는 세 가지이고, **자유 모드를 추천합니다.** 기준 모드는 함께 들어
있는 시연용 덱에서 출발하기 때문에 그 덱의 엔진·모습·호흡이 결과물에 남습니다. 자유 모드는 내 사실 목록만
가지고 시작합니다. 한 시간짜리 실행이 부담되거나 단계마다 직접 확인하고 싶을 때 기준 모드를, 보는 사람이 볼거리보다 요점을 원할 때
새 심플 모드를 고르세요.

### 기준 모드 — 비용이 적음, 들어 있는 덱에서 출발

> "이 보고서로 시네마틱 덱 만들어 줘. 10장, 월요일 회의용."

에이전트가 하는 일:

1. 장면 목록(자막 / 화면에서 일어나는 일 / 노트 태그)을 먼저 글로 쓰고, 핵심 두세 장면은 구도 그림과 함께 보여 줍니다.
2. 표지와 색 방향 세 가지를 제시하고 고르게 합니다.
3. 1·2장을 먼저 만들어 도입부가 깨지는 전환을 기준 덱과 비교한 뒤, 통과하면 나머지를 만듭니다.
4. 기계 검사를 돌리고 약한 장면부터 라운드 단위로 다듬습니다.
5. HTML을 전달하고, 요청했으면 mp4도 만듭니다.

`assets/baseline.html` 안의 엔진(렌더러, 셰이더 전환, 카메라 패럴랙스, 발표자 노트, 오버뷰, 키 조작)을 그대로
쓰고 데이터와 장면 코드만 새로 씁니다.

### 자유 모드 — 추천

> "자유 모드로. 자료는 이거야. 소리까지 넣어서 최고로 만들어 줘."

기준 모드는 모델을 기존 엔진에 묶어 둡니다. 자유 모드는 반대입니다. **사실만 고정하고 나머지는 전부 열어
둡니다.** 장면 수, 이야기, 비유, 그래픽, 전환, 소리를 모델이 정하고, 엔진도 직접 짜고, 자기 프레임을 찍어 보며
다듬습니다. 높은 추론 강도로 끊지 않고 한 번 실행합니다.

실행 순서:

1. **`facts.md`** — 에이전트가 자료를 주제별 사실 목록으로 다시 씁니다. 자막 문장이 아닙니다. 자막을 주면 예전
   장면 구성이 닻이 됩니다. "미확정", "가정" 같은 유보 문구는 해당 숫자 옆에 붙여 둡니다.
2. **`brief.md`** — [`templates/free-mode-brief.md`](templates/free-mode-brief.md)를 복사한 것. 고정하는 건 다섯
   가지뿐입니다: 사실 불변, 오프라인 파일 하나, 검사에 필요한 URL 규약, 이미 거절한 취향, "이 폴더 안에서만,
   웹 접근 금지".
3. **격리된 실행 폴더** — `facts.md`, `brief.md`, `vendor/`, `fonts/`(`assets/`에서 복사)를 넣습니다. 에이전트
   규칙이 있는 프로젝트 밖이어야 합니다. 안에 두면 그 규칙이 실행에 섞입니다.
4. **질문 하나.** 덱을 짧은 영상으로 열지 에이전트가 묻습니다. `OPENING`에 `no`나 mp4 경로를 넣어야 실행기가 시작합니다. mp4를
   넣으면 `deck.opening.html`도 만들어집니다.
5. **한 번 실행:**
   ```bash
   cd /path/to/run-folder
   OPENING=no CLAUDE_EXTRA="--effort xhigh --disallowedTools WebSearch WebFetch" \
     bash ~/.claude/skills/cinematic-html-deck/scripts/run_free_mode.sh brief.md lane
   ```
6. **검증** — 전 장면이 렌더되는지 보고, 중간·끝 프레임을 찍어 화면의 모든 숫자를 `facts.md`와 양방향으로
   대조합니다(없던 숫자가 생겼는지, 사실이 화면에 안 나왔는지).

지금까지 돌린 두 번의 결과:

| 사실 목록 | 시간 | 턴 | 결과 |
|---|---|---|---|
| 약 4 KB | 52분 | 77 | 14장면, 자동재생 약 318초, 합성 소리 |
| 약 16 KB | 91분 | 173 | 15장면 |

두 덱 모두 보는 사람이 채택했습니다. 표본이 두 건이라 다른 주제의 품질은 알 수 없습니다. 한 번 실행에 구독
주간 한도가 눈에 띄게 줄어들므로, 스킬은 에이전트에게 예상 소모를 먼저 말하고 승인을 받게 합니다.

> **경고.** `run_free_mode.sh`는 아무도 지켜보지 않아도 파일을 쓰고 헤드리스 Chrome을 띄울 수 있도록
> `--permission-mode bypassPermissions`로 CLI를 실행합니다. 건드려도 되는 것만 들어 있는 폴더에서만 돌리세요.
> 기밀 자료라면 위 명령처럼 웹 도구를 끕니다.

자세한 내용: [`references/free-mode.md`](references/free-mode.md). OpenAI 호환 로컬 27B–32B 모델(`dsh`,
`hermes`, 커스텀 `claude`)로 실행하려면 [`references/local-models.md`](references/local-models.md)와
`scripts/run_local_mode.sh`를 참고하세요.

### 심플 모드 — 빠르게, 요점만

> "심플 모드, 3d로. 이 보고서에서 중요한 서너 가지만."

자유 모드 지시문 대신 [`templates/simple-mode-brief.md`](templates/simple-mode-brief.md)를 채우고 `Look:`에
`flat`·`3d`·`cinematic` 중 하나를 적은 뒤, 같은 방법으로 `--effort high`를 주어 실행합니다. 검사도 같습니다.
`3d`가 슬라이드처럼 보이는데 자유 모드까지는 필요 없을 때 `cinematic`을 고르세요.
자세한 내용: [`references/simple-mode.md`](references/simple-mode.md).

### 덱 재생

HTML을 Chrome에서 엽니다. `→`/`Space` 다음, `←` 이전, `N` 발표자 노트, `O` 오버뷰, `A` 자동재생, `F` 전체화면.
URL 파라미터: `?scene=3`은 3장을 열고 `?auto=1`은 자동재생합니다.

## 스크립트

| 명령 | 검사하거나 만드는 것 |
|---|---|
| `python3 scripts/deck_verify.py DECK.html N [--cinematic] [--start K] [--seek S] [--beat B] [--gpu] [--out DIR]` | 장면당 프레임 하나. 빈 화면, 브라우저 실패, 콘솔 오류가 있으면 실패 |
| `python3 scripts/deck_autoplay.py DECK.html [--gpu]` | `?auto=1`을 실시간으로 재생. 순서, 장면별 시간, 끝에서 멈추는지 확인 |
| `python3 scripts/mobile_shots.py DECK.html OUT_DIR scene [scene …]` | 세로 412×915, 가로 915×412 프레임 |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 [--seconds 60] [--size 1600x900] [--gpu]` | 자동재생 mp4(ffmpeg 필요) |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --seconds 8 [--fps 30]` | 가상 시계로 녹화. 렌더가 느려도 프레임·길이가 정확 |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --sub 4` | 최종본용 움직임 번짐. 180° 셔터 안에서 4번 찍어 한 프레임으로 평균. 움직이는 조각만 번지고 멈춘 글자는 선명함. 녹화는 약 4배 걸림(기준 덱 10초, `--gpu`: 63초 → 270초) |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --sfx [--bed music.wav]` | 장면 전환에 휙, 자막 비트에 틱 소리를 넣고 -14 LUFS 목표·-1.5 dBFS 리미터(ffmpeg 합성음, 설치 없음). 보이저 덱 30초 실측 -15.8 LUFS / -1.9 dBFS: [`examples/voyager/sample-sfx.mp4`](examples/voyager/sample-sfx.mp4). 덱 자체 WebAudio는 녹음 안 됨 |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --lead OPENING.mp4` | 오프닝 영상의 소리를 0초부터 넣음. `--sfx` 없이도 되고, `--bed`는 그 뒤에 시작 |
| `python3 scripts/promo/qc.py check\|log\|promote …` | 홍보영상 퀄 루프: 하드 게이트, 챔피언 대비 블라인드 시트, 승률, 승격 |
| `python3 scripts/poster/build_poster.py check\|build\|still\|sheet DIR` | 포스터 모드: 레이어 게이트(정렬·투명도·전 레이어), 컴포지션, 정지 PNG, 키프레임 시트 |
| `scripts/film/film.sh still\|regrade\|video\|check PATH` | 영화형 오프닝: 한 프레임, 재렌더 없는 색 보정, 이어 하기 되는 영상, 프레임 검사(macOS, Blender 5.3) |
| `python3 scripts/film/film_to_deck.py FILM.mp4 DECK.html OUT.html --title "…"` | mp4로 덱을 엶. 기준 엔진 덱은 첫 장면이 되고(영상에 글자가 있으면 `--title ""`), 다른 덱은 앞에 붙음(`--title` 없이) |
| `python3 scripts/scrollfilm/scroll_film.py FILM.mp4 page.json OUT_DIR` | 스크롤 필름: 스크롤에 맞춰 영상이 움직이는 웹페이지. 같은 폴더의 `test_scroll_film.py`가 Chrome에서 검사 |
| `scripts/doc3d/` 사본에서 `node shoot.mjs`, `node test.mjs`, `node export.mjs film.mp4` | 3D 다큐: 정지 화면, 검사(일부러 망가뜨린 경우가 걸리는지까지), mp4 |
| `python3 scripts/doc3d/motion_check.py FILM.mp4 0,2.5,…` | 3D 다큐: 완성 영상의 깜빡임, 튐, 멈춘 구간 |
| `python3 scripts/doc3d/make_vo.py script.json` | 3D 다큐: 로컬 음성과 단어별 시각(애플 실리콘) |
| `scripts/shots/board.html` (Chrome으로 열기, `?card=3`은 한 장만) | 구도 카드: 장면에 옮겨 쓸 시작 카메라 열두 개 |
| `python3 scripts/cues_to_md.py scenes.js out.md` | 교정용으로 자막·노트 추출 |
| `swift scripts/ocr.swift shot_*.png` | 캡처에서 글자와 위치 읽기(macOS) |
| `OPENING=no bash scripts/run_free_mode.sh brief.md lane [model]` | 자유 모드·심플 모드 한 번 실행. 오프닝을 붙이려면 `OPENING=clip.mp4`. `lane.log`, `lane.err`, `lane.done` 생성 |
| `OPENING=no bash scripts/run_local_mode.sh brief.md lane [dsh\|hermes\|claude]` | 로컬 모델용 자유 모드 러너(새 세션 재시도 및 외부 자동 검증 포함) |

![같은 프레임을 움직임 번짐 없이, 있게 녹화한 비교](docs/images/motion-blur.jpg)

*기준 덱의 같은 프레임입니다. 왼쪽은 `--vt`만, 오른쪽은 `--sub 4`를 더한 것입니다(일부 확대). 아주 빠른 조각은 겹이 보일 수 있습니다. 횟수를 늘리면 줄어들겠지만 4번만 시험했습니다. `window.__deck.state`가 있는 덱은 장면이 바뀔 때 앞 화면이 섞이지 않고, 없는 덱은 한 프레임이 섞일 수 있습니다.*

스크립트는 덱이 지켜야 하는 작은 규약(`?scene`, `?beat`, `?seek`, `?auto`, `window.__deck`)에 의존합니다.
규약은 [`SKILL.md`](SKILL.md)에 적혀 있습니다.

## 한계

- 기계 검사 통과는 덱이 렌더되고 숫자가 맞는다는 뜻입니다. 보기 좋다는 뜻이 아닙니다. 소리는 모델이 아예
  확인할 수 없습니다. 그 판정은 사람 몫입니다.
- 헤드리스 Chrome은 소프트웨어 렌더라 느립니다. 시간에 민감한 검사는 데스크톱 세션에서 `--gpu`가 필요할 수 있습니다.
  무거운 자유 모드 덱은 `deck_verify.py`의 장면당 40초 제한을 넘길 수 있습니다. `--start K`로 몇 장면씩 나눠
  확인하고, 시간 초과가 난 장면은 `--gpu`로 다시 찍으세요.
- 장면은 16:9 기준입니다. 폰 세로 화면에서는 라벨이 작아지거나 잘립니다.
- 들어 있는 기준 덱은 three.js와 글꼴을 CDN에서 불러옵니다. 오프라인용으로 만드는 덱은 `assets/vendor/`의
  번들을 넣고 글꼴을 심습니다.
- 자유 모드 결과는 실행마다 다릅니다. 공개된 지시문은 macOS에서 새로 내려받은 사본으로 한 번 돌려 봤습니다
  (Opus, 공개 사실 약 50개, 한국어). 91분이 걸렸고, 16장면 1.2MB 오프라인 덱이 기계 검사를 모두 통과했습니다.
  다만 눈으로 보니 몇 장면에서 선이 글자를 가로질렀습니다. 지시문의 가독성 문장은 그 뒤에 추가했습니다.
  이 문장을 넣고 Windows 11에서 한 번 더 돌렸을 때(69분, 18장면, 2.2MB) 같은 검사를 `--gpu`로 통과했지만, 적어도
  한 장면에서는 여전히 선이 글자 뒤를 지나갔습니다. 한 번씩 돌린 결과라 이 문장의 효과를 잰 것은 아닙니다.

## AI 에이전트용

[`SKILL.md`](SKILL.md)를 먼저 읽습니다. 빌드 지시문, 서사 규칙, 품질 게이트, 자유 모드는
[`references/`](references/)에 있습니다.

## 라이선스와 고지

Copyright © 2026 kims6305-bjk. All rights reserved.

이 스킬은 개인·교육·연구 등 비상업 목적으로 설치하고 쓰고 고칠 수 있으며, GitHub에서 포크할 수 있습니다. 만든 덱은 만든
사람의 것입니다. **사전 서면 허락 없는 상업적 이용, GitHub 포크 밖의 재배포, 재판매, AI 학습용 수집과 이용은 금지합니다.**
소스를 공개하지만 오픈소스 라이선스는 아닙니다. 전체 조건은
[`LICENSE`](LICENSE)에 있습니다. 제3자 구성요소(three.js, Pretendard, Noto Serif KR)는 각자의 라이선스를
따릅니다: [`NOTICE`](NOTICE).
