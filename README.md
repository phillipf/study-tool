# Revision Priority Studio

Study planner with exam countdowns, dynamic topic priority, and Supabase sync.

## What This Version Includes

- Local mode (browser storage only).
- Cloud mode via Supabase Auth + Postgres.
- Email magic-link sign-in.
- Owner-only hard lock (single allowed account).
- Optional one-click upload of startup local data to cloud.

## Project Files

- `index.html`: main UI shell.
- `styles.css`: styling.
- `app.js`: app logic, priority scoring, local/cloud data flow.
- `config.js`: Supabase URL + anon key + owner UUID.
- `supabase/schema.sql`: database schema and owner-only RLS policies.
- `supabase/set-owner.sql`: sets the single allowed owner UUID.

## 1. Create a Supabase Project

1. Create a new Supabase project.
2. Open SQL Editor and run `supabase/schema.sql`.

## 2. Create Your Owner User (Only Account)

1. In Supabase: `Authentication` -> `Users`.
2. Create your account there (or invite your email).
3. Copy your user UUID from the Users table (or run this in SQL Editor):

```sql
select id, email from auth.users order by created_at desc;
```

## 3. Lock DB Access to Your UUID

1. Open `supabase/set-owner.sql`.
2. Replace `YOUR_AUTH_USER_UUID` with your real user UUID.
3. Run `supabase/set-owner.sql` in SQL Editor.

This makes `public.is_owner()` true only for your UUID, and all table policies require it.

## 4. Disable Public Signups

In Supabase Auth settings, disable signups (`disable_signup = true`).

The app also uses `shouldCreateUser: false` for OTP sign-in, so it will not auto-create users.

## 5. Configure This App

Edit `config.js`:

```js
window.APP_CONFIG = {
  supabaseUrl: "https://YOUR_PROJECT_ID.supabase.co",
  supabaseAnonKey: "YOUR_SUPABASE_ANON_KEY",
  ownerUserId: "YOUR_AUTH_USER_UUID"
};
```

Notes:
- `supabaseAnonKey` is public by design.
- Never put `service_role` in this app.
- `ownerUserId` is used for client-side guardrails; DB RLS is the real enforcement.

## 6. Local Run

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080`.

Sign-in flow:
1. Enter your owner email.
2. Click `Send magic link`.
3. Open the link on that same device/browser.
4. App enters cloud sync mode.

If a different user signs in, the app immediately signs them out and shows an access denied message.

## 7. Deploy to Cloudflare Pages

### Option A: Git-connected deployment

1. Push repo to GitHub.
2. Cloudflare Dashboard -> `Workers & Pages` -> `Create` -> `Pages`.
3. Connect repository.
4. Build settings:
   - Framework preset: `None`
   - Build command: leave empty
   - Build output directory: `.`
5. Deploy.

### Option B: Direct upload

1. Cloudflare Dashboard -> `Workers & Pages` -> create Pages project using direct upload.
2. Upload this folder as static files.

After deploy:
1. Copy your final Pages URL, for example `https://your-app.pages.dev`.
2. In Supabase Auth URL settings:
   - Site URL: your Pages URL
   - Redirect URLs: include both your Pages URL and `http://localhost:8080`

## 8. Use Across Devices

1. Open the same deployed URL on laptop and phone.
2. Sign in with the same owner email.
3. Data syncs through Supabase.

## Priority Formula

Each topic gets a `0-100` priority score:

- `50%` confidence pressure from latest confidence
- `30%` recency pressure from `daysSinceLast / targetInterval`
- `20%` result pressure from latest score

`targetInterval = 2^(confidence - 1)` days.

## Current Limitations

- No conflict resolution UI for simultaneous edits.
- No offline write queue yet (offline local mode still works).
- No realtime subscription updates yet.
