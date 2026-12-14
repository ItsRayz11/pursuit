# Deploying Pursuit on Netlify

> **Not in use.** Since 2026-12-14 Pursuit runs on Vercel (see the README's Deploy section); the Netlify site was deleted after
> its free credits ran out. If you deploy here again, do not use a Netlify scheduled function for the worker: call
> `/api/worker/tick` from cron-job.org instead, as the README describes.

Netlify builds Next.js with its OpenNext adapter automatically. `netlify.toml` in the repo sets the build command, which runs the database migrations before `next build`.

## 1. Decide where the database lives (do this first)

Netlify runs server functions in **US East, Ohio (`cmh`)** by default. Changing the region (for example to Singapore, `sin`) needs a **Pro** plan: Site configuration > Cloud compute > Functions > Region.

The Neon database `pursuit` is in Singapore. With Ohio functions and a Singapore database, every page makes several round trips across the Pacific and feels slow. Pick one:

- **Netlify free plan:** create the Neon database in **AWS US East 2 (Ohio)** instead. It has no data yet, so this costs nothing. Use that connection string as `DATABASE_URL`.
- **Netlify Pro:** keep the Singapore database and set the functions region to `sin`, then redeploy.

## 2. Create the site

1. app.netlify.com > Add new project > Import an existing project > GitHub > `ItsRayz11/pursuit`.
2. Build settings are read from `netlify.toml`. Leave them as shown.
3. Before the first deploy, add the environment variables (step 3). The build needs `DATABASE_URL` to run the migrations.

## 3. Environment variables

Site configuration > Environment variables. Set them in the UI, not in `netlify.toml`: values in the toml file are not available to server functions at runtime.

Use the list in [.env.example](../.env.example). The minimum to start:

`DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET`, `INGEST_SECRET`, `OWNER_EMAIL`, and `OWNER_CLAIM_SECRET` (32+ random characters) unless email is set up.

`BETTER_AUTH_URL` is the site address, for example `https://pursuit.netlify.app` (no trailing slash). Deploy once to learn the address, set it, then deploy again.

## 4. Scheduled work

`vercel.json` cron jobs do not run on Netlify. Pursuit does not need them there: the GitHub Action `worker-tick.yml` calls `/api/worker/tick` every 5 minutes. Add these repository secrets on GitHub (Settings > Secrets and variables > Actions):

- `APP_URL`: the Netlify address
- `CRON_SECRET`: the same value as on Netlify

For the Telegram scanner, also add `INGEST_SECRET`, `TG_API_ID`, `TG_API_HASH`, `TG_PHONE`, `TG_SESSION`.

## 5. After the first deploy

0. New Netlify projects can start with **Team login protection** on, so every visitor gets a 401 and a Netlify login page. Turn it off under Project configuration > Access & security (Visitor access) so people can sign up. Pursuit's own sign-in still protects all data.
1. Open the site and sign up with `OWNER_EMAIL`. With email set up, confirm the address and that account gets `/admin`. Without email, open `/admin-claim`, enter `OWNER_CLAIM_SECRET`, then delete that variable. The page closes for good once an admin exists.
2. In `/admin`, press **Refresh now** under Job sources and check that the sources show OK.
3. If you use Google sign-in, add `<BETTER_AUTH_URL>/api/auth/callback/google` as a redirect URI in Google Cloud.
4. Custom domain: Domain management > Add a domain. Then update `BETTER_AUTH_URL` and `APP_URL` and redeploy.

## Limits to know

- Server functions stop after 60 seconds. A feed refresh normally takes 15 to 25 seconds.
- Netlify's docs do not yet name Next.js 16 or its `proxy.ts` (the renamed middleware) explicitly. If sign-in redirects misbehave after deploy, check this first.
