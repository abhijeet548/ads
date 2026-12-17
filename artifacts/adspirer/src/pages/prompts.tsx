import { useState, useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  GoogleAdsIcon,
  MetaAdsIcon,
  LinkedInAdsIcon,
  TikTokAdsIcon,
  AmazonAdsIcon,
  ChatGPTIcon,
  MicrosoftAdsIcon,
} from "@/components/platform-icons";
import { Search, Copy, Check, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

interface Prompt {
  text: string;
  category: string;
  tool: string;
}

interface Platform {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  badgeColor: string;
  activeColor: string;
  prompts: Prompt[];
}

const PLATFORMS: Platform[] = [
  {
    id: "google",
    name: "Google Ads",
    Icon: GoogleAdsIcon,
    badgeColor: "bg-yellow-100 text-yellow-700",
    activeColor: "border-yellow-400 bg-yellow-50 text-yellow-800",
    prompts: [
      // Account
      { tool: "google_list_accounts", category: "Account", text: "List all Google Ads accounts I have access to with their IDs and names" },
      { tool: "google_switch_account", category: "Account", text: "Switch to my Google Ads account ID 123-456-7890" },
      { tool: "google_get_account_info", category: "Account", text: "Show my current Google Ads account info — currency, time zone, and account ID" },
      { tool: "google_get_account_performance_summary", category: "Account", text: "Give me an account-level performance summary: total spend, ROAS, CTR, and conversion rate for the last 30 days" },
      // Campaigns
      { tool: "google_list_campaigns", category: "Campaigns", text: "List all campaigns with spend, impressions, CTR, conversions, and ROAS for the last 14 days" },
      { tool: "google_create_search_campaign", category: "Campaigns", text: "Create a search campaign for 'cloud accounting software' with a $50/day budget targeting the US" },
      { tool: "google_create_display_campaign", category: "Campaigns", text: "Create a display campaign for brand awareness targeting tech industry audiences with $30/day" },
      { tool: "google_create_pmax_campaign", category: "Campaigns", text: "Create a Performance Max campaign for my e-commerce store selling sportswear" },
      { tool: "google_create_youtube_campaign", category: "Campaigns", text: "Create a YouTube video campaign with $50/day targeting software decision-makers aged 30-55" },
      { tool: "google_create_demandgen_campaign", category: "Campaigns", text: "Create a Demand Gen campaign to reach lookalike audiences across YouTube, Gmail, and Discover" },
      { tool: "google_create_shopping_campaign", category: "Campaigns", text: "Create a Shopping campaign linked to my Google Merchant Center feed" },
      { tool: "google_create_app_campaign", category: "Campaigns", text: "Create an app install campaign for my iOS fitness app with a $2 target cost-per-install" },
      { tool: "google_create_smart_display_campaign", category: "Campaigns", text: "Create a Smart Display campaign with automated bidding and responsive creatives for my SaaS product" },
      { tool: "google_update_campaign", category: "Campaigns", text: "Update my 'Test Campaign' — rename it 'Q4 Brand Search' and change the bidding strategy" },
      { tool: "google_update_budget", category: "Campaigns", text: "Update the daily budget for my 'Shoes - Search' campaign from $30 to $75" },
      { tool: "google_duplicate_campaign", category: "Campaigns", text: "Duplicate my best-performing campaign and rename it 'Q4 Copy - [Original Name]'" },
      { tool: "google_pause_campaign", category: "Campaigns", text: "Pause all campaigns where spend exceeds $500 this month but conversions are zero" },
      { tool: "google_enable_campaign", category: "Campaigns", text: "Re-enable my 'Holiday Sale' campaign that was paused last week" },
      { tool: "google_update_bid_strategy", category: "Campaigns", text: "Switch my 'Brand - Search' campaign from Manual CPC to Target CPA at $15" },
      { tool: "google_create_shared_budget", category: "Campaigns", text: "Create a shared budget of $200/day and assign it to my three brand campaigns" },
      { tool: "google_list_shared_budgets", category: "Campaigns", text: "List all shared budgets and which campaigns are using each one" },
      // Ad Groups
      { tool: "google_list_ad_groups", category: "Ad Groups", text: "List all ad groups in my 'Brand Search' campaign with spend and CTR" },
      { tool: "google_create_ad_group", category: "Ad Groups", text: "Create an ad group called 'Exact Match - Running Shoes' in my search campaign with a $2 default bid" },
      { tool: "google_update_ad_group", category: "Ad Groups", text: "Rename 'Ad Group 1' to 'Core Keywords' and update its default CPC bid to $1.50" },
      { tool: "google_pause_ad_group", category: "Ad Groups", text: "Pause the 'Broad Match Testing' ad group that's been wasting budget" },
      { tool: "google_enable_ad_group", category: "Ad Groups", text: "Re-enable the 'Q4 Promos' ad group I paused last month" },
      { tool: "google_get_campaign_structure", category: "Ad Groups", text: "Show the full structure of my 'Brand' campaign — all ad groups, keywords, and ads" },
      { tool: "google_list_ad_group_criteria", category: "Ad Groups", text: "List all targeting criteria in my Display ad group — audiences, placements, and demographics" },
      // Ads
      { tool: "google_list_ads", category: "Ads", text: "List all active ads in my account with approval status, CTR, and conversions" },
      { tool: "google_create_rsa", category: "Ads", text: "Create a responsive search ad for my cloud accounting software — suggest strong headlines and descriptions" },
      { tool: "google_update_rsa", category: "Ads", text: "Update my RSA in 'Core Keywords' — add 3 price-focused headlines and pin one to position 1" },
      { tool: "google_create_responsive_display_ad", category: "Ads", text: "Create a Responsive Display Ad for my summer sale using these product images and descriptions" },
      { tool: "google_create_call_ad", category: "Ads", text: "Create a call-only ad for my plumbing service targeting mobile users in New York" },
      { tool: "google_pause_ad", category: "Ads", text: "Pause the lowest-performing ad in my 'Core Keywords' ad group" },
      { tool: "google_enable_ad", category: "Ads", text: "Re-enable the paused seasonal ad in my 'Holiday Sale' ad group" },
      { tool: "google_suggest_ad_content", category: "Ads", text: "Suggest RSA headlines and descriptions for my B2B project management software campaign" },
      // Keywords
      { tool: "google_list_keywords", category: "Keywords", text: "List all keywords in my 'Core Keywords' ad group with their bids, quality scores, and CTR" },
      { tool: "google_add_keywords", category: "Keywords", text: "Add 10 new exact match keywords about 'enterprise CRM software' to my 'Core Search' ad group" },
      { tool: "google_remove_keywords", category: "Keywords", text: "Remove the keyword 'free running shoes' from my brand campaign" },
      { tool: "google_update_keyword", category: "Keywords", text: "Change my 'cloud accounting' keyword from broad match to exact match" },
      { tool: "google_add_negative_keywords", category: "Keywords", text: "Add negative keywords 'free', 'cheap', and 'DIY' to my enterprise software campaign" },
      { tool: "google_keyword_suggestions", category: "Keywords", text: "Suggest 20 keywords for a campaign about B2B project management software" },
      { tool: "google_get_quality_scores", category: "Keywords", text: "What are the quality scores for all keywords in my 'Core Search' ad group? Flag anything below 5" },
      { tool: "google_analyze_search_terms", category: "Keywords", text: "Show the top 30 search terms that triggered my ads last month — sorted by conversions" },
      { tool: "google_analyze_wasted_spend", category: "Keywords", text: "Which keywords are wasting money? High spend, zero conversions in the last 30 days" },
      // Extensions & Assets
      { tool: "google_add_sitelinks", category: "Extensions", text: "Add 4 sitelinks to my homepage campaign: About, Pricing, Book a Demo, and Contact pages" },
      { tool: "google_add_callout_extensions", category: "Extensions", text: "Add callout extensions: 'Free Trial', 'No Credit Card Required', '24/7 Support', 'Cancel Anytime'" },
      { tool: "google_add_structured_snippets", category: "Extensions", text: "Add structured snippets highlighting my product features: Analytics, Automation, Integrations, API" },
      { tool: "google_create_price_extension", category: "Extensions", text: "Add a price extension showing 3 plans: Starter $9/mo, Pro $29/mo, Enterprise $99/mo" },
      { tool: "google_list_campaign_extensions", category: "Extensions", text: "List all extensions attached to my 'Brand' campaign — sitelinks, callouts, structured snippets" },
      { tool: "google_upload_asset", category: "Extensions", text: "Upload this image URL as a reusable Google Ads image asset" },
      { tool: "google_create_image_asset", category: "Extensions", text: "Upload my product hero image as a reusable image asset for Display campaigns" },
      // Targeting
      { tool: "google_set_location_targeting", category: "Targeting", text: "Update location targeting for my 'US National' campaign to only target New York and Los Angeles" },
      { tool: "google_set_device_bids", category: "Targeting", text: "Set a -30% bid adjustment for mobile devices in my 'Display Prospecting' campaign" },
      { tool: "google_set_ad_schedule", category: "Targeting", text: "Set ad schedule for my 'Lead Gen' campaign — only run ads Monday–Friday 8am–6pm EST" },
      { tool: "google_list_geo_targets", category: "Targeting", text: "Search for available geo targets matching 'San Francisco Bay Area'" },
      { tool: "google_add_geo_exclusions", category: "Targeting", text: "Add geo exclusions for Alaska and Hawaii from my US national campaign" },
      { tool: "google_search_audiences", category: "Targeting", text: "Search for in-market audiences related to 'B2B software buyers'" },
      { tool: "google_create_audience", category: "Targeting", text: "Create a remarketing audience for users who visited my pricing page but didn't sign up" },
      { tool: "google_create_customer_match_audience", category: "Targeting", text: "Upload my CRM customer list to create a Customer Match audience for upsell campaigns" },
      { tool: "google_get_audience_performance", category: "Targeting", text: "Show performance breakdown by audience segment across all search campaigns" },
      // Performance Max
      { tool: "google_get_pmax_search_themes", category: "Performance Max", text: "What search themes are currently active in my Performance Max campaign?" },
      { tool: "google_add_pmax_search_themes", category: "Performance Max", text: "Add 5 new search themes about 'enterprise project management software' to my PMax campaign" },
      { tool: "google_remove_pmax_search_themes", category: "Performance Max", text: "Remove the underperforming search theme 'free tools' from my PMax campaign" },
      { tool: "google_add_pmax_audience_signal", category: "Performance Max", text: "Add my website visitors list as an audience signal to improve my PMax campaign targeting" },
      { tool: "google_list_asset_groups", category: "Performance Max", text: "List all asset groups in my PMax campaign with their performance labels (Best/Good/Low)" },
      { tool: "google_create_asset_group", category: "Performance Max", text: "Create a new asset group in my PMax campaign for summer product promotions" },
      // Bidding & Budget
      { tool: "google_get_bid_simulation", category: "Bidding", text: "Show bid simulation data for my 'Shoes - Broad' ad group — impact of raising CPC by $0.50" },
      { tool: "google_get_impression_share", category: "Bidding", text: "What's my search impression share? Where am I losing — to budget or to rank?" },
      // Conversions & Labels
      { tool: "google_list_conversions", category: "Conversions", text: "List all conversion actions in my account with their conversion counts this month" },
      { tool: "google_create_conversion_action", category: "Conversions", text: "Create a conversion action tracking phone calls from ads longer than 60 seconds" },
      { tool: "google_list_labels", category: "Labels", text: "List all labels in my account and how many campaigns use each one" },
      { tool: "google_create_label", category: "Labels", text: "Create a label called 'Q4-2025-Test'" },
      { tool: "google_apply_labels", category: "Labels", text: "Apply the 'Q4-2025-Test' label to all campaigns I created this month" },
      // Analytics & Insights
      { tool: "google_get_performance", category: "Analytics", text: "Get a detailed performance report for all campaigns — broken down by device and day — for the last 30 days" },
      { tool: "google_get_auction_insights", category: "Analytics", text: "Show auction insights — who am I competing against and what's my impression share overlap rate?" },
      { tool: "google_get_landing_page_performance", category: "Analytics", text: "Which landing pages have the lowest conversion rate this month? I want to prioritize fixes" },
      { tool: "google_get_change_history", category: "Analytics", text: "What changed in my account in the last 7 days? Show me the full change history" },
      { tool: "google_get_recommendations", category: "Analytics", text: "What optimization recommendations does Google currently have for my account?" },
      { tool: "google_apply_recommendation", category: "Analytics", text: "Apply the 'Raise budget' recommendation for my top-performing branded campaign" },
      // Shopping
      { tool: "google_create_shopping_campaign", category: "Shopping", text: "Create a Standard Shopping campaign linked to my Google Merchant Center product feed" },
      { tool: "google_get_shopping_performance", category: "Shopping", text: "Show Shopping performance by product — which items have the best ROAS and which are wasting spend?" },
    ],
  },
  {
    id: "meta",
    name: "Meta Ads",
    Icon: MetaAdsIcon,
    badgeColor: "bg-blue-100 text-blue-700",
    activeColor: "border-blue-400 bg-blue-50 text-blue-800",
    prompts: [
      // Account
      { tool: "meta_get_account_info", category: "Account", text: "Show my Meta ad account info — spending limit, billing currency, and account status" },
      { tool: "meta_list_ad_accounts", category: "Account", text: "List all ad accounts in my Business Manager with their spend limits and currency" },
      { tool: "meta_list_pages", category: "Account", text: "List all Facebook Pages connected to my Business Manager with follower counts" },
      { tool: "meta_list_instagram_accounts", category: "Account", text: "List all Instagram accounts linked to my Business Manager" },
      { tool: "meta_list_pixels", category: "Account", text: "List all Meta Pixels on my account with their event counts this week" },
      // Campaigns
      { tool: "meta_list_campaigns", category: "Campaigns", text: "List all Meta campaigns with spend, ROAS, CPM, CTR, and conversions for the last 7 days" },
      { tool: "meta_create_campaign", category: "Campaigns", text: "Create a brand awareness campaign targeting US adults aged 25-45 with a $50/day budget" },
      { tool: "meta_update_campaign", category: "Campaigns", text: "Rename my 'Test Campaign' to 'Q4 Retargeting - US' and update its objective" },
      { tool: "meta_duplicate_campaign", category: "Campaigns", text: "Duplicate my best Q3 campaign for Q4 with identical settings and set it to paused" },
      { tool: "meta_pause_campaign", category: "Campaigns", text: "Pause all campaigns where CPA is above $50 this week" },
      { tool: "meta_enable_campaign", category: "Campaigns", text: "Re-enable my paused 'Holiday Sale' campaign" },
      { tool: "meta_create_lead_ad_campaign", category: "Campaigns", text: "Create a complete lead generation campaign (OUTCOME_LEADS) including ad set and creative for a webinar signup" },
      // Ad Sets
      { tool: "meta_list_ad_sets", category: "Ad Sets", text: "List all active ad sets with daily spend, CPM, frequency, and click-through rate" },
      { tool: "meta_create_ad_set", category: "Ad Sets", text: "Create an ad set targeting women aged 25-35 interested in fitness and wellness in the US, $30/day" },
      { tool: "meta_update_ad_set", category: "Ad Sets", text: "Increase the daily budget on my 'US Lookalike 1%' ad set from $50 to $100" },
      { tool: "meta_update_ad_set_targeting", category: "Ad Sets", text: "Update targeting on my 'Retargeting - Visitors' ad set — exclude people who made a purchase" },
      { tool: "meta_duplicate", category: "Ad Sets", text: "Duplicate my best-performing ad set and test it with a different creative" },
      { tool: "meta_pause_ad_set", category: "Ad Sets", text: "Pause all ad sets with frequency above 4 in the last 7 days" },
      { tool: "meta_enable_ad_set", category: "Ad Sets", text: "Re-enable my 'Lookalike 1% - US' ad set" },
      { tool: "meta_get_reach_estimate", category: "Ad Sets", text: "What's the estimated audience size for fitness enthusiasts aged 25-45 in the US?" },
      // Ads & Creatives
      { tool: "meta_list_ads", category: "Ads", text: "List all active ads with creative type, approval status, spend, and CTR" },
      { tool: "meta_create_ad", category: "Ads", text: "Create a new ad using my 'Summer Sale Hero' creative in the 'Retargeting - US' ad set" },
      { tool: "meta_update_ad", category: "Ads", text: "Update the CTA button on my top ad from 'Learn More' to 'Shop Now'" },
      { tool: "meta_pause_ad", category: "Ads", text: "Pause the 3 lowest-performing ads by ROAS across all campaigns" },
      { tool: "meta_enable_ad", category: "Ads", text: "Re-enable my seasonal Halloween ad that I paused last week" },
      { tool: "meta_create_ad_creative", category: "Ads", text: "Create a single image ad creative using my product hero image for a retargeting campaign" },
      { tool: "meta_get_creative", category: "Ads", text: "Get performance details for my top video creative — views, CTR, frequency, and spend" },
      { tool: "meta_create_dynamic_product_ad", category: "Ads", text: "Create a Dynamic Product Ad from my furniture catalog to retarget cart abandoners" },
      { tool: "meta_detect_creative_fatigue", category: "Ads", text: "Which creatives are showing fatigue? High frequency with declining CTR and ROAS" },
      // Media Library
      { tool: "meta_upload_asset", category: "Media Library", text: "Upload this product image to my Meta creative asset library" },
      { tool: "meta_list_images", category: "Media Library", text: "List all uploaded images in my asset library with dimensions and file names" },
      { tool: "meta_list_videos", category: "Media Library", text: "List all uploaded video assets with their video ID, duration, and upload date" },
      { tool: "meta_get_video_insights", category: "Media Library", text: "Show video performance metrics for my top videos — completion rate, average watch time, and drop-off points" },
      // Targeting & Audiences
      { tool: "meta_search_targeting", category: "Audiences", text: "Search for Meta targeting options related to 'enterprise software decision makers'" },
      { tool: "meta_list_audiences", category: "Audiences", text: "List all saved and custom audiences with their sizes and creation dates" },
      { tool: "meta_create_custom_audience", category: "Audiences", text: "Create a custom audience from my CRM customer email list for upsell campaigns" },
      { tool: "meta_get_audience_insights", category: "Audiences", text: "Who is converting in my top campaign? Show demographic breakdown — age, gender, region" },
      // Analytics
      { tool: "meta_get_insights", category: "Analytics", text: "Get detailed insights for all campaigns last 30 days — spend, ROAS, CPM, CTR, conversions" },
      { tool: "meta_analyze_wasted_spend", category: "Analytics", text: "Which ad sets are spending money but generating zero conversions or link clicks?" },
      { tool: "meta_optimize_placements", category: "Analytics", text: "Which placements are underperforming? Compare Feed vs Stories vs Reels vs Audience Network" },
      // Lead Gen
      { tool: "meta_list_lead_forms", category: "Lead Gen", text: "List all lead gen forms and how many leads each has collected to date" },
      // Conversions
      { tool: "meta_list_custom_conversions", category: "Conversions", text: "List all custom conversions and which campaigns are currently tracking them" },
      { tool: "meta_create_custom_conversion", category: "Conversions", text: "Create a custom conversion tracking purchase events on my /thank-you page" },
      // Product Catalogs
      { tool: "meta_list_product_catalogs", category: "Catalogs", text: "List all product catalogs in my Business Manager with product counts" },
    ],
  },
  {
    id: "linkedin",
    name: "LinkedIn Ads",
    Icon: LinkedInAdsIcon,
    badgeColor: "bg-sky-100 text-sky-700",
    activeColor: "border-sky-400 bg-sky-50 text-sky-800",
    prompts: [
      // Account
      { tool: "linkedin_list_ad_accounts", category: "Account", text: "List all LinkedIn ad accounts I have access to with their names and IDs" },
      { tool: "linkedin_get_account_info", category: "Account", text: "Show my LinkedIn ad account info — currency, billing, and account status" },
      { tool: "linkedin_get_account_spend_summary", category: "Account", text: "Show total account spend, CTR, CPL, and ROAS for the current billing cycle" },
      { tool: "linkedin_get_organizations", category: "Account", text: "Show my LinkedIn company page info — followers, page name, and organization ID" },
      { tool: "linkedin_get_page_analytics", category: "Account", text: "Show LinkedIn company page analytics — follower growth and page views last 90 days" },
      // Campaign Groups
      { tool: "linkedin_list_campaign_groups", category: "Campaign Groups", text: "List all campaign groups with total spend, impressions, clicks, and conversion counts" },
      { tool: "linkedin_create_campaign_group", category: "Campaign Groups", text: "Create a campaign group called 'Q4 2025 Enterprise US' with a $5,000/month budget cap" },
      { tool: "linkedin_update_campaign_group", category: "Campaign Groups", text: "Increase the budget on my 'Q3 APAC' campaign group from $3,000 to $5,000/month" },
      { tool: "linkedin_pause_campaign_group", category: "Campaign Groups", text: "Pause all campaigns in my 'Q2 Testing' campaign group at once" },
      { tool: "linkedin_get_campaign_group_analytics", category: "Campaign Groups", text: "Show analytics for my 'Product Launch 2025' campaign group — spend, CPL, and leads" },
      // Campaigns
      { tool: "linkedin_list_campaigns", category: "Campaigns", text: "List all LinkedIn campaigns with spend, CPL, CTR, and conversion count for the last 30 days" },
      { tool: "linkedin_get_campaign", category: "Campaigns", text: "Get full details for my 'Enterprise - North America' campaign including targeting and bid" },
      { tool: "linkedin_get_analytics", category: "Campaigns", text: "Get campaign analytics for the last 30 days — impressions, clicks, leads, and CPL per campaign" },
      { tool: "linkedin_create_campaign", category: "Campaigns", text: "Create a sponsored content campaign targeting VP-level finance professionals in the US" },
      { tool: "linkedin_update_campaign", category: "Campaigns", text: "Update my campaign name from 'Q3 Lead Gen' to 'Q4 Lead Gen - US' and adjust the objective" },
      { tool: "linkedin_update_budget", category: "Campaigns", text: "Increase the daily budget for my top lead gen campaign from $100 to $150" },
      { tool: "linkedin_set_bidding", category: "Campaigns", text: "Update the bid strategy on my 'Enterprise - US' campaign to Maximum Delivery" },
      { tool: "linkedin_clone_campaign", category: "Campaigns", text: "Clone my best-performing US campaign and update the targeting to focus on APAC" },
      { tool: "linkedin_duplicate_campaign", category: "Campaigns", text: "Duplicate my top Q3 campaign for Q4 with the same settings — set it to paused" },
      { tool: "linkedin_pause_campaign", category: "Campaigns", text: "Pause all campaigns where CPL exceeds $200 this month" },
      { tool: "linkedin_enable_campaign", category: "Campaigns", text: "Re-enable my paused 'Q3 Brand Awareness' campaign" },
      { tool: "linkedin_archive_campaign", category: "Campaigns", text: "Archive all campaigns that have been paused for more than 90 days" },
      { tool: "linkedin_bulk_update_campaign_status", category: "Campaigns", text: "Pause all 12 campaigns in my 'Q2 Testing' campaign group in a single operation" },
      { tool: "linkedin_analyze_wasted_spend", category: "Campaigns", text: "Which campaigns are spending over $500 with zero conversions? Rank by wasted spend" },
      // Creatives
      { tool: "linkedin_list_creatives", category: "Creatives", text: "List all creatives in my campaign with impressions, CTR, CPL, and approval status" },
      { tool: "linkedin_create_creative", category: "Creatives", text: "Create a sponsored content creative using our latest blog post about AI trends" },
      { tool: "linkedin_update_creative", category: "Creatives", text: "Update the headline and CTA on my top-performing creative to 'Get Your Free Demo'" },
      { tool: "linkedin_duplicate_campaign", category: "Creatives", text: "Duplicate my best creative and test a new headline variation" },
      { tool: "linkedin_pause_creative", category: "Creatives", text: "Pause the worst-performing creative in my awareness campaign — lowest CTR" },
      { tool: "linkedin_enable_creative", category: "Creatives", text: "Re-enable my summer webinar creative that I paused after the event" },
      { tool: "linkedin_delete_creative", category: "Creatives", text: "Delete creatives that have been paused with zero impressions for 60+ days" },
      { tool: "linkedin_create_carousel_ad", category: "Creatives", text: "Create a carousel ad for my SaaS platform with 4 feature cards, each linking to a feature page" },
      { tool: "linkedin_create_document_ad", category: "Creatives", text: "Create a Document Ad featuring our 2025 State of B2B Marketing whitepaper" },
      { tool: "linkedin_create_message_ad", category: "Creatives", text: "Create a Message Ad (InMail) from our VP of Sales to invite prospects to a product demo" },
      { tool: "linkedin_create_conversation_ad", category: "Creatives", text: "Create a Conversation Ad with 3 CTA paths: Book Demo, Download Report, Watch 2-Min Video" },
      { tool: "linkedin_upload_asset", category: "Creatives", text: "Upload this image to my LinkedIn asset library for use in sponsored content" },
      { tool: "linkedin_list_images", category: "Creatives", text: "List all uploaded image assets in my LinkedIn account" },
      { tool: "linkedin_analyze_creative_performance", category: "Creatives", text: "Analyze all creatives — rank them by CPL and highlight the best and worst performers" },
      { tool: "linkedin_detect_creative_fatigue", category: "Creatives", text: "Which creatives are showing fatigue? CTR declining week-over-week" },
      { tool: "linkedin_get_ad_analytics", category: "Creatives", text: "Get ad-level analytics for all creatives — impressions, clicks, CPL, and conversion rate" },
      // Targeting
      { tool: "linkedin_search_targeting", category: "Targeting", text: "Search for LinkedIn targeting options for 'Chief Marketing Officer' in the SaaS industry in North America" },
      { tool: "linkedin_set_targeting", category: "Targeting", text: "Set targeting on my campaign to Senior+ IT decision-makers at enterprise companies (1,000+ employees)" },
      { tool: "linkedin_forecast_reach", category: "Targeting", text: "What's the estimated audience size for Director+ fintech professionals in North America?" },
      { tool: "linkedin_list_matched_audiences", category: "Targeting", text: "List all matched audiences — website retargeting lists and uploaded contact lists" },
      // Lead Gen & Conversions
      { tool: "linkedin_create_lead_form", category: "Lead Gen", text: "Create a lead gen form for a product demo request capturing job title and company size" },
      { tool: "linkedin_get_lead_form_responses", category: "Lead Gen", text: "Get the last 100 lead form responses from my 'Demo Request' form with full contact details" },
      { tool: "linkedin_list_conversions", category: "Conversions", text: "List all conversion tracking rules in my account" },
      { tool: "linkedin_create_conversion", category: "Conversions", text: "Create a conversion tracking rule for 'Demo Booked' — track visits to /thank-you/demo" },
      { tool: "linkedin_get_conversion_insights", category: "Conversions", text: "Which campaigns drove the most conversions last month? Break it down by campaign and creative" },
      // Analytics
      { tool: "linkedin_get_demographic_report", category: "Analytics", text: "Get a demographic report for my top campaign — job title, seniority, industry, company size breakdown" },
      { tool: "linkedin_get_audience_insights", category: "Analytics", text: "Who is engaging with my top campaign? Show full demographic breakdown" },
    ],
  },
  {
    id: "tiktok",
    name: "TikTok Ads",
    Icon: TikTokAdsIcon,
    badgeColor: "bg-pink-100 text-pink-700",
    activeColor: "border-pink-400 bg-pink-50 text-pink-800",
    prompts: [
      // Account
      { tool: "tiktok_get_account_info", category: "Account", text: "Show my TikTok Ads account info — available balance, currency, and account status" },
      { tool: "tiktok_list_ad_accounts", category: "Account", text: "List all TikTok ad accounts I have access to with their names and spending limits" },
      { tool: "tiktok_list_pixels", category: "Account", text: "List all TikTok Pixels installed on my account with their names and event counts" },
      // Campaigns
      { tool: "tiktok_list_campaigns", category: "Campaigns", text: "List all TikTok campaigns with spend, ROAS, CTR, and conversions for the last 14 days" },
      { tool: "tiktok_get_campaign", category: "Campaigns", text: "Get full details for my 'Summer Fashion Drop' campaign — status, budget, objective, and spend" },
      { tool: "tiktok_get_reports", category: "Campaigns", text: "Get a full performance report for all campaigns comparing this week vs last week" },
      { tool: "tiktok_get_campaign_performance", category: "Campaigns", text: "Show campaign-level performance metrics — CPA, ROAS, CPM, and conversion rate by campaign" },
      { tool: "tiktok_create_campaign", category: "Campaigns", text: "Create a new traffic campaign for 'summer sale' with $200/day targeting US users aged 18-35" },
      { tool: "tiktok_update_campaign", category: "Campaigns", text: "Increase the daily budget on my 'Q4 Launch' campaign from $100 to $200" },
      { tool: "tiktok_pause_campaign", category: "Campaigns", text: "Pause all campaigns where CPA exceeds $30 this week" },
      { tool: "tiktok_enable_campaign", category: "Campaigns", text: "Re-enable my paused 'Holiday Flash Sale' campaign" },
      { tool: "tiktok_analyze_wasted_spend", category: "Campaigns", text: "Which ad groups are spending the most money with zero or near-zero conversions?" },
      { tool: "tiktok_optimize_budget", category: "Campaigns", text: "How should I reallocate my $500/day total budget across campaigns to maximize ROAS?" },
      // Ad Groups
      { tool: "tiktok_list_ad_groups", category: "Ad Groups", text: "List all ad groups with daily spend, CPM, CPA, and ROAS" },
      { tool: "tiktok_create_ad_group", category: "Ad Groups", text: "Create an ad group targeting fitness enthusiasts aged 18-34 in the US with a $50/day budget" },
      { tool: "tiktok_pause_ad_group", category: "Ad Groups", text: "Pause the ad group with the highest CPA and lowest ROAS this month" },
      { tool: "tiktok_enable_ad_group", category: "Ad Groups", text: "Re-enable my 'Lookalike - US Buyers' ad group" },
      { tool: "tiktok_search_location", category: "Ad Groups", text: "Search for available location targeting options for 'Los Angeles' and 'New York'" },
      // Ads
      { tool: "tiktok_list_ads", category: "Ads", text: "List all active ads with video views, CTR, spend, and CPA for the last 7 days" },
      { tool: "tiktok_create_ad", category: "Ads", text: "Create a new in-feed video ad using my uploaded product demo video" },
      { tool: "tiktok_update_ad", category: "Ads", text: "Update the CTA on my top ad from 'Learn More' to 'Shop Now'" },
      { tool: "tiktok_pause_ad", category: "Ads", text: "Pause the 3 worst-performing ads by ROAS across all campaigns" },
      { tool: "tiktok_enable_ad", category: "Ads", text: "Re-enable my paused New Year's sale ad" },
      { tool: "tiktok_create_spark_ad", category: "Ads", text: "Boost my organic TikTok post about summer products as a paid Spark Ad" },
      { tool: "tiktok_create_carousel_ad", category: "Ads", text: "Create a carousel ad showcasing 5 products with individual prices and landing page links" },
      { tool: "tiktok_create_app_promotion_ad", category: "Ads", text: "Create an app install ad for my iOS gaming app targeting 18-30 year-old males in the US" },
      { tool: "tiktok_get_ad_performance", category: "Ads", text: "Get performance metrics for all ads — video views, CTR, CPA, conversion rate, and ROAS" },
      // Creative & Video Insights
      { tool: "tiktok_get_video_ad_insights", category: "Video Insights", text: "Show detailed video insights for my top 5 ads — play rate, 6-second view rate, completion rate, and watch time" },
      { tool: "tiktok_get_creative_performance", category: "Video Insights", text: "Which video creatives have the highest completion rate? Rank all active creatives" },
      { tool: "tiktok_detect_creative_fatigue", category: "Video Insights", text: "Which creatives are showing engagement fatigue? Declining CTR and completion rate over the last 2 weeks" },
      { tool: "tiktok_list_creative_assets", category: "Video Insights", text: "List all video and image assets in my creative library with file size and upload date" },
      { tool: "tiktok_upload_asset", category: "Video Insights", text: "Upload my product video to the TikTok asset library for use in campaigns" },
      // Audiences
      { tool: "tiktok_list_audiences", category: "Audiences", text: "List all custom audiences with their sizes and creation dates" },
      { tool: "tiktok_create_audience", category: "Audiences", text: "Create a custom audience from my customer email list for retargeting" },
      { tool: "tiktok_get_audience_reach_estimate", category: "Audiences", text: "What's the estimated audience size for fitness enthusiasts aged 18-34 in the US on TikTok?" },
      { tool: "tiktok_get_audience_insights", category: "Audiences", text: "Who is my audience? Give me age, gender, device, and interest breakdown for my top campaign" },
      // Analytics
      { tool: "tiktok_analyze_geo_performance", category: "Analytics", text: "Which countries and regions are driving the most conversions at the lowest CPA?" },
      { tool: "tiktok_explain_anomaly", category: "Analytics", text: "My spend spiked 3x yesterday compared to my average — what caused the anomaly?" },
    ],
  },
  {
    id: "amazon",
    name: "Amazon Ads",
    Icon: AmazonAdsIcon,
    badgeColor: "bg-orange-100 text-orange-700",
    activeColor: "border-orange-400 bg-orange-50 text-orange-800",
    prompts: [
      { tool: "amazon_list_profiles", category: "Account", text: "List my Amazon Advertising profiles, marketplaces, and account currencies" },
      { tool: "amazon_list_campaigns", category: "Campaigns", text: "Show all my active Sponsored Products and Sponsored Brands campaigns with ACOS" },
      { tool: "amazon_get_performance", category: "Campaigns", text: "Give me an Amazon Ads performance summary: total spend, sales, ACOS, and ROAS for the last 30 days" },
      { tool: "amazon_create_sponsored_products_campaign", category: "Campaigns", text: "Create a Sponsored Products manual campaign with $50/day budget in paused state" },
      { tool: "amazon_list_keywords", category: "Keywords", text: "List all target keywords with bids, impressions, and sales for my Amazon campaigns" },
      { tool: "amazon_add_keywords", category: "Keywords", text: "Add exact match keywords with $1.20 default bid to my Amazon ad group" },
      { tool: "amazon_find_wasted_spend", category: "Optimization", text: "Find non-converting customer search terms wasting money on Amazon with zero orders" },
    ],
  },
  {
    id: "chatgpt",
    name: "ChatGPT Ads",
    Icon: ChatGPTIcon,
    badgeColor: "bg-emerald-100 text-emerald-700",
    activeColor: "border-emerald-400 bg-emerald-50 text-emerald-800",
    prompts: [
      { tool: "chatgpt_list_campaigns", category: "Placements", text: "List active sponsored prompts, citation cards, and native response placements inside ChatGPT" },
      { tool: "chatgpt_get_performance", category: "Analytics", text: "Show prompt appearances, citation clicks, and assisted conversion rates from ChatGPT" },
      { tool: "chatgpt_create_sponsored_prompt_ad", category: "Creation", text: "Create a sponsored citation card targeting high-intent AI queries with $50/day budget" },
    ],
  },
  {
    id: "microsoft",
    name: "Microsoft Ads",
    Icon: MicrosoftAdsIcon,
    badgeColor: "bg-blue-100 text-blue-700",
    activeColor: "border-blue-400 bg-blue-50 text-blue-800",
    prompts: [
      { tool: "microsoft_list_accounts", category: "Account", text: "List my Microsoft Advertising accounts, account numbers, and status" },
      { tool: "microsoft_list_campaigns", category: "Campaigns", text: "Show all active Bing search campaigns and Audience Network placements with CPA" },
      { tool: "microsoft_get_performance", category: "Analytics", text: "Show 30-day performance on Microsoft Advertising: spend, clicks, conversions, and CPA" },
      { tool: "microsoft_create_search_campaign", category: "Campaigns", text: "Create a new Bing search campaign targeting United States with $40/day budget" },
    ],
  },
];

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-all shrink-0 shadow-2xs",
        copied
          ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
          : "bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/80 hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-700"
      )}
      title="Copy prompt"
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5 text-zinc-400 group-hover:text-blue-500" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

export default function PromptsPage() {
  const [activeTab, setActiveTab] = useState("google");
  const [activeCategory, setActiveCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [copiedAll, setCopiedAll] = useState(false);

  const platform = PLATFORMS.find((p) => p.id === activeTab)!;

  const categories = useMemo(() => {
    const cats = Array.from(new Set(platform.prompts.map((p) => p.category)));
    return ["All", ...cats];
  }, [platform]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return platform.prompts.filter((p) => {
      const matchCat = activeCategory === "All" || p.category === activeCategory;
      const matchSearch = !q || p.text.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.tool.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [platform, activeCategory, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    filtered.forEach((p) => {
      if (!map.has(p.category)) map.set(p.category, []);
      map.get(p.category)!.push(p);
    });
    return map;
  }, [filtered]);

  const handleCopyAll = () => {
    navigator.clipboard.writeText(filtered.map((p) => `"${p.text}"`).join("\n"));
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const totalPrompts = PLATFORMS.reduce((a, p) => a + p.prompts.length, 0);

  return (
    <div className="w-full space-y-6 pb-16 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-zinc-200/80 dark:border-zinc-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Production Prompts
            </h1>
            <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800 text-[11px] font-bold">
              Prompt Suite
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 max-w-2xl leading-relaxed">
            Every tool has a battle-tested ready-to-use prompt. Copy directly into Claude, Cursor, ChatGPT, Gemini CLI, or custom agent scripts after connecting your ad networks.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl px-3.5 py-2 border border-zinc-200/60 dark:border-zinc-700/60 shrink-0 self-start sm:self-auto">
          <Sparkles className="w-3.5 h-3.5 text-blue-600" />
          <span>{totalPrompts} Prompts Across {PLATFORMS.length} Networks</span>
        </div>
      </div>

      {/* Platform Tabs */}
      <div className="flex gap-2 flex-wrap">
        {PLATFORMS.map((p) => {
          const active = activeTab === p.id;
          return (
            <button
              key={p.id}
              onClick={() => { setActiveTab(p.id); setActiveCategory("All"); setSearch(""); }}
              className={cn(
                "flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all shadow-2xs",
                active
                  ? "bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800 shadow-xs"
                  : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              )}
            >
              <p.Icon className="w-4 h-4 object-contain" />
              {p.name}
              <span className={cn(
                "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
                active ? "bg-blue-200/60 text-blue-800 dark:bg-blue-900 dark:text-blue-200" : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
              )}>
                {p.prompts.length}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search & Copy All Row */}
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 pointer-events-none" />
          <Input
            placeholder="Search prompts or tool names (e.g. wasted spend, budget, RSA)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-9 rounded-xl border-zinc-200/80 dark:border-zinc-800 text-xs sm:text-sm"
          />
        </div>
        <button
          onClick={handleCopyAll}
          className="flex items-center justify-center gap-1.5 text-xs font-semibold px-4 h-9 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors whitespace-nowrap shrink-0 shadow-2xs"
        >
          {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-zinc-400" />}
          Copy All {filtered.length} Prompts
        </button>
      </div>

      {/* Category Pills */}
      <div className="flex gap-1.5 flex-wrap">
        {categories.map((cat) => {
          const count = cat === "All" ? platform.prompts.length : platform.prompts.filter((p) => p.category === cat).length;
          const active = activeCategory === cat;
          return (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={cn(
                "text-xs px-3 py-1.5 rounded-xl border transition-all font-semibold shadow-2xs",
                active
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 border-zinc-900 dark:border-zinc-100"
                  : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              )}
            >
              {cat}
              <span className={cn("ml-1.5 text-[10px]", active ? "opacity-80" : "text-zinc-400")}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Prompts Grouped by Category */}
      {filtered.length === 0 ? (
        <div className="text-center py-16 text-zinc-400 border border-dashed rounded-2xl bg-white/50 dark:bg-zinc-900/50">
          <Search className="w-8 h-8 mx-auto mb-2 opacity-30" />
          <p className="text-sm font-semibold">No prompts match your search</p>
          <p className="text-xs text-zinc-500 mt-0.5">Try searching for keywords like "budget", "campaign", or "report".</p>
        </div>
      ) : (
        <div className="space-y-6 pb-8">
          {Array.from(grouped.entries()).map(([category, prompts]) => (
            <div key={category} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{category}</h3>
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-bold">{prompts.length}</Badge>
              </div>
              <div className="grid gap-2">
                {prompts.map((prompt, i) => (
                  <div
                    key={i}
                    className="group flex items-start justify-between gap-3 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl px-4 py-3 hover:border-zinc-300 dark:hover:border-zinc-700 hover:shadow-xs transition-all"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-xs sm:text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed font-medium">
                        &ldquo;{prompt.text}&rdquo;
                      </p>
                      <p className="text-[10px] text-zinc-400 font-mono mt-1">
                        Tool: <span className="text-blue-600 dark:text-blue-400">{prompt.tool}</span>
                      </p>
                    </div>
                    <CopyButton text={prompt.text} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
