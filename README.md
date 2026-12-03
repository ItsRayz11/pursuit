# Pursuit

Find work. Find clients. Never miss a follow-up.

Pursuit reads job boards, company career pages and public hiring channels through the day. Every hiring post is two
opportunities: a job for someone looking for work, and a lead for someone who sells to growing companies. Both sides
get the same follow-up engine, so a quiet recruiter or a quiet prospect is not the end of it.

Pursuit merges four earlier projects into one app:

| Came from | What it brought |
|---|---|
| LeadFlow | The base app: sign-in, teams and roles, the follow-up engine (first contact, 24 h, 48 h, final), insights, Google Sheets two-way sync |
| Leads-Gen | Lead discovery from hiring signals, scoring by dimension, AI outreach drafts, provider keys |
| web3-career-hub | 18 public job sources, career profile, CV / cover letter / ATS tools |
| web3-job-scraper | Telegram channel scanning (now a worker that feeds the shared feed) |

## What people can do

**Find work**: search one feed of fresh posts; save a job and it becomes an application with reminders to apply and
follow up; keep a career profile; generate an apply kit (tailored CV, cover letter and ATS match check) from real profile facts only.

**Find clients**: Discover companies hiring right now, ranked by intent, fit, evidence, freshness, contactability and
company quality, with the reasons shown; add them as leads; work the follow-up queue alone or with a team; draft outreach.

**Either way**: import CSV or Excel files with column mapping and duplicate checks, export to CSV, use your own AI key
or the shared daily allowance, invite teammates, switch between workspaces.

**Platform admin** (`/admin`): users, workspaces, job-source health, AI usage, audit log.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Postgres (Neon in production) with Drizzle · Better Auth ·
Anthropic SDK (Claude) plus OpenAI / Gemini / OpenRouter over HTTP · Vitest · Playwright.

## Run it locally

```bash
npm install
cp .env.example .env.local          # fill in the Required block
npm run db:local                    # local Postgres 17 on :5544 (keep it running)
npm run db:migrate                  # create tables
npm run signals:refresh             # optional: fill the job feed once
npm run dev                         # http://localhost:3000
```

`npm run db:local` uses the `embedded-postgres` package, so there is nothing to install and no admin rights needed.
Set `DATABASE_URL=postgres://postgres:postgres@localhost:5544/pursuit` in `.env.local`.

## Tests

```bash
npm test                                            # unit tests
INTEGRATION=1 npx vitest run                        # + database tests (needs npm run db:local; uses .env.staging)
npx playwright test                                 # end to end against a production build and the test database
```

`.env.staging` holds `DATABASE_URL=postgres://postgres:postgres@localhost:5544/pursuit_test`. The e2e suite wipes that
database at the start of every run and refuses to run against anything that is not local.

## Deploy

1. Create a Postgres database (Neon) and run `DATABASE_URL=... npm run db:migrate`.
2. Import the repository in Vercel and set the environment variables from `.env.example`. After the first deploy, sign up
   with `OWNER_EMAIL`. Without an email provider, open `/admin-claim` and enter `OWNER_CLAIM_SECRET` to become platform admin.
3. Add GitHub repository secrets `APP_URL` and `CRON_SECRET` so `.github/workflows/worker-tick.yml` calls the worker
   every 5 minutes (reminders, sheet sync, job feed). Vercel's daily cron in `vercel.json` is a backup.
4. Optional: the Telegram worker (`workers/telegram`, see its `.env.example`) runs daily from
   `.github/workflows/telegram-signals.yml` with `TG_*`, `APP_URL` and `INGEST_SECRET` secrets.

## Security notes

- Every query that reads workspace data filters by the workspace from the session; `src/test/server-actions.test.ts`
  fails the build if a server action takes an identity parameter or skips the session check.
- Saved API keys are encrypted with AES-256-GCM and only their last four characters are ever shown.
- Stored links render only when they are http(s); CSV export guards against formula injection.
- Google Sheets reads through one shared service account, so a platform admin must approve each workspace and a
  sheet cannot be connected to two workspaces.

Plan and design notes: [docs/PLAN.md](docs/PLAN.md).
