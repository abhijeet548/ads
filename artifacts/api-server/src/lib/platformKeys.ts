/**
 * Which ad platforms are switched ON: a platform works only while its app keys are set
 * (Administration → Keys & integrations). Remove the keys there and the platform is off everywhere (tools, chat,
 * campaigns, sync, performance). The person's login to the platform is kept, so adding the keys
 * back switches it on again without reconnecting.
 */
export const PLATFORM_KEYS: Record<string, string[]> = {
  google_ads: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN"],
  meta_ads: ["META_APP_ID", "META_APP_SECRET"],
  linkedin_ads: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
  tiktok_ads: ["TIKTOK_APP_ID", "TIKTOK_APP_SECRET"],
  amazon_ads: ["AMAZON_ADS_CLIENT_ID", "AMAZON_ADS_CLIENT_SECRET"],
  microsoft_ads: ["MICROSOFT_ADS_CLIENT_ID", "MICROSOFT_ADS_CLIENT_SECRET"],
};

export const PLATFORM_LABEL: Record<string, string> = {
  google_ads: "Google Ads", meta_ads: "Meta", linkedin_ads: "LinkedIn", tiktok_ads: "TikTok", amazon_ads: "Amazon", microsoft_ads: "Microsoft",
};

export function platformEnabled(platform: string): boolean {
  const keys = PLATFORM_KEYS[platform];
  if (!keys) return true; // platforms without app keys (e.g. ChatGPT) are not gated here
  return keys.every((k) => !!process.env[k]);
}

export function platformsOff(): string[] {
  return Object.keys(PLATFORM_KEYS).filter((p) => !platformEnabled(p));
}

export function platformOffMessage(platform: string): string {
  return `${PLATFORM_LABEL[platform] ?? platform} is switched off: its app keys were removed in Administration → Keys & integrations. Add them again there to switch it back on (your login is kept).`;
}
