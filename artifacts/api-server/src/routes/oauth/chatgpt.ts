import { Router } from "express";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireSession } from "../../middlewares/sessionAuth.js";
import { encryptToken } from "../../lib/tokenCrypto.js";

const router = Router();

router.get("/connect", requireSession, (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    res.status(400).json({
      error: "ChatGPT Ads connector requires OPENAI_API_KEY or connection credentials. Use Simulate Connection for testing.",
      canSimulate: true,
    });
    return;
  }
  // If OpenAI API key is configured, direct connector can be enabled
  res.json({ directConnect: true, message: "OpenAI credentials available" });
});

router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_chatgpt_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "chatgpt_ads",
    accountId: "chatgpt_sponsored_default",
    accountName: req.body?.accountName || "ChatGPT Sponsored Ads",
    chatgptAccountId: "cpt_acc_01",
    accessToken: encToken,
    scopes: "ads.sponsored.read ads.sponsored.write",
    metadata: { simulated: true, agentModel: "gpt-4o" },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "ChatGPT Sponsored Ads",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "chatgpt_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "chatgpt_ads")));
  res.json({ success: true });
});

export default router;

