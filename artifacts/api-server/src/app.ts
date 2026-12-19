import express, { type Express } from "express";
import { activityMiddleware } from "./lib/activity.js";
import cors from "cors";
import helmet from "helmet";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import pinoHttp from "pino-http";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import zlib from "zlib";
import router from "./routes/index.js";
import oauthServerRouter from "./routes/oauth-server.js";
import { logger } from "./lib/logger.js";
import { handleMcpSse, handleMcpMessage, handleMcpPost } from "./mcp/server.js";
import { csrfOriginCheck } from "./middlewares/csrf.js";
import { PUBLIC_UPLOADS } from "./agentic/chat/assistant.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PgSession = connectPgSimple(session);

const app: Express = express();

app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return { id: req.id, method: req.method, url: req.url?.split("?")[0] };
      },
      res(res) {
        return { statusCode: res.statusCode };
      },
    },
  }),
);

const isProd = process.env.NODE_ENV === "production";

const allowedOrigins = isProd
  ? (process.env.ALLOWED_ORIGINS?.split(",").map((o) => o.trim()) ?? [
      "https://digitalrubix.co",
      "https://www.digitalrubix.co",
    ])
  : true;

app.use(cors({ credentials: true, origin: allowedOrigins }));

// Limits are per logged-in PERSON (a whole office shares one IP; the chat polls while it works), per IP otherwise.
const userOrIp = (req: express.Request) => {
  const uid = (req as any).session?.userId as string | undefined;
  return uid ? `u:${uid}` : `ip:${ipKeyGenerator(req.ip ?? "")}`;
};
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: (req) => ((req as any).session?.userId ? 3000 : 300),
  keyGenerator: userOrIp,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path.startsWith("/api/payments/webhook"),
  message: { error: "Too many requests, please try again later." },
});

// Login/sign-up attempts: per IP + email, so one person's typos never lock out colleagues on the same IP,
// plus a wider per-IP cap against password spraying. Reading the session (/api/auth/me) is not counted.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skip: (req) => req.method === "GET",
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? "")}:${String(req.body?.email ?? "").toLowerCase().slice(0, 200)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many auth attempts, please try again later." },
});
const authIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  skip: (req) => req.method === "GET",
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many auth attempts from this network, please try again later." },
});

app.use("/api/payments/webhook", express.raw({ type: "application/json" }));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// Convert body-parser SyntaxError into a clean 400 instead of leaking a 500.
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof SyntaxError && "body" in (err as object)) {
    res.status(400).json({ error: "Invalid JSON in request body" });
    return;
  }
  next(err);
});

if (isProd && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16)) {
  throw new Error("SESSION_SECRET is required in production (>= 16 chars). Generate with: openssl rand -hex 32");
}

app.use(
  session({
    name: "dr.sid",
    secret: process.env.SESSION_SECRET ?? "dev-only-do-not-use-in-prod-changeme",
    resave: false,
    saveUninitialized: false,
    store: new PgSession({
      conString: process.env.DATABASE_URL,
      tableName: "session",
      createTableIfMissing: true,
      pruneSessionInterval: 60 * 60,
    }),
    cookie: {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    },
  }),
);

app.use("/api/auth", authIpLimiter, authLimiter);
app.use("/api", apiLimiter);
app.use("/api", csrfOriginCheck);
// Team → Activity log: one line per change made by a signed-in person (no request bodies stored).
app.use("/api", activityMiddleware);
app.use("/api", router);
app.use("/", oauthServerRouter);

app.get("/mcp/sse", (req, res) => { handleMcpSse(req, res); });
app.post("/mcp/sse", (req, res) => { handleMcpPost(req, res); });
app.post("/mcp/message", (req, res) => { handleMcpMessage(req, res); });

// Chat-uploaded IMAGES only (ad creatives need a public URL; names are random). Other files stay private.
app.use("/uploads", express.static(PUBLIC_UPLOADS, {
  maxAge: "7d", index: false, dotfiles: "deny",
  setHeaders: (res) => { res.setHeader("Cross-Origin-Resource-Policy", "cross-origin"); res.setHeader("X-Content-Type-Options", "nosniff"); },
}));
app.use("/uploads", (_req, res) => { res.set("Cache-Control", "no-store").status(404).end(); }); // never let the CDN cache a miss

if (isProd) {
  const staticDir = path.join(__dirname, "public");
  if (fs.existsSync(staticDir)) {
    // Hashed build files (/assets/*-<hash>.js|css) never change: cache 1 year. index.html must always be fresh,
    // or after a deploy a browser keeps an old page that asks for deleted files (blank screen).
    // Compressed copies of the script / style files (brotli, else gzip), made once and kept in memory, so the
    // first visitor after a deploy does not wait for the full files (the CDN only compresses what it has cached).
    const assetsDir = path.join(staticDir, "assets");
    const packed = new Map<string, { br: Buffer; gz: Buffer }>();
    app.get("/assets/{*file}", (req, res, next) => {
      const name = path.basename(req.path);
      if (!/\.(js|css|svg|json)$/.test(name)) return next();
      const enc = String(req.headers["accept-encoding"] ?? "");
      const want = /\bbr\b/.test(enc) ? "br" : /\bgzip\b/.test(enc) ? "gzip" : null;
      if (!want) return next();
      let hit = packed.get(name);
      if (!hit) {
        const file = path.join(assetsDir, name);
        if (!file.startsWith(assetsDir + path.sep) || !fs.existsSync(file)) return next();
        const raw = fs.readFileSync(file);
        hit = { br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }), gz: zlib.gzipSync(raw, { level: 9 }) };
        packed.set(name, hit);
      }
      res.setHeader("Content-Encoding", want);
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.type(path.extname(name));
      res.end(want === "br" ? hit.br : hit.gz);
    });
    app.use("/assets", express.static(path.join(staticDir, "assets"), { maxAge: "365d", immutable: true, index: false, fallthrough: false }));
    app.use(express.static(staticDir, {
      maxAge: "1d", etag: true, index: false,
      setHeaders: (res, file) => { if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache"); },
    }));
    // SPA fallback. Express 5 needs a named wildcard ("*" throws at startup); API/MCP paths keep their JSON 404.
    app.get("/{*splat}", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/mcp/")) return next();
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(staticDir, "index.html"));
    });
  }
}

app.use((_req, res) => {
  if (!res.headersSent) res.status(404).json({ error: "Not found" });
});

app.use((err: any, _req: any, res: any, _next: any) => {
  logger.error({ err }, "Unhandled error");
  if (!res.headersSent) {
    res.status(500).json({ error: isProd ? "Internal server error" : (err?.message ?? "Internal server error") });
  }
});

export default app;
