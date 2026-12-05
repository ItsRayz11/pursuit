# Pursuit — Design + Implementation Plan

> **For agentic workers:** execute natively, task by task, ticking boxes as you go. This file is the tracker.
> Sources (read-only reference): `../_sources/{LeadFlow,Leads-Gen,web3-career-hub,web3-job-scraper}`.

**Goal:** One public web app, *Pursuit*, that merges LeadFlow, Leads-Gen, web3-career-hub and web3-job-scraper into a single product with two modes — **Find work** and **Find clients** — over one shared hiring-signal feed.

**Architecture:** LeadFlow is the base (Next.js 16.4 App Router, React 19.3, Neon Postgres + Drizzle, Better Auth, Vitest, Playwright). Its singleton workspace becomes multi-tenant. Leads-Gen connectors/scoring/AI and Career Hub job sources/document tools are ported onto Drizzle. A job application is stored as a `lead` with `kind='application'`, so LeadFlow's follow-up engine, activities, notifications and insights serve both modes with mode-specific labels.

**Tech stack:** Next 16.4.5, React 19.3, TypeScript, Drizzle 0.45 + @neondatabase/serverless, Better Auth 1.7, zod 4, lucide-react, Tailwind 4 (existing hand-written CSS tokens kept), Vitest, Playwright. No new UI framework.

## 1. Why (from the owner)

- Solve real problems, not collect apps in one place. Useful to the owner's team now, built to industry standard so the public can use it.
- Anyone can use it **without connecting anything**: upload a CSV/Excel/Sheet export and work. Automation is optional: bring your own API keys, or use platform keys under a cap.
- The four source repos will be deleted later, so nothing valuable may be lost in the merge.

## 2. Goals / non-goals / anti-goals

Goals
- Two modes behind one login: **Work** (jobs feed, saved jobs, application tracker with follow-ups, career profile, CV / cover letter / ATS / Apply kit) and **Clients** (discover, leads with score, follow-ups, pipeline, team, insights, outreach drafts, Google Sheets sync).
- Shared: **Signals** feed (every hiring post from 19 job sources + ATS boards + Telegram), import (CSV/XLSX, column mapping, preview, dedupe), keys (BYOK encrypted, platform keys capped per day), notifications, settings.
- Public sign-up with a standard flow: register → (verify email when an email provider is configured) → onboarding (pick mode, name workspace) → app. Login, forgot/reset password, optional Google sign-in, invitations to team workspaces.
- **Admin panel** (platform owner only): users, workspaces, usage of platform AI, signal source health, run ingest, disable/enable a user.
- Real-time feel: signals refresh on schedule and on demand; discovery runs stream progress (SSE); due follow-ups appear as notifications.

Non-goals (this build)
- Billing/payments. Native mobile apps. Web3 wallet login. Scholarships page (ported only if time permits; job seekers' core flow comes first).

Anti-goals
- Breaking the live LeadFlow deployment (separate repo + separate DB; nothing pushed to ItsRayz11/LeadFlow).
- Fabricated data shown as real (demo data must be labelled; connectors report honest zeros/errors).
- Secrets in git. Platform keys exposed to the browser.

## 3. Constraints

- Repo: new public `ItsRayz11/pursuit`. Database: new Neon project `pursuit` in the connected Neon org.
- Old Vercel projects live on Vercel accounts not logged in here → env values are copied by the owner (manual step list).
- `TOKEN_ENCRYPTION_KEY` (AES-256-GCM) encrypts BYOK keys and Google refresh tokens.
- Respect `prefers-reduced-motion`; touch targets ≥ 44 px; WCAG AA contrast in light and dark.

## 4. Approaches considered

1. **LeadFlow as base, port the rest (chosen).** Newest stack, working auth/roles/invites, tested follow-up engine and Sheets sync. Cost: Leads-Gen's Supabase queries rewritten to Drizzle.
2. Fresh app, port all four. Cleanest, but re-does finished, tested auth and sync work.
3. Keep apps separate under one domain. Fast, but separate logins and data — the shared signal feed and "one post, two uses" are impossible.

## 5. Design decisions

**Tenancy.** Drop `workspace.singleton`. Sign-up creates the user + a personal workspace (role admin). Invites add a user to another workspace. A user can belong to several workspaces; the active one is a cookie `pursuit_ws` validated against membership (fallback: first membership). `user.platformRole` (`'user' | 'admin'`): the user whose email equals `OWNER_EMAIL` becomes `admin` once that address is verified; without an email provider the first admin is claimed at `/admin-claim` with `OWNER_CLAIM_SECRET`. `user.disabledAt` blocks sign-in.

**Modes.** `workspace.settings.mode` default and a per-user cookie `pursuit_mode` (`work` | `clients`). Nav shows mode switch; each mode has its own nav set. Overview page (`/`) shows the active mode's "Today".

**Lead kinds.** `lead.kind` enum `client | application` (default `client`). Status labels by kind:

| status | client | application |
|---|---|---|
| new | New | Saved |
| contacted | Contacted | Applied |
| interested | Interested | Interviewing |
| proposal_sent | Proposal sent | Final round |
| converted | Converted | Offer |
| not_interested | Not interested | Rejected |
| no_response | No response | Ghosted |
| cold | Cold | Withdrawn |

New lead columns: `kind`, `company`, `companyDomain`, `website`, `title` (role / opportunity), `location`, `score` int, `tier` text, `vertical` text, `signalId` uuid → signal, `notes` text. Every existing query is filtered by kind where the page is mode-specific.

**Signals.** Global table `signal` (not workspace-scoped): `id, source, externalId, title, company, companyDomain, location, workType, sector, salary, skills text[], description, url, postedAt, firstSeenAt, lastSeenAt, raw jsonb`, unique `(source, externalId)`. Producers: `lib/signals/sources/*` (port of Career Hub `lib/jobs.ts` — 19 feeds; Leads-Gen greenhouse/lever/ashby/cryptojobslist/hackernews/web3career), `/api/ingest/signals` (bearer `INGEST_SECRET`) for the Telegram worker. Refresh: `refreshSignals()` called by worker tick (at most every 30 min via `ingest_run` table lock) and by admin "Run now". Consumers: Work → Jobs feed (search, sector, work type, source filters; Save → creates `application` lead; Apply kit). Clients → Discover (companies hiring, grouped by company with role count and score; "Add as lead" → `client` lead, scored with Leads-Gen vertical1 rules).

**Scoring.** Port `workers/scoring/*` (pure) to `lib/scoring/*`. Discovery score input built from signal(s) per company.

**Discovery runs.** `discovery_run` table per workspace (`status, counts jsonb, startedAt, finishedAt`). `/api/discover/run` streams SSE: per-source start/finish, leads added. Paid/live connectors (twitterapi.io, Serper maps, Apollo/Hunter/Prospeo/PDL enrichment, AI live search) are gated by the workspace's key (BYOK) and self-disable with an honest note.

**AI.** `lib/ai/*` = Leads-Gen provider callers (OpenAI, Anthropic, Google, OpenRouter, AgentRouter). Key resolution per workspace: BYOK key (`provider_key` table, encrypted) → platform env key if `PLATFORM_AI_DAILY_LIMIT` not exceeded (`ai_usage` table counts calls per workspace per day) → error telling the user what to do. Use cases: `cv`, `cover_letter`, `ats`, `apply_kit`, `outreach`, `qualify`, `insight`, `import_map`. Default Anthropic model `claude-sonnet-5-5`, OpenAI `gpt-5-mini`, Google `gemini-3.6-flash` (overridable per key row).

**Career profile.** `career_profile` table per user (`data jsonb` with profile, experiences, education, skills, certifications, projects — Career Hub's `lib/storage.ts` shapes). One-time "import from this browser" button migrates Career Hub localStorage if present (same origin unlikely → also JSON paste/upload).

**Documents.** `document` table (`userId, workspaceId, kind cv|cover_letter|resume|ats_report, title, content, jobSignalId?, leadId?, createdAt`). Generator UI ported from Career Hub `DocumentGenerator.tsx`; ATS checker from `ats-checker`.

**Import.** `/import`: upload CSV or XLSX (XLSX parsed server-side with `read-excel-file`, small and MIT; CSV with `csv-parse`). Pick target (client leads or applications), auto-map columns by header synonyms (port `lib/import-fields.ts` + LeadFlow `sheetparse` normalisers), preview 10 rows, dedupe by email/phone/company+title, import, report created/updated/skipped. Export CSV of current lead list.

**Auth flow.** `/register` (name, email, password ≥ 10 with strength meter, show/hide, terms checkbox), `/login` (email/password, Google if configured, "Forgot password"), `/forgot-password`, `/reset-password?token=`, `/verify-email` notice, `/onboarding` (mode + workspace name + timezone), `/accept?token=` (invites, kept). Email via Resend HTTP API when `RESEND_API_KEY` set; otherwise verification is not required and reset links are logged server-side (dev) and the page says email is unavailable. Better Auth rate limiting enabled.

**Admin panel** `/admin` (platformRole admin only, 404 otherwise): stats (users, workspaces, leads, applications, signals, AI calls today), users table (search, disable/enable, make admin), workspaces table, signal sources (last run, count, errors, "Run now"), AI usage by workspace (7 days), audit log.

**Public pages.** `/` for signed-out visitors = landing page (what it does for each side, live signal count + 6 latest postings from the real feed, CTA). Signed-in `/` = Today. `/jobs/public` is not exposed (feed requires sign-in to keep scraping costs bounded). Privacy + terms pages (short, plain).

**Visual direction.** Keep LeadFlow's restrained glass system (tokens in `globals.css`), rename brand, add mode accent: Work = indigo-blue `#3156d3` (dark `#8aa4ff`), Clients = LeadFlow teal. No decorative gradients beyond the existing two soft background blobs; Lucide icons only; no emoji labels; no looping animations.

**Telegram.** `workers/telegram/scraper.js` (port of web3-job-scraper) posts matches to `/api/ingest/signals`; GitHub Action `telegram-signals.yml` daily with `TG_*`, `APP_URL`, `INGEST_SECRET` secrets.

**Schedules.** Keep `.github/workflows/worker-tick.yml` (every 5 min → `/api/worker/tick`, now also refreshes signals when stale). `vercel.json` daily cron kept as backup.

## 6. Left to the builder

Copy and microcopy, exact layouts, which Career Hub feeds to drop if dead, index tuning, test fixture contents.

---

## Global constraints

- Node ≥ 22. Next `16.4.5`, React `19.3.0` (as in LeadFlow).
- Every workspace-owned query filters by `workspaceId`; every user-owned row by `userId`.
- Server-only secrets: `DATABASE_URL, BETTER_AUTH_SECRET, TOKEN_ENCRYPTION_KEY, CRON_SECRET, INGEST_SECRET, RESEND_API_KEY, *_API_KEY, GOOGLE_*`. Only `NEXT_PUBLIC_APP_NAME` may be public.
- Brand: "Pursuit". Tagline: "Find work. Find clients. Never miss a follow-up."

## Review focus

1. A user in workspace A must never read or write workspace B's leads, tasks, keys, documents (test: cross-tenant read via server action returns not found).
2. Import of a messy CSV (BOM, semicolons, blank rows, duplicate emails, 5,000 rows) must not crash and must report skipped rows (test in `lib/import/*.test.ts`).
3. A job source that times out or returns HTML must not fail the whole refresh (test: `refreshSignals` with one throwing source still stores others and records the error).
4. Platform AI cap: the call after the limit is refused with a clear message, BYOK still works (test in `lib/ai/keys.test.ts`).
5. Disabled user cannot sign in, and a non-admin gets 404 on `/admin` (e2e).

---

## Status (1 December 2026)

Built and tested: everything in Tasks 0-10 below, with these deviations:

- **Database for development and tests** is a local PostgreSQL 17 (`npm run db:local`, embedded-postgres): the development PC network blocks AWS, so Neon cannot be reached from it. Production stays on Neon (project `pursuit`, aws-ap-southeast-1) and is migrated by `vercel-build`.
- **Discovery** uses the shared, continuously refreshed signal feed plus on-the-fly scoring (Discover > Hiring now). Leads-Gen's other connectors are ported (5 December 2026) as Discover > Search the web: Hacker News (free), AI live web search (Claude, OpenAI or Gemini, through the same own-key-then-shared-allowance rules as the writing tools), Google Maps through Serper or Decodo, and Quora through Firecrawl. Each run is a `discovery_run` row; nothing becomes a lead until the user adds it; 20 runs per workspace per 24 hours. Contact lookup (Hunter, Prospeo, People Data Labs, Apollo) is the Find contacts panel on a client lead, and keeps only provider-verified emails. Paid keys are per workspace (Settings > Data keys, encrypted in `provider_key`); there are no platform keys for them.
- **Career Hub extras** are ported (5 December 2026): Opportunities (collaboration posts filtered from the feed, plus a new Telegram collab-channels source; curated ambassador programs; curated grants and scholarships, trackable as applications), Documents > Prompt library (also a Style choice in the writer), Documents > AI writing check, Import from LinkedIn on Career profile, and the Assistant (conversation kept in the browser tab only). Twitter/X agency signals from Leads-Gen stay unported: the X hiring-posts source already covers the paid twitterapi.io path.
- **Google Sheets sync** (from LeadFlow) works as before but needs platform-admin approval per workspace (shared service account).
- **Email** (verification, password reset, invite emails) is wired to Resend and is off until RESEND_API_KEY and EMAIL_FROM are set.

Tests: 266 unit + integration (Vitest), 85 end-to-end (Playwright, production build, phone/tablet/desktop).

## Tasks

### Task 0: Repo + database bootstrap
- [x] Rename package to `pursuit`, brand strings LeadFlow → Pursuit, update README, `.env.example`.
- [x] Create Neon project `pursuit` (main branch for app, `e2e` branch for tests), write `.env.local` / `.env.staging` (git-ignored).
- [x] `npm install`, `npx tsc --noEmit`, `npx vitest run` green on the untouched base.
- [x] `git init`, first commit "chore: start Pursuit from LeadFlow".

### Task 1: Multi-tenant schema + auth
Files: `src/db/schema.ts`, `src/lib/auth.ts`, `src/lib/session.ts`, `src/lib/workspace.ts` (new), `src/app/setup/*` (delete), `src/app/(app)/layout.tsx`, drizzle migration.
- [x] Schema: drop `workspace.singleton`; add `user.platformRole text default 'user'`, `user.disabledAt`; lead columns + `lead_kind` enum (section 5); tables `signal`, `ingest_run`, `discovery_run`, `provider_key`, `ai_usage`, `career_profile`, `document`, `saved_signal`.
- [x] Better Auth: open sign-up; `after` hook creates personal workspace + admin membership in a tx, or claims invite when `x-invite-token` is valid; sets `platformRole='admin'` when email = `OWNER_EMAIL` and verified (or via `/admin-claim`); `before` session hook rejects disabled users; password reset + verification via `lib/email.ts`; Google social provider when env present; rate limit on.
- [x] `getCtx()` resolves active workspace from `pursuit_ws` cookie → membership; adds `mode`, `platformRole`. `switchWorkspace(id)` + `setMode(mode)` server actions.
- [x] Tests: `src/lib/workspace.int.test.ts` — sign-up makes workspace; invite joins second workspace; cross-tenant `getLead` returns null.

### Task 2: Auth pages + onboarding + landing
Files: `src/app/(auth)/{login,register,forgot-password,reset-password,verify-email}/page.tsx`, `src/app/onboarding/page.tsx`, `src/app/(marketing)/page.tsx` + `privacy`, `terms`, `src/components/auth/*`.
- [x] Forms with labels, inline errors, password strength + reveal, autocomplete attributes, loading states, `aria-live` errors.
- [x] Landing page with real signal stats.
- [x] e2e: register → onboarding → Today; logout → login; forgot password page renders.

### Task 3: Mode shell + navigation
Files: `src/components/Nav.tsx`, `src/components/ModeSwitch.tsx`, `src/components/WorkspaceSwitch.tsx`, `src/app/(app)/page.tsx`, `src/lib/labels.ts`.
- [x] `statusLabel(kind, status)`; nav sets per mode; mobile tab bar per mode (5 items).
- [x] Today page per mode (Clients = LeadFlow overview; Work = applications due, new matching jobs, recent documents).
- [x] Existing leads/followups/insights filter `kind='client'` in Clients mode and `kind='application'` in Work mode (`scope(c)` gains kind).

### Task 4: Signals ingest
Files: `src/lib/signals/{sources/*.ts,refresh.ts,normalize.ts,types.ts}`, `src/app/api/ingest/signals/route.ts`, worker tick update.
- [x] Port Career Hub `lib/jobs.ts` sources + Leads-Gen ATS/RSS connectors into `SignalSource { name; fetch(): Promise<SignalInput[]> }`, 15 s timeout each.
- [x] `refreshSignals({force})` → upsert by `(source, externalId)`, record per-source result in `ingest_run`.
- [x] Tests: `normalize.test.ts`, `refresh.int.test.ts` (throwing source isolated).

### Task 5: Work mode
Files: `src/app/(app)/jobs/*`, `src/app/(app)/applications/*` (reuses leads views with kind), `src/app/(app)/profile/*`, `src/app/(app)/documents/*`, `src/app/(app)/tools/{ats,cover-letter,cv}/*`, `src/lib/career/*`.
- [x] Jobs feed with filters + pagination; Save → application lead (+ follow-up schedule "apply by" / "nudge after 6 days").
- [x] Career profile editor (port shapes), JSON import/export.
- [x] Generators + ATS checker via `lib/ai`; Apply kit on a saved job = tailored CV + cover letter + ATS score, saved as documents.

### Task 6: Clients mode additions
Files: `src/app/(app)/discover/*`, `src/app/api/discover/run/route.ts`, `src/lib/scoring/*`, `src/lib/discovery/*`, lead detail additions (score breakdown, outreach draft).
- [x] Discover: companies hiring (grouped signals, score), filters, Add as lead; Run discovery (SSE) with gated paid connectors.
- [x] Outreach draft + qualify via `lib/ai`.

### Task 7: Keys, AI usage, import/export
Files: `src/lib/crypto.ts`, `src/lib/ai/*`, `src/app/(app)/settings/keys/*`, `src/app/(app)/import/*`, `src/lib/import/*`, `src/app/(app)/leads/export/route.ts`.
- [x] BYOK CRUD (masked display, test connection), platform cap.
- [x] Import wizard (CSV + XLSX) for clients/applications; export CSV.
- [x] Tests per Review focus 2 and 4.

### Task 8: Admin panel
Files: `src/app/admin/*`, `src/lib/admin.ts`.
- [x] Stats, users (disable/enable/promote), workspaces, sources (+Run now), AI usage, audit. 404 for non-admins.

### Task 9: Telegram worker + workflows
Files: `workers/telegram/*`, `.github/workflows/{telegram-signals,worker-tick,ci}.yml`.

### Task 10: Cross-check, test, ship
- [x] `tsc`, eslint, vitest, Playwright e2e (desktop 1440 + phone 375), Lighthouse mobile on landing + login.
- [x] Review pass (code-review agents), fix findings; Gitleaks dir scan; `npm audit`.
- [x] Real-browser walkthrough of both modes with real signals; screenshots.
- [x] Commit, create `ItsRayz11/pursuit` (public), push.
- [x] Hand-off list of manual steps.
