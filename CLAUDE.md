# SOP Gap Finder

## What this is
A demo app for a logistics and rider-ops team at a food delivery company. It keeps SOPs current from how cases are actually solved, and answers ops questions in Slack. Users are internal ops, fleet, rider supply, payouts and fraud teams. NOT customer support. All data is fictional mock data. Never claim it is real Zomato data.

## Problem
SOPs go stale. Real fixes happen in Slack threads and never reach the SOP. Ops people ask around, cities act differently, knowledge leaves with seniors.

## Tech stack
- Node.js (v22) and Next.js for everything: scripts, pipeline, web app, Slack bot. No Python.
- Supabase Postgres for data. Scripts connect with `SUPABASE_DB_URL` from `.env` (using the `pg` package).

## Data (Supabase Postgres)
Tables loaded from sop-gap-finder-tables.xlsx, keys in SCHEMA.md:
- sops (16), sop_steps (54), threads (26), messages (105), tickets (26), demo_queries (7)
- tickets.slack_thread_id links to threads.thread_id. tickets.sop_id links to sops.sop_id. Status is closed or reopened.
Later tables: case_steps (extracted actions per case), deviations, sop_proposals (draft updates and approval status), sop_versions.

## Pipeline
1. Link: connect each closed ticket and its Slack thread to its SOP.
2. Extract: use an AI model to turn each thread into the actual steps taken.
3. Compare: match extracted steps with SOP steps and record deviations.
4. Detect gap: group deviations by meaning (AI clustering per SOP, not by exact wording). A cluster is a gap when enough non-reopened cases share it. "Enough" is a setting in `lib/config.js` (not hardcoded): the lower of 3 cases or 60% of that SOP's cases (`GAP_MIN_CASES`, `GAP_MIN_SHARE`). Reopened cases do not count toward the threshold. They are shown as "failed fix", because a reopened case is evidence the deviation did not work. A gap that has a failed fix is flagged **contested**, and its draft must include the limit or condition that made the fix fail (for example the Rs 500 finance-review limit in thread A5).
5. Draft: AI writes the new SOP step, old step vs new step. All evidence quotes (thread ID, message ID, quote) are attached by code from the deviations table, never written by the model. Contested gaps also carry the failed-fix case.
6. Approve: a human approves, edits or rejects. Approve creates a new SOP version with a change note. Reject stores the reason so it is not suggested again.
7. Ask: a Slack /ask bot answers with the SOP steps, the 3 closest past cases, and a note when practice differs from the SOP.

## Web app
- Run analysis button (clears old results, reruns the pipeline) and Reset data button.
- Pipeline view: boxes for each stage with live counts, for example 26 threads read, 4 gaps found.
- Gaps page: each gap with evidence threads, Approve, Edit, Reject.
- Ask page: same answers as the Slack bot, as a fallback.

## Rules
- Keep code simple and readable. Small files, clear names.
- Secrets only in .env, never in code or git.
- The answer key is not in the data and must never be put in the tool.
- Show sources (thread and SOP IDs) with every AI answer.
- Build in stages, and after each stage tell me how to test it.

## Stages
1. Load data
2. Extract and compare
3. Gap detection and drafts
4. Web app with pipeline view
5. Slack seeding and /ask bot

## Live connections (Stage 5, added 2026-12-05)
- SOPs: one Google Doc per SOP, steps are lines like `S1 — text` (step ID = SOP ID + label, so IDs stay stable). Tickets: a Google Sheet with the same columns as the tickets table. Both go through one Google Apps Script web app (`google/Code.template.gs`, generated into `google/Code.gs` by `npm run make-google-script`, secret token in `.env`). No Google Cloud project.
- Approve writes the change into the doc (modify and replace edit the step line, insert_after adds a line, a change-log line is appended). The database update is committed first. If the doc write fails, `doc_status` is `failed` and the Gaps card has a retry. A docs sync skips any SOP whose approved change has not reached its doc.
- Slack: `npm run slack-seed` posts the 26 threads once (`slack_seed` maps Slack ts to our IDs), `npm run sync -- slack` reads edits and new replies back, `npm run slack-bot` runs `/ask` over Socket Mode (no public URL).
- Hosted (Vercel): set `HOSTED=1` (Run analysis and Reset are local only) and `ADMIN_KEY` (writes need it). Only the owner uses the buttons.
- `snapshot` and `restore` cover the analysis tables, not `slack_seed` or `sources`.

## Known weak spots (re-check after the gemini-3.5-flash re-run)
Stage 1 to 3 were run with a mix of models: 21 threads extracted by gemini-3.5-flash, 5 by flash-lite, and compare, group and draft all on gemini-3.5-flash-lite (the flash daily quota was used up). Re-run on gemini-3.5-flash and re-check:
1. **SOP-03 split.** The "incentive broadcast first" practice (C1, C2, C3, C4) is split into two clusters of 2 cases, so it stays below the threshold of 3. Check whether the stronger model merges them. Do not tune the prompt for SOP-03 specifically.
2. **B4 support.** In the SOP-02-S1 gap ("surge before the 2-hour wait"), the B4-M02 quote ("Surge 1.5x live for Hebbal and Yelahanka... keeping orders on") does not mention the 2-hour wait, yet the support check passed it. The gap still has B1, B2 and B5 without it. Check whether B4 is dismissed.
3. **D2 and D4 central-queue claim.** In the SOP-06-S2 gap ("local reinstatement without central queue"), the D2-M04 and D4-M02 quotes show a local reinstatement but do not say the central queue was bypassed. Check that these two still hold, because without them the gap has only D1 (below the threshold of 3).

**Status: the full flash re-run is deferred (not worth it).** An attempt on 2026-12-05 hit the free-tier limit (20 requests a day per model). After the restore to the `before-flash` snapshot the cached flash answers are gone, so a full re-run is about 46 calls (5 extract, 26 compare, about 11 group, 4 draft), roughly three days of free quota. Decision: re-run only the group step on flash (about 11 calls, one day), since all three weak spots are group-step problems (clustering and the support check). `.env` keeps extract on gemini-3.5-flash (the 21 cached threads used it) and compare and draft on gemini-3.5-flash-lite. Fallback state: `npm run restore -- demo-baseline`.

**Rule for the flash group result:** it is final. Keep it unless it loses a real gap through a bad dismissal (a quote that does show the behaviour gets dismissed). If that happens, tell the user and let them decide on `npm run restore -- demo-baseline`. Do not tune prompts to get a nicer result, and do not pick between runs by which one looks better.

**Decision (2026-12-05): keep the SOP-06-S4 gap.** After the flash group re-run, the old SOP-06-S2 claim ("local reinstatement without the central queue") is gone, because D1-M02 was dismissed as silent. D1, D2 and D4 now form a gap at SOP-06-S4 ("Reinstate a rider only on central approval"). The quotes show a local lead reinstating with a warning, but no thread (D1, D2, D4) says central approval was skipped. It is an inference, kept because a local reinstatement conflicts with "only on central approval" and the rule above says the flash result is final. Be ready to explain this if asked. Final-state snapshot: `npm run restore -- flash-final`.

How to re-run: set GEMINI_COMPARE_MODEL, GEMINI_GROUP_MODEL and GEMINI_DRAFT_MODEL to gemini-3.5-flash in .env, then `npm run extract`, `npm run compare -- --force`, `npm run group -- --force`, `npm run gaps`, `npm run draft -- --force`, `npm run show-gaps`.
