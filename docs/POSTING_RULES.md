# Posting rules: nothing stops a post except wrong maths

**Every planned slot publishes.** No review, check or agent can hold a Reel. The runner's `tick` is the only thing that decides to publish, and its default is always "post".

## What a failed check does

| Kind of problem | What happens |
|---|---|
| **Style or content** (missing newsletter closing line, too promotional, weak hook, long script, bad caption, repeated hook or structure, a reviewer's opinion) | 1. Auto-fix **once**: a missing closing line is appended as the final spoken sentence; a missing caption address is added; stray `*` markers are removed. 2. If it still fails, it is **waived**: stored on the item as `waived_checks`, and the Reel posts anyway. The slot is never marked blocked. |
| **No usable script** (none planned, no script/caption/format, or it cannot be designed) | A **safe fallback Reel** is swapped in (`config/fallback_reels.json`, built by `src/core/fallback.js`). It is study content, ends on the newsletter line, has a valid caption and short card text, and uses a hook not used in the last 14 days. The slot is never empty. |
| **Maths answer not verified** (the ONE hard rule) | Re-verified with SymPy. If it still fails, a **different question** is swapped in (a verified maths fallback, or a study-habit fallback if SymPy is unavailable). A Reel with unverified or wrong maths is never rendered or posted. |

Old `blocked` marks left by earlier versions are released on the next runner pass and the slot posts.

## What you see

- **Phone alert for every post** (unchanged). If checks were waived it ends with `Posted despite failed check: <reason>; <reason>`.
- **Health report**: a `WAIVED_CHECKS` warning lists every upcoming or last-48h Reel that posts despite a failed check, with the reasons. The Chief of Content report shows the same list under `blocked` (name kept for compatibility; nothing in it is held).

## Who can do what

| Agent | Role | Veto? |
|---|---|---|
| Content agent | writes scripts; may improve a listed waived script before the render window | no |
| Script checker | reports problems; the code auto-fixes once and waives the rest | no |
| Design agent / Design checker | dress and review looks; a design fail sends back **once**, a second fail is waived; the code dresses any undesigned script from its lesson | no |
| Captions agent | refines the caption; a rejected caption leaves the draft in place | no |
| Chief of Content | oversees and reports; fires agents to improve things | no |
| **Posting (runner `tick`)** | the only decider; default is post | n/a |

## What this does not change

- A slot more than `backup.missedAfterMin` (90 min) late is still marked MISSED, and a Reel that fails the **render** checks (black frames, silence, spec) or the Meta API still retries, then is given up after `giveUpAfterHours`. Those are about the file or Instagram, not a review.
- `fallbackLeadHours` (default 6, in `config/slots.json`) is how close a slot with no script must be before a fallback fills it, so the Content agent keeps its chance to plan it.
