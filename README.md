# Community of Courssin Developers (CCD)

**BUILD • LEARN • INNOVATE • GROW**

Premium, responsive, GDG-inspired (layout patterns) technology community platform built with **HTML5, CSS3, and Vanilla JavaScript**. Backend services use **Supabase** (Auth/PostgreSQL/Storage/Edge Functions) and **Resend** (via Edge Functions).

## Project Structure
- `/` ,  Public pages (`index`, `about`, `membership`, `activities`, `projects`, `community`, `rewards`, `events`, `tech-cohort`, `contact`, `login`, `register`)
- `/dashboard/` ,  Authenticated member dashboard (overview, profile photo, account/password settings, membership registration/status, team, tasks, projects, discussions, achievements, rewards, notifications)
- `/admin/login` ,  Direct administrator sign-in route; normal email and Google sign-ins automatically route administrator accounts to the admin workspace
- `/admin/` ,  Admin dashboard (overview, members and approvals, batches, leadership, teams, tasks, projects, Tech Cohort, rewards, events, articles, and media)
- `/admin/events` and `/admin/content` ,  Admin-only publishing for events, organizers, volunteer positions, articles, and media
- `/events` and `/event?id=...` ,  Public event listing and published event details, including organizers and volunteer opportunities
- `/articles` ,  Publicly readable published stories and media
- `/assets/css/styles.css` ,  Global premium UI system (CCD colors)
- `/assets/js/config.js` ,  **Public** config only (`supabaseUrl`, `supabaseAnonKey`). Never add service keys.
- `/assets/js/supabase-client.js` ,  Supabase browser client helper
- `/assets/js/auth.js` ,  Login/register handlers + **Google OAuth** (`signInWithOAuth` provider `google`)
- `/assets/js/guard.js` ,  Session/role route guard for dashboard/admin
- `/assets/js/dashboard.js` ,  Member data loading, profile save, batch membership registration
- `/assets/js/admin.js` ,  Admin counts and batch management hooks
- `/supabase/schema.sql` ,  PostgreSQL schema, enums, relationships, indexes, profile trigger
- `/supabase/policies.sql` ,  RLS enablement and baseline policies (review/tighten for production)
- `/supabase/functions/registration-email/index.ts` ,  Resend confirmation + batch WhatsApp email (server-side)
- `/supabase/functions/membership/index.ts` ,  Secure WhatsApp invite retrieval for a member’s batch

## Setup (Required for Live Functionality)
1. **Create a Supabase project.** In Supabase Dashboard: Authentication, Database, Storage, Edge Functions.
2. **Run SQL:** execute `supabase/schema.sql`, then `supabase/policies.sql`, `supabase/rls_hardening.sql`, `supabase/security_hardening.sql`, `supabase/auto_approve_memberships.sql`, `supabase/homepage_and_event_speakers.sql`, and `supabase/admin_mail_audit.sql` in SQL Editor. On an existing project, apply the hardening/migration scripts after reviewing them; do not rerun schema creation to replace existing data. The membership migration requires registration to go through the capacity-safe RPC and caps each batch at 500 members (or a lower configured batch capacity). The homepage/event migration seeds editable homepage copy, adds event publication ordering, supports up to six speakers per event, and creates private event invite and attendee registration tables. The admin migration enables system mail and append-only admin audit logs.
3. **Configure Auth:**
   - Enable Email auth (and email confirmations as desired).
   - Enable **Google provider** in Supabase Auth. Add OAuth client credentials from Google Cloud Console.
   - Set the production Site URL to `https://ccdev.com.ng` and add `https://ccdev.com.ng/**` to the redirect URL allowlist. Remove localhost and preview deployment URLs from the production allowlist.
   - Set the Supabase Edge Function secret `SITE_URL` to `https://ccdev.com.ng` for login emails and security notifications.
   - Assign the initial `administrator` or `super_admin` role through a trusted project-owner operation. The public site does not provide an unauthenticated admin bootstrap flow.
4. **Frontend config:** edit `assets/js/config.js` with your **public** Supabase project URL and publishable/anon key. These are intentionally browser-visible and must be protected by RLS. Never put a service-role/secret key in this file. The static frontend does not read `.env`.
5. **Edge Functions (Resend/WhatsApp):**
   - Functions can be pasted individually in the Supabase Dashboard editor. The `event-registration` function is self-contained; paste the full `supabase/functions/event-registration/index.ts` source when deploying it there.
   - Set secrets (server-side only): `RESEND_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`.
   - For Dashboard editor deployment, paste the complete `supabase/functions/login-lockout/index.ts` file. It is self-contained and does not need the sibling `_shared` folder. Turn **Verify JWT** off for `login-lockout` only; it handles pre-login requests and validates credentials with Supabase Auth. Keep JWT verification enabled on functions that require a signed-in user.
   - For CLI deployment, run `supabase functions deploy login-lockout` from the project root; `supabase/config.toml` carries the same function-specific JWT setting.
   - System user mail is sent through `admin-secure`; configure `RESEND_API_KEY`, `RESEND_SENDER_EMAIL`, and optionally `RESEND_SENDER_NAME` before using Admin → Communications & Audit.
   - Apply `supabase/rls_hardening.sql` to add the `failed_attempts`, `last_failed_at`, and `lockout_until` columns used by this function. The migration file defines them, but this workspace cannot confirm whether they exist in the live database.
   - Profile photos are resized in the browser and saved in the member profile, so avatar uploads do not require a Storage bucket. The membership migration auto-approves registrations while a batch has capacity and sends the WhatsApp invite in the member's Notifications and membership page. Student registration includes institution, country, type, and study year; the searchable [Hipo directory](https://github.com/Hipo/university-domains-list) lists most universities, with manual institution entry for schools missing from its dataset.
   - Store WhatsApp invite URLs in `batches.whatsapp_invite_url` (admin-only). Do **not** hardcode links in frontend.
   - Set a private WhatsApp waiting-room link for each event in Admin → Events. Event registrations are stored for admins and the link is delivered only by the `event-registration` email; the function requires `RESEND_API_KEY`, `RESEND_SENDER_EMAIL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_ANON_KEY` as Edge Function secrets.
6. **Storage:** the public media publishing feature uses `ccd-public-media`; profile photos do not require a bucket.
7. **Run locally:** `npx serve .` (or VS Code Live Server) and open the served URL. OAuth redirects require a real origin (not `file://`).
8. **Admin content uploads:** the hardening SQL creates the `ccd-public-media` bucket. Public visitors can read published media; only administrators can upload or change files. The admin UI accepts JPG, PNG, WebP, MP4, MP3, and PDF files up to 10 MB.

## Security
- No Resend API keys, Supabase service-role keys, or WhatsApp invite links in frontend JS.
- RLS is enabled; policies must be reviewed/tightened per environment. Frontend guards are convenience only.
- Admin/staff actions should be enforced by RLS and, where needed, Edge Functions.
- Publishing, event management, profile-role edits, and reward requests are checked server-side or by database RLS. Only published content is public.
- Keep Edge Function keys in Supabase Function secrets. This static Vercel site does not need private Vercel environment variables.
- `.env` is local-only and ignored by Git and Vercel. `.vercelignore` excludes environment files, Supabase SQL/function sources, and source maps from the static deployment.

## Deployment (Vercel)
- Deploy as a static production site at `https://ccdev.com.ng`. Point the domain DNS at the Vercel project and add it as a production domain. The public URL is configured in `assets/js/config.js` and `supabase/config.toml`; Supabase Auth Site URL, redirect allowlist, and `SITE_URL` Edge Function secret must also use this domain.
- Keep service-role and mail secrets in Supabase Edge Function secrets. Do not add them to Vercel for this static architecture. The browser publishable key remains in `assets/js/config.js`.
- Deploy Edge Functions separately with the Supabase CLI and apply the SQL migration after review. No build system or Vercel API functions are required.

## Status
Core UI, premium auth screens with Google icon/OAuth flow, dashboard/admin shells, data hooks, schema/policies, and Edge Function templates are implemented. To make every module fully operational, configure Supabase/Resend/Google OAuth, apply SQL, deploy functions, and extend module-specific CRUD as needed. A full multi-role production platform also requires testing, moderation workflows, and operational admin setup.

## Update notes (dashboard redesign, security, install app)

Run these in the Supabase SQL Editor, in this order:
1. supabase/fix_dashboard_tools.sql (fixes the Notifications error, adds discussion replies, task submissions access)
2. supabase/rate_limit_hardening.sql (server side rate limits on inserts)
Then redeploy the Edge Functions in supabase/functions (they now rate limit requests).

Dashboards use assets/css/workspace.css, assets/js/workspace-ui.js, overview-member.js and overview-admin.js.
Security headers and the Content Security Policy are in vercel.json. Client throttling is in assets/js/security.js.
The install app popup, service worker registration and offline page are handled by assets/js/pwa.js, service-worker.js and offline.html.
Never deploy the .env file. It holds server secrets; rotate the keys if the zip was shared.
In Supabase Auth settings, also turn on CAPTCHA, leaked password protection and email rate limits.

## Event registration setup
1. Run `supabase/event_registration_setup.sql` in the Supabase SQL Editor.
2. Deploy the function with JWT verification off (the site calls it with the publishable key): `supabase functions deploy event-registration --no-verify-jwt`, or in the Dashboard open Edge Functions, event-registration, Details and turn off "Verify JWT".
3. Edge Function secrets required: `RESEND_API_KEY`, `RESEND_SENDER_EMAIL` (an address on a domain verified in Resend, otherwise Resend only delivers to your own address). Optional: `RESEND_SENDER_NAME`, `ALLOWED_ORIGINS` (comma separated extra site origins, for example a preview domain).
4. In Admin, Events, pick an event, then paste its WhatsApp group invite under "Registration settings". The registration form only appears on that event's page once the link is saved.
5. Each registrant gets two emails: a registration confirmation, then the WhatsApp waiting-room link.
