# Public pages: design notes

The landing (`/welcome`, served at `/` for signed-out visitors), the legal pages, the 404 and the error page share one frame.

## Idea
One hiring post, read two ways: as **a job for me** (blue, `--work`) or **a lead for me** (teal, `--clients`). Then the part people skip: the follow-up schedule, step by step, until the reply.

## Sections (landing)
1. **Hero**: headline, one-line lede, "Sign up free" (the main action, `data-main-action`), live numbers (`.tally`), and the feed window (`FeedReader`) with the job/lead switch. Real posts, one per company, cached 10 min.
2. **Two ways** (`.sides` / `.way`): a small working piece of the app in each panel, demo data only.
3. **The pursuit** (`.pursuit`, night panel): `PursuitTour`. The steps scroll; the lead card stays pinned and advances (Day 0, +24 h, +48 h with manager escalation, +72 h, reply). The schedule matches `lib/schedule.ts` defaults.
4. **Plain facts** (`.plain`), **closing** call, **footer** (`PublicFoot`).

## Rules
- Colours only from tokens in `globals.css` and `public.css`. Blue means work, teal means clients, everywhere.
- The landing's dark `.btn` is scoped to `.land`; the app keeps its teal button.
- Class names on public pages must not reuse app names (`.side` and `.facts` already exist in the app CSS, which loads on every page).
- Headline and lede never start invisible (largest paint). Everything else rises once, below the fold only (`Reveal`).
- `prefers-reduced-motion`: no entrance, no sliding, the tour still changes state.
- Dark scheme: the night panel stays a raised dark surface.
- No real lead names in demo pieces.

## Shared pieces
- `src/components/PublicFrame.tsx`: `PublicNav` (`bare` on the 404, which signed-in people see) and `PublicFoot`.
- `.land.slim`: the legal pages, the 404 and the error page.
