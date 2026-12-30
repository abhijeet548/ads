# Landing page tags

Account status → **Landing page tags** (owner / admin only). Code: `artifacts/api-server/src/agentic/landingTags.ts`, UI `artifacts/adspirer/src/components/landing-tags.tsx`. Full approved plan (cases, bug scenarios, tests): the shared doc "Landing page conversion tagging: final plan".

## Rules
- (30 Dec, owner) A check runs by itself every 6 hours (all pages, all dates; startAutoScans, restart-safe: it starts when the newest check is 6 h old) and can still be started by hand for a date range. The check only reads, so it reports every page, also ones changed lately (the old 7-day gap made tagged and re-uploaded pages show as "changed recently"). Pages of checks older than 7 days are deleted (newest 3 always kept). Tag Manager pages: the public container is read, as in Apply automatically.
- Every page ends in one state with its reason: would be tagged · already tagged · skipped · failed.
- The scan (phase 1) only reads. Writing is the separate "Apply automatically" module (below, 30 Dec): only for websites an admin turned on, with backup, generation check, read-back, live check and Undo.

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

## What the real buckets look like (29 Dec, read only)
- Project digital-rubix-448811: 4,682 buckets, one website each (bucket name = domain), about 9 HTML files each.
- Pages: index / discovery-1 / discovery-2 / search (lead forms → redirectToSubmit → submit.html), submit.html (sends the lead by script → thanks.html), thanks.html (gtag conversion event on page load), plus disclaimer / privacy / terms.
- Some sites already carry a tag (e.g. AW-… on index + send_to on thanks.html); others have none.
- An automated upload re-creates index / discovery / search in every bucket (29 Dec 07:32–07:51 UTC); thanks.html was re-uploaded on 8 Oct. Two effects:
  1. Those pages are "created in the last 7 days", so scans skip them until 7 days have passed.
  2. A tag written into the bucket file is lost at the next upload. Before phase 2 (write), decide: add the tag in the page generator / template (best, permanent) or re-apply after each upload.
- The saved key is the project's default compute service account (broad rights on the project). The panel only asks Google for a read-only token, so it cannot change files; a dedicated read-only account (Cloud Shell commands on the screen) is still better.
- "Add all buckets from Google Cloud" imports every domain-named bucket; scans list only websites used in active Google Ads ads.

## Where it lives (29 Dec)
Sidebar → Tools → **Landing page tags** (`/landing-pages`, permission "Landing page tags"). Top: "Result of the last check" in plain words (need the tag / already fine / use Tag Manager / account has no lead conversion; each website counted once), with "Download list with code" (only that group's rows) and 3 steps to fix in the page builder. Setup (Google Cloud + websites) folds away once done. "Check the pages again", "Past checks", "See all pages". Picture guide on the "?" button.
Sidebar → Tools → **Appeal helper** (`/appeals`) holds the appeals; Account status links to it when accounts are suspended (no tabs for these two any more).

## Pages (29 Dec, second layout)
Sidebar section **Landing pages** (permission "Landing page tags"), each page with its own picture guide and the same tabs on top:
- Overview `/landing-pages`: result of the last check (need the tag / already fine / Tag Manager / no lead conversion, each website counted once), what to do.
- Pages to fix `/landing-pages/fix`: by website, Copy code per page, tick when done (kept in the browser), download per group.
- Report `/landing-pages/report`: by Google Ads account and by MCC (CSV); "Since the check before" = fixed / still missing / new, only against a check with the same rules (`counts.rules`, RULES_VERSION in landingTags.ts; bump it when decide() changes).
- All pages `/landing-pages/all?check=N`: every page with result and reason.
- Setup `/landing-pages/setup`: Google Cloud key, websites, start a check, past checks.
Sidebar section **Appeals**: To appeal `/appeals`, In progress `/appeals/progress`, Report `/appeals/report` (period, per MCC with spend per currency never mixed, earlier appeals, CSV).

## Apply automatically (30 Dec, owner: "one click button", "continuous", "first check, act only if missing or wrong")
Code: `artifacts/api-server/src/agentic/landingApply.ts`; routes `GET/POST /api/agentic/landing-tags/apply`, `GET …/apply/pages?bucket=`,
`POST …/apply/undo` (Landing pages permission; changing websites = owner/admin). UI: Pages to fix → Need the tag → **Apply automatically**
per website; Overview → Automatic tagging card (status per website, every page with its reason, live result, record of changes, Undo).
- Write access: the same key, asked with scope devstorage.full_control only in this module (owner approved write; the scan keeps read_only).
  full_control is needed so the written file keeps its public access (these buckets use per-file access, not uniform).
- Per page (planPage, pure and unit-tested): thank-you page (name thank/thanks/success…, no form) → Google tag + lead event on load;
  ad / form page in a folder that has a thank-you page → Google tag only (keeps the ad click for the lead); codeless account → tag only;
  Google tag already there with another id → only gtag('config') added, the loader not repeated; same account's event already on the page
  (any label) → left alone + flag (no double count); our block for an old tag → replaced; page builder added the tag itself → our block removed.
  Skipped with the reason: Tag Manager, iframe form, compressed file, no <head>, policy/submit pages, no thank-you page, no usable lead tag
  (imported leads, no lead conversion, read error).
- Our code sits between `<!-- drx-conversion-tag v1 aw=… send=… -->` and `<!-- /drx-conversion-tag -->` right before </head>; nothing else
  in the page changes (checked before writing, whitespace-insensitive).
- Write: backup of the exact version to `uploads/private/landing-backups/<bucket>/<file>.<generation>.html` (chmod 600) → upload with
  ifGenerationMatch (never over a newer upload) keeping content type / cache-control / metadata / public access → read back (else the original
  is put back) → live check on the domain (cache-busting query) → row in landing_tag_applied + landing_tag_log.
- Keeper (startLandingKeeper, every 2 h, one process via pg advisory lock 774411): per managed website lists its files; a file whose
  generation was already checked is skipped (cheap); a changed file (the page builder re-uploads) is read and re-tagged if needed; a file
  changed in the last 15 min waits for the next round (still publishing). Daily full re-check of every page + ad URLs (24 h cache) + live.
  Google 429 → backoff, then the website goes back to "queued" for the next round (never dropped); max 400 writes per website per round.
  The 7-day rule of the scan does not apply here (owner asked continuous upkeep); only websites an admin turned on are touched.
- Undo per website: our block removed from every page (the page builder's later changes kept), upkeep off. Backups stay for a full restore.
- Tables: landing_tag_managed, landing_tag_applied, landing_tag_log (created at startup, ensureApplyTables).
- First real site (owner: "You pick any 1 site"), 30 Dec 11:11 UTC: globaltechcenter.site (account 675-860-1933, AW-16696373839, lead
  conversion …/mwafCI2OodkZEM_kuZk-): index.html + search.html got the Google tag, thanks.html tag + lead event; 4 policy/submit pages left
  alone. Checked: live site shows the block on all 3, only our block differs from the backup, file still public (200), gtag.js serves this id,
  second run wrote nothing. The thank-you page was not opened in a browser on purpose (it would count a fake lead).
- Dry run (decide only, nothing written) over all 389 websites of check #5 that need the tag, 30 Dec: 0 errors; 634 thank-you pages
  (lead event) + 2,597 ad / form pages (Google tag) on 383 websites; 1,021 already fine; the rest policy / submit pages or not in an active ad.
  Found and fixed on the way: (1) `gtm.js?id=AW-…` is Google's other address for the plain Google tag, not Tag Manager (342 pages were
  wrongly "Tag Manager"; now only a real GTM-… container counts and its public gtm.js is read: it already sends the account → left alone,
  it does not → our tag beside it with a note); (2) page builder pages with no <head> start tag, or no </head> at all (141 pages): the
  block goes before </head>, else right after <head>, else before <body, else right after <html> (all still the head for the browser).
- "Apply automatically on all (N)" on Pages to fix → Need the tag: every website of the newest check with a page that needs the tag.

