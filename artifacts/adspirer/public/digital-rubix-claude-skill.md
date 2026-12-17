---
name: digital-rubix-ads
description: Manage ad campaigns across Google Ads, Meta Ads, LinkedIn Ads, and TikTok Ads using the Digital Rubix MCP server. Use when the user wants to analyze performance, research keywords, create campaigns, optimize budgets, manage audiences, or audit ad accounts.
---

Manage advertising campaigns across Google Ads, Meta Ads, LinkedIn Ads, and TikTok Ads using the Digital Rubix MCP server (235 tools, including a built-in Looker Studio link generator that opens pre-wired Google Ads & GA4 dashboards in one click for any connected account: Google 85 tools covering Search/PMax/Display/Smart Display/Shopping/Demand Gen/YouTube + full ad lifecycle (pause/enable ads & ad groups, update RSAs, shopping performance, auction insights, landing page analysis, customer match, labels, ad scheduling, geo exclusions, conversion tracking, optimization recommendations); Meta 44 tools covering image/video/carousel/lead-gen/OUTCOME_LEADS + custom conversions, image/video library, full ad set & ad lifecycle; LinkedIn 50 tools covering campaign groups CRUD, creative lifecycle (pause/enable/update/delete), lead form responses, conversion creation, demographic reports, audience forecasting, matched audiences, multi-account; TikTok 38 tools covering full ad lifecycle (list/pause/enable/update ads & ad groups), custom audiences, pixels, account info; plus 18 utility tools — including generate_looker_studio_link for instant Google Ads / GA4 Looker dashboards, — monitoring alerts, scheduled briefs, custom user skills, industry benchmarks, wasted spend analysis, creative fatigue detection, and anomaly detection across all 4 platforms).

## When to Use This Skill

Activate when the user:

- Asks about ad campaign performance ("How are my Google Ads doing?")
- Wants to research keywords ("Find keywords for my SaaS product")
- Needs to create campaigns ("Launch a Google Search campaign for...")
- Wants budget optimization ("Where am I wasting ad spend?")
- Mentions advertising platforms (Google Ads, Meta, LinkedIn, TikTok)
- Asks about ad accounts or connections ("Which ad platforms are connected?")
- Wants to update targeting, bids, keywords, or creatives

## Required Workflow

**Follow these steps in order. Do not skip steps.**

### Step 1: Check Connected Platforms

Always start here before any ad operation:

- Call `get_connections_status`
- Returns connected platforms, connection health, and account names
- If the target platform is not connected, direct the user to https://digitalrubix.co/connections

### Step 2: Save Business Context (First Session)

If no business profile exists, prompt the user to set one:

- Call `get_business_profile` — if no profile saved, call `save_business_profile`
- Params: `businessName`, `industry`, `targetAudience`, `defaultCurrency`, `defaultLocation`, `brandVoice`
- Once saved, use this context for all campaign creation without re-asking

### Step 3: Identify the Task

| User goal | Workflow | Key tools |
|-----------|----------|-----------|
| View campaign metrics | Performance Analysis | `google_get_performance`, `meta_get_insights`, `linkedin_get_analytics`, `tiktok_get_reports` |
| Cross-platform overview | Cross-Platform Dashboard | All performance tools + waste analysis tools |
| Find keywords | Keyword Research | `google_keyword_suggestions`, `google_analyze_search_terms` |
| Research before new campaign | Campaign Research | `WebSearch`, `WebFetch` + `google_get_performance` |
| Create a campaign | Campaign Creation | Campaign Research first, then platform-specific flow |
| Reduce wasted spend | Budget Optimization | `google_analyze_wasted_spend`, `meta_analyze_wasted_spend` |
| Switch accounts | Account Management | `google_switch_account`, `google_list_accounts` |
| Compare platforms | Cross-Platform | All performance tools side-by-side |
| Check ad fatigue | Creative Management | `meta_detect_creative_fatigue`, `linkedin_analyze_creative_performance` |
| Manage keywords | Keyword Management | `google_add_keywords`, `google_remove_keywords`, `google_update_keyword`, `google_add_negative_keywords` |
| Add extensions | Ad Extensions | `google_add_sitelinks`, `google_add_callout_extensions`, `google_list_campaign_extensions` |
| Change bidding strategy | Bidding | `google_update_bid_strategy`, `google_get_campaign_structure` |
| Add PMax search themes | PMax | `google_add_pmax_search_themes` |
| Manage audiences | Audiences | `google_search_audiences`, `google_create_audience`, `meta_list_audiences`, `meta_create_custom_audience` |
| Placement analysis | Meta Optimization | `meta_optimize_placements` |
| Check quota | Usage | `get_usage_status` |
| Generate report | Reporting | `generate_report_now` |

### Step 4: Execute Tools

Always read first (performance, status), then act (create, optimize). Never create a campaign without first checking existing structure.

### Step 5: Summarize and Recommend

Present results in tables with: impressions, clicks, CTR, spend, conversions, CPA, ROAS. Highlight top performers and underperformers. Propose 2–3 actionable next steps.

---

## Performance Analysis

- **Google Ads:** `google_get_performance` — params: `lookbackDays` (7/14/30/90, default 30), optional `customerId`
- **Meta Ads:** `meta_get_insights` — params: `accountId`, `lookbackDays`, optional `campaignId`
- **LinkedIn Ads:** `linkedin_get_analytics` — params: `accountId`, `startDate`, `endDate`
- **TikTok Ads:** `tiktok_get_reports` — params: `advertiserId`, `lookbackDays`

Default to 30-day lookback. Present metrics ordered by spend descending.

---

## Cross-Platform Performance Dashboard

When the user asks for overall performance, a weekly review, or cross-platform comparison:

1. Call `get_connections_status` to identify active platforms
2. For each connected platform, pull performance in parallel:
   - Google: `google_get_performance`
   - Meta: `meta_get_insights`
   - LinkedIn: `linkedin_get_analytics`
   - TikTok: `tiktok_get_reports`
3. For each platform, pull waste analysis:
   - Google: `google_analyze_wasted_spend`
   - Meta: `meta_analyze_wasted_spend`
4. Present a unified scorecard:

| Platform | Campaigns | Spend | CTR | CPA | ROAS | Waste | Health |
|----------|-----------|-------|-----|-----|------|-------|--------|
| Google   | ...       | ...   | ... | ... | ...  | ...   | 🟢/🟡/🔴 |
| Meta     | ...       | ...   | ... | ... | ...  | ...   | 🟢/🟡/🔴 |
| LinkedIn | ...       | ...   | ... | ... | ...  | ...   | 🟢/🟡/🔴 |
| TikTok   | ...       | ...   | ... | ... | ...  | ...   | 🟢/🟡/🔴 |
| **Total**| ...       | ...   |     |     |      | ...   |        |

5. Highlight best and worst performing platform/campaign
6. Show total wasted spend and top waste sources
7. Recommend top 3 actions across all platforms

---

## Campaign Research (run before creating ANY new campaign)

Before creating a campaign, research the brand's market position and competitive landscape.

### Step 1: Understand the brand's website
Use `WebFetch` to crawl the brand's website. Extract:
- Products/services and pricing tiers
- Key value propositions and differentiators
- Target audience language
- Trust signals (testimonials, case studies, awards)
- CTAs used on the site

### Step 2: Research the competitive landscape
Use `WebSearch` to find:
- `"[product category] competitors"`
- `"[competitor name] vs [brand name]"`
- `"best [product category] [current year]"`

Crawl top 3–5 competitor websites via `WebFetch`. Extract their positioning, pricing, and messaging.

### Step 3: Identify differentiation
- What does this brand do that competitors don't?
- What language resonates in this market?
- What should ad copy emphasize to stand out?

### Step 4: Pull existing ad intelligence
- `google_get_performance` — what's already running
- `google_analyze_search_terms` — what real users search for
- `google_get_campaign_structure` — existing ad copy and targeting

### Step 5: Create a research brief
Present findings before proceeding with campaign creation. Get user input before moving to keyword research.

---

## Keyword Research (Google Ads)

Always run before creating Search campaigns.

1. Call `google_keyword_suggestions` — params: `seedKeywords`, `language`, optional `customerId`
2. Also call `google_analyze_search_terms` on existing campaigns to find proven converting queries
3. Group results by intent: high (branded, exact service), medium (category), low (informational)
4. Show estimated CPC ranges and competition level
5. Identify negatives: queries with clicks but zero conversions → add as negatives via `google_add_negative_keywords`

---

## Bidding Strategy

**Before creating ANY Google Ads campaign, discuss bidding strategy with the user.**

1. Check past performance: `google_get_performance` (90 days)
2. Review existing strategies: `google_get_campaign_structure`
3. Recommend based on data:

| Scenario | Recommended Strategy | Reasoning |
|----------|---------------------|-----------|
| New advertiser (no conversion data) | MAXIMIZE_CLICKS | Build traffic data first. Switch to MAXIMIZE_CONVERSIONS after 30+ conversions. |
| Has conversion data (30+ conversions/month) | MAXIMIZE_CONVERSIONS | Enough data for Smart Bidding. |
| Known target CPA | TARGET_CPA | Set at or slightly above historical average. |
| E-commerce with ROAS goals | TARGET_ROAS | Set based on margins and historical performance. |
| Brand campaign | MANUAL_CPC | Control spend on branded terms. |
| High-value B2B | TARGET_CPA | Long sales cycles need CPA control. |

4. Present recommendation with reasoning
5. Get explicit approval before setting
6. Change existing strategy: `google_update_bid_strategy` — params: `campaignId`, `biddingStrategy`, optional `targetCpaMicros`/`targetRoas`

**Never silently pick a bidding strategy. Always explain trade-offs and let the user decide.**

---

## Campaign Creation

**Always run Campaign Research first for any new campaign.**

### Google Ads Search (exact order):
1. Campaign Research — crawl brand + competitor sites
2. `google_keyword_suggestions` — keyword research informed by competitive research
3. Discuss bidding strategy with user (see Bidding Strategy section)
4. `google_create_search_campaign` — create PAUSED campaign
5. `google_create_ad_group` — add ad groups
6. `google_add_keywords` — add keywords from research
7. `google_create_rsa` — create Responsive Search Ads (use differentiation angles in headlines)
8. Add extensions:
   - Crawl user's site with `WebFetch` to find real page URLs
   - `google_add_sitelinks` — add 8+ validated sitelinks
   - `google_add_callout_extensions` — add 6+ callouts (value props from research)
9. `google_list_campaign_extensions` — verify extensions added
10. `google_get_campaign_structure` — post-create verification (ad groups, keywords, ads all present)
11. Do not report success until structure is verified

### Google Ads Performance Max:
1. Campaign Research
2. Discuss bidding strategy
3. `google_upload_asset` — upload images, logos
4. `google_create_pmax_campaign` — create PAUSED
5. `google_add_sitelinks` + `google_add_callout_extensions`
6. `google_add_pmax_search_themes` — add 10+ relevant search themes
7. `google_search_audiences` — find in-market audiences to add as signals
8. `google_create_audience` — create audience signal combining segments

### Google Ads Demand Gen:
1. Campaign Research
2. `google_upload_asset` — ensure landscape (1.91:1) or square images + logo are uploaded
3. `google_search_audiences` — find relevant in-market and affinity audiences
4. `google_create_demandgen_campaign` — params: `campaignName`, `dailyBudgetMicros`, optional `targetCpaMicros`
5. Add extensions
6. Note: Demand Gen runs on YouTube In-Feed, Gmail, and Discover. Minimum $20/day budget recommended.

### Google Ads Display:
1. Campaign Research
2. `google_create_display_campaign` — create PAUSED
3. `google_set_location_targeting` — set geo targets
4. `google_create_audience` — set audience targeting
5. Add extensions

### Meta Ads:
1. Campaign Research — understand audience positioning
2. `meta_get_account_info` — **ALWAYS call first** to confirm currency (INR vs USD) before showing budgets
3. `meta_search_targeting` — find interests, behaviors, demographics
4. `meta_list_pixels` — confirm conversion tracking is set up
5. `meta_create_campaign` — create campaign with objective
6. `meta_create_ad_set` — create ad set with targeting, budget, placements
7. `meta_create_ad_creative` — prepare creative
8. `meta_create_ad` — launch ad
9. Optional: `meta_list_lead_forms` if lead-gen objective

**Important:** Always call `meta_get_account_info` first. Never assume currency — Indian accounts use INR (paise), not USD (cents).

### LinkedIn Ads:
1. Campaign Research — understand B2B positioning
2. `linkedin_get_organizations` — get connected company pages
3. `linkedin_list_campaign_groups` — check existing campaign groups
4. `linkedin_search_targeting` — search for job titles, industries, seniority, skills
5. `linkedin_create_campaign` — create campaign
6. `linkedin_create_creative` — add creative

### TikTok Ads:
1. Campaign Research — research competitor video ad strategies
2. `tiktok_search_location` — find geo targets
3. `tiktok_create_campaign` — create campaign with objective
4. `tiktok_create_ad_group` — set audience, budget, schedule
5. `tiktok_upload_asset` — upload video asset
6. `tiktok_create_ad` — create ad

---

## Ad Extensions (Google Ads)

Extensions improve Quality Score, increase ad real estate, and boost CTR. **Always add after creating a Google Ads campaign.**

### Before Adding Extensions
Call `google_list_campaign_extensions` to check what already exists. Never duplicate.

### Sitelinks (`google_add_sitelinks`)
Target 8+ sitelinks.

Workflow:
1. Use `WebFetch` to crawl the user's website homepage — extract navigation links
2. Build candidate list: Homepage, Pricing, About, Contact, Product pages, Blog, Case Studies, FAQ, Free Trial
3. Validate each URL with `WebFetch` (confirm no 404s)
4. For each sitelink: `linkText` (25 chars max), `finalUrl`, optional `description1`/`description2` (35 chars)
5. Present full list to user for review before adding
6. Call `google_add_sitelinks` with approved list

### Callouts (`google_add_callout_extensions`)
Target 8+ callouts (minimum 6).

Workflow:
1. Extract value propositions from website (crawled via `WebFetch`)
2. Examples: "Free 14-Day Trial", "24/7 Customer Support", "No Setup Fees", "Cancel Anytime"
3. Each callout: 25 chars max, no punctuation, no URLs
4. Call `google_add_callout_extensions`

---

## Budget Optimization

### Find Wasted Spend (Google)
1. `google_analyze_wasted_spend` — finds keywords spending with zero/near-zero conversions
2. Review output: keywords flagged "Pause" or "Negate or reduce bid"
3. For "Pause" keywords: `google_update_keyword` with `status: "PAUSED"`
4. For irrelevant queries: `google_add_negative_keywords` — add search terms as PHRASE negatives
5. Report total wasted spend rescued

### Find Wasted Spend (Meta)
1. `meta_analyze_wasted_spend` — finds ad sets with high spend and zero conversions
2. For ⛔ flagged ad sets: `meta_enable_campaign` / pause via status update
3. Check placement efficiency: `meta_optimize_placements` — identify worst-performing placements
4. Recommend turning off Audience Network if CTR < 0.3%

### Creative Fatigue (Meta)
1. `meta_detect_creative_fatigue` — frequency vs CTR analysis
2. 🔴 HIGH FATIGUE: frequency > 3, CTR declining → refresh creative immediately
3. `meta_duplicate` to duplicate winning ad set with new creative
4. Pause fatigued ads after new creative goes live

---

## Keyword Management (Google Ads)

### Add Keywords
- `google_add_keywords` — params: `adGroupId`, `keywords` (array), `matchType` (BROAD/PHRASE/EXACT)
- Use EXACT for high-intent branded terms, PHRASE for category terms, BROAD only with smart bidding

### Remove Keywords
- First: `google_get_campaign_structure` to get criterion IDs
- `google_remove_keywords` — params: `adGroupId`, `criterionIds` (array)

### Update Keyword Bids/Status
- `google_update_keyword` — params: `adGroupId`, `criterionId`, optional `cpcBidMicros`, `status`

### Add Negative Keywords
- `google_add_negative_keywords` — params: `campaignId`, optional `adGroupId`, `keywords`, `matchType`
- Campaign-level negatives: block across all ad groups
- Ad group-level negatives: granular control

---

## Audience Management

### Google Ads Audiences
- `google_search_audiences` — search for in-market/affinity audiences: params `query`, `type`
- `google_create_audience` — create remarketing or similar audiences
- Add as observation (to gather data) or targeting (to restrict reach)

### Meta Audiences
- `meta_list_audiences` — list existing custom/lookalike audiences
- `meta_create_custom_audience` — create website, customer list, or engagement audiences

---

## LinkedIn-Specific Workflows

### Campaign Group Management
1. `linkedin_list_campaign_groups` — list all groups in account
2. Campaigns without a group ID go to the default group

### Audience Insights
1. `linkedin_get_audience_insights` — demographic breakdown by job title, industry, seniority, company size
2. Compare which segments drive most clicks vs. spend
3. Recommend audience exclusions based on low-performing segments

### Creative Performance
1. `linkedin_analyze_creative_performance` — compare all creatives in a campaign
2. Pause bottom 25% performers
3. Clone top performer: `linkedin_clone_campaign` for A/B testing

---

## Output Formatting

- **Performance:** Table sorted by spend descending. Include: impressions, clicks, CTR, spend, conversions, CPA, ROAS.
- **Keywords:** Group by intent (high/medium/low). Show search volume estimates and competition.
- **Campaign creation:** Confirm all settings with user before executing write tools. Show campaign ID after.
- **Cross-platform:** Side-by-side comparison table with health indicators (🟢🟡🔴).
- **Errors:** Report full error message. Never auto-retry creation tools. Ask user to verify account connection.

---

## Tool Reference

### Google Ads Tools (85 tools)

**Account Management:**
- `google_list_accounts` — list all Google Ads accounts accessible via your token
- `google_switch_account` — set the active account for all subsequent tools

**Campaign Management:**
- `google_list_campaigns` — list campaigns with status and budget
- `google_get_performance` — campaign-level metrics (impressions, clicks, cost, conversions, ROAS)
- `google_pause_campaign` — pause a campaign
- `google_enable_campaign` — enable/resume a campaign
- `google_update_budget` — update daily budget
- `google_update_campaign` — update campaign name, status, or settings
- `google_duplicate_campaign` — clone a campaign with a new name (created PAUSED)

**Ad Groups, Keywords & Ads:**
- `google_list_ad_groups` — list ad groups in a campaign
- `google_create_ad_group` — create ad group
- `google_update_ad_group` — update ad group bid or status
- `google_list_keywords` — list keywords with bids and performance
- `google_add_keywords` — add keywords to an ad group
- `google_remove_keywords` — remove keywords by criterion ID
- `google_update_keyword` — update keyword bid or status
- `google_create_rsa` — create Responsive Search Ad
- `google_get_campaign_structure` — full audit: ad groups + keywords + ads

**Targeting & Audiences:**
- `google_set_location_targeting` — set geo targets for a campaign
- `google_set_device_bids` — adjust bids by device (mobile, desktop, tablet)
- `google_search_audiences` — search in-market and affinity audiences
- `google_create_audience` — create remarketing or similar audiences
- `google_upload_asset` — upload images/logos for Display or PMax

**Campaign Creation:**
- `google_create_search_campaign` — create Search campaign (PAUSED)
- `google_create_display_campaign` — create Display campaign (PAUSED)
- `google_create_pmax_campaign` — create Performance Max campaign (PAUSED)
- `google_create_demandgen_campaign` — create Demand Gen campaign (PAUSED)

**Analysis & Optimization:**
- `google_keyword_suggestions` — get keyword ideas from seed terms
- `google_analyze_wasted_spend` — find high-spend zero-conversion keywords
- `google_analyze_search_terms` — search terms report with keyword/negative opportunities
- `google_update_bid_strategy` — change bidding strategy (MAXIMIZE_CONVERSIONS, TARGET_CPA, etc.)
- `google_add_negative_keywords` — add negatives at campaign or ad group level

**Extensions:**
- `google_add_sitelinks` — add sitelink extensions
- `google_add_callout_extensions` — add callout extensions
- `google_list_campaign_extensions` — list all extensions on a campaign

**PMax:**
- `google_add_pmax_search_themes` — add search themes to PMax asset group
- `google_get_pmax_search_themes` — get current search themes and search term insights for a PMax campaign
- `google_remove_pmax_search_themes` — remove search theme signals from PMax asset group
- `google_add_pmax_audience_signal` — add audience signal to PMax asset group (helps AI target ideal customers)

**YouTube:**
- `google_create_youtube_campaign` — create a YouTube in-stream video campaign

**Ad Management:**
- `google_list_ads` — list all ads with copy, status, approval status, and performance metrics
- `google_add_structured_snippets` — add structured snippet extensions (Services, Types, Brands, etc.)

**Ad Suggestions:**
- `google_suggest_ad_content` — generate headline/description suggestions for RSA

---

### Meta Ads Tools (44 tools)

**Account & Info:**
- `meta_get_account_info` — **call first** — returns currency, timezone, pixels, pages. Essential before showing any budget values.

**Campaign Management:**
- `meta_list_campaigns` — list campaigns with status and metrics
- `meta_get_insights` — performance metrics with breakdowns
- `meta_pause_campaign` — pause campaign
- `meta_enable_campaign` — resume campaign
- `meta_create_campaign` — create campaign with objective
- `meta_update_campaign` — update name, status, or budget
- `meta_duplicate` — duplicate campaign/ad set/ad

**Ad Sets & Ads:**
- `meta_list_ad_sets` — list ad sets in a campaign
- `meta_create_ad_set` — create ad set (targeting, budget, placements)
- `meta_update_ad_set` — update targeting, budget, schedule
- `meta_list_ads` — list ads in an ad set
- `meta_create_ad_creative` — create ad creative (image, video, carousel)
- `meta_create_ad` — create ad linking creative to ad set
- `meta_update_ad` — update ad status or creative
- `meta_upload_asset` — upload image or video asset

**Targeting & Audiences:**
- `meta_search_targeting` — search interest, behaviour, demographic targeting options
- `meta_list_audiences` — list custom and lookalike audiences
- `meta_create_custom_audience` — create custom audience
- `meta_list_pixels` — list Meta Pixels
- `meta_list_instagram_accounts` — list connected Instagram accounts

**Lead Forms:**
- `meta_list_lead_forms` — list lead gen forms from a Facebook Page

**Analysis & Optimization:**
- `meta_analyze_wasted_spend` — find ad sets with high spend and zero conversions
- `meta_detect_creative_fatigue` — frequency vs CTR fatigue analysis
- `meta_optimize_placements` — placement-level performance breakdown
- `meta_get_audience_insights` — demographic breakdown by age, gender, region, or country
- `meta_list_ads` — list all ads with creative type, status, and performance metrics

---

### LinkedIn Ads Tools (50 tools)

**Campaign Management:**
- `linkedin_list_campaigns` — list campaigns with status and metrics
- `linkedin_get_analytics` — detailed performance metrics
- `linkedin_pause_campaign` — pause campaign
- `linkedin_update_campaign` — update campaign settings
- `linkedin_create_campaign` — create campaign
- `linkedin_clone_campaign` — duplicate campaign with new name

**Campaign Groups:**
- `linkedin_list_campaign_groups` — list all campaign groups in account

**Creatives:**
- `linkedin_list_creatives` — list creatives in a campaign
- `linkedin_create_creative` — create sponsored content creative
- `linkedin_upload_asset` — upload image asset

**Targeting:**
- `linkedin_search_targeting` — typeahead search for targeting facets (titles, industries, skills, seniority, locations)
- `linkedin_set_targeting` — apply targeting to a campaign

**Lead Gen:**
- `linkedin_create_lead_form` — create lead gen form

**Organizations:**
- `linkedin_get_organizations` — get connected company pages (needed for sponsored content)

**Conversions & Insights:**
- `linkedin_list_conversions` — list conversion tracking rules
- `linkedin_get_audience_insights` — demographic breakdown of campaign audience
- `linkedin_analyze_creative_performance` — compare performance across creatives
- `linkedin_enable_campaign` — resume (enable) a paused campaign
- `linkedin_analyze_wasted_spend` — find campaigns with high spend and zero conversions
- `linkedin_detect_creative_fatigue` — identify creatives with declining CTR over time

---

### TikTok Ads Tools (38 tools)

**Campaign Management:**
- `tiktok_list_campaigns` — list all campaigns
- `tiktok_get_reports` — campaign performance metrics
- `tiktok_pause_campaign` — pause campaign
- `tiktok_enable_campaign` — resume campaign
- `tiktok_update_campaign` — update campaign settings
- `tiktok_create_campaign` — create campaign with objective (TRAFFIC, CONVERSIONS, APP_PROMOTION)

**Ad Groups & Ads:**
- `tiktok_list_ad_groups` — list ad groups
- `tiktok_create_ad_group` — create ad group with audience, budget, placement
- `tiktok_create_ad` — create ad

**Assets & Targeting:**
- `tiktok_upload_asset` — upload video or image asset
- `tiktok_search_location` — search for geo targeting options

**Analytics & Optimization:**
- `tiktok_get_ad_performance` — ad-level performance (individual ad metrics, top/bottom performers)
- `tiktok_analyze_wasted_spend` — find campaigns with high spend and zero conversions
- `tiktok_detect_creative_fatigue` — identify ads with declining CTR over time
- `tiktok_get_audience_insights` — demographic breakdown by age, gender, or country
- `tiktok_analyze_geo_performance` — performance by country/region with ROI analysis
- `tiktok_explain_anomaly` — detect unusual metric changes vs previous period
- `tiktok_optimize_budget` — recommend budget shifts from underperformers to top performers

---

### Account & Utility Tools (17 tools)

**Account & Usage:**
- `echo_test` — connectivity test, verify MCP server is responding
- `get_connections_status` — check which platforms are connected, connection health
- `get_usage_status` — check tool call quota, plan limits, recent calls
- `get_business_profile` — retrieve saved business context (industry, audience, currency, brand voice)
- `save_business_profile` — save business context for use across all campaigns
- `generate_report_now` — generate cross-platform performance report for a date range
- `get_benchmark_context` — get industry benchmark CTR/CPC/CPA/ROAS to compare your performance
- `audit_conversion_tracking` — audit conversion tracking setup across all connected platforms

**Monitoring & Alerts:**
- `create_monitor` — create a metric threshold alert (e.g. alert when CPA > $100)
- `list_monitors` — list all active monitors
- `delete_monitor` — delete a monitor by ID

**Scheduling:**
- `schedule_brief` — schedule a recurring performance brief (daily/weekly/monthly)
- `list_scheduled_tasks` — list all scheduled tasks with next run dates
- `manage_scheduled_task` — pause, resume, or delete a scheduled task

---

## Troubleshooting

### Connection Issues (Nothing Works)

If `get_connections_status` fails or returns no data:

1. **Check tool permissions in your AI client:** Read tools (performance, analytics) should be set to **Always allow**. Write tools (create, pause, update) should be **Custom** (ask each time).

2. **Reconnect the Digital Rubix connector:**
   - **Claude (web/desktop):** Settings → Integrations → Find Digital Rubix → Disconnect → Reconnect → complete login
   - **Claude Code:** `claude mcp remove digital-rubix` → `claude mcp add --transport sse digital-rubix https://digitalrubix.co/mcp/sse --header "Authorization: Bearer YOUR_KEY"` → restart
   - **ChatGPT:** Settings → Connectors → Remove → Re-add with URL `https://digitalrubix.co/mcp/sse`
   - **Cursor:** MCP settings → remove and re-add the server

3. **Refresh your session:** Go to https://digitalrubix.co, log out, log back in, then retry in your AI client.

**Note:** Claude web connector may disconnect every 1–2 weeks — just reconnect when it happens.

### Platform-Specific Issues

If one platform fails but others work (e.g., Google tools work but Meta fails):
- The MCP server is reachable — this is NOT a connectivity issue
- Direct the user to reconnect just that platform at https://digitalrubix.co/connections
- Token may have expired; reconnecting refreshes the OAuth token

### Other Issues

- **Auth errors on Google Ads:** Developer token may need Basic Access for certain accounts. The tool error message will explain.
- **Wrong account active:** Use `google_switch_account` to change active account. Use `google_list_accounts` to see available accounts.
- **Meta currency confusion:** Always call `meta_get_account_info` first. Indian accounts use INR denominated in paise (₹1 = 100 paise), not cents.
- **LinkedIn analytics empty:** Some LinkedIn accounts require a minimum campaign spend before analytics are available.
- **Quota exhausted:** Call `get_usage_status` to check remaining tool calls. Upgrade plan at https://digitalrubix.co/pricing.
