# Digital Rubix — Trainer Rules for Approval

Dec 17, 2026 · @Abhijeet Pandey

These are every rule the agents will follow, pulled from the existing system (the old MCP system prompt, built-in skills, the Adspirer workflow spec in the repo, and the new playbooks), checked against Google and Meta policy, Indian RERA law and the current ad APIs. Nothing becomes active until you approve it.

**Status: all 88 rules approved on 17 Dec 2026 and active in the playbooks** (rule IDs are referenced in the code so each rule can be traced).

## How to approve

Each rule has a **Status** set by the review and a **Decision** column for you. Set Decision on every row; rows left blank stay as written.

- **Keep** — rule found in the system and consistent with policy.
- **Conflict** — rule clashes with platform policy, the law, or another rule. The recommendation column says how the conflict is resolved.
- **Updated** — rule kept but corrected to the current official limit or behaviour.
- **New** — rule added from official docs or law; it was missing.

Decision options: **Approve** (use as recommended), **Change** (comment on the row with your version), **Drop** (remove the rule). Approved rules become version 2 of each playbook.

## Critical findings

Twelve issues need a decision before any campaign is built. Two are blocking: the Google API version the code calls was shut down in June 2026, and Meta housing ads are created without the required Special Ad Category.

| # | Finding | Risk if ignored | Resolution built into the engine | Status | Decision |
| --- | --- | --- | --- | --- | --- |
| C1 | Code calls Google Ads API v20, which Google sunset in June 2026. Current version is v26.2 (Nov 2026). | Every Google call fails today. | Upgraded to v26 and made the version a setting, with a weekly check against Google’s sunset table. | Updated |  |
| C2 | Meta campaigns are always created with no Special Ad Category. Meta requires HOUSING for property ads aimed at the US, Canada and parts of Europe. Your NRI targets include London and Canada. | Ads rejected; account risk. | HOUSING category and country set automatically when a real-estate brief targets those regions. | Conflict | Approve |
| C3 | Rule “Indian real estate: age 25-60” clashes with Meta Housing (age fixed 18-65+, limited targeting) and Google housing policy in US/Canada (no age, gender or ZIP targeting). | Disapproval in those regions. | Age 25-60 kept for India-only audiences; removed automatically for US, Canada and Europe audiences, and flagged at review. | Conflict | Approve |
| C4 | No rule requires the RERA registration number. RERA Act section 11(2) requires it and the RERA website in every project ad; MahaRERA, UP RERA and others also require a QR code. | Regulator penalties for the developer. | RERA number becomes a required brief field for Indian project ads and is placed in ad text; images must carry the QR code where the state requires it. | New | Approve |
| C5 | Meta rules assume fixed interest targeting. Meta has merged or retired many interests (retired ones stopped delivering from 15 Jan 2026), removed exclusions, and made Advantage+ Audience the default. | Ad sets with dead interest IDs stop delivering. | Interests treated as suggestions; IDs re-checked at build time; broad + Advantage+ Audience preferred. | Updated | Approve |
| C6 | “Never retry campaign creation automatically” (workflow spec) vs “retry with a simpler bid strategy” (old system prompt) vs your self-healing goal. | Either stuck runs or duplicate campaigns. | Self-healing with a ledger: a step is retried only with an approved fix and only when the ledger proves nothing was created; everything stays paused. | Conflict | Approve |
| C7 | “Never silently pick a bid strategy — ask the user” vs “default to Maximize Clicks” vs full autonomy. | Blocks bulk runs or hides decisions. | Agent picks from the approved bidding table and shows the choice and reason at review; nothing spends before approval. | Conflict | Approve |
| C8 | Meta copy rule encourages emojis. Google editorial policy disallows emoji and non-standard symbols. | Google disapprovals. | Emojis allowed on Meta only; blocked by the validator on Google. | Conflict | Approve |
| C9 | Briefs carry a phone number. Google does not allow phone numbers in ad text. | Disapproval. | Phone goes only into a call asset on Google; validator blocks it in headlines and descriptions. | New | Approve |
| C10 | Competitive section suggests claims like “50% cheaper than \[competitor\]”. | Misrepresentation / trademark disapprovals; ASCI complaints. | No competitor names in ad copy and no comparative or superlative claims unless the brief includes proof. | Conflict | Approve |
| C11 | PMax search themes capped at 25 in the playbook; Google’s limit is now 50 per asset group. | Lost reach. | Limit raised to 50, 80 characters each. | Updated | Approve |
| C12 | Demand Gen had no copy limits. Google: headlines up to 40 characters with at least one of 30 or fewer, descriptions up to 90, business name 25, 1-5 each. | “Incomplete” ad strength; no Display serving. | Limits added to the Demand Gen playbook and validator. | New | Approve |

## Process and safety rules

These govern every run on both platforms. Sources: **MCP prompt** = old system prompt, **Skills** = built-in skills page, **Workflow spec** = ad-campaign-management spec in the repo, **Playbook** = new engine defaults.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| P1 | Check the connected account, its status and currency before creating anything. | MCP prompt, Skills | Keep | Approve |
| P2 | Research the brand site and 3-5 competitors before any new campaign; keyword research is mandatory for Search; never use generic SEO keywords. | Workflow spec | Keep | Approve |
| P3 | Load the trainer’s rules and the client’s saved skills at the start of every run; they override defaults. | MCP prompt, Workflow spec | Keep | Approve |
| P4 | Never build without budget, locations, objective and a landing page or creative. Missing fields stop the brief at intake instead of being guessed. | MCP prompt, Skills | Updated | Approve |
| P5 | Everything is created PAUSED. Go-live, rebuilds and optimizations each need a human approval. | Workflow spec, your instruction | Keep | Approve |
| P6 | IDs are copied exactly from platform responses, as strings. The AI never writes an ID; code takes them from tool results. | Workflow spec | Updated | Approve |
| P7 | No claims (prices, discounts, awards, rankings) that are not in the brief. | Playbook | Keep | Approve |
| P8 | A paused or zero-balance account can still be built on; only suspended or cancelled accounts block creation. | MCP prompt | Keep | Approve |
| P9 | Keep a per-campaign ledger: every created ID, counts of keywords, ads and assets, and a PASS/FAIL check. | MCP prompt, Workflow spec | Keep | Approve |
| P10 | When a required image, video or logo is missing, the run pauses as “needs input” instead of building without it. | MCP prompt, Workflow spec | Updated | Approve |
| P11 | Never change a live budget without approval. | Workflow spec | Keep | Approve |
| P12 | Changes made directly in Google Ads or Meta Ads Manager are detected daily, recorded, and shown before the engine edits that campaign again. | New | New | Approve |

## Bidding and budget rules

The agent chooses bidding from this table, not from instinct, and shows its choice with the reason on the review screen.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| B1 | New account, or fewer than 30 conversions in the last 30 days: Maximize Clicks. | Skills, MCP prompt | Keep | Approve |
| B2 | 30+ conversions a month: Maximize Conversions or Target CPA; set CPA at or slightly above the historical average (B2B: start 20% above and tighten). | Workflow spec | Keep | Approve |
| B3 | E-commerce with a return target: Target ROAS based on margin and history. | Workflow spec | Keep | Approve |
| B4 | Brand-term campaigns: Manual CPC or Maximize Clicks. | Workflow spec | Keep | Approve |
| B5 | Before choosing, read 90 days of account performance and the strategies already in use. | Workflow spec | Keep | Approve |
| B6 | If creation fails on a conversion-based strategy, the heal step retries once with Maximize Clicks and records the change for review. | MCP prompt (reworded for C6) | Updated | Approve |
| B7 | Warn below these daily minimums (converted to account currency): Search $10, PMax $10, Display $5, Demand Gen $10, YouTube $10, Meta $5 per ad set. | Workflow spec | Keep | Approve |
| B8 | Meta budgets are sent in the currency’s smallest unit (paise for INR). The old tool description said otherwise; the engine converts. | Official Meta API | Updated | Approve |
| B9 | Meta budget is split evenly across ad sets unless the trainer sets weights. | New | New | Approve |
| B10 | Device adjustments (mobile +10-30%, desktop 0%, tablet -70 to -90%) apply only with Manual CPC or Maximize Clicks; Smart Bidding ignores them except -100%. | MCP prompt, corrected | Updated | Approve |

## Google Search, assets and ad quality

Code checks every limit below before anything reaches Google; text that fails is rewritten by the agent, up to three tries.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| G1 | Build order: keyword research, campaign, locations, ad groups, keywords, RSAs, sitelinks, callouts, structured snippets, call asset, negatives, device adjustments. | MCP prompt | Keep | Approve |
| G2 | RSA headlines 30 characters max, descriptions 90, display paths 15; every line a complete thought. | MCP prompt, Workflow spec | Keep | Approve |
| G3 | Each RSA has at least 10 headlines and 4 descriptions, with no duplicates. | Playbook | Keep | Approve |
| G4 | Brand name in at least 2 headlines; a call to action in at least 2. | Playbook | Keep | Approve |
| G5 | Each ad group’s top 3-5 keyword themes appear in its headlines. | Workflow spec | Keep | Approve |
| G6 | One intent per ad group; Phrase and Exact preferred; Broad only in discovery ad groups. | Playbook | Keep | Approve |
| G7 | At least 5 negatives per campaign covering jobs, free, DIY and off-intent terms, unless the brief says otherwise. | Playbook | Keep | Approve |
| G8 | Sitelinks: text 25 characters, two descriptions of 35; URLs must be real pages on the brief’s domain; at least 4, target 8. | Workflow spec (said 10+) | Updated | Approve |
| G9 | Callouts: 25 characters each, at least 4, target 8. | Workflow spec | Keep | Approve |
| G10 | Structured snippets use an approved header (e.g. Amenities, Types, Services) with 3-10 values of 25 characters. | MCP prompt | Keep | Approve |
| G11 | Check existing assets first and never add duplicates; verify assets after adding. | Workflow spec | Keep | Approve |
| G12 | Google editorial: no emoji, no gimmicky capitals (FREE), no repeated punctuation (!!), no exclamation in headlines, no phone numbers in text. | Official Google policy | New | Approve |
| G13 | Competitor names allowed in keywords only when the strategy calls for it, never in ad copy without your approval. | Workflow spec | Keep | Approve |
| G14 | A build counts as done only if: campaign is paused, ad groups, keywords (with match types), RSAs and assets all exist as planned, and bidding matches. Otherwise it is marked partial and goes to review flagged. | Workflow spec | Keep | Approve |

## Performance Max, Demand Gen, YouTube, Display, Shopping, App

All six types get the same research, review and pause rules as Search; these are their format-specific rules.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| X1 | PMax text: 3-15 headlines of 30, 1-5 long headlines of 90, 2-5 descriptions of 90 (one of 60 or fewer), business name of 25. | Workflow spec, Official Google | Updated | Approve |
| X2 | PMax images: at least 1 landscape (1.91:1), 1 square and 1 square logo; 20 marketing images total across all ratios; up to 5 logos. Below minimum, the run waits for assets. | Workflow spec | Keep | Approve |
| X3 | PMax search themes: up to 50 per asset group, 80 characters each, no near-duplicates. | Official Google (was 25) | Updated | Approve |
| X4 | PMax audience signal: one per asset group combining all segments; segment IDs come from audience search, never guessed. | Workflow spec | Keep | Approve |
| X5 | PMax and Demand Gen get the same sitelinks, callouts and snippets as Search. | Workflow spec | Keep | Approve |
| X6 | Demand Gen image ads: 1-5 headlines of 40 (one of 30 or fewer), 1-5 descriptions of 90, business name of 25, a square logo, and at least one landscape or square image; 20 images max. | Official Google | New | Approve |
| X7 | Demand Gen video ads: 1-5 YouTube videos (public or unlisted), headlines of 40, long headlines and descriptions of 90, logo required. | Official Google | New | Approve |
| X8 | Demand Gen locations and audiences are set on the ad group; all channels on unless the trainer turns some off. | Workflow spec | Keep | Approve |
| X9 | YouTube-only campaigns are Demand Gen with Gmail, Discover and Display off; up to 5 videos. | Workflow spec | Keep | Approve |
| X10 | Display uses responsive display ads: images and a logo are required; frequency caps optional. | Workflow spec | Keep | Approve |
| X11 | Shopping needs a linked Merchant Center ID and a product group before go-live. | Existing tool | Keep | Approve |
| X12 | App campaigns need the app ID and store; up to 4 ad texts of 25 characters. | Existing tool | Keep | Approve |

## Meta rules

Meta now favours broad audiences and automation, so targeting rules are written as signals the engine suggests, not hard filters.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| M1 | Build order: account info, campaign, image upload, ad sets, creatives, ads. | MCP prompt, Skills | Keep | Approve |
| M2 | Headline 40 characters; primary text kept under 125 so it is not cut off. | Workflow spec | Keep | Approve |
| M3 | Emojis and line breaks are allowed in Meta text; bold and HTML are not. | Workflow spec | Keep | Approve |
| M4 | 2-3 ads per ad set, each testing a different angle (benefit, offer, proof). | Playbook | Keep | Approve |
| M5 | Interests only from Meta’s own targeting search, re-checked at build; Advantage+ Audience on by default; broad audiences preferred for conversion goals. | Playbook, updated for Meta changes | Updated | Approve |
| M6 | Property ads reaching the US, Canada or Europe use Special Ad Category HOUSING with its country; age 18-65+ and no detailed exclusions there. | Official Meta | New | Approve |
| M7 | No copy that asserts personal attributes (“Are you overweight?”, “Struggling with debt?”). | Official Meta | Keep | Approve |
| M8 | Lead ads need a lead form ID; body 125 characters; lead with the offer and give a reason to submit. | Playbook | Keep | Approve |
| M9 | Sales campaigns need a Pixel ID and optimize for Purchase unless the trainer changes the event. | Playbook | Keep | Approve |
| M10 | Creative fatigue: frequency above 3 and CTR down more than 20% week on week flags the ad and proposes fresh creatives. | Skills | Keep | Approve |
| M11 | No promised investment returns or rental yields unless the brief gives documented figures; securities or investment products need SEBI verification on Meta in India. | Official Meta, ASCI | New | Approve |

## Real estate and India rules

The repo’s campaigns are mostly Indian real estate with NRI targeting, so this vertical gets its own rules; they apply only to real-estate briefs.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| R1 | India-only real estate: target the specific city (not all of India), INR budgets, Leads objective by default. | MCP prompt | Keep | Approve |
| R2 | Every Indian project ad shows the RERA registration number and the state RERA website; briefs without them are stopped at intake. | RERA Act s.11(2) | New | Approve |
| R3 | Images/videos carry the project’s RERA QR code wherever the state RERA issued one (owner decision 17 Dec 2026: all states). Mandatory in Maharashtra and Uttar Pradesh: go-live is blocked until the reviewer confirms. Other states: warning + confirm. Enforced in the go-live preflight (`rera_qr`); Search campaigns exempt (no images). | State RERA orders | Built | Approved |
| R4 | Age 25-60 only for India-only audiences; never on audiences in the US, Canada or Europe. | MCP prompt, corrected (C3) | Conflict | Approve |
| R5 | NRI campaigns (UAE, Singapore, UK, Canada, Australia) are built one per region so each region’s housing rules apply cleanly. | Repo campaign notes | New | Approve |
| R6 | Use the client’s own audience list as Search observation and as the PMax signal with property-buyer interests; exclude converted leads once that list exists. | Repo campaign notes | Keep | Approve |
| R7 | Preferred calls to action: Book Site Visit, Get Brochure, Get Quote, Learn More. | Repo campaign notes, MCP prompt | Keep | Approve |
| R8 | Never say “RERA approved”, “guaranteed possession” or similar unless the brief provides the registration and the developer’s written commitment. | New (ASCI, RERA) | New | Approve |

## Optimization, sync and self-healing

These rules keep the system running on its own without ever spending money or overwriting work without a human.

| ID | Rule | Source | Status | Decision |
| --- | --- | --- | --- | --- |
| O1 | Live campaigns are reviewed every 24 hours; the optimizer can only propose whitelisted actions (add negatives, pause an ad, ad group or ad set, change a Meta ad set budget), and every proposal waits for approval. | Playbook | Keep | Approve |
| O2 | No optimization on thin data: under 1,000 impressions the optimizer reports and proposes nothing. | Playbook | Keep | Approve |
| O3 | One proposal can move a budget by at most 30%. | New | New | Approve |
| O4 | Negatives come from search terms with spend and no conversions, plus off-intent terms such as “\[brand\] login”. | Workflow spec | Keep | Approve |
| O5 | A/B tests change one variable, run 2 weeks on a 50/50 split, and state the success metric up front. | Workflow spec | Keep | Approve |
| O6 | Approved self-heal fixes only: rate limit, wait and retry; text rejected as too long, rewrite; conversion bidding rejected, Maximize Clicks; retired Meta interest, search and replace; expired login, pause and ask to reconnect. Anything else fails with the reason. | New (resolves C6) | New | Approve |
| O7 | Daily sync compares each campaign in Google and Meta with the engine’s ledger; edits made in the ad panels are recorded and never overwritten without approval. | New | New | Approve |
| O8 | Knowledge datasets (policies, limits, benchmarks, winning copy patterns) are refreshed weekly as proposals; agents use only approved items. | New | New | Approve |
| O9 | Edits and rebuilds create a new paused version for review; the previous version stays as it is until the new one is approved. | New | New | Approve |

## Sources

- [Google Ads API sunset dates](https://developers.google.com/google-ads/api/docs/sunset-dates) and [v26 announcement](https://developers.google.com/ads/blog/posts/2026/10/announcing-v26-of-google-ads-api)
- [Meta Marketing API: Special Ad Category](https://developers.facebook.com/documentation/ads-commerce/marketing-api/audiences/special-ad-category) and [Meta Advertising Standards](https://transparency.meta.com/en-gb/policies/ad-standards)
- [Meta Marketing API changelog v24 (detailed targeting consolidation)](https://developers.facebook.com/documentation/ads-commerce/marketing-api/marketing-api-changelog/version24.0)
- [Google: Housing in personalized advertising](https://support.google.com/adspolicy/answer/16701755)
- [Google: Editorial policy](https://support.google.com/adspolicy/answer/6021546)
- [Google: Demand Gen specs and format requirements](https://support.google.com/google-ads/answer/17091672)
- [Google: Performance Max search themes](https://support.google.com/google-ads/answer/14767319)
- [Andhra Pradesh RERA: advertisement provisions under s.11](https://rera.ap.gov.in/RERA/Views/AdvertisementGuidelines.aspx)
- [Meta: SEBI verification for securities ads in India](https://developers.facebook.com/blog/post/2025/06/26/verification-and-transparency-requirements-for-advertisers-targeting-users-in-india-with-securities-and-investments-ads/)
- Repo: old MCP system prompt (`mcp/server.ts`), built-in skills (`pages/skills.tsx`), workflow spec and campaign notes (`attached_assets/`)

## Google Search team process (trainer doc, 18 Dec 2026)

Source: "Google campaign creation step by step" (the team's manual process for real-estate brand Search campaigns). Rules T1-T10 are in the `google_search` playbook; the fixed parts are applied by code (`agents/process.ts`, playbook `defaults.process`) so the AI cannot change them. Applies to briefs with vertical = real_estate.

| ID | Rule | Applied by |
| --- | --- | --- |
| T1 | One brand Search campaign per project; up to 20 theme ad groups (core, location, BHK, price, launch price, payment plan, floor plan, master plan, amenities, specifications, possession, construction status, launch date, booking, site visit, offers, RERA number, reviews). | AI (rule) |
| T1n | Names: campaign `BRAND_{builder}_{project}_search`, ad groups `{builder}_{project}_{theme}` (lower case, underscores). | Code |
| T2 | 3+ keywords per ad group from project + theme; all PHRASE match. | AI + code (match type) |
| T3 | 10-15 headlines: builder+project, project+sub-location, project+city, BHK, starting price only if in brief, CTAs, one theme headline; max one {KeyWord:} headline. | AI (rule) + validator |
| T4 | 4 descriptions: offer/price, location, design/amenities, size/Vastu only if in brief; each with the RERA number (R2). | AI + compliance |
| T5 | Sitelinks 4-6 by property type (Pricing / Costing, E-Brochure, Floor Plans, Project Overview; Plots: Plot Layout; Commercial: Floor Spaces); URLs = landing page #1, #2, … | AI + code (URLs) |
| T6 | 10 callouts for the property type, only true claims. | AI (rule) |
| T7 | Search only, Display Network off, brief city included, audiences observation, AI Max off, account conversion goals; display paths site-visit / enquire-now. | Code / tool defaults |
| T8 | Manual CPC, max CPC ₹63 per ad group for INR accounts; brief `maxCpc` overrides; other currencies are flagged at review. | Code |
| T9 | Business name (builder), square logo and this project's own photos (no text) attached when in the brief; never internet photos or another project's images. | Code + rule |
| T10 | Not copied on purpose: the ₹0.01 budget trick (campaigns are created PAUSED with the real budget and switched on by you in Google Ads) and broad-then-phrase (keywords are created as PHRASE). | Decision |

New brief / sheet fields: Builder name, Project name, Sub-location, Property type, Max CPC.

## Playbook changes (trainer doc "changes in the playbook", 19 Dec 2026)

Applied in the engine: the rules are in `artifacts/api-server/src/agentic/playbooks/defaults.ts`. The lists (negatives, locations, trademark builders, display placements) are in `playbooks/presets.ts`. Code-enforced steps are in `agents/process.ts`, `agents/compliance.ts`, `agents/researcher.ts` and `landingMedia.ts`.

### What changed

| Doc point | Now in the engine |
| --- | --- |
| P7 prices | The starting price (`startingPrice`, from the client or the landing page) is shown in H3/H6/H10 and D1. Any ₹ amount that is not in the brief is rejected. |
| P2 / competitors | Brand campaigns use only the project's own site. A competitor campaign (`campaignFocus: competitor`) is made only when the user asks. It needs at least 15 competing projects (within about 8 km, similar price, status and typology). Names appear only in keywords, with no keyword insertion; the name format is COMP_builder_project_search. |
| R5 NRI | One NRI campaign (`market: nri`) on the team's 113-place NRI list, with India excluded. |
| G8-G10 assets | Call asset; WhatsApp message asset (`whatsappPhone`, or `phone`); a structured snippet is always required; 10-12 callouts; sitelinks; business name; square logo; photos. |
| T3 headlines | Template H1-H12 in your order, plus up to 3 theme headlines. At most one keyword-insertion headline (H4). Never the words home or house. |
| T4 descriptions | D1 developer + project + typology + price + location; D2 amenities; D3 location; D4 nearby places. The RERA number is no longer in every description. |
| T9 images | When nothing was uploaded, photos and the logo are taken from the project's own landing page. They are centre-cropped to Google's shapes (1.91:1, 1:1, square logo) and saved in the Library under the project. The reviewer checks them. |
| T7 settings | Read back from Google on a test campaign: people in or regularly in the places only; audiences as Observation; AI Max off; only the "Submit lead form (website)" goal. |
| T1 structure | No fixed cap on ad groups or keywords (60 ad groups / 150 keywords per group in the spec). The user's keywords are used as given. The AI asks in the chat before adding its own, and puts them in new themed ad groups. |
| B1-B4 bidding | Search uses Manual CPC only (₹63 default). Any other bidding is a manual job. |
| R2 RERA | Not forced into descriptions. When the brief has it, the number is added as a callout, and the reviewer gets a note. |
| Negatives | Default India list (423 words) or UAE list (166 words), minus words the campaign's own keywords or places use (see correction 1). |
| Locations | City sets for Delhi, Noida, Gurgaon, Pune, Mumbai, Bangalore, Chennai, Lucknow, Hyderabad, Kerala, Himachal, Goa, Nagpur, Jaipur and Zirakpur/Punjab. Also the NRI list and Dubai include/exclude. The AI may add up to 25 nearby cities and posh areas or pin codes. Google checks every name, and unknown names are dropped. |
| Trademarks | Brigade, Damac, DLF, Godrej, Lodha, Mahindra, Prestige, Provident, Rustomjee, Sobha and Trident are never named in ad text, the business name or keyword insertion (keywords are allowed). Builders on neither list get a reviewer note. |
| Display | Team sites, 13 YouTube channels and 8 apps, with optimized targeting off. The exclusion list, the app-category exclusions, English only, no TV, Android 14+, iOS 17+ and presence. New tool `google_set_display_targeting`; all 11 parts were tested on the dummy account. |

### Where the doc's direction was wrong, and what we did instead

1. **Some default negatives would block our own buyers.** As phrase negatives, words like ready, move, much, number, sales, website, handover, delivery, layout, open, when, will, nearby, view, unit, furnished, registration and rupees block searches such as "project ready to move", "project contact number", "project website", "plot layout" and "how much". In the UAE list, "dxb" is Dubai itself. These words are never added. Any negative that matches the project's own keywords, builder, project or location names is also skipped: for example "dwarka" for a Dwarka project, "panchkula" for a Panchkula project, "heights" for "X Heights".
2. **Pinning only one headline per position ruins Ad strength.** We pin H1+H4 to position 1, H2+H5 to position 2 and H3+H6 to position 3. Your H5 and H6 are already the second typology and pricing headlines, so each pinned position gets two choices and the ad can still rotate.
3. **The RERA number is a legal requirement, not optional.** RERA Act s.11(2) asks every advert of a registered project to show the number and the RERA website. We followed "not in every description", but the number goes in a callout and the reviewer is reminded. Missing RERA is now a warning, not a block.
4. **The Dubai list includes Cape Town but excludes all of Western Cape.** An exclusion always wins, so Cape Town could never run. We kept Cape Town and dropped the Western Cape exclusion.
5. **The display lists contradict each other.** news18.com, india.com, indiatimes.com, abplive.com, aajtak.in, indiatoday.in and sudarshannews.in are both included and excluded. Excluding indiatimes.com and india.com also blocks Times of India, Economic Times and Zee News. youtube.com is excluded while 13 YouTube channels are targeted. The ad group shows only on the listed places, so we kept the includes and dropped those 8 exclusions. Re-add any you really want blocked.
6. **Bidding text was contradictory.** It says "Manual CPC only" and then "this is okay" for the smart-bidding rows. Search is Manual CPC only, and the smart-bidding guidance stays only for other campaign types.
7. **Excluding NRI locations from the Indian campaign is not needed.** Indian campaigns now reach only people who are in the Indian places, so NRI users never see them. That is the same effect without 113 exclusions.
8. **Images from landing pages carry a risk.** Banner pictures often have text on them, and some states need the RERA QR code. Google limits text on images, so the reviewer checks every picture taken from a page.
9. **Posh pin codes inside a city that is already targeted add no reach.** They are still useful for reports and bid changes, so they are added and named at review.
10. **Not possible through Google's API, or needs your setup:** the lead form asset (accept Google's lead form terms in the account first) and the price asset (needs a price per typology). Add both in Google Ads. The "Submit lead form" goal needs a website lead-form conversion action in the account; if none exists, the reviewer is told.

## Trainer update (19 Dec 2026, second note), Google Search
| # | Trainer said | What the engine does now |
|---|---|---|
| 1 | Device bids: desktop +5%, mobile +10%, tablet -90% | Set at campaign creation (checked in Google: 1.05 / 1.10 / 0.10). Fixed a bug: the old device tool sent "+30%" as 0.3, which Google reads as -70%. |
| 2 | Location option "People in, or who show interest in, your targeted locations" | Search now uses PRESENCE_OR_INTEREST (exclusions: people in them). This replaces the "people in only" rule from the first doc. Display stays "people in". |
| 3 | AI Max disabled | Already set (checked in Google). |
| 4 | Audience segments: Observation | Already set (checked in Google). |
| 5 | Theme new keywords into new ad groups | New rule T11, checked by code after the AI writes the plan: builder+project(+location) → core group; builder+location → builder_location; project+location → project_location. The trainer's Vaibhavlaxmi example now comes out exactly as given. Brand groups may hold 1-2 keywords (the minimum per group went from 3 to 1). |

## Trainer update (19 Dec 2026, third note)
| Trainer said | What the engine does now |
|---|---|
| The user will not give the official website: find it | Research finds the builder's site itself from the AI's suggestion, links on the landing page and the usual domains (name, name+group/developers/realty/…, .com/.in/.co.in). Each candidate is opened and scored: project on the page +4, developer-style title +2, brand domain +1/+1, partner / consultant wording -6. Checked: godrejproperties.com, vaibhavlaxmidevelopers.com, countygroup.in, sobha.com, prestigegroup.com. The landing page and that site feed the descriptions. |
| Use a radius for PIN codes | Google Ads has no Indian PIN-code places, so every PIN code in the brief or plan becomes a 5 km radius around it (Google places the code itself; checked: 122002 → Gurugram). Search and Display. |

## Trainer update (19 Dec 2026, fourth note): price + promotion assets
| Trainer said | What the engine does now |
|---|---|
| Add a price asset, managed by us | Rule T12. The AI writes priceItems (one per typology / size) from the landing page, official site and the brief's new field "Price per typology". Code checks every price is written in those sources, converts it (₹4 Cr = 4,00,00,000) and adds a Google price asset (From, 3-8 items) when 3+ are real. Made-up prices are dropped. If the AI leaves the items out, code builds them from "Price per typology". With fewer than 3 real prices there is no price asset, and the checklist says why. Correction: we never fill gaps with the starting price (₹4 Cr for a 4 BHK would be a false price). |
| Promotion: take any offer, e.g. first come first serve | Correction: Google refuses a promotion without a ₹ or % discount (checked). So a promotion is added when the sources state an amount (e.g. "₹2 Lakh off on booking", "5% off"). Offers without an amount (first come first serve, booking open, zero brokerage) go in the callouts. The chat now asks for a discount with an amount and for prices per typology when the landing page lacks them. |

## Trainer update (22 Dec 2026): the user's ad-group structure + tight theming (Google Search)

Feedback on BRAND_wal_serenia_search (710-579-1578): the user's ad groups were not built and the groups were not properly themed.

| # | Rule | How the engine applies it |
|---|------|---------------------------|
| T12 | The user's structure is kept | The brief field `adGroupPlan` takes the user's ad groups + keywords (list, rows, or the pasted campaign / adset / keyword table). The strategist must start with every user group (code enforces it); the composer keeps every user keyword in its group. Code rejects a plan where a user keyword is missing, a user group is split, or two user groups are merged. The theme re-grouping step (T11) never moves a user keyword. |
| T13 | User + our brain | Each user group gets 2-5 variants of its theme (other name forms, synonyms, new modifiers); T15 then gives each name form and new intent its own group. A few extra groups only for important missing themes. `onlyUserKeywords` (only when the user asks) builds just the user's keywords. Loose keywords go in `extraKeywords` and are placed by theme. |
| T14 | One theme per ad group | Every keyword carries its group's theme words; a keyword is never in two ad groups (code rejects duplicates across groups). Theme headlines after H12 talk about the group's theme. |

## Trainer update (22 Dec 2026, team sheet on L&T Aravista): tighter theming

The team compared our L&T Aravista build (run 181f8eac) with how they would group the same keywords. Their way is better for ad relevance, so the engine now does it (code, after the AI, playbook flag `process.tightThemes`):

| # | Rule | How the engine applies it |
|---|------|---------------------------|
| T15 | One search intent per ad group | Each name form is its own group: builder + project (`l&t_aravista_price`), project only (`aravista_price`), other spellings / forms (`lnt_aravista`, `l&t_realty_aravista`). A keyword stays in a group only when its theme words contain the group's, or the other way round (possession / possession date, rera / rera number, booking / booking amount, price / price list, 3bhk = 3 bhk). Any other modifier gets its own group (cost, clubhouse, swimming pool, unit plan, site plan, layout plan, new launch, construction update, address, sector 86). New groups start with the ads of the group they came from, so the reviewer checks their theme headlines. The user's own keywords never move. |
| T15b | No plural duplicates | The same keyword in singular and plural is kept once, as the singular ("floor plans" dropped when "floor plan" is there). Google matches both forms anyway. A user's plural counts as present when the singular is kept. |
| T15c | Names as the team writes them | Ad group and campaign names keep "&" from the builder's name (`l&t_aravista`, `BRAND_l&t_aravista_search`), not `l_t`. |

Small differences that remain from the sheet (judgement calls the AI makes, not code): the sheet also splits "flat booking", "3 bhk price", "new launch price" and "offers" into their own groups, and keeps "payment schedule" in the payment plan group. The code keeps the first four with their parent theme (their words contain it) and gives "payment schedule" its own group (no shared theme word). Tested on L&T Aravista: 52 groups vs about 50 in the sheet, the same keywords, 0 theming errors.

## Trainer update (22 Dec 2026): Demand Gen (team review of bhumika_the_icon)

| # | Team point | How the engine applies it |
|---|------------|---------------------------|
| DG1 | Headline 1 = developer + project | Code puts "<developer> <project>" first (moves the right headline up, or adds it). |
| DG2 | Bidding: target CPA ₹400 | Code sets Target CPA ₹400 for INR accounts (`process.targetCpa`, brief.targetCpa wins). Google refuses `maximize_conversions.target_cpa_micros` for Demand Gen, so the Target CPA strategy is used. Warns when the account has no primary conversion action. |
| DG3 | Locations on the campaign | Campaign created with campaign-level targeting (`demandGenCampaignSettings.upgradedTargeting = false`), locations on the campaign, Presence only. |
| DG4 | Channels | "Let me choose": YouTube in-feed, Discover, Gmail, Maps. Not in-stream, Shorts or Display (`defaults.demandGen.channels`). |
| DG5 | Audience was not made | The AI writes 15-30 audience search terms. Code builds a custom segment from them plus in-market "Residential Properties" (when Google has it) and attaches it to the ad group. |
| DG6 | Creatives / image sizes | Every photo is cropped to exactly 1200×628, 1200×1200, 960×1200 (4:5) and 1080×1920 (9:16), focusing on the main subject. The 4:5 and 9:16 photos are made from the project's own photos when none were given. Wrong shapes no longer stop the build. |
| DG7 | Sitelinks missing | 4-6 campaign sitelinks to the landing page. |
| DG8 | Audience not built from the given keywords and URLs; segment shown as "interests or purchase intentions"; name had a number added | The user's audience keywords (brief.audienceKeywords, else the ad-group keywords) come first, AI terms only fill up to 50; the user's URLs go in. Segment type "People who searched for any of these terms on Google" (+ "browse websites similar to" the URLs). Audience and segment are named exactly as the user gave (a date is added only if Google says the name is taken). In-market: exact "Residential Properties" (never "For Rent"). |
| DG9 | 4 creatives with project name, configuration and price | Engine makes 4 creatives from the project's own photos in all 4 sizes (1200×628, 1200×1200, 960×1200, 1080×1920): project name, "by" developer, configuration (typology), starting price, location and "Book a Site Visit", plus the logo. Facts only from the brief. Saved in the Library, placed before the plain photos (5 per size, 20 in all). Reviewer checks the text. |
| DG10 | "10 km radius of the project + PIN codes" | PIN codes = 5 km radius each; brief.projectRadiusKm = radius around brief.sublocation (the project's address). All on the campaign, together with named places. |
| DG11 | Audience types (doc "Audience for demand") | One type per campaign, brief.audienceType: **brand** (Discovery type 1, default) = brand keywords + project URLs + in-market Residential Properties; **brokers** (type 2) = brokers' / property apps + in-market Apartments (For Sale) + Houses (For Sale), no keywords or URLs; **nri** (type 3) = NRI keywords (templates + only NRI-intent AI terms) + project URLs, no in-market. App lists for India and Dubai (Dubai / UAE places) are in the Demand Gen playbook (process.audienceTypes); edit them there. |
| DG12 | Google refused the button text ("Book visit") | Only Google's button texts: Learn more, Book now, Contact us, Get quote, Sign up, Get offer … Others are mapped (visit → Book now, enquire → Contact us) or left automatic; if Google still refuses, the ad is made with the automatic button. |
| DG13 | Team series: Discovery 1, 4, 7 same audience; 2, 5, 8 same; 3, 6, 9 same (each built new, same content) | No type given: the number in the campaign / audience name ("…_demand_05", "discovery 5") picks it: 1/4/7 brand, 2/5/8 brokers, 3/6/9 nri (playbook process.audienceTypeCycle). A type the user states wins. Each campaign gets its own new audience. |
| DG14 | AI named the campaign itself; two of the series clashed | brief.campaignName is used exactly for the campaign, the ad group and the audience (unless adGroupName / audienceName are given). The number is part of the duplicate check, so 04 / 05 / 06 of one project go together. |

## Creative engine (owner, 23 Dec 2026)
The engine makes the ad pictures by itself, in the background, while the chat goes on (tools `creative_make` / `creative_status`; the Demand Gen build reuses the chat's set or makes one). Code: `agentic/creativeEngine.ts`, `imageGen.ts`, `creatives.ts`.

| # | Rule |
|---|---|
| CE1 | Where pictures come from, in order: (1) the user's uploads for the project; (2) the project's own pages (landing page, project websites given); (3) the developer's official website: only its page about this project gives photos, the home page gives only branding; (4) brochures (PDF): uploaded, linked on those pages or given; (5) nothing anywhere: artistic impressions from the brief (AI image if a Gemini / OpenAI image key is set, otherwise a drawn illustration). |
| CE2 | Branding: the developer's logo (user's, else the pages') in a white chip, and the logo's main colour on the button and the price line. |
| CE3 | Photos are checked: at least 800×450, not a floor plan / map / text page (mostly white), the same photo only once. |
| CE4 | Printed only from the brief: project, "by" developer, configuration, starting price, location, the button (playbook demandGen.creativeCta) and a very small line: "Artistic impression" (playbook demandGen.creativeDisclaimer) + RERA number + RERA website when given. |
| CE5 | AI image prompts describe only what the brief says (kind of project, typology, city, listed amenities) and forbid text, logos, brands, recognisable people and landmarks. |
| CE6 | Real pictures first: the user's finished creatives (pictures that already carry text, found by name or by a letter-edge check) are used as they are, fitted to each size on a blurred copy of themselves, never cut or written over; then real photos with the facts; artistic impressions only fill what is missing. Website / brochure pictures with text are skipped (someone else's phone, offer or old price). |
| CE7 | No overlap: the facts go on the calmest side of the photo (measured), the logo in a free corner away from the text and the button; when every side is busy, the photo gets its own part of the frame and the facts + logo a panel next to it. Drawn pictures are drawn at the size of their space. |
| CE8 | Logo always a transparent PNG trimmed to the logo: a plain background (white JPG) is removed, letter insides too; a soft glow only when the logo would not stand out. A logo that cannot be cut out sits on a panel of its own background colour; a box is the last resort. The Google square logo is a transparent PNG too. |
| DG15 | Audience types are named Type 1 (brand), Type 2 (broker apps + in-market for sale) and Type 3 (NRI). Type 2 has two app lists: "Type 2 India" and "Type 2 Dubai" (brief.audienceRegion IN / AE); the chat asks which when only "Type 2" is said, so the lists never mix. |
| CE9 | Pictures are free first; a paid key is the last resort. Order: your ready creatives → real project photos (uploads, project site, developer site, brochure) → the built-in library of free real photos (CC0 / public domain, checked by eye, interiors / amenities / lifestyle only, never building exteriors; printed "Representative image") → AI image key if one is added → drawing. The project type and amenities pick the library scenes (retail / food court → mall, food court, cafe; homes → living, bedroom, kitchen, pool, garden). |

### Law and policy notes (shown with every set)
- **RERA:** ads of a registered project must show its RERA registration number and the state RERA website (RERA Act 2016, section 11(2)). With reraNumber / reraWebsite in the brief they are printed on every creative.
- **Not misleading:** Google Ads (Misrepresentation policy) and Meta (advertising standards) refuse pictures that mislead. A creative must not show towers, views, amenities or finishes the project does not have, and never another project's photos. Artistic impressions say so on the picture.
- **Copyright:** pictures come only from the user's uploads, the project's / developer's own pages and brochures; never from property portals or other developers.
- **Disclaimers readable:** "Artistic impression" is small but readable (about 1.6% of the picture height, at least 12 px), as ASCI expects of disclaimers.
- **AI images:** allowed in Google and Meta ads when they do not mislead. Images from some AI models carry an invisible watermark (Gemini: SynthID); leave it in. Meta may show an "AI info" label.
- **Price with \*:** the terms ("plus taxes and charges", etc.) must be on the landing page.

| DG16 | Team doc "audience final 24 dec, 2026" (replaces the in-market / keyword parts of DG5, DG11, DG15) | **Type 1** and **Type 3**: audience keywords only the ones the user gives (no AI or template terms); project URLs found by the engine; nothing from interests / in-market. **Type 2**: broker apps only (no keywords, no URLs); the India or Dubai list by the landing page's location (a "Type 2 India / Dubai" said by the user wins; when the page is unclear, the ad locations); in-market New Houses / New Apartments / Houses / Apartments (For Sale) only for residential projects. Playbook: `onlyUserKeywords`, `regionFromLanding`, `inMarketResidentialOnly`. |
| DG17 | Team doc "all changes discovery" (24 Dec 2026) | 1) Conversion goal only "Submit lead forms (account default)" (all its origins; the account's other goals off for the campaign). 2) Locations on the campaign: 10 km radius around the project (brief.sublocation + city) + nearby posh-area PIN codes (5 km each); the city is left out (kept only when there is no project address); a failed project radius stops the build. 3) View-through conversion optimization on (Campaign.view_through_conversion_optimization_enabled). 4) Channels: YouTube in-stream, Shorts, Discover, Gmail, Maps (no in-feed, no Display). 5) Business name on the ad = the project name (25 chars, whole words). 6) Several Discovery campaigns of one project: later ones copy the first one's headlines, descriptions and CTA (wait up to 4 min when started together; only once, so a later edit stays). |
| S-NEG2 | Team (24 Dec 2026): "for now" the Search default negatives are only these 30 (India and Dubai alike): affordable, career, charges, companies, interior, issues, job, latest, layout, legal, limited, list, logo, ltd, maintenance, metro, model, pdf, photos, private, pvt, railway, reddit, rent, rental, resale, station, video, videos, walkthrough | `presets.ts NEGATIVES_TEAM`; the AI's own negatives are not added (`onlyTeamNegatives`). A word that is part of the campaign's own keywords or names is still skipped (e.g. "metro" for "Metro Heights"). "layout" removed from NEGATIVE_NEVER because the team listed it. Old doc lists kept as NEGATIVES_INDIA_DOC / NEGATIVES_UAE_DOC to switch back. |
| DG18 | Team (24 Dec 2026, afternoon) | 10 km radius centred on the project's exact location: brief.projectLocation (Google Maps link / lat, lng), else the map on the landing page / official site (coordinates in the embed or link), else the place named on that map or the project's own name on OpenStreetMap (only within 15 km of its area), else the area address (with a note asking for the Maps link). Google Ads gets a geoPoint radius. Channels changed again by screenshot: YouTube in-feed, Discover, Gmail, Maps only (no in-stream, Shorts, Display): replaces DG17 point 4. |
| DG19 | Team (24 Dec 2026, sample "Trump Towers Hyderabad" + "max 4 images" + "audience URLs 25-30") | Creatives: premium design (gold serif project name, city in spaced capitals, gold dividers, pin + location, configuration, price in a gold-framed box — "Price On Request" when no price —, small gold button, logo in a free corner, thin gold frame); layout per size (1.91:1 / 1:1 text column on the calmer side, 4:5 / 9:16 centred in the calmer top / bottom); every line measured with the real font and wrapped / shrunk so no text is ever cut (render fails rather than draw outside the frame). The ad gets at most 4 images: 1 per size (playbook imagesPerShape 1). Audience websites (Type 1 / 3): 25-30 pages about the project (portals, SEO, sponsored listings, builder page) collected by the chat; every URL opened, kept only if it names the project (blocked portals kept when the link names it; dead pages dropped), max 30, note when fewer than 25. |
| DG20 | Team (24 Dec 2026, Diksha's Trump Towers chat) | Creatives: (owner, same day: "blank background, match the bg, no shadow, white box last resort") the logo sits plainly on the picture, no plate and no shadow: first choice its own spot just above the text on the dark shade (like the sample), else the free corner where it has the most contrast (above the legal line); only when no spot gives enough contrast, or its own background could not be removed, a clean white box (a logo with its own dark background keeps that colour); project photos trimmed 6% on each edge (their own fine print / watermarks) and given richer colour + soft vignette; 4:5 and 9:16 use a bigger text band and larger text. Team members can make creatives in the chat (creative_make / creative_status: pictures only, nothing in ad accounts). The audience-URL check runs only for types that use URLs (not Type 2). |
| DG21 | Owner (24 Dec 2026: "best each time for all case", "do all best as basic") | Every creative chooses its best version by itself: photos get a quality score (sharpness on a big copy, exposure, contrast, colour, size; plans / brochure pages / blank walls and blurry or dark photos go last; uploads still first); every size is drawn in both layouts (text left / right, or top / bottom) and scored (text size reached, calm background behind the text, logo plain, photo not blown up); the better layout is kept, and each size's creatives are ordered best first, so the ad (1 image per size) always gets the best one. The user's own ready creatives stay first. |
| DG22 | Owner (24 Dec 2026: "uae and maharastra me creative me qr code and rera is mandate, landing page se le ke dal, nahi toh mango chat me"; "puncy best images, hd") | Maharashtra (city / area or a MahaRERA-style number) and UAE (emirates, .ae site) projects: the regulator's number and QR code are mandatory on every creative. The engine takes them from the landing page / official site (number: project RERA variable or text near MahaRERA / permit; QR: pictures on the page, read with a QR reader, used only when the code opens the regulator's page, or when the user uploads it). Printed: the QR on a white square with "MahaRERA" / "DLD Permit" in a corner away from the text, big enough to scan (each finished creative is checked to still read), the number in the legal line ("MahaRERA No. …" / "Permit No. …", plus the agent's MahaRERA number when the page shows it) on a soft dark fade. When either is missing, the build stops at validate (needs input) with the question for the chat. All creatives: HD (no colour subsampling, light sharpening), punchier colour. |
| DG23 | Owner (25 Dec 2026: "Demand Gen ke campaigns one, two, three types bilkul same rahega, bas ads video ads rahenge; image ki jagah video; logo, project name, developer name, configuration le ke attractive video") | brief.adFormat "video": the same Demand Gen campaign (types 1-3 audiences, text, places, channels); the ad is a video ad (google_create_demandgen_video_ad) instead of the image ad. The creative engine (videoEngine.ts, ffmpeg) makes 3 videos (16:9, 1:1, 9:16, ~11-14 s) from the project's best photos: scene 1 logo + name + city + developer (slow zoom), scene 2 configuration + location (pan), scene 3 starting price (only when given), end card logo + name + configuration + price + call to action; text fades / rises in, cross-fades; gold frame, legal line and (Maharashtra / UAE) the regulator's QR on screen all the time. Silent (no licensed music / voice key). Google takes video ads only from YouTube: the build stops at validate with the video links until youtubeVideoUrls are given (upload as Unlisted); nothing is created before that. No image uploads in video mode. |
| DG24 | Owner (26 Dec 2026: team screenshot of Google's "Call to action text" list, "Ads m Contact us use karna") | The call-to-action button on Demand Gen ads is "Contact us": image ads (callToActionText) and video ads (a CallToActionAsset CONTACT_US attached as callToActions). Set in the playbook (defaults.demandGen.adCta; Video playbook defaults.video.adCta), not chosen by the LLM. If Google refuses it, the ad is made with the automatic button. The button printed inside the creatives / videos stays "Book a Site Visit" (creativeCta). |
| DG25 | Team screenshot (28 Dec 2026) | Discovery **Type 2**: a **commercial** project (shops, retail, office, showroom, SCO, mall, food court, high street; from typology / product / propertyType) gets only the in-market segment **Commercial Properties (For Sale)** instead of the 4 residential ones. Residential projects unchanged. Plots / land: Google's API has no "Residential Plots" segment (checked 28 Dec), so none is added yet (decision pending). Playbook `inMarketCommercial`; editable in Team settings. |
| YT1 | Owner (26 Dec 2026, team doc "Creating Youtube Campaign": Video views, Target CPV ₹2, ₹500/day, in-stream + in-feed + Shorts, Display / video partners off, related videos, ad group = campaign name, audience + custom segment, keywords, topics, URLs, CPV bid) | Google lets no software create Video campaigns (Google Ads API docs: "Video campaigns cannot be created or mutated"; Ads scripts: "you can't use scripts to create video campaigns"). The YouTube playbook (campaignType youtube / video) therefore builds a Demand Gen video campaign on YouTube only (in-stream, in-feed, Shorts; no Discover, Gmail, Maps, Display), PAUSED, Maximize clicks, ad group named as the campaign, the team audience (types 1-3, custom segment), video ad with "Contact us", sitelinks; and writes the step-by-step sheet for the Video views campaign (google_video_views_plan; shown on the campaign page with a Copy button) for the team to create in Google Ads. Sheet values (goal, formats, Target CPV ₹2, networks, topics, audience groups) live in the playbook defaults.videoViews. |
| YT4 | Team docs "Youtube 1 skippable ads", "Youtube 2 In-feed", "Youtube 3 Shorts" (30 Dec 2026) | Three YouTube campaigns, picked by brief.youtubeFormat (1 skippable / 2 infeed / 3 shorts; none = the combined Video views campaign of YT1). 1: objective YouTube reach, views and engagements, buy Reservation, Standard reach, Skippable in-stream only, campaign group named as the campaign with frequency target Weekly 3, all languages, Fixed CPM, campaign total + dates given at making, YouTube + Google TV + video partners, ad group = campaign name, demographics all except Unknown, 4-5 topics and in-market by project kind (residential: Residential Properties (For Sale); commercial: Commercial Properties (For Sale); plots: Google has no plots segment (checked on the API 30 Dec), topic Lots & Land instead), video link, reservation terms once per account. 2: Auction, Video views, campaign group named as the campaign with Increase campaign group reach, In-feed only, places per project, all languages, Target CPV, campaign total ₹500 + end date, networks as Google shows, related videos, ad group = campaign name, the Discovery audience, video link, CPV bid ₹5. 3: as 2 with Shorts only and the project's keywords. Google's API (v26) and scripts cannot create Video campaigns, Reservation or campaign groups, so the panel writes the sheet for the chosen type and builds the Demand Gen stand-in on that one YouTube format only (single-format ad groups tested on the dummy account). Values in the YouTube playbook defaults.videoTypes; changeable in Team settings → YouTube campaigns. |
| CV1 | Team doc "conversion tag" (30 Dec 2026) | Lead conversion per account: Goals → + Create conversion action → Conversions on a website → scan the site (Google tag ticked) → Submit lead form → Install an event snippet; Primary; name = project name; same value 1 (account currency); count One; click 90 / engaged-view 3 / view-through 1 day; data-driven. google_create_conversion_action teamLeadForm: true does exactly this (presets.ts TEAM_LEAD_CONVERSION; engaged-view is Google's default 3) and returns the event snippet; tested on the dummy account (read back, then removed). Shown as the steps in Landing pages → Pages to fix → No lead conversion. |
| LOC-PIN | Owner (30 Dec 2026, screenshot of Team settings "Radius around each nearby PIN code": "we dont want radius, need to use exact pincode only") | PIN codes are targeted only as Google's own PIN-code places (geo_target_constant type Postal Code, looked up by the exact number through the brief's account; Google has 9,500+ Indian PINs). No radius around any PIN code in any campaign type (Search, PMax, Display, Demand Gen, YouTube); the "Radius around each PIN code" settings and the radius_pins build step are removed. A PIN Google does not have (e.g. 122001, 122002, 122011, 122018 in Gurugram, checked) is not targeted and is named in the review. Demand Gen "only project radius + nearby PINs" keeps the exact PIN places (cities still left out). The 10 km radius around the project itself stays. Replaces the PIN part of DG17 / DG18 ("5 km each"). |
| PM1 | Owner (28 Dec 2026, team doc "Performance campaign": "combination of search and discovery") | Performance Max playbook: objective Leads with only "Submit lead forms (account default)", Maximize conversions, asset group named as the campaign; 12-15 headlines, 5 long headlines, 5 descriptions written like Search (team order); creatives (engine) + photos in landscape, square and portrait 4:5 + logo; locations like Search (team lists, PIN radius, exclusions); search themes = the Search keywords; audience signal like Discovery (custom segment by audience type); sitelinks, callouts, snippet, price, promotion, call, WhatsApp message like Search; the team negative list; ₹200 a day when the brief gives no budget (playbook defaults.briefDefaults). |

| DG-NRI3 | Demand Gen Type 3 (NRI) audience, from the team sheet "nri.csv" (30 Dec 2026): your own NRI keywords first, then the team's 41 terms, filled with the project. {builder} and {project} come from the brief, {typology} is the size (e.g. 3 BHK), {location1} is the project's area (e.g. Kokapet) and {location2} is the city. A term with an unknown part is left out. The terms the AI suggests are not used, and there are no interests or in-market segments. The project URLs are found by the engine. The list can be edited in Team settings → Type 3: NRI search terms. | Team sheet nri.csv | New | Approve |
| IM-PLOTS | Plots / land projects (team screenshot 30 Dec 2026): in-market "Residential Plots" (Google Ads shows it as "In-market: other"; search "plots for sale"). Demand Gen Type 2 uses it in place of the 4 home segments. It is also in the YouTube 1 sheet. Google's API does not list it (818 in-market segments checked, none for plots), and no campaign in the 200 biggest accounts uses it yet. Found 30 Dec on the dummy account: Google Ads saves it as a Google-made custom segment in the account (type PURCHASE_INTENT, named "Residential Plots") once someone picks it in Google Ads. The API cannot create that kind of segment. So the build reuses the account's own copy (tested on the dummy account: Google accepted it in a new audience). In an account that does not have it yet, the build result and the review say to add it once by hand; after that, every plots campaign in that account gets it automatically. Team settings: "Type 2: in-market segments (plots projects)" and "YouTube 1 Skippable: in-market (plots)". | Team screenshot | New | Approve |
| YT5 | Owner, 30 Dec 2026: YouTube type by the campaign's number, the same way Demand Gen picks its audience types. YouTube 1, 4, 7 = 1 Skippable; 2, 5, 8 = 2 In-feed; 3, 6, 9 = 3 Shorts (e.g. tribeca_trump_youtube_02 → In-feed). A type the user names wins. With no type and no number, the default is the combined Video views campaign at target CPV ₹0.40 and ₹500 a day. Team settings: "Video views (combined): target cost per view". | Owner | New | Approve |
| CV2 | Owner, 30 Dec 2026: Landing pages → Pages to fix → No lead conversion has a **Create lead conversion** button for each account. It makes the team's lead conversion (CV1 settings), named after the project the person types, after a confirm step. Only for people with the Landing pages permission and access to that account, and only for ENABLED accounts. It makes nothing when the account already has a web lead conversion, counts leads by import, or has a lead conversion owned by the manager account, so leads are never counted twice. It shows the event snippet to copy. It measures only and spends nothing. | Owner | New | Approve |
| TGT1 | Team doc "Performance and youtube age group and devices setting" (30 Dec 2026). All YouTube and Performance Max campaigns get: age 35 to 54 and Female + Male, without Unknown; only Computers + Mobile phones (tablets and TV screens off); Android 17.0+, iOS 26.0+ and MacOS; and the team's 63 phone models. What Google's API takes, by campaign type (tested on the dummy account): **Performance Max**: age and gender (as campaign exclusions) and devices are set by the build; operating systems and device models are refused by the API, so the review lists them to tick in Google Ads. **YouTube** (Demand Gen stand-in): age and gender go inside the audience (the only place Google takes them there); devices, operating systems and 56 of the 63 models are set on the campaign; the 7 iPhones are listed by Google's API only as codes (e.g. "iphone18,1"), so they are named in the review to tick by name. The YouTube sheet lists all of it. Team settings: "Age, gender and devices (YouTube + Performance Max)". | Team doc | New | Approve |
| N1 | Team message 30 Dec 2026: besides BRAND_ and COMP_, each project can get **NRI_{builder}_{project}_search**: the NRI countries (team list) with India excluded (the project's own Indian places are not targeted, they would clash with the exclusion), and the team's NRI keyword sheet as the ad groups and keywords ({project} {builder} {location1} = area, {location2} = city, {typology}; a line with an unknown part is left out); ads, assets and settings as brand. Daily budget ₹1000 (INR accounts) / AED 100 (AED accounts), max CPC ₹65 / AED 3, when the brief gives none. | Team | New | Approve |
| G1 | Team message 30 Dec 2026: **GENERIC_{builder}_{project}_search**: only generic keywords (typology + area, new launch / projects in the area, flats for sale …); the engine removes any keyword with the builder's or project's name (incl. L&T as lnt / l and t). Ads, assets and settings as brand. Daily budget ₹700 / AED 25, max CPC ₹13 / AED 2, when the brief gives none. Brand, NRI, Generic and competitor campaigns of one project are separate campaigns for the duplicate check. | Team | New | Approve |
| CV3 | Team reference creatives (6 images, 30 Dec 2026): no black boxes or black shade. Three looks, picked from the real colours of the photo behind the text: **Ivory** (bright / warm rooms and daylight: cream paper, espresso serif text, deeper gold), **Emerald** (greenery: deep forest green and gold), **Midnight** (sky, dusk, night: night blue and gold). Name in a large serif with open letter spacing, city in spaced capitals, "by Builder" in italics, gold hairlines with a small diamond, price card in the theme's colour with a gold double line, CTA pill (espresso on ivory, gold on dark), gold double frame, soft edge in the theme's colour. | Team | New | Approve |
| CV4 | Conversion tag on landing pages applied by the panel, one click per website ("Apply automatically"), and kept there: checked every 2 hours, put back when a new upload removed it, only when missing or wrong; backup + Undo per website; Tag Manager / iframe forms / pages without a thank-you page are left alone with the reason. | Owner (30 Dec 2026) | New | Approve |
| AP1 | Appeals: one-click landing page fix before appealing (official-site claims, disclaimer, privacy link, RERA from the same project; backup + Undo; kept while the appeal is open); the team only copies the appeal text. One appeal at a time per account; a new one only 7 days after the last one was sent (Google may stop processing). | Owner (30 Dec 2026) | New | Approve |
| YT6 | Team doc "Youtube Ads final" (30 Dec 2026), Video views campaign, in the doc's order: + New campaign → YouTube reach, views, and engagements → Auction → Video views; name; all 3 ad formats; locations in bulk; All languages; Target CPV; **Campaign total, Ends in 2 weeks** (total = day budget × 14 unless the brief gives one; the panel's campaign gets the same end date from the build day); **2 related videos from the ad video's own YouTube channel** (the panel reads the channel); age / gender / devices / OS / models as TGT1; ad group, audience and its custom search terms **named as the campaign**; keywords; video; **display paths contact-us / enquire-now** (also on the panel's video ad); one long headline, description, business name; logo; sitelinks; Create, then Paused. Team settings: yt.days, yt.related, yt.paths. | team doc | New | Approve |
| CV5 | Owner, 31 Dec 2026 (omaxe_lincoln_p_max_new: "only one colour combination is good, rest bekar; use the actual project image, mostly light, dark only when required; creative module needs an eye and brain"). Looks: light first. Ivory (cream) on warm photos, Pearl (white, navy text) on cool ones; Emerald / Midnight only when the whole photo is dark (night / dusk). The logo colour becomes the gold only when it is a warm gold (a blue logo made blue-gold titles). Eye (Claude on the workspace plan, pictures only, no tools): checks the found photos (project picture? sharp? subject spot for the crop), each size gets the photos whose shape fits it, then reviews every finished creative 0-10; under 7 drawn again once with its fix (light / dark / other side / other photo) and looked at again; under 6 left out when the size has 2 good ones. Without Claude: the engine's own checks, said in the notes. | owner | New | Approve |
| YT7 | Owner, 31 Dec 2026 (account 111-502-2076): dr_youtube_02 made by hand (Video, Target CPV, campaign total, 2 weeks) is what is wanted; dr_youtube_03 made by the panel (Demand Gen) is wrong. Google refuses software for Video campaigns (API v26: create and every edit except the budget = MUTATE_NOT_ALLOWED, tested 31 Dec 2026). So a YouTube campaign = the panel uploads the logo, makes the custom segment named as the campaign (Add saved audience → Custom search terms), writes the YT6 sheet; the team makes the campaign in Google Ads (paused); google_check_video_campaign reads it and lists what is right and what to fix (rules from the playbook: age, gender, devices, days, Target CPV, campaign total). Demand Gen video stays its own campaign type. | owner | New | Approve |
