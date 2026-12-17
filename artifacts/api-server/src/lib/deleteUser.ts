import {
  db,
  users,
  connectedAccounts,
  apiKeys,
  toolCalls,
  subscriptions,
  campaignDrafts,
  assets,
  userSkills,
  oauthCodes,
} from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Permanently deletes a user and all associated records across every user-owned table.
 */
export async function deleteUserAndData(userId: string): Promise<void> {
  await db.delete(toolCalls).where(eq(toolCalls.userId, userId));
  await db.delete(apiKeys).where(eq(apiKeys.userId, userId));
  await db.delete(connectedAccounts).where(eq(connectedAccounts.userId, userId));
  await db.delete(subscriptions).where(eq(subscriptions.userId, userId));
  await db.delete(campaignDrafts).where(eq(campaignDrafts.userId, userId));
  await db.delete(assets).where(eq(assets.userId, userId));
  await db.delete(userSkills).where(eq(userSkills.userId, userId));
  await db.delete(oauthCodes).where(eq(oauthCodes.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
}

