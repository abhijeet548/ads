/**
 * Platforms whose tools are not connected to the real API yet (the server answers "not available yet").
 * Shown as "Coming soon" so nobody connects them expecting results. Remove an id here once its integration is real.
 */
export const COMING_SOON = new Set(["microsoft_ads", "amazon_ads", "chatgpt_ads"]);
export const isComingSoon = (id: string) => COMING_SOON.has(id);
