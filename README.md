# SOP Gap Finder

A demo for a logistics and rider-ops team. It keeps SOPs current from how cases are actually solved in Slack, and answers ops questions with the SOP, the closest past cases, and a note when practice differs from the SOP.

> **All data is fictional mock data.** Nothing here is real Zomato data, and it is not affiliated with Zomato. Rider names, IDs, amounts and threads are made up.

## The problem
SOPs go stale. Real fixes happen in Slack threads and never reach the SOP. People ask around, cities do things differently, and knowledge leaves with seniors.

## What it does
1. **Connect:** SOPs live in Google Docs (one doc per SOP), tickets in a Google Sheet, threads in a Slack channel. A Sources page syncs each one.
2. **Extract:** an AI model turns each Slack thread into the steps that were actually taken.
3. **Compare:** extracted steps are matched against the SOP steps. Differences are recorded as deviations, each with a quote from the thread.
4. **Detect gaps:** deviations are grouped by meaning. A support check drops any deviation whose quote does not show the claimed behaviour. A cluster is a gap when enough non-reopened cases share it (the lower of 3 cases or 60% of that SOP's cases).
5. **Draft:** the AI writes the new SOP step. **All evidence quotes are attached by code from the database, never written by the model.**
6. **Approve:** a person approves, edits or rejects. Approve saves a new SOP version and writes the change into the Google Doc. Reject needs a reason and is remembered.
7. **Ask:** the `/ask` Slack bot and the Ask page answer from the current SOP, the 3 closest cases and any practice gap, with SOP and thread IDs as sources.

**Failed fixes.** A reopened case counts as evidence that a deviation did not work. It does not count toward the threshold, and the gap is flagged **contested**, with the limit that made the fix fail (for example the Rs 500 finance-review limit in thread A5).

## Trust rules
- Evidence quotes come from the database, not from the model.
- The support check dismisses quotes that are silent or contradict the claim (10 deviations dismissed in the current data).
- The Ask summary is optional. If the model cites an ID that is not in the answer's sources, the summary is thrown away. Without AI (quota hit), the answer still works.
- Every answer shows its sources.

## Stack
Node.js 22, Next.js (App Router), Supabase Postgres (`pg`), Gemini API (flash and flash-lite), Slack Bolt (Socket Mode), Google Apps Script for Docs and Sheets. No Python.

## Setup
```
npm install
cp .env.example .env     # fill in the values
npm run setup-db         # creates the tables
npm run load             # loads sop-gap-finder-tables.xlsx
npm run check            # data checks
npm run dev              # http://localhost:3000
```
Run order if starting from empty: `npm run extract`, `compare`, `group`, `gaps`, `draft`, or press **Run analysis** on the Pipeline page. Saved AI answers are reused, so unchanged data makes no API calls.

### Google Docs and Sheet
1. `npm run make-google-script` writes `google/Code.gs` (it contains a secret token, and is git-ignored).
2. Paste it into a new project at script.google.com, run `setup` once, then **Deploy > New deployment > Web app** (Execute as: me, Access: anyone). The token protects it.
3. Put the web app URL in `.env` as `GOOGLE_SCRIPT_URL`.
4. **Sources > Sync now** reads the docs and sheet. **Approve** on a gap writes the change into the doc. To put all docs back to the original steps, run `resetDocs` in the Apps Script editor.

### Slack
1. Create an app from `slack/manifest.yml`, install it, and put the bot token and an app-level token (`connections:write`) in `.env`.
2. Create a public channel `#rider-ops`. `npm run slack-seed` posts the 26 demo threads once.
3. `npm run slack-bot` runs the `/ask` command (leave it running).

## Commands
| | |
|---|---|
| `npm run check`, `check-gaps`, `check-ask` | Data, gap and Ask checks (no AI calls) |
| `npm run show-gaps` | Print the gaps and drafts |
| `npm run sync -- docs|sheet|slack|all` | Pull the latest from a connection |
| `npm run snapshot -- name` / `restore -- name` | Save and put back the whole database |
| `npm run warm-ask` | Save the AI summary for the 7 demo questions |

## Known limits (honest)
- **Free-tier quota.** The Gemini free tier allows 20 flash requests a day. The demo runs on saved answers. A full re-run on flash would take about 46 calls (three days), so only the group step was re-run on flash. Extract is on flash, compare and draft on flash-lite.
- **The SOP-06-S4 gap is an inference.** Three threads show a local lead reinstating a rider with a warning, but none says central approval was skipped. It is kept on purpose and flagged here.
- **Hosted app.** The Vercel app cannot run the long analysis job. Run analysis and Reset are local only. Approve and Sync work, behind an admin key.
- **Google Docs is the source of truth for SOP text.** A sync copies doc edits into the database as a new version. Approve writes back, and a sync skips an SOP whose approved change has not reached its doc yet.
- **Not built:** redaction of personal data before AI calls, approver login and audit log, notifying SOP owners, an accuracy evaluation against an answer key (the key is deliberately not in the tool).

## Demo script (about 3 minutes)
1. **Pipeline:** six stages with live counts, models shown per stage.
2. **Sources:** Docs, Sheet and Slack, Sync now.
3. **Gaps:** open the contested SOP-01 card: old vs new step, evidence, the failed fix with the Rs 500 limit.
4. **Approve:** tick "I have read the failed fix", approve, open the Google Doc to show the change and the change log.
5. **SOPs:** version 2 and the history.
6. **Slack:** `/ask a rider says his payout is short, what do we do?` and show the answer with sources.
