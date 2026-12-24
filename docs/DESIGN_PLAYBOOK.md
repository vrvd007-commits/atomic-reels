# Design playbook for Reels

This is the rulebook the Design agent and the Design checker work from. It is written for a study account whose viewers are VCE students scrolling on a phone with the sound on. Everything here is a rule of thumb: the account's own results (`learning` in the brief) beat it whenever they disagree, once there are enough measured Reels (20 or more).

> **Gemini / ChatGPT notes.** Virren: paste what Gemini and ChatGPT teach you about short-form video design in the "Outside advice" section at the bottom. The Design agent and checker read the whole file, so anything you add there is followed. Keep each point to one line, and say where it came from.

## 1. The first second
- The picture must make sense with no sound and no context in the first second: a big headline (2 to 6 words) that names the problem or promise, visible from frame 1.
- The headline carries one orange word, the thing that matters. Never more than one accent word per headline.
- Nothing slides in during the first 0.3 seconds: motion starts after the eye has landed.

## 2. One idea at a time
- One idea on screen at any moment. A new idea replaces or builds on the last; it never competes with it.
- The picture shows what the voice is saying right now. When the voice names a thing, the thing appears (cue it to the word in `diagram-build`). If the voice says "wrong", the cross appears on "wrong".
- Show the mistake, then the fix, in that order. The mistake is red with a cross and its mark cost; the fix is green with a tick.

## 3. Text
- Large: body text never below 34px on the 1080 by 1920 canvas; headlines 120 to 160px.
- Safe zone: nothing important in the top 220px or the bottom 420px (Instagram's own buttons and caption live there) or within 72px of the sides.
- Contrast: light text on dark navy is the house look. Orange on cream is poor contrast; do not use it for small text.
- Short: cards hold at most 12 words. Maths is typeset (LaTeX), never typed with symbols.
- Captions follow the voice word by word, with the key word in orange. Never hide them behind a card.

## 4. Colour
- Only brand colours (`config/brand.json`): navy, deep navy, cream, orange, blue, good (green), bad (red). Never invent a colour.
- Each format offers variants (dark, blue, clean, navy, cream). Rotate them: never the same variant on two Reels in a row, and not the same format and variant three in a row.
- Green means right, red means wrong, orange means look here. Do not reuse them for decoration.

## 5. Motion
- Ease out, never linear: things arrive fast and settle.
- One kind of motion per Reel. Cards slide, diagrams draw, or text types; not all three.
- A beat roughly every 2 to 3 seconds: something new changes on screen. A picture frozen for more than 3 seconds loses viewers (the render check warns above 2.5 seconds and fails above 4).
- End on the closing card ("Free weekly study email" and the address) for the last 2 to 3 seconds.

## 6. Choosing a format (by what the lesson is)
- **A common mistake with a fix** (most scripts): `card-trap`.
- **A graph, a relationship, a diagram the voice builds**: `diagram-build`.
- **A worked solution, line by line**: `whiteboard-solve` (best in the experiment slot as a contrast to the cards).
- **A list of three traps or tips counted down**: `countdown-trap`.
- When none fits, ask the Format Studio for a new one rather than forcing a bad fit.

## 7. The experiment slot (every fourth Reel)
- It must change the whole feel, not just the colour: a different format, and ideally a different pace and a different colour world (for example cream board after three dark cards).
- Always write the hypothesis as something that can be wrong, and about the look ("Handwritten solving holds viewers longer than cards"), so the result teaches something.
- Run one new thing at a time. Do not change format, hook and length all at once, or the result cannot be read.

## 8. Quality bar (the Design checker's list)
1. Readable on a phone at arm's length, with the sound off.
2. The picture matches the voice, word for word.
3. No overlap, clipping, or text in the unsafe zones.
4. Distinct from the Reels before and after it.
5. On brand: colours, fonts, website pill.
6. The first second works as a thumbnail.

## Outside advice (Gemini and ChatGPT, merged 19 Dec 2026)

Where this section is stricter than sections 1 to 8, follow this section. Tags: [established] has a named source; [opinion] is working advice to be tested against the account's own results. Nothing here changes the brand palette in `config/brand.json`.

### Contrast table (measured against the brand palette, WCAG ratios; 4.5 needed for normal text, 3.0 for large text of 24px regular or 19px bold and up)
| Text colour | on navy #0C2A5E | on deep navy #081C42 | on cream #FFF9F1 |
|---|---|---|---|
| white / cream | 13 to 14 pass | 16 pass | n/a |
| orange | 5.4 pass | 6.5 pass | **2.5 FAIL** |
| good (green) | 6.1 pass | 7.3 pass | **2.2 FAIL** |
| bad (red) | 3.6 large text only | 4.3 large text only | 3.7 large text only |
| blue | **2.2 FAIL** | **2.7 FAIL** | 6.0 pass |
| navy | n/a | n/a | 13 pass |
- On cream, never use orange or green for text. Use navy for words, and orange or green only as fills, rings, ticks and pills. Red text on any background is large text only, with a cross icon beside it.
- Never use blue text on navy. [established, WCAG 1.4.3]
- Never signal right or wrong by colour alone: always add the tick or cross icon, or a label. [established, WCAG 1.4.1]

### Hooks and first second
- The first headline names the specific problem, mistake or question, never the subject alone ("Electrochemistry") and never a greeting or brand name. [opinion]
- Headline 3 to 7 words and at most 42 characters, with one dominant accent word; it repeats the spoken hook in fewer words. [opinion]
- Frame 0 already shows the headline and the main visual, with no fade-in from nothing. Keep the logo and handle out of the hook slot for the first second. [opinion]
- The voice starts within 0.35 seconds. [opinion]
- State the benefit early; do not make viewers wait for the point. [established, Meta for Business Instagram guidance]
- Spoken hook about 5 to 12 words. Avoid "Hey guys", "Welcome back", "Today we're going to learn", "In this video", and clickbait the lesson does not deliver. [opinion]

### Script and pacing
- One concept, one mistake or one technique per Reel. About 40 to 55 spoken words (the 250 character cap). [opinion]
- Rough shape of 20 to 25 seconds: 0 to 3s hook, 3 to 7s why it matters, 7 to 18s the explanation or fix, last 3 to 5s the takeaway and the newsletter pill. The payoff lands before the final seconds. [opinion]
- Short sentences. Alternate explanation, example, takeaway. Give a concrete example whenever the idea is abstract. [opinion]
- End on one memorable exam takeaway. Never end on "And that's it", "Hope that helped" or "Thanks for watching". [opinion]
- Design the Reel so it works with the sound off. [established, Meta for Business]

### Picture matches the voice
- Each visual appears when the voice first says it, not seconds before. Earlier steps stay visible if the next step needs them, but dimmed so the active step stands out. [opinion]
- Highlight only the part of the equation being discussed, not the whole line. One transformation per step. [opinion]
- Show the wrong step in red with a cross, then the corrected step in green with a tick, in identical notation, so the exact error is obvious. [opinion]
- Do not introduce several new elements at once. Allow about 2 seconds for viewers to find a newly appearing graphic. [established, Persson, Wattengard and Lilledahl 2019, LUMAT]

### Text and captions
- Body and card text at least 42px (never below 34px); hook headline 72 to 160px; captions 54 to 72px. [opinion]
- Keep important content inside x 90 to 990 and y 260 to 1500 where the template allows (the template's own safe zone in `brand.json` is the hard limit). [opinion]
- At most 12 words, or one maths expression, per card. [opinion]
- Captions: 2 to 5 words at a time, one or two lines, white, with only the one key word in orange. Do not highlight every word. Never show the full sentence on screen and a second long explanation at the same time. [opinion]
- Maths typeset properly: aligned equals signs, real minus signs, upright chemical symbols, axis and symbol labels at least 40px. [opinion]
- Graphs and diagrams: at most 2 or 3 curves or labels per frame, label intercepts and key points directly, avoid dense gridlines. Keep diagram backgrounds neutral. [opinion]

### Colour use
- One dominant ground (navy or cream), one neutral text colour, one accent (orange). Green and red only for right and wrong, never for borders, axes or decoration. Roughly 60% ground, 30% neutral, 10% accent. [opinion]
- Use lightness contrast before hue: the hook, the active step and the key curve must still stand out in greyscale. [established]
- When a frame switches between navy and cream, keep the meanings (orange focus, green correct, red error) and only adjust tint so the table above still passes. [established]
- Do not layer semi-transparent colour over busy diagrams. No one-off hex colours in templates. [opinion]

### Motion
- Something meaningful changes every 1.5 to 3.5 seconds. [opinion]
- Entrances ease out (cubic-bezier 0.22, 1, 0.36, 1) in 180 to 350ms. No bouncy overshoot on equations or chemistry structures. [opinion]
- No full-screen pans or constant background loops while a multi-term equation is being read. [opinion]

### Newsletter call to action
- Teach first, promote after. The newsletter appears only at the end, once, with one next step (the link in bio or the website pill) and one specific benefit (weekly exam tips and practice questions). Same visual treatment every time. [opinion]
- Judge Reels by average watch time and sends per reach, with likes per reach as support, and track newsletter sign-ups separately. [established, Adam Mosseri, January 2025]

### Testing the look with 4 posts a day
- Change one major thing per experiment, and write the hypothesis first. Test hook wording separately from hook visual, and caption animation separately from caption colour. [established, Sprout Social]
- Keep topic difficulty, length and script structure comparable between variations; never credit a design change for a difference that comes from the topic. [opinion]
- About 10 comparable posts per variation before a preliminary judgement; a working target, not a statistical guarantee. Do not stop early because one variation looks ahead, and do not call a winner from one viral or one flop. Repeat a promising change on new topics before adopting it. Call an unclear result inconclusive. [opinion, with sample-size and early-stopping cautions established, AAMA A/B Testing Guide]

### Colour rotation: house navy and midnight (Virren's direction, 19 Dec)
Virren wants the standard Reels to alternate between two colour worlds, and the last three posted Reels were all the house navy look.
- **House navy** (what has been posting): `navy` / `deepNavy` ground, cream text, orange accent, blue glow or grid.
- **Midnight** (reference: `Batch4_Video_4_Composite_Function_Order.mp4`): near-black ground with a faint grid (about #080D15, panels about #111728), a neon orange headline accent (about #F26423), a cyan-blue accent (about #39BBF8), monospaced-style maths, dark rounded panels for the given functions and each working step, a red circled badge for the wrong idea (for example a not-equal sign), pill-shaped takeaways (red for the trap, blue outline for the rule, orange for the habit), and the orange website pill at the end.
- **Update 21 Dec:** the rotation is now three grounds, navy, midnight and cream, per `docs/DESIGN_PRINCIPLES.md`.
- **Rule:** the Design agent alternates. Look at `already_designed_nearby` and the last posted Reels; if the Reel before this one is house navy, use midnight, and the other way round. Never two of the same world in a row. The next standard Reel after these three navy ones should be midnight.
- **How it is built:** no code change is needed. In the layout data, carry the midnight look through the format's own fields (dark ground, the two accents, panels and pills as cards). Use the closest existing variant (`dark`) as the base. If a format cannot express the look, say so in `notes` and ask the Format Studio for a midnight variant.
- **Colours:** midnight's cyan and near-black are not in `config/brand.json`. Adding them is Virren's call: until he says yes, the design checker will reject them, so use brand colours that read the same way (`deepNavy` ground, `blue` and `orange` accents) and keep the layout, panels and pills that make the look distinct.
- The 19:30 experiment slot still changes the whole look, and it should not copy whichever world the day's other Reels used.

### Not adopted, and why
- ChatGPT's suggested palette (#142B45, #E99A45, #48A77A, #D9534F): the brand palette is fixed in `config/brand.json` and every template uses it. Changing it is Virren's decision, not a design-agent choice.
- Gemini's rule that every video rotates through four fixed layouts by position (index modulo 4): standard Reels should stay recognisably one brand. Only the 19:30 experiment slot changes the whole look, as in section 7. We keep the idea of building layouts from CSS variables.
- Gemini's rule never to put orange or red text over navy without a backing pill: orange on navy passes (5.4). Red text is limited to large text with a cross, as in the table.
- ChatGPT's "test educational-only endings against newsletter endings": the account exists to grow the newsletter, so every Reel keeps its end pill for now. Revisit with data.
- Hook phrases such as "STOP MAKING THIS MISTAKE": allowed, but do not reuse the same phrase twice in a week; the hook-uniqueness rule still applies.

### Known gaps to check in the templates (not yet verified)
- `whiteboard-solve` cream variant uses orange for some text, which fails contrast on cream (2.5). Switch that text to navy.
- Frame 0 should already show the headline with no fade-in; confirm for every format.

## Clean screen (hard rule, Virren, 24 Dec)

Where this differs from anything above or below, this wins.

1. **Text never sits on text.** Not for one frame, including while things move.
2. **Text leaves when it stops being useful.** As the voice moves on, the old text goes. At most the current idea and the one before it (dimmed) stay with the headline. To move something into a used space, fade the old text out first.
3. **Short text.** Headline at most 40 characters on 2 lines; a card at most 30 characters; a tag 18; the closing pill 38; a working line 30; at most 5 cards. Say the sentence, show the key words or the maths. The checker rejects longer card-trap designs.
4. **Nothing is clipped or off screen.** Templates shrink or wrap long text, but that is a safety net, not a licence to write long text.
5. **One closing card.** The last seconds show only "Free weekly study email" and atomicacademics.com.au/study.
6. **Prove it.** Run `node src/cli.js preview <slot_key or designs.json>` and look at the sheet it prints. Any layout problem means the design is not finished.
