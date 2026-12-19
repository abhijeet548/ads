import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { mailEnabled, mailLayout, panelUrl, sendMail } from "../lib/mailer.js";
import { accessOf, runAllowed } from "../lib/access.js";

/**
 * Email alerts: a campaign is built and waits for a check, a change / improvement waits for approval, something is
 * missing, or a build stopped. Checked every 2 minutes; one email per person per check (a bulk sheet = one email),
 * each run + status emailed once (email_alerts table). Goes to the person who asked for it in the chat and to the
 * workspace owner, unless they switched alerts off in My account. Off entirely when SMTP is not set up.
 */
const KINDS = ["create", "recreate", "edit", "optimize"];
const PLATFORM: Record<string, string> = { google_ads: "Google Ads", meta_ads: "Meta" };
let started = false;
let busy = false;

export async function ensureEmailAlertTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_alerts (
      run_id VARCHAR(36) NOT NULL, status VARCHAR(30) NOT NULL, sent_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (run_id, status)
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS email_alerts BOOLEAN NOT NULL DEFAULT TRUE;
  `);
}

export function startEmailAlerts() {
  if (started) return;
  started = true;
  void ensureEmailAlertTables().catch((e) => logger.error({ err: e }, "email_alerts table"));
  setInterval(() => void tick(), 2 * 60_000).unref();
}

type Row = { id: string; user_id: string; kind: string; status: string; platform: string | null; ad_account_id: string | null;
  campaign_type: string | null; brief: any; error: string | null; created_entities: any; person: string | null };

function line(r: Row): { text: string; href: string; note: string } {
  const b = r.brief ?? {};
  const name = r.created_entities?.campaignName || b.projectName || b.product || b.businessName || "Campaign";
  const where = `${PLATFORM[r.platform ?? ""] ?? r.platform ?? ""} ${r.ad_account_id ?? ""}`.trim();
  const href = `${panelUrl()}/factory?run=${r.id}`;
  if (r.status === "awaiting_review" && (r.kind === "edit" || r.kind === "optimize"))
    return { text: `Change ready to approve: ${name}`, href, note: `${where}. Nothing changes in the ad account until you approve it.` };
  if (r.status === "awaiting_review")
    return { text: `Ready for your check: ${name}`, href, note: `${where}, built PAUSED. Check it, then switch it on yourself in ${PLATFORM[r.platform ?? ""] ?? "the ad account"}.` };
  if (r.status === "needs_input") return { text: `Needs something from you: ${name}`, href, note: (r.error ?? "Open it to see what is missing.").slice(0, 300) };
  return { text: `Build stopped: ${name}`, href, note: (r.error ?? "Open it to see why.").slice(0, 300) };
}

async function tick() {
  if (busy || !mailEnabled()) return;
  busy = true;
  try {
    // Only recent changes (so switching email on later does not send old news); claim each run+status once.
    const { rows } = await pool.query<Row>(
      `WITH c AS (
         INSERT INTO email_alerts (run_id, status)
         SELECT r.id, r.status FROM agent_runs r
         WHERE r.status IN ('awaiting_review','needs_input','failed') AND r.kind = ANY($1)
           AND r.updated_at > NOW() - INTERVAL '30 minutes'
         ON CONFLICT DO NOTHING RETURNING run_id, status)
       SELECT r.id, r.user_id, r.kind, r.status, r.platform, r.ad_account_id, r.campaign_type, r.brief, r.error, r.created_entities,
              s.user_id AS person
       FROM c JOIN agent_runs r ON r.id = c.run_id LEFT JOIN chat_sessions s ON s.id = r.chat_session_id`, [KINDS]);
    if (!rows.length) return;
    const byPerson = new Map<string, Row[]>();
    for (const r of rows) {
      for (const p of new Set([r.user_id, r.person].filter(Boolean) as string[])) byPerson.set(p, [...(byPerson.get(p) ?? []), r]);
    }
    for (const [personId, list] of byPerson) {
      const { rows: u } = await pool.query<{ email: string; name: string | null; email_alerts: boolean }>(`SELECT email, name, email_alerts FROM users WHERE id = $1`, [personId]);
      if (!u[0]?.email || !u[0].email_alerts) continue;
      const access = await accessOf(personId);
      const mine = list.filter((r) => personId === r.user_id || runAllowed(access, { platform: r.platform, adAccountId: r.ad_account_id }));
      if (!mine.length) continue;
      const ready = mine.filter((r) => r.status === "awaiting_review").length;
      const subject = mine.length === 1 ? line(mine[0]).text : `${mine.length} campaign updates${ready ? ` (${ready} ready for you)` : ""}`;
      const { html, text } = mailLayout(subject, mine.map(line), `Digital Rubix Ads. Switch these emails off in My account (${panelUrl()}/settings).`);
      const err = await sendMail(u[0].email, subject, html, text);
      logger.info({ personId, items: mine.length, sent: !err }, "Email alert");
    }
  } catch (e) {
    logger.error({ err: e }, "Email alerts failed");
  } finally { busy = false; }
}

/** One-off alert to a person (e.g. automatic AI work paused on their Claude plan). */
export async function emailPerson(personId: string, subject: string, note: string, href: string) {
  if (!mailEnabled()) return;
  const { rows } = await pool.query<{ email: string; email_alerts: boolean }>(`SELECT email, email_alerts FROM users WHERE id = $1`, [personId]).catch(() => ({ rows: [] as any[] }));
  if (!rows[0]?.email || !rows[0].email_alerts) return;
  const { html, text } = mailLayout(subject, [{ text: subject, href, note }], `Digital Rubix Ads. Switch these emails off in My account (${panelUrl()}/settings).`);
  await sendMail(rows[0].email, subject, html, text);
}
