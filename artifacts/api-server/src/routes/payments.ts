import { Router } from "express";
import Stripe from "stripe";
import { db } from "@workspace/db";
import { users, subscriptions, platformSettings } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireSession } from "../middlewares/sessionAuth.js";

const router = Router();

function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  return new Stripe(key, { apiVersion: "2024-12-18.acacia" });
}

const PLAN_PRICE_ENV: Record<string, string> = {
  plus: "STRIPE_PLUS_PRICE_ID",
  pro: "STRIPE_PRO_PRICE_ID",
  max: "STRIPE_MAX_PRICE_ID",
};

const PLAN_NAMES: Record<string, string> = {
  plus: "Plus ($49/mo)",
  pro: "Pro ($99/mo)",
  max: "Max ($199/mo)",
};

async function getBaseUrl(): Promise<string> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, "cred.PUBLIC_URL")).limit(1);
  return (row?.value as string) ?? process.env.PUBLIC_URL ?? "http://localhost:3000";
}

async function getOrCreateSubscription(userId: string) {
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1);
  if (sub) return sub;
  const [created] = await db.insert(subscriptions).values({ userId, plan: "free", status: "active" }).returning();
  return created;
}

async function syncPlanToUser(userId: string, plan: string) {
  await db.update(users).set({ plan: plan as any, updatedAt: new Date() }).where(eq(users.id, userId));
}

router.post("/checkout", requireSession, async (req, res) => {
  const stripe = getStripe();
  if (!stripe) {
    res.status(503).json({ error: "Stripe is not configured. Ask your admin to add STRIPE_SECRET_KEY in the Integrations panel." });
    return;
  }

  const { plan } = req.body as { plan?: string };
  if (!plan || !PLAN_PRICE_ENV[plan]) {
    res.status(400).json({ error: "Invalid plan. Must be plus, pro, or max." });
    return;
  }

  const priceId = process.env[PLAN_PRICE_ENV[plan]];
  if (!priceId) {
    res.status(503).json({ error: `Stripe price ID for ${PLAN_NAMES[plan]} is not configured (${PLAN_PRICE_ENV[plan]} missing).` });
    return;
  }

  const userId = req.session!.userId as string;
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) { res.status(404).json({ error: "User not found" }); return; }

  if (user.plan === plan) {
    res.status(400).json({ error: `You are already on the ${PLAN_NAMES[plan]} plan.` });
    return;
  }

  const sub = await getOrCreateSubscription(userId);
  const base = await getBaseUrl();

  const sessionParams: Parameters<Stripe["checkout"]["sessions"]["create"]>[0] = {
    mode: "subscription",
    payment_method_types: ["card"],
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${base}/billing?upgraded=1&plan=${plan}`,
    cancel_url: `${base}/pricing`,
    metadata: { userId: user.id, plan },
    subscription_data: { metadata: { userId: user.id, plan } },
  };

  if (sub.stripeCustomerId) {
    sessionParams.customer = sub.stripeCustomerId;
  } else {
    sessionParams.customer_email = user.email;
  }

  const session = await stripe.checkout.sessions.create(sessionParams);

  if (!sub.stripeCustomerId && session.customer) {
    await db.update(subscriptions)
      .set({ stripeCustomerId: session.customer as string, updatedAt: new Date() })
      .where(eq(subscriptions.userId, userId));
  }

  res.json({ url: session.url });
});

router.get("/portal", requireSession, async (req, res) => {
  const stripe = getStripe();
  if (!stripe) {
    res.status(503).json({ error: "Stripe is not configured." });
    return;
  }

  const userId = req.session!.userId as string;
  const sub = await getOrCreateSubscription(userId);

  if (!sub.stripeCustomerId) {
    res.status(400).json({ error: "No Stripe subscription found. Please subscribe first via the pricing page." });
    return;
  }

  const base = await getBaseUrl();
  const portal = await stripe.billingPortal.sessions.create({
    customer: sub.stripeCustomerId,
    return_url: `${base}/billing`,
  });

  res.json({ url: portal.url });
});

router.post("/webhook", async (req, res) => {
  const stripe = getStripe();
  if (!stripe) { res.status(503).json({ error: "Stripe not configured" }); return; }

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) { res.status(503).json({ error: "Webhook secret not configured" }); return; }

  const sig = req.headers["stripe-signature"] as string;
  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, sig, secret);
  } catch (err: any) {
    res.status(400).json({ error: `Webhook error: ${err.message}` });
    return;
  }

  async function applyPlanUpdate(customerId: string | null, userId: string | null, plan: string, subscriptionId?: string, periodStart?: Date, periodEnd?: Date) {
    const validPlans = ["free", "plus", "pro", "max"];
    if (!validPlans.includes(plan)) return;

    if (customerId) {
      const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.stripeCustomerId, customerId)).limit(1);
      if (sub) {
        await db.update(subscriptions).set({
          plan: plan as any, status: "active",
          stripeSubscriptionId: subscriptionId ?? sub.stripeSubscriptionId,
          currentPeriodStart: periodStart ?? sub.currentPeriodStart,
          currentPeriodEnd: periodEnd ?? sub.currentPeriodEnd,
          updatedAt: new Date(),
        }).where(eq(subscriptions.stripeCustomerId, customerId));
        await syncPlanToUser(sub.userId, plan);
        return;
      }
    }

    if (userId) {
      await db.update(subscriptions).set({
        plan: plan as any, status: "active",
        stripeCustomerId: customerId ?? undefined,
        stripeSubscriptionId: subscriptionId,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        updatedAt: new Date(),
      }).where(eq(subscriptions.userId, userId));
      await syncPlanToUser(userId, plan);
    }
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const plan = session.metadata?.plan ?? "free";
      const customerId = session.customer as string | null;
      const userId = session.metadata?.userId ?? null;
      if (customerId && !userId) {
        const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.stripeCustomerId, customerId)).limit(1);
        if (sub) await applyPlanUpdate(customerId, sub.userId, plan);
      } else {
        await applyPlanUpdate(customerId, userId, plan);
      }
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription;
      const customerId = sub.customer as string;
      const plan = sub.metadata?.plan ?? "free";
      // current_period_start/end were removed from the top-level Subscription type in newer
      // Stripe SDKs (they now live on subscription items). The webhook payload still ships them
      // for backward compatibility, so read them through `any`.
      const subAny = sub as unknown as { current_period_start?: number; current_period_end?: number };
      const itemPeriod = sub.items?.data?.[0] as unknown as { current_period_start?: number; current_period_end?: number } | undefined;
      const startTs = subAny.current_period_start ?? itemPeriod?.current_period_start;
      const endTs = subAny.current_period_end ?? itemPeriod?.current_period_end;
      const periodStart = startTs ? new Date(startTs * 1000) : undefined;
      const periodEnd = endTs ? new Date(endTs * 1000) : undefined;
      const [dbSub] = await db.select().from(subscriptions).where(eq(subscriptions.stripeCustomerId, customerId)).limit(1);
      // Ended or unpaid subscriptions fall back to Free (past_due keeps the plan while Stripe retries the card).
      if (["canceled", "unpaid", "incomplete_expired"].includes(sub.status)) {
        if (dbSub) {
          await db.update(subscriptions).set({ plan: "free", status: sub.status === "unpaid" ? "past_due" : "canceled", updatedAt: new Date() }).where(eq(subscriptions.stripeCustomerId, customerId));
          await syncPlanToUser(dbSub.userId, "free");
        }
        break;
      }
      await applyPlanUpdate(customerId, dbSub?.userId ?? null, plan, sub.id, periodStart, periodEnd);
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      const customerId = sub.customer as string;
      const [dbSub] = await db.select().from(subscriptions).where(eq(subscriptions.stripeCustomerId, customerId)).limit(1);
      if (dbSub) {
        await db.update(subscriptions).set({ plan: "free", status: "canceled", updatedAt: new Date() }).where(eq(subscriptions.stripeCustomerId, customerId));
        await syncPlanToUser(dbSub.userId, "free");
      }
      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as any;
      const customerId = invoice.customer as string;
      await db.update(subscriptions).set({ status: "past_due", updatedAt: new Date() }).where(eq(subscriptions.stripeCustomerId, customerId));
      break;
    }

    default:
      break;
  }

  res.json({ received: true });
});

export default router;
