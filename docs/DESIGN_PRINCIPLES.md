# Design principles for the Design agent and Design checker

Sources: colour guidance from ChatGPT and from Gemini, merged on 21 Dec 2026.
Rule strength: [established] = backed by a standard (WCAG), [opinion] = common practice, follow unless a hard rule below overrides it.
The Design agent reads this file before every design. The Design checker scores each design against it.

## Hard rules (override everything else)
1. Every Reel shows the free weekly newsletter and the address atomicacademics.com.au/study (closing pill or card). No design without it.
2. Do not repeat yesterday's look. Rotate the approved grounds (navy, midnight, cream) by video, not by adding new hues.
3. Only the account's fixed colour tokens are allowed. No one-off inline hex colours in templates.
4. Never rely on colour alone for right versus wrong. Always add a tick/cross symbol or a text label. [established, WCAG 1.4.1]
5. Text contrast at least 4.5:1 (3:1 for large text), on every ground including cream. [established, WCAG 1.4.3]

## Colour system (both sources agree)
- 60-30-10 per frame: about 60% dominant ground, 30% secondary surface and neutral text, 10% accent.
- One dominant ground per Reel, one main text colour, one accent. Navy, midnight or cream as ground.
- Define tokens once, for example: --bg-navy, --bg-midnight, --bg-cream, --accent-orange, --status-right, --status-wrong, --text-main, --text-soft.
- Suggested values from ChatGPT (use the repo's existing tokens where they already exist, and tell me if they differ): navy #142B45, white #FFFFFF, orange #E99A45, soft grey #D9DEE5, green #48A77A, red #D9534F.

## Colour meaning (consistent across every Reel)
- Orange = focus: key word, current step, warning, common mistake, exam takeaway.
- Green = correct answer, successful calculation, recommended method.
- Red = error or misconception, used sparingly, also for crossing out wrong working.
- Navy/blue = definitions and supporting information.
- White = ordinary captions. Highlight only the single most important word in orange.
- Reserve the brightest accent for the most important element. Avoid several equally strong colours competing.

## Rotation (where the sources differ, and how it is settled)
- ChatGPT: avoid new colours just to make videos look different. Gemini: swap navy to cream on video_index % 4.
- Settled: rotate only between the approved grounds. The accent and status meanings never change. On cream, adjust only lightness and tint of orange, green and red so contrast still passes.

## Contrast and saturation
- Check value (lightness) contrast before hue: the hook headline, active step and key curve must still separate in greyscale.
- Keep backgrounds low to medium saturation. Use high saturation only for active highlights, focal curves and callout badges.
- Do not layer semi-transparent coloured overlays on busy diagrams or graphs.

## Type and captions
- One font family across the account. Bold for key terms, regular for ordinary speech.
- Consistent caption position, size and line spacing. Avoid combining gradients, outlines, shadows and several text colours.

## Diagrams and equations
- Highlight the exact variable being discussed, not the whole equation.
- Orange for the step being explained, green for the final answer, red to cross out wrong working.
- Keep diagram backgrounds neutral. Use no more colours than the idea needs.

## Branding
- Same accent on the hook, the highlights and the closing card. Consistent headline placement.
- Newsletter graphics stay inside the same palette.
- Recognisable and readable beats decorative.

## Not covered yet
These sources cover colour only. Layout, motion pacing and the first-two-seconds hook design still follow docs/FORMAT_SPEC.md.

## Clean screen (hard rule, Virren, 24 Dec)

Where this differs from anything above or below, this wins.

1. **Text never sits on text.** Not for one frame, including while things move.
2. **Text leaves when it stops being useful.** As the voice moves on, the old text goes. At most the current idea and the one before it (dimmed) stay with the headline. To move something into a used space, fade the old text out first.
3. **Short text.** Headline at most 40 characters on 2 lines; a card at most 30 characters; a tag 18; the closing pill 38; a working line 30; at most 5 cards. Say the sentence, show the key words or the maths. The checker rejects longer card-trap designs.
4. **Nothing is clipped or off screen.** Templates shrink or wrap long text, but that is a safety net, not a licence to write long text.
5. **One closing card.** The last seconds show only "Free weekly study email" and atomicacademics.com.au/study.
6. **Prove it.** Run `node src/cli.js preview <slot_key or designs.json>` and look at the sheet it prints. Any layout problem means the design is not finished.
