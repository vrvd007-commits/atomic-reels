# v0.10.0: what changed and how to set up the agents

## What changed
- The Content agent plans SCRIPTS ONLY (what is said, the draft caption, the lesson). It no longer chooses format, layout, colour or experiment fields.
- A new Design stage gives each script its look. If the Design agent does not run, plain code dresses the script from its lesson, so nothing is ever missed.
- A checker at every step:
  - Script: code rules at plan time, then the Script checker agent.
  - Design: code rules at apply time (formats, variants, brand colours, repetition), then the Design checker agent.
  - Render: the runner measures the finished video (black frames, frozen picture, dead air, clipping, pacing) and refuses to upload a bad one.
  - Post: after publishing, the runner confirms the record matches the plan.
- `docs/DESIGN_PLAYBOOK.md` holds the design rules. Paste Gemini / ChatGPT advice into its last section.

## Agents to create or change (in the claude.ai/code environment "Atomic Reels")
| Agent | Change | Schedule (Melbourne) | Prompt file |
|---|---|---|---|
| Content agent | UPDATE the prompt (scripts only) | daily 05:30 | docs/agents/content-agent.md |
| Script checker | NEW | daily 05:45 | docs/agents/script-checker-agent.md |
| Design agent | NEW | daily 05:55 | docs/agents/design-agent.md |
| Design checker | NEW | daily 06:15 | docs/agents/design-checker-agent.md |

Each prompt is the text below the line in its file. The old Content agent prompt keeps working during the change: a plan that still carries a format is accepted as already designed.
