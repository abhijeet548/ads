import { recordLogin } from "../lib/loginAudit.js";
import { Router } from "express";
import { createHash, randomBytes } from "crypto";
import { db } from "@workspace/db";
import { apiKeys, users, oauthCodes, oauthClients } from "@workspace/db";
import { eq, and, lt } from "drizzle-orm";
import { logger } from "../lib/logger.js";

const router = Router();

function getBase() {
  return (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
}

// ── OAuth Authorization Server Metadata (RFC 8414) ─────────────────────────
router.get("/.well-known/oauth-authorization-server", (_req, res) => {
  const base = getBase();
  res.json({
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["mcp"],
  });
});

// ── Dynamic Client Registration (RFC 7591) ───────────────────────────────────
// Required by MCP spec 2025-03-26 — Claude registers itself before starting OAuth.
// Persists (client_id, redirect_uris) so /authorize can enforce exact-match binding.
function isValidRedirectUri(u: string): boolean {
  try {
    const url = new URL(u);
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    return url.protocol === "https:" || (isLocal && (url.protocol === "http:" || url.protocol === "https:"));
  } catch {
    return false;
  }
}

router.post("/register", async (req, res) => {
  const { client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method } = req.body ?? {};

  if (!Array.isArray(redirect_uris) || redirect_uris.length === 0) {
    res.status(400).json({ error: "invalid_redirect_uri", error_description: "redirect_uris is required and must be a non-empty array" });
    return;
  }
  const cleanRedirects: string[] = [];
  for (const r of redirect_uris) {
    if (typeof r !== "string" || !isValidRedirectUri(r)) {
      res.status(400).json({ error: "invalid_redirect_uri", error_description: `invalid redirect_uri: ${String(r)}` });
      return;
    }
    cleanRedirects.push(r);
  }

  const client_id = randomBytes(16).toString("hex");
  const name = typeof client_name === "string" ? client_name.slice(0, 255) : "MCP Client";

  await db.insert(oauthClients).values({
    clientId: client_id,
    clientName: name,
    redirectUris: cleanRedirects,
    grantTypes: Array.isArray(grant_types) ? grant_types : ["authorization_code"],
    responseTypes: Array.isArray(response_types) ? response_types : ["code"],
    tokenEndpointAuthMethod: typeof token_endpoint_auth_method === "string" ? token_endpoint_auth_method : "none",
  });

  logger.info({ client_id, client_name: name, redirect_uris: cleanRedirects }, "OAuth: dynamic client registration persisted");
  res.status(201).json({
    client_id,
    client_name: name,
    redirect_uris: cleanRedirects,
    grant_types: grant_types ?? ["authorization_code"],
    response_types: response_types ?? ["code"],
    token_endpoint_auth_method: token_endpoint_auth_method ?? "none",
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_secret_expires_at: 0,
  });
});

// ── OAuth Protected Resource Metadata (RFC 9728) ────────────────────────────
// Required by MCP auth spec so clients discover the authorization server.
// Also handles path-specific URLs like /.well-known/oauth-protected-resource/mcp/sse
// which Claude constructs per RFC 9728 section 2.1 (appending the resource path).
function oauthProtectedResourceResponse(_req: any, res: any) {
  const base = getBase();
  res.json({
    resource: base,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    resource_documentation: `${base}/setup`,
  });
}
router.get("/.well-known/oauth-protected-resource", oauthProtectedResourceResponse);
router.get(/^\/\.well-known\/oauth-protected-resource\//, oauthProtectedResourceResponse);

// ── GET /authorize ──────────────────────────────────────────────────────────
router.get("/authorize", async (req, res) => {
  const {
    response_type,
    client_id,
    redirect_uri,
    code_challenge,
    code_challenge_method,
    state,
  } = req.query as Record<string, string>;

  if (response_type !== "code") {
    res.status(400).send("unsupported_response_type");
    return;
  }
  if (!redirect_uri) {
    res.status(400).send("missing redirect_uri");
    return;
  }

  // Require PKCE S256 (OAuth 2.1 / MCP spec). Reject "plain" and missing challenges.
  if (!code_challenge) {
    logger.warn({ client_id }, "OAuth /authorize: rejected — code_challenge required");
    res.status(400).send("invalid_request: code_challenge is required (PKCE S256)");
    return;
  }
  if (code_challenge_method && code_challenge_method !== "S256") {
    logger.warn({ method: code_challenge_method }, "OAuth /authorize: rejected — only S256 PKCE allowed");
    res.status(400).send("invalid_request: code_challenge_method must be S256");
    return;
  }

  // Validate redirect_uri shape: only http(s) URLs to known-safe hosts (or localhost for dev).
  if (!isValidRedirectUri(redirect_uri)) {
    res.status(400).send("invalid_request: redirect_uri must be https or localhost");
    return;
  }

  // Bind redirect_uri to client_id via persisted dynamic client registration.
  // Required to prevent a malicious MCP client from substituting its own redirect.
  if (!client_id) {
    res.status(400).send("invalid_request: client_id is required");
    return;
  }
  const [registered] = await db.select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, client_id))
    .limit(1);
  if (!registered) {
    logger.warn({ client_id }, "OAuth /authorize: rejected — unknown client_id");
    res.status(400).send("invalid_client: unknown client_id");
    return;
  }
  if (!registered.redirectUris.includes(redirect_uri)) {
    logger.warn({ client_id, redirect_uri, registered: registered.redirectUris }, "OAuth /authorize: rejected — redirect_uri not registered");
    res.status(400).send("invalid_request: redirect_uri does not match a registered URI for this client");
    return;
  }

  const userId = req.session?.userId;
  if (!userId) {
    const authorizeUrl = new URL(`${getBase()}/authorize`);
    Object.entries(req.query).forEach(([k, v]) => {
      if (typeof v === "string") authorizeUrl.searchParams.set(k, v);
    });
    const loginUrl = new URL(`${getBase()}/sign-in`);
    loginUrl.searchParams.set("redirect", authorizeUrl.toString());
    res.redirect(loginUrl.toString());
    return;
  }

  const [user] = await db.select({ id: users.id, plan: users.plan })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    res.redirect(`${getBase()}/sign-in`);
    return;
  }

  // Clean up old expired codes for this user
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date()));

  const code = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await db.insert(oauthCodes).values({
    code,
    userId,
    clientId: client_id ?? "",
    redirectUri: redirect_uri,
    codeChallenge: code_challenge ?? "",
    codeChallengeMethod: code_challenge_method ?? "S256",
    expiresAt,
  });

  const callbackUrl = new URL(redirect_uri);
  callbackUrl.searchParams.set("code", code);
  if (state) callbackUrl.searchParams.set("state", state);

  logger.info({ userId, clientId: client_id }, "OAuth: issued authorization code (DB)");
  recordLogin(req, { userId, method: "claude_connector", success: true, detail: String(client_id ?? "").slice(0, 100) });
  res.redirect(callbackUrl.toString());
});

// ── POST /token ─────────────────────────────────────────────────────────────
router.post("/token", async (req, res) => {
  const { grant_type, code, redirect_uri, code_verifier } = req.body as Record<string, string>;

  logger.info({ grant_type, hasCode: !!code, redirect_uri, hasVerifier: !!code_verifier }, "OAuth: token request received");

  if (grant_type !== "authorization_code") {
    logger.warn({ grant_type }, "OAuth: token rejected - wrong grant_type");
    res.status(400).json({ error: "unsupported_grant_type" });
    return;
  }
  if (!code) {
    logger.warn("OAuth: token rejected - missing code");
    res.status(400).json({ error: "missing_code" });
    return;
  }

  const [codeRow] = await db.select()
    .from(oauthCodes)
    .where(eq(oauthCodes.code, code))
    .limit(1);

  if (!codeRow || codeRow.expiresAt <= new Date()) {
    if (codeRow) await db.delete(oauthCodes).where(eq(oauthCodes.code, code));
    logger.warn({ codeFound: !!codeRow }, "OAuth: token rejected - code not found or expired");
    res.status(400).json({ error: "invalid_grant", error_description: "Code expired or not found" });
    return;
  }

  if (redirect_uri && redirect_uri !== codeRow.redirectUri) {
    logger.warn({ sent: redirect_uri, stored: codeRow.redirectUri }, "OAuth: token rejected - redirect_uri mismatch");
    res.status(400).json({ error: "invalid_grant", error_description: "redirect_uri mismatch" });
    return;
  }

  // Re-verify client_id ↔ redirect_uri binding at token time (defence in depth).
  if (codeRow.clientId) {
    const [registered] = await db.select()
      .from(oauthClients)
      .where(eq(oauthClients.clientId, codeRow.clientId))
      .limit(1);
    if (!registered || !registered.redirectUris.includes(codeRow.redirectUri)) {
      logger.warn({ clientId: codeRow.clientId }, "OAuth: token rejected - client/redirect binding invalid");
      await db.delete(oauthCodes).where(eq(oauthCodes.code, code));
      res.status(400).json({ error: "invalid_grant", error_description: "client/redirect binding invalid" });
      return;
    }
  }

  // Verify PKCE
  if (codeRow.codeChallenge) {
    if (!code_verifier) {
      logger.warn("OAuth: token rejected - code_verifier required but missing");
      res.status(400).json({ error: "invalid_grant", error_description: "code_verifier required" });
      return;
    }
    if (codeRow.codeChallengeMethod === "S256") {
      const expected = createHash("sha256").update(code_verifier).digest("base64url");
      const storedNoPad = codeRow.codeChallenge.replace(/=/g, "");
      if (expected !== codeRow.codeChallenge && expected !== storedNoPad) {
        logger.warn({ expected, stored: codeRow.codeChallenge }, "OAuth: token rejected - PKCE S256 mismatch");
        res.status(400).json({ error: "invalid_grant", error_description: "code_verifier mismatch" });
        return;
      }
    } else {
      if (code_verifier !== codeRow.codeChallenge) {
        logger.warn({ method: codeRow.codeChallengeMethod }, "OAuth: token rejected - PKCE plain mismatch");
        res.status(400).json({ error: "invalid_grant", error_description: "code_verifier mismatch" });
        return;
      }
    }
  }

  // Delete the code — one-time use
  await db.delete(oauthCodes).where(eq(oauthCodes.code, code));

  // Get or create an API key for this user
  const [existingKey] = await db.select({ id: apiKeys.id })
    .from(apiKeys)
    .where(and(eq(apiKeys.userId, codeRow.userId), eq(apiKeys.name, "Claude MCP")))
    .limit(1);

  const rawKey = `drx_${randomBytes(24).toString("hex")}`;
  const keyHash = createHash("sha256").update(rawKey).digest("hex");
  const keyPrefix = rawKey.slice(0, 12);

  if (existingKey) {
    await db.update(apiKeys)
      .set({ keyHash, keyPrefix, lastUsedAt: new Date() })
      .where(eq(apiKeys.id, existingKey.id));
  } else {
    await db.insert(apiKeys).values({
      userId: codeRow.userId,
      keyHash,
      keyPrefix,
      name: "Claude MCP",
    });
  }

  logger.info({ userId: codeRow.userId }, "OAuth: issued access token for Claude MCP");

  res.json({
    access_token: rawKey,
    token_type: "Bearer",
    scope: "mcp",
  });
});

export default router;
