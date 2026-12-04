# Engineering Standards

Every pipeline agent reads this document before working. Plans must account for it, implementations must follow it, and review findings may cite its sections. Accessibility is omitted: the code has no consistent rule to cite.

**Stack:** TypeScript, Next.js 16 App Router, Tailwind 4, Neon Postgres (a `pg` pool for session resolution and position sync, the Neon Data API/PostgREST for everything else), SGAuth (`@nusgaops/sgauth` for sessions, its product API for position holders and Slack identity), Resend, Upstash rate limiting, Slack, next-pwa. Tests use Vitest with in-process PGlite. Deployed on Vercel. (`package.json`, `README.md`)

## 1. Architecture

- `app/` holds routes. `app/(dashboard)/` is the signed-in app, `app/api/` its endpoints, `app/display/` the kiosk pages. Everything that is not a route lives in `lib/`: DB clients, authorization, email, domain logic. *(observed: `README.md`, `lib/`, `app/`)*
- A route handler stays thin and delegates shared writes to `lib/`, so every entry point does exactly the same thing. Example: `/api/cancellation-requests` and Slack `/chambers-cancel` both call `fileCancellationRequest`. *(observed: `app/api/cancellation-requests/route.ts`, `lib/cancellation-request.ts`)*
- Use the client named `db` (`lib/db/data-api.ts`) directly. Do not add new `const adminSupabase = db` or `supabase = db` aliases; existing ones are cleaned up when you touch the file, never in a sweep. *(decided; 60 files carry the alias today)*
- Find who holds a position with `lib/office-holders.ts`, which asks SGAuth live. Do not read `users.sgauth_position_keys` for it: that is only as fresh as each person's last sign-in. *(decided)*
- Behaviour behind a flag must leave the flag-off path unchanged. *(observed: `REGISTRAR_SPACES_ENABLED`)*

## 2. Data and integrity

- Schema changes are numbered SQL files in `db/neon/`. Each file's header says what it changes and how to undo it, and ships with the code that needs it. After applying one, refresh the Neon Data API schema cache. `supabase/migrations/` is history only. *(observed: `README.md`, `db/neon/`)*
- Dates are Boston calendar days (`booking_date`, `occurrence_date`, `session_date`). Decide "today" only through `lib/app-zone.ts`. *(observed: `README.md`, `lib/app-zone.ts`)*
- Tests build a real in-process Postgres from the actual migrations (`tests/helpers/db.ts`). Update its migration list when a change needs a new one. *(observed)*

## 3. Security

- Access is decided in application code; RLS is deny-by-default with only the server's own policy. Every API route checks the caller itself. *(observed: `README.md`)*
- A route that gates on a role or scope uses `getAuthedUserWithLiveRoles`. Plain `getAuthedUser` is only for identity-only reads, with the reason in a comment. *(decided; identity-only today: `me/login-state`, `onboarding/state`, `registrar-spaces`)*
- Mutating routes call `checkRateLimit(user.id)` after authenticating. *(observed: 46 routes)*
- Public machine endpoints authenticate by secret: `CRON_SECRET` for cron, the signing secret for Slack, `DISPLAY_KEY` for kiosks. They fail closed when the secret is unset. *(observed: `app/api/cron/slack-reminders/route.ts`, `proxy.ts`)*
- Mail goes through `lib/resend.ts` only. Outside `VERCEL_ENV=production` every recipient is rewritten. *(observed)*
- The proxy is a redirect for people, not a lock. Never rely on it for authorization. *(observed: `proxy.ts`)*

## 4. User-facing completeness

- Failures return `NextResponse.json({ error }, { status })`; 401 means unauthenticated, 429 rate-limited. *(observed: ~480 sites)*
- Client reads of JSON use `getJson`/`getJsonArray` (`lib/fetch-json.ts`). Where "request failed" differs from "nothing here", handle the response explicitly with an error state instead. *(observed)*
- New dashboard routes ship a `loading.tsx` and `error.tsx`, or an equivalent skeleton and error state (`app/_components/skeleton.tsx`). *(proposed and approved; none exist today)*

## 5. Performance

- Session checks happen in the server layout, not in a client guard. Read live roles only on routes that decide something, not on hot read paths. *(observed: `app/(dashboard)/layout.tsx`, `lib/authorization.ts`)*

## 6. Quality bar

- `strict` TypeScript. Lint is `eslint-config-next` core-web-vitals plus TypeScript; build is `next build --webpack`. *(observed: `tsconfig.json`, `eslint.config.mjs`)*
- Comments explain *why*, not what; a decision that looks odd earns a comment. *(observed: `README.md`, codebase-wide)*
- Validate request bodies (shape and types) before use; do not destructure `await request.json()` unchecked in new routes. *(proposed and approved; none validate today)*
- A bug fix adds a regression test in `tests/` where the logic is testable without UI. *(proposed and approved)*

## 7. Pre-pull-request self-check

- [ ] `npm run lint`, `npm test`, and `npm run build` pass (the configured checks).
- [ ] Every new or changed route authenticates, and uses live roles if it gates on a role.
- [ ] Mutating routes rate-limit; machine endpoints verify their secret and fail closed.
- [ ] No new `adminSupabase`/`supabase = db` alias; no new `any` (16 today).
- [ ] Dates use `lib/app-zone.ts`, not server or viewer local time.
- [ ] Schema change: numbered `db/neon/` file with header and undo, and the test-helper migration list is updated.
- [ ] Anything that sends email goes through `lib/resend.ts`.
- [ ] New request bodies are validated; new dashboard routes have loading and error states.
- [ ] Bug fix includes a regression test.
- [ ] PR targets `dev`, is labelled, and links the issue with `Closes #N`.
