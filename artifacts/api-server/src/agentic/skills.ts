import { and, eq, inArray } from "drizzle-orm";
import { db, userSkills, users } from "@workspace/db";

/**
 * Two kinds of rules, one order (so they never fight):
 *   1. Safety (code): built PAUSED, switch-on by you, RERA, ad policy, budgets in account currency.
 *   2. Playbooks (Campaigns → Settings → Playbooks): the PROCESS per campaign type — structure, naming, match type,
 *      bidding / CPC, settings, build steps. Enforced by code.
 *   3. AI rules & memory ("skills"): the BUSINESS — brand voice, words to use or avoid, true claims/USPs, audience,
 *      client-specific preferences, how to talk to you. Read by the AI everywhere (chat, Claude app, campaign builder).
 *   If a skill touches a playbook topic, the playbook wins and the conflict is shown to you.
 */
export const RULE_ORDER =
  "Priority when rules disagree: (1) safety and policy (everything PAUSED, RERA, ad policies, account currency), " +
  "(2) the campaign playbook / team process (structure, naming, match types, bidding, CPC, settings), " +
  "(3) the team's AI rules & memory (business facts, brand voice, wording, audience, preferences), (4) your own defaults.";

/** Topics owned by playbooks / safety: a skill about these is flagged when saved. */
const PLAYBOOK_TOPICS: { re: RegExp; what: string }[] = [
  { re: /\b(maximi[sz]e[_ ]?(clicks|conversions)|target[_ ]?(cpa|roas)|manual[_ ]?cpc|bid(ding)?\s*strateg|smart bidding)\b/i, what: "bidding strategy" },
  { re: /\b(max(imum)?\s*cpc|cpc\s*(bid|of|=|₹|rs)|bid\s*(of|=)?\s*₹?\d)/i, what: "CPC / bids" },
  { re: /\b(broad|phrase|exact)\s*(match)?\b.*\b(keyword|match)|\bmatch\s*type/i, what: "keyword match type" },
  { re: /\b(campaign|ad ?group)\s*name|naming\s*(format|convention)|name (the )?(campaign|ad ?group)/i, what: "campaign / ad group naming" },
  { re: /\b(go\s*live|switch(ed)?\s*on|enable|activate|turn on|publish)\b.*\b(campaign|ad|automatic|direct)/i, what: "switching campaigns on (always done by you in Google Ads / Meta)" },
  { re: /\b(display network|search partners|ai max|ad\s*group\s*count|number of ad groups|how many ad groups)\b/i, what: "campaign settings / structure" },
];

export function skillConflicts(text: string): string[] {
  const hits = PLAYBOOK_TOPICS.filter((t) => t.re.test(text)).map((t) => t.what);
  return hits.length
    ? [`This rule talks about ${hits.join(", ")}. That is part of the campaign process (Playbooks), which wins if they disagree. To change the process, edit the playbook in Campaigns → Settings → Playbooks instead.`]
    : [];
}

/** The workspace's active skills (owner + team) for a platform, as a prompt block. */
export async function skillsBlock(userId: string, platform?: string): Promise<string> {
  const [me] = await db.select({ owner: users.teamOwnerId }).from(users).where(eq(users.id, userId)).limit(1);
  const ws = me?.owner || userId;
  const team = await db.select({ id: users.id }).from(users).where(eq(users.teamOwnerId, ws));
  const rows = await db.select().from(userSkills)
    .where(and(inArray(userSkills.userId, [ws, ...team.map((u) => u.id)]), eq(userSkills.isActive, true)));
  const list = rows.filter((s) => s.category === "general" || !platform || s.category === platform);
  if (!list.length) return "";
  return `BUSINESS RULES from the team's "AI rules & memory" (follow them for facts, wording, tone, audience and preferences):\n` +
    list.map((s, i) => `${i + 1}. ${s.name}${s.category !== "general" ? ` [${s.category}]` : ""}: ${s.content.slice(0, 1500)}`).join("\n") +
    `\n${RULE_ORDER} If a business rule conflicts with the process rules, follow the process rules and say so in risks.`;
}
