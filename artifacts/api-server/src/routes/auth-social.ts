import { recordLogin } from "../lib/loginAudit.js";
import { Router } from "express";
import { db } from "@workspace/db";
import { users } from "@workspace/db";
import { eq } from "drizzle-orm";
import { createId } from "../lib/id.js";
import { randomUUID } from "crypto";

const router = Router();

function verifyAndConsumeSocialState(req: any, received: string | undefined): boolean {
  const expected = req.session?.socialState;
  delete req.session?.socialState;
  if (!expected || !received || expected.length !== received.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}

function getBase() {
  return (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
}

function googleCreds() {
  const base = getBase();
  return {
    clientId: process.env.GOOGLE_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    redirect: `${base}/api/auth/social/google/callback`,
  };
}

function facebookCreds() {
  const base = getBase();
  return {
    appId: process.env.META_APP_ID ?? "",
    appSecret: process.env.META_APP_SECRET ?? "",
    redirect: `${base}/api/auth/social/facebook/callback`,
  };
}

function linkedinCreds() {
  const base = getBase();
  return {
    clientId: process.env.LINKEDIN_CLIENT_ID ?? "",
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
    redirect: `${base}/api/auth/social/linkedin/callback`,
  };
}

async function findOrCreateUser(
  opts: { googleId?: string; facebookId?: string; linkedinId?: string; email: string; name?: string; avatarUrl?: string }
) {
  const { googleId, facebookId, linkedinId, email, name, avatarUrl } = opts;

  let [user] = googleId
    ? await db.select().from(users).where(eq(users.googleId, googleId)).limit(1)
    : facebookId
    ? await db.select().from(users).where(eq(users.facebookId, facebookId)).limit(1)
    : linkedinId
    ? await db.select().from(users).where(eq(users.linkedinId, linkedinId)).limit(1)
    : [];

  if (!user && email) {
    [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
    if (user) {
      await db.update(users).set({
        ...(googleId && { googleId }),
        ...(facebookId && { facebookId }),
        ...(linkedinId && { linkedinId }),
        ...(avatarUrl && !user.avatarUrl && { avatarUrl }),
        updatedAt: new Date(),
      }).where(eq(users.id, user.id));
      [user] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    }
  }

  if (!user) {
    const [newUser] = await db.insert(users).values({
      id: createId(),
      email: email.toLowerCase(),
      name: name ?? null,
      ...(googleId && { googleId }),
      ...(facebookId && { facebookId }),
      ...(linkedinId && { linkedinId }),
      avatarUrl: avatarUrl ?? null,
    }).returning();
    user = newUser;
  }

  return user;
}

// ─── Google ───────────────────────────────────────────────────────────────────

router.get("/google", (req, res) => {
  const { clientId, clientSecret, redirect } = googleCreds();
  if (!clientId || !clientSecret) {
    res.redirect("/sign-in?error=google_not_configured");
    return;
  }
  const state = randomUUID();
  (req.session as any).socialState = state;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account");
  req.session.save(() => res.redirect(url.toString()));
});

router.get("/google/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error || !code) { res.redirect("/sign-in?error=google_denied"); return; }
  if (!verifyAndConsumeSocialState(req, state)) { res.redirect("/sign-in?error=google_failed"); return; }

  const { clientId, clientSecret, redirect } = googleCreds();
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirect, grant_type: "authorization_code",
      }),
    });
    const tokens = await tokenRes.json() as any;
    if (!tokens.access_token) throw new Error("No access token");

    const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const profile = await profileRes.json() as any;
    if (!profile.email) throw new Error("No email from Google");

    const user = await findOrCreateUser({
      googleId: profile.sub,
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.picture,
    });

    recordLogin(req, { userId: user.id, email: user.email, method: "google", success: true });
    req.session.userId = user.id;
    req.session.save(() => res.redirect("/dashboard"));
  } catch {
    res.redirect("/sign-in?error=google_failed");
  }
});

// ─── Facebook / Meta ──────────────────────────────────────────────────────────

router.get("/facebook", (req, res) => {
  const { appId, appSecret, redirect } = facebookCreds();
  if (!appId || !appSecret) {
    res.redirect("/sign-in?error=facebook_not_configured");
    return;
  }
  const state = randomUUID();
  (req.session as any).socialState = state;
  const url = new URL("https://www.facebook.com/v25.0/dialog/oauth");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("scope", "email,public_profile");
  url.searchParams.set("state", state);
  req.session.save(() => res.redirect(url.toString()));
});

router.get("/facebook/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error || !code) { res.redirect("/sign-in?error=facebook_denied"); return; }
  if (!verifyAndConsumeSocialState(req, state)) { res.redirect("/sign-in?error=facebook_failed"); return; }

  const { appId, appSecret, redirect } = facebookCreds();
  try {
    const tokenRes = await fetch(
      `https://graph.facebook.com/v25.0/oauth/access_token?${new URLSearchParams({
        client_id: appId, client_secret: appSecret,
        redirect_uri: redirect, code,
      })}`
    );
    const tokens = await tokenRes.json() as any;
    if (!tokens.access_token) throw new Error("No access token");

    const profileRes = await fetch(
      `https://graph.facebook.com/v25.0/me?fields=id,name,email,picture.type(large)&access_token=${tokens.access_token}`
    );
    const profile = await profileRes.json() as any;
    if (!profile.id) throw new Error("No profile from Facebook");

    const email = profile.email ?? `fb_${profile.id}@socialauth.digitalrubix.com`;
    const user = await findOrCreateUser({
      facebookId: profile.id,
      email,
      name: profile.name,
      avatarUrl: profile.picture?.data?.url,
    });

    recordLogin(req, { userId: user.id, email: user.email, method: "facebook", success: true });
    req.session.userId = user.id;
    req.session.save(() => res.redirect("/dashboard"));
  } catch {
    res.redirect("/sign-in?error=facebook_failed");
  }
});

// ─── LinkedIn ─────────────────────────────────────────────────────────────────

router.get("/linkedin", (req, res) => {
  const { clientId, clientSecret, redirect } = linkedinCreds();
  if (!clientId || !clientSecret) {
    res.redirect("/sign-in?error=linkedin_not_configured");
    return;
  }
  const state = randomUUID();
  (req.session as any).socialState = state;
  const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  req.session.save(() => res.redirect(url.toString()));
});

router.get("/linkedin/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error || !code) { res.redirect("/sign-in?error=linkedin_denied"); return; }
  if (!verifyAndConsumeSocialState(req, state)) { res.redirect("/sign-in?error=linkedin_failed"); return; }

  const { clientId, clientSecret, redirect } = linkedinCreds();
  try {
    const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code,
        client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirect,
      }),
    });
    const tokens = await tokenRes.json() as any;
    if (!tokens.access_token) throw new Error("No access token");

    const profileRes = await fetch("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const profile = await profileRes.json() as any;
    if (!profile.sub) throw new Error("No profile from LinkedIn");

    const user = await findOrCreateUser({
      linkedinId: profile.sub,
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.picture,
    });

    recordLogin(req, { userId: user.id, email: user.email, method: "linkedin", success: true });
    req.session.userId = user.id;
    req.session.save(() => res.redirect("/dashboard"));
  } catch {
    res.redirect("/sign-in?error=linkedin_failed");
  }
});

export default router;
