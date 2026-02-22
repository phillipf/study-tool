# Revision Priority Studio

Study planner with exam countdowns, dynamic topic priority, and cloud sync.

## What This Version Includes

- Local mode (works with only browser storage).
- Cloud mode via Supabase auth + database.
- Email magic-link sign-in.
- Cross-device sync after signing in on each device.
- Optional one-click upload of startup local data to cloud.

## Project Files

- `index.html`: main UI shell.
- `styles.css`: styling.
- `app.js`: app logic, priority scoring, local/cloud data flow.
- `config.js`: Supabase URL + anon key config.
- `supabase/schema.sql`: tables, constraints, indexes, RLS policies.

## 1. Create a Supabase Project

1. In Supabase, create a new project.
2. Open SQL Editor and run `supabase/schema.sql`.
3. In Authentication settings:
   - Keep Email provider enabled.
   - Add your production URL to Site URL (for example, `https://your-app.pages.dev`).
   - Add redirect URLs for both production and local dev (for example, `http://localhost:8080` and your Pages URL).
4. In Project Settings -> API, copy:
   - Project URL
   - anon public key

## 2. Configure This App

Edit `config.js`:

```js
window.APP_CONFIG = {
  supabaseUrl: "https://YOUR_PROJECT_ID.supabase.co",
  supabaseAnonKey: "YOUR_SUPABASE_ANON_KEY"
};
```

Notes:
- The anon key is safe to include in frontend code; access is controlled by RLS policies.
- Do not place the `service_role` key in this app.

## 3. Run Locally

Serve the folder with a static server:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

Sign-in flow:
1. Enter your email in Cloud Sync.
2. Click `Send magic link`.
3. Open the email link on the same device/browser.
4. The app switches to cloud mode and loads synced data.

## 4. Deploy to Cloudflare Pages

### Option A: Git-connected deployment

1. Push this repo to GitHub.
2. In Cloudflare Pages, create a project from that repo.
3. For build settings, keep it as a static site:
   - Framework preset: `None`
   - Build command: leave empty
   - Build output directory: `.`
4. Deploy.

### Option B: Direct upload

1. In Cloudflare Pages, create a project using direct upload.
2. Upload this folder as static files.

After first deploy:
- Copy your final Pages URL and add it in Supabase Auth Site URL + Redirect URLs.
- Redeploy if you changed `config.js`.

## 5. Use Across Devices

1. Open the deployed URL on laptop and phone.
2. Sign in with the same email account on each device.
3. Data reads/writes go to Supabase and stay in sync.

## Priority Formula

Each topic gets a `0-100` priority score:

- `50%` confidence pressure from latest confidence
- `30%` recency pressure from `daysSinceLast / targetInterval`
- `20%` result pressure from latest score

`targetInterval = 2^(confidence - 1)` days, which increases interval size as confidence rises.

## Current Limitations

- No conflict resolution UI for simultaneous edits on multiple devices.
- No offline write queue yet (offline mode still works locally).
- No account/profile screen beyond magic-link auth.

## Next Code Improvements

1. Add realtime subscriptions for instant multi-device updates.
2. Add optimistic UI + retry queue for offline-first sync.
3. Add JSON export/import backup actions.
4. Add per-topic session history charts.
