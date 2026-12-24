# How to invent a new Reel format

You (the daily Content agent) are allowed, and expected, to invent new formats. A format is one HTML file.
Nobody approves it. An automated gate (`node src/cli.js qa <id>`) decides whether it can run, and the account's
own results decide whether it stays. Read this whole file before writing one.

## 1. The contract

A template is `src/render/templates/generated/<id>.html`. It must define two functions on `window`:

    window.__init({ data, brand, durationSec })   // build the DOM. May be async.
    window.__seek(t)                              // draw the exact picture for time t (seconds). Synchronous.

The renderer never plays the page in real time. It calls `__seek(0)`, `__seek(1/30)`, `__seek(2/30)`... and
photographs each one. So:

- `__seek(t)` must be a pure function of `t` and `data`. No `setTimeout`, no `requestAnimationFrame`, no CSS
  animations or transitions, no `Date.now()`, no `Math.random()` (use a seeded generator if you need noise).
  Set styles directly from `t`. It must give the same picture whether called in order or out of order.
- No network. Everything is local. Fonts and KaTeX are already bundled (see below). Images must be inline
  (data URIs or inline SVG) or drawn with CSS/canvas/SVG.
- Include `<script src="../_shared.js"></script>` to get `window.RK`: `clamp`, `ease.out|inOut|back|lin`,
  `prog(t, a, b, easeFn)` (0..1 progress of t through [a,b]), `el(parent, tag, css, text)`, `theme(brand)`,
  `brandBar(root, brand, dark)`, `captionLayer(root, brand, track, {top})` (returns a `t => ...` updater),
  `endCard(root, brand, cta, startAt)` (returns a `t => ...` updater). Use them or ignore them.
- KaTeX: `<link rel="stylesheet" href="../../../../assets/katex/katex.min.css"><script src="../../../../assets/katex/katex.min.js"></script>`
  then `katex.render(latex, element, { throwOnError: false })`. The existing `whiteboard-solve.html` shows it in use.

`data` always contains: `hook` (string), `captions` (array of `{t0,t1,text}`, burn these in with `captionLayer`),
`cta` (`{headline, sub}`), `subjectTag`, plus whatever you put in `item.data` for this format. Document the keys
you read at the top of your template.

## 2. Hard rules (the gate checks every one of these in a real browser)

1. Canvas is 1080 x 1920. Text stays at least 48px from the left and right edges, at least 100px from the top,
   and at least 300px above the bottom (Instagram covers the bottom with the caption and buttons).
2. Text is at least 34px (maths inside `.katex` is exempt from this one but not from the margins).
3. Only brand fonts: DM Sans (body), Archivo Black (display), Kalam (handwriting). Colours: navy #0C2A5E,
   deep navy #081C42, cream #FFF9F1, orange #FF7A3D, blue #2F55D4. Take them from `brand`, not from memory.
4. The hook is visible on frame 0. The first frame is what autoplay shows. A blank opening loses people.
5. The final frames show `brand.site` (use `endCard`). Hidden or faded-out text does not count.
6. No raw maths or code characters (^ \ { } $) in plain text: render maths with KaTeX or write it in words. No two pieces of text overlap. Text hidden under an opaque panel is fine.
7. It must visibly move. A video with fewer than 3 distinct frames fails.
8. It must work for any length from 15 to 45 seconds: scale your timing from `durationSec`, do not hard-code seconds.
9. One frame must take under 1.5 seconds to draw. Keep canvas work modest.
10. Brand: the logo lockup and the site must appear. Never invent claims, prices, results or testimonials.
    Anything with maths must be a worked example you have verified (SymPy/Wolfram) before it is put in `data`.

## 3. What you are free to do

Everything else. Layout, camera moves (scale and translate a stage), split screens, fake chat threads, notebook
pages, charts and graphs drawn on canvas or SVG, particle systems with a seeded RNG, big kinetic type, a countdown,
a whiteboard, a phone screen, a no-voice text-only format, a fast-cut format, a slow ASMR writing format.
Ideas in `config/formats.json -> ideaBank` are starting points only. Prefer ideas your own results support
(see section 5) and what public research shows is working for educational short-form right now. Combine ideas.
Name the individual design elements you use (`zoom-punch`, `countdown`, `split-screen`, `typewriter`, `chat-bubbles`...)
so the system can learn which elements work across formats. Reuse existing element names where they fit.

## 4. The workflow

1. Look at the learning report: `node src/cli.js formats`. Note what is winning and what is losing, per format,
   per design element and per hook structure. Ignore anything with fewer than 3 measured videos.
2. Decide what to try. One clear hypothesis per new format ("a 3-2-1 countdown raises retention on exam-trap hooks").
3. Write `src/render/templates/generated/<id>.html` and `<id>.sample.json`:

       { "data": { "hook": "...", "captions": [...], "cta": {...}, "subjectTag": "...", ...your keys }, "durations": [15, 30, 45] }

4. Register it, then run the gate:

       node src/cli.js register <id> "<label>" "<designElement,designElement>" "<one-line idea>"
       node src/cli.js qa <id>

5. The gate cannot judge taste. Run `node src/cli.js stills <id>`, open the image it prints and LOOK at it. Fix what a
   person would notice: text that reflows as it types (render the typed part and an invisible remainder instead),
   a half-empty frame, cramped or low-contrast text, placeholder wording, anything that looks cheap or confusing.
6. If the gate fails, read the problem codes and fix the template. Up to 5 attempts. If it still fails, leave it
   as a candidate and write why in `data/state/agent_notes.md`. Never schedule a format that has not passed.
7. A passing format becomes `trial`. The experiment slot (19:30) runs each trial format 3 times. Three wins against
   the 7-day median of the same slot promotes it to `active`, and then it competes in every slot. Fewer than two wins
   in four runs retires it. You do not decide this. The numbers do.
8. Never edit or delete a template that is `active` or `trial`: write a new one with `parent` set to the old id.
   Retired formats can be read for ideas.

## 5. What counts as working

Score per video = weighted log-lift over the median of the same slot in the last 7 days: 35% retention (average
watch time / length), 25% reach, 25% shares and saves per reach, 15% follows per reach. Numbers are only used once
a video is 24 hours old. Scores are shrunk toward zero for small samples, so one lucky video cannot crown a format.
A "win" is roughly 10% better than the median.

## 6. Gate problem codes

NO_CONTRACT, INIT_FAILED, SEEK_THREW, BLANK_FRAME, STATIC, NON_DETERMINISTIC, TEXT_OUTSIDE_SIDE_MARGIN, TEXT_TOO_HIGH,
TEXT_IN_BOTTOM_UI, TEXT_TOO_SMALL, OFF_BRAND_FONT, RAW_MARKUP, TEXT_OVERLAP, MISSING_CTA, SLOW_FRAME, SLOW_RENDER,
NETWORK_REQUEST, JS_ERROR, NO_SAMPLE. Each carries the time and the text that triggered it.

## 7. Clean screen (hard rule for every new template)

- Measure text and shrink or wrap it (`RK.fit(node, { maxW, maxH, min })`); never assume a length. Never use fixed positions below text of unknown height.
- Tie text to the voice with `data.words` (`RK.cueTime(cue, words, start, end)`) and remove it once the voice has moved on. Fade old text out before anything moves into its place.
- Sample data and `qa` must include deliberately long text. A template that overlaps with long text does not ship.
- End with `RK.endCard` so the closing card is the same everywhere.
