# Database setup (Supabase Free)

The schema lives in `supabase/migrations/`, numbered files applied in order. [`DATABASE.md`](DATABASE.md) describes the tables, and [`supabase/README.md`](../supabase/README.md) lists every rule the database enforces.

## 1. Create the project

1. Go to supabase.com → **New project**.
2. Choose the **Free** plan and a region close to your Vercel region. Vercel defaults to `iad1` (US East), so a US East region keeps latency low.
3. Set a strong **database password** and store it in your password manager. You'll need it for migrations.
4. Wait until the project is ready.

## 2. Collect connection details

| Where in Supabase | Value | Used as |
|---|---|---|
| Project Settings → General | Project ref (also in the URL) | `SUPABASE_PROJECT_REF` |
| Project Settings → Data API | Project URL `https://<ref>.supabase.co` | `NEXT_PUBLIC_SUPABASE_URL`, GitHub `SUPABASE_URL` |
| Project Settings → API Keys | **anon / publishable** key | `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public) |
| Project Settings → API Keys | **service_role / secret** key | `SUPABASE_SERVICE_ROLE_KEY` (**secret**, server and GitHub only) |
| Account → Access Tokens | Personal access token | `SUPABASE_ACCESS_TOKEN` (migration workflow only) |

The anon key is safe in the browser *because* RLS is enabled on every table. The service-role key bypasses RLS, so never paste it into a `NEXT_PUBLIC_` variable, a client component or a committed file.

## 3. Apply migrations

All migrations are idempotent to re-apply through the CLI, which records what it has already applied. `seed.sql` uses `ON CONFLICT DO NOTHING`.

### Option A: GitHub Actions (recommended)

1. Add `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` and `SUPABASE_PROJECT_REF` to the `production` environment ([deployment step 6](DEPLOYMENT.md#6-github-actions-secrets)).
2. Go to Actions → **Database migrations** → Run workflow. Tick *dry run* first if you want to preview the changes.
3. After that, any push to `main` that changes `supabase/migrations/**` or `supabase/seed.sql` applies automatically.

### Option B: Supabase CLI

```bash
npx supabase@3.4.0 login
npx supabase@3.4.0 link --project-ref <project-ref>
npx supabase@3.4.0 db push --remote --dry-run --include-seed   # preview
npx supabase@3.4.0 db push --remote --include-seed --yes        # apply
```

> **CLI 3.x changed the default target.** `supabase db push` *without* `--remote` targets the **local** database. Hosted changes also need `--yes` (or `SUPABASE_YES`).

### Option C: SQL editor (one-off, no tooling)

Paste each file from `supabase/migrations/` into Supabase → SQL Editor, in filename order, then paste `seed.sql`. Nothing records which files were applied, so switch to Option A or B afterwards. Otherwise the CLI will try to re-apply everything: run `npx supabase@3.4.0 migration repair --remote --status applied <version>` for each file to mark them as applied.

## 4. Verify the schema

Run in the SQL editor:

```sql
-- 16 tables, all with RLS enabled (views are not listed here)
select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename;

-- 11 seeded leagues
select slug, is_active, external_id from public.leagues order by display_order;

-- Applied migrations (CLI options only)
select version from supabase_migrations.schema_migrations order by version;
```

Every row in the first query should show `rowsecurity = true`.

## 5. First administrator

After signing up on the site:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

Regular users cannot change roles, including their own: a database trigger blocks it.

## 6. Auth settings

In Authentication → URL Configuration, set the Site URL and redirect URL to your Vercel domain (see [deployment step 4](DEPLOYMENT.md#4-supabase-auth-urls)). Keep **email confirmations** on for production.

The Free plan's built-in email sender is rate-limited and meant for testing. For real users, configure your own SMTP under Authentication → SMTP Settings; free tiers from transactional email providers are enough.

## Backups

Free projects have no point-in-time recovery. Take your own dumps regularly:

```bash
npx supabase@3.4.0 db dump --remote -f backup-$(date +%F).sql               # schema
npx supabase@3.4.0 db dump --remote --data-only -f data-$(date +%F).sql   # data
```

Keep the dumps outside the repository: they contain user emails.

## Local database (optional)

`npx supabase@3.4.0 start` (needs Docker), then `npx supabase@3.4.0 db reset`, which applies migrations and the seed. Run the behaviour tests with:

```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/database_behaviour.sql
```
