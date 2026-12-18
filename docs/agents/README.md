# The agents

| Who | What | Runs | Claude? | Prompt |
|---|---|---|---|---|
| Runner (tick) | renders ahead, posts on schedule, retries, alerts | Mac every 5 min, GitHub every 10 min (backup) | no | n/a |
| Insights collector | pulls each Reel's numbers from Instagram, scores them, promotes or retires formats | GitHub daily 05:15 | no | n/a |
| Insights analyst | explains WHY things scored as they did; resolves experiments | daily 05:20 | yes | insights-agent.md |
| Content agent | decides what to make next, writes scripts and captions, hands over for checks | daily 05:30 | yes | content-agent.md |
| Captions + hashtags | writes the final caption and picks 3-5 tags using what has worked | daily 06:00 | yes | captions-agent.md |
| Format Studio | invents and tests new formats ahead of need | daily 14:00 | yes | format-studio-agent.md |
| Watchdog | checks health every 3 hours, fixes only what is safe, alerts only when needed | every 3 hours | yes | watchdog-agent.md |
| Weekly report | plain-English Sunday summary to your phone | Sundays 18:00 | yes | weekly-report-agent.md |
| **Chief of Content** | oversees every agent above: checks each ran, the pipeline is healthy and the next 24h is ready; fires the owning agent to fix gaps; sends a one-page summary to the Chief of Staff | daily 06:45 and 20:30 | yes | chief-of-content.md |

The pipeline keeps posting whether or not any Claude agent runs on a given day: it holds about four days of planned content, and falls back to the best active formats. Claude agents improve results; they are not needed to keep it alive.

Scheduled times are Melbourne time. Create each as a scheduled task with the prompt text below the line in its file, once the repo is on GitHub and the environment variables are set.
