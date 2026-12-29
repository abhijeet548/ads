# Landing page tags

Account status → **Landing page tags** (owner / admin only). Code: `artifacts/api-server/src/agentic/landingTags.ts`, UI `artifacts/adspirer/src/components/landing-tags.tsx`. Full approved plan (cases, bug scenarios, tests): the shared doc "Landing page conversion tagging: final plan".

## Rules
- Pages created or changed in the last 7 days are never touched. A scan runs only when a person starts it, for the date range they pick (the end date is capped at today − 7 days).
- Every page ends in one state with its reason: would be tagged · already tagged · skipped · failed.
- Phase 1 is READ ONLY: there is no code that writes to a bucket or to Google Ads. Writing (backup → insert → generation check → live check → undo) is phase 3, after sample pages and decisions D2–D8.

## Access
Google Cloud service-account JSON key at `/root/.config/drx/gcp-landing-pages.json` (or `LANDING_TAGS_KEY_FILE`), chmod 600, typed in on the server by the owner. Phase 1 needs only "Storage Object Viewer" on the landing-page buckets; scope used: devstorage.read_only.

## How a scan decides
1. Lists HTML files per bucket (or folder) in the date range; website per bucket set on the screen (a bucket named after its domain fills it).
2. Final URLs of ENABLED ads and asset groups in ENABLED campaigns of every active account (cached 24 h, `landing_tag_accounts`) → page key = host without www + path without index.html / query.
3. A page in no ad (e.g. a thank-you page) takes the accounts of ad pages in the same folder.
4. Per account (cached 24 h): auto-tagging, cross-account (manager) tracking, enabled lead conversions; a primary imported lead conversion (GA4, CRM upload …) → no web tag (double counting); the tag = the best enabled web lead conversion's AW- id and send_to, read from Google's tag snippet.
5. The page itself: Google tag ids, send_to events, Tag Manager, our marker, forms, iframe forms, thank-you page, redirect to a thank-you page, script submit, WhatsApp / call links. Unknown form types are skipped, never guessed.

Tables: `landing_tag_scans`, `landing_tag_pages`, `landing_tag_accounts` (raw SQL at start + Drizzle `lib/db/src/schema/landing_tags.ts`).

## Setup from the panel (29 Dec)
Account status → Landing page tags → 1. Google Cloud access:
- Option A: copy-paste commands for Google Cloud Shell (bucket names filled in from step 2): creates service account `panel-landing-pages`, gives it `roles/storage.objectViewer` on each bucket only, creates and downloads a key file.
- Option B: the same steps by clicking in the console.
- "Choose key file (.json)" + password → `POST /agentic/landing-tags/key`. Checked: JSON, type service_account, private key present, and Google must give a token for it (bad keys are refused, nothing written). Saved to the key file with chmod 600; never sent back or logged.
- "Test the buckets" lists up to 5 files per bucket/folder (read only). "Remove key" (password) deletes the file. All three are in the activity log.
