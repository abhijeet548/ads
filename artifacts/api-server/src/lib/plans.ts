import { db, platformSettings } from "@workspace/db";
import { eq } from "drizzle-orm";

export const DEFAULT_PLAN_PRICES: Record<string, number> = {
  free: 0,
  plus: 49,
  pro: 99,
  max: 199,
};

export const DEFAULT_PLAN_LIMITS: Record<string, number> = {
  free: 15,
  plus: 150,
  pro: 600,
  max: 3000,
};

export async function getPlanPrices(): Promise<Record<string, number>> {
  try {
    const [row] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, "plan_prices"))
      .limit(1);
    return row ? { ...DEFAULT_PLAN_PRICES, ...JSON.parse(row.value) } : DEFAULT_PLAN_PRICES;
  } catch {
    return DEFAULT_PLAN_PRICES;
  }
}

export async function getPlanLimits(): Promise<Record<string, number>> {
  try {
    const [row] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, "plan_limits"))
      .limit(1);
    return row ? { ...DEFAULT_PLAN_LIMITS, ...JSON.parse(row.value) } : DEFAULT_PLAN_LIMITS;
  } catch {
    return DEFAULT_PLAN_LIMITS;
  }
}

