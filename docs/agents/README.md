# The agents

| Who | What | Runs | Claude? | Prompt |
|---|---|---|---|---|
| Runner (tick) | dresses any undesigned script (fallback), renders ahead, runs the **render checker** (black frames, frozen picture, dead air, clipping, pacing) and the **post checker**, posts on schedule, retries, alerts | Mac every 5 min, GitHub every 10 min (backup) | no | n/a |
| Insights collector | pulls each Reel's numbers from Instagram, scores them, promotes or retires formats | GitHub daily 05:15 | no | n/a |
| Insights analyst | explains WHY things scored as they did; resolves experiments | daily 05:20 | yes | insights-agent.md |
| Research agent | finds new content ideas with evidence (examiner reports, Study Design, what students struggle with) for the Content agent | daily 05:00 | yes | research-agent.md |
| Content agent | plans SCRIPTS ONLY: what each Reel says, its draft caption and lesson. Never chooses the look | daily 05:30 | yes | content-agent.md |
| Script checker | reviews each script for correctness, clarity, brand and freshness; sends bad ones back | daily 05:45 | yes | script-checker-agent.md |
| Design agent | gives each script its format, layout data and colour (the look) | daily 05:55 | yes | design-agent.md |
| Design checker | looks at each design (readability, fit with the voice, variety); sends bad ones back | daily 06:15 | yes | design-checker-agent.md |
| Captions + hashtags | writes the final caption and picks 3-5 tags using what has worked | daily 06:00 | yes | captions-agent.md |
| Format Studio | invents and tests new formats ahead of need | daily 14:00 | yes | format-studio-agent.md |
| Watchdog | checks health every 3 hours, fixes only what is safe, alerts only when needed | every 3 hours | yes | watchdog-agent.md |
| **Doctor** | tells Virren WHAT broke, WHY, and the exact fix (phone-doable or not) in one phone message; works from the Mac with no model, cloud version too | Mac every 30 min, cloud 07:00, 13:00, 20:00 | Mac: no | doctor-agent.md |
| Weekly report | plain-English Sunday summary to your phone | Sundays 18:00 | yes | weekly-report-agent.md |
| **Chief of Content** | oversees every agent above: checks each ran, the pipeline is healthy and the next 24h is ready; fires the owning agent to fix gaps; sends a one-page summary to the Chief of Staff | daily 06:45 and 20:30 | yes | chief-of-content.md |

**No agent can stop a post** (see `docs/POSTING_RULES.md`). Checkers and reviewers report problems; code auto-fixes style issues once, then waives what is left: the Reel posts anyway and the phone alert says `Posted despite failed check: <reason>`. A slot with no usable script gets a safe fallback Reel. The one hard rule is maths: it must be SymPy-verified, or a different question is swapped in.

**Each step has a checker.** Script: code rules at plan time, then the Script checker agent. Design: code rules at apply time (formats, variants, brand colours, repetition), then the Design checker agent. Render and post: code checkers inside the runner, because those are measurements. A failed check blocks that step, never the others.

The pipeline keeps posting whether or not any Claude agent runs on a given day: it holds about four days of planned content, and falls back to the best active formats. Claude agents improve results; they are not needed to keep it alive.

Scheduled times are Melbourne time. Create each as a scheduled task with the prompt text below the line in its file, once the repo is on GitHub and the environment variables are set.
