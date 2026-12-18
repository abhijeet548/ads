import { Router } from "express";
import { hash, compare } from "bcryptjs";
import { db } from "@workspace/db";
import { users } from "@workspace/db";
import { eq } from "drizzle-orm";
import { createId } from "../lib/id.js";
import { recordLogin } from "../lib/loginAudit.js";
import { isAdminUser } from "../middlewares/adminOnly.js";

const router = Router();
const SALT_ROUNDS = 12;

function userPayload(user: any, admin: boolean) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    plan: user.plan,
    avatarUrl: user.avatarUrl ?? null,
    isAdmin: admin,
    // "owner" works on their own connections; team members use the owner's (see lib/team.ts).
    teamRole: user.teamOwnerId ? (user.teamRole === "reviewer" ? "reviewer" : "member") : "owner",
  };
}

router.post("/signup", async (req, res) => {
  // Internal tool: accounts are created by the admin (Administration → Users, or Team). ALLOW_SIGNUP=true re-opens it.
  if (process.env.ALLOW_SIGNUP !== "true") {
    res.status(403).json({ error: "Sign-up is closed. Ask your admin to add you (Administration → Users or Team)." });
    return;
  }
  const { email, password, name } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required" });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists" });
    return;
  }

  const passwordHash = await hash(password, SALT_ROUNDS);
  const id = createId();
  const [user] = await db.insert(users).values({
    id,
    email: email.toLowerCase(),
    name: name ?? null,
    passwordHash,
  }).returning();

  const admin = await isAdminUser(user.id);
  req.session.userId = user.id;
  req.session.save((err) => {
    if (err) { res.status(500).json({ error: "Session error" }); return; }
    res.json({ user: userPayload(user, admin) });
  });
});

router.post("/signin", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required" });
    return;
  }

  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  if (!user || !user.passwordHash) {
    recordLogin(req, { email, method: "password", success: false, detail: "unknown email" });
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const valid = await compare(password, user.passwordHash);
  if (!valid) {
    recordLogin(req, { userId: user.id, email, method: "password", success: false, detail: "wrong password" });
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  recordLogin(req, { userId: user.id, email: user.email, method: "password", success: true });

  const admin = await isAdminUser(user.id);
  req.session.userId = user.id;
  req.session.save((err) => {
    if (err) { res.status(500).json({ error: "Session error" }); return; }
    res.json({ user: userPayload(user, admin) });
  });
});

router.patch("/change-password", async (req, res) => {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return; }
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: "Current password and new password are required" }); return;
  }
  if (newPassword.length < 8) {
    res.status(400).json({ error: "New password must be at least 8 characters" }); return;
  }

  const [user] = await db.select().from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user || !user.passwordHash) {
    res.status(404).json({ error: "User not found" }); return;
  }

  const valid = await compare(currentPassword, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Current password is incorrect" }); return;
  }

  const passwordHash = await hash(newPassword, SALT_ROUNDS);
  await db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, user.id));
  res.json({ success: true });
});

router.post("/signout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("dr.sid");
    res.json({ success: true });
  });
});

router.get("/me", async (req, res) => {
  if (!req.session?.userId) {
    res.json({ user: null });
    return;
  }
  const [user] = await db.select().from(users).where(eq(users.id, req.session.userId)).limit(1);
  if (!user) {
    req.session.destroy(() => {});
    res.json({ user: null });
    return;
  }
  const admin = await isAdminUser(user.id);
  res.json({ user: userPayload(user, admin) });
});

export default router;
