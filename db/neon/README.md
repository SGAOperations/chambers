# Chambers on Neon

Issue #136. Chambers' schema on Neon, and how previews and migrations work. The move from Supabase is done; its copy and cutover scripts are in git history.

| File | What it is |
|---|---|
| `0001_baseline.sql` | Production `public` schema, generated from the live Supabase catalog on 2026-09-17. Foreign keys to `auth.users` are repointed at `public.users`. It has no row-level security policies or Supabase helper functions; RLS is enabled with no policies, so it defaults to deny. |
| `0002_better_auth.sql` | Better Auth on top: three columns on `users`, plus `auth_sessions`, `auth_accounts` and `auth_verifications`. All of it but the lower-case email check is dropped again by `0024_drop_legacy_auth.sql`, since sign-in is SGAuth's. |
| `0003_data_api_server_role.sql` | The `chambers_server` role the server's Data API tokens use: full access to app tables, none to `auth_*`. |
| `after-data-api.sql` | Run on each branch once its Data API is enabled. |

## Previews

Vercel previews need a database, and Neon's Vercel integration automates only half of one. It creates a database branch per git branch and writes `DATABASE_URL` and `DATABASE_URL_UNPOOLED` for it -- but Chambers reaches everything except login through the Data API, whose URL, JWKS provider, `after-data-api.sql` and schema-cache refresh are all per branch and none of them automated. Left half-configured, login (which uses the pool) and every query (which uses the Data API) end up on **different databases**.

So previews point at one long-lived Neon branch, set up once, rather than a branch per PR.

**One-time setup**

1. In Neon, create a branch named `preview` from `main`.
2. Enable its Data API: **Postgres database -> Data API**, with **Use Managed Better Auth** and **Grant public schema access** both unchecked. (Managed Better Auth is Neon's own auth product; Chambers signs in through SGAuth.)
3. Under the Data API's **Settings**, choose **Other Provider** and set the JWKS URL to `https://chambers.northeasternsga.com/data-api-jwks.json` -- the *test* key (`chambers-server-8918b495`), not `data-api-jwks-production.json`. Production trusts only the production key, and nothing else ever trusts it.
4. Run `db/neon/after-data-api.sql` against the branch, then **Refresh schema cache**.
5. In the Neon integration's settings on Vercel, **turn off automatic branch creation**. Otherwise it keeps writing a branch-scoped `DATABASE_URL` that overrides the Preview values below, and the split brain comes back.
6. Set these on Vercel for the **Preview** environment, unscoped to any branch:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | the `preview` branch's **pooled** string |
   | `DATABASE_URL_UNPOOLED` | its direct string |
   | `NEON_DATA_API_URL` | the `preview` branch's Data API URL |
   | `DATA_API_PRIVATE_JWK` | the **test** private key, matching `public/data-api-jwks.json` |
   | `SGAUTH_URL`, `SGAUTH_PRODUCT_API_KEY` | SGAuth's origin and a product key for it. Without the key, office holders, the landing page's names and Slack identity all come up empty |
   | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | production's are fine; **without them every API route 500s**, because `Ratelimit.limit()` throws on the first call |
   | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | production's are fine: outside production `lib/resend.ts` rewrites every recipient |
   | `PREVIEW_EMAIL_RECIPIENT` | your own address, or leave empty to withhold email entirely |
   | `CSC_EMAIL` | a test address. Required outside production, deliberately, so no preview can mail CSC |

   Leave `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` and `CRON_SECRET` Production-only unless a preview is meant to post into real channels.

**Per PR**

Nothing. A PR that adds a schema file has it applied to the preview branch by its own preview build (see "Migrations" below).

## Migrations

Every Vercel build starts with `scripts/neon/migrate.mjs` (`npm run build`), so a deploy brings the database it deploys against up to date before the new code goes live. Preview builds migrate the shared `preview` branch, and Production builds migrate production.

- **What it applies:** every numbered `db/neon/NNNN_*.sql` file not yet in `public.schema_migrations`, in filename order. Each file runs in its own transaction with its record row, so a file that fails rolls back, fails the build, and leaves the live deployment as it was.
- **Then it refreshes** the branch's Data API schema cache through the Neon API. This runs on every migrating build, so a build that failed after migrating is put right by the next one.
- **First run on an existing database:** there's no record yet, so it works out which files are already applied from the schema itself (`BASELINE_PROBES` in `scripts/neon/migrate-core.mjs`) and records those as `baseline`. If an earlier file is missing under a later one, it stops instead of guessing.
- **Only on Vercel.** CI's build and a local `npm run build` skip it.
- **Never edit an applied file.** It will not run again, and the runner warns that its checksum changed. Write a new file instead.
- **A new file needs no probe.** Probes exist only for files that predate the record (0001–0023).

Set these on Vercel, separately for **Production** and **Preview**:

| Variable | Value |
|---|---|
| `DATABASE_URL_UNPOOLED` | the branch's **direct** string (already set where the Neon integration wrote it). The advisory lock that keeps two builds from migrating at once needs a session of its own, so not the pooled string. |
| `NEON_API_KEY` | a Neon API key |
| `NEON_PROJECT_ID` | the Neon project id |
| `NEON_BRANCH_ID` | the id (`br-...`) of the branch that environment's `DATABASE_URL_UNPOOLED` points at |
| `NEON_DATA_API_DATABASE` | only if the database isn't `neondb` |

Without the `NEON_*` values, a build that applied a file fails at the refresh step. The migration is already in, so refresh the cache in the console or set the values and redeploy.

To check or migrate from a laptop:

```bash
MIGRATE_DATABASE_URL="$NEON_UNPOOLED_URL" npm run migrate:status
```

```bash
MIGRATE_DATABASE_URL="$NEON_UNPOOLED_URL" npm run migrate
```

`apply-file.mjs` still works for one-off SQL, but anything it applies by hand is not recorded. Use it only for files outside the numbered sequence, such as `after-data-api.sql`.

Every command in this file is bash. On Windows, PowerShell has no inline `VAR=value command` form -- it reads the whole thing as a command name -- so set the variable first, and quote the connection string singly or its `&` is parsed as the call operator:

```powershell
$env:MIGRATE_DATABASE_URL = '<connection string>'
npm run migrate:status
```

Every preview shares this one database, so two PRs with conflicting migrations can tread on each other, and data one PR writes is visible to the next. When a PR genuinely needs isolation, branch by hand and override `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `NEON_DATA_API_URL` for that deployment alone.

**Never** point Preview at production's `NEON_DATA_API_URL` or `DATA_API_PRIVATE_JWK`. That key mints `chambers_server` tokens and is as sensitive as the database password (`lib/db/data-api.ts`); scoping it to Preview gives unreviewed branch code full read and write on production, and leaks it into somewhere much easier to read.
