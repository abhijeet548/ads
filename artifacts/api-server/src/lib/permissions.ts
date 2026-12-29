/**
 * Roles and permissions (Team page). One list of permissions; each role has defaults; the owner or an admin can
 * switch single permissions on or off for one person (users.permissions = { key: true | false }).
 * Checked on the server at every entry point (routes, panel chat submit, Claude / ChatGPT connector). The panel only
 * hides what a person cannot use; hiding is never the protection.
 *
 * Day one: members and reviewers keep exactly what they could do before roles existed.
 * Owner and server admins (ADMIN_EMAILS) always have everything and cannot be limited.
 */
export const PERMISSIONS = [
  { key: "chat", group: "Work", label: "Use the Ads Assistant chat", help: "Read accounts and ask questions. Changes still need 'Create and change campaigns'." },
  { key: "campaigns.view", group: "Work", label: "See campaigns (Campaigns page)" },
  { key: "campaigns.create", group: "Work", label: "Create and change campaigns", help: "Always built PAUSED. Also: send work from the chat, import campaigns." },
  { key: "campaigns.approve", group: "Work", label: "Approve campaigns, changes and knowledge" },
  { key: "performance.view", group: "Work", label: "See Performance" },
  { key: "accountStatus.view", group: "Account status", label: "See Account status and run a check" },
  { key: "appeals.use", group: "Account status", label: "Prepare appeals and mark them sent / rejected" },
  { key: "landingTags.use", group: "Account status", label: "Landing page tags (scan and preview)" },
  { key: "library.upload", group: "Library", label: "Upload, change and delete files in the Library" },
  { key: "aiRules.edit", group: "Setup", label: "Change AI rules & memory" },
  { key: "teamSettings.edit", group: "Setup", label: "Change Team settings and playbooks", help: "The person's own password is asked on every save." },
  { key: "keys.manage", group: "Setup", label: "Manage AI keys" },
  { key: "connector.use", group: "Setup", label: "Use the panel from Claude / ChatGPT (connector)" },
  { key: "team.manage", group: "Team", label: "Manage the team and see everyone's activity", help: "Add / remove people, roles, access, passwords. Admins are added or removed only by the owner." },
] as const;
export type Perm = (typeof PERMISSIONS)[number]["key"];
export const PERM_KEYS = PERMISSIONS.map((p) => p.key) as Perm[];
const IS_PERM = new Set<string>(PERM_KEYS);

export const ROLES = ["owner", "admin", "reviewer", "member", "viewer"] as const;
export type Role = (typeof ROLES)[number];
export const TEAM_ROLES: Exclude<Role, "owner">[] = ["admin", "reviewer", "member", "viewer"];
export const ROLE_INFO: Record<Role, { label: string; text: string }> = {
  owner: { label: "Owner", text: "Everything. Cannot be limited or removed." },
  admin: { label: "Admin", text: "Everything, including the team (but not other admins or the owner)." },
  reviewer: { label: "Reviewer", text: "Creates and approves campaigns, appeals, AI rules, AI keys." },
  member: { label: "Member", text: "Creates campaigns (always paused), chat, appeals. Cannot approve." },
  viewer: { label: "Viewer", text: "Read only: chat questions, campaigns, Performance, Account status." },
};

const ALL = new Set<Perm>(PERM_KEYS);
const MEMBER: Perm[] = ["chat", "campaigns.view", "campaigns.create", "performance.view", "accountStatus.view", "appeals.use", "library.upload", "aiRules.edit", "connector.use"];
export const ROLE_DEFAULTS: Record<Role, Set<Perm>> = {
  owner: ALL,
  admin: ALL,
  reviewer: new Set<Perm>([...MEMBER, "campaigns.approve", "keys.manage"]),
  member: new Set<Perm>(MEMBER),
  viewer: new Set<Perm>(["chat", "campaigns.view", "performance.view", "accountStatus.view"]),
};

/** A permission that only makes sense with another one brings it along (e.g. approving needs seeing campaigns). */
const NEEDS: Partial<Record<Perm, Perm[]>> = {
  "campaigns.create": ["campaigns.view"], "campaigns.approve": ["campaigns.view"],
  "appeals.use": ["accountStatus.view"], "landingTags.use": ["accountStatus.view"],
};

export function roleOf(teamOwnerId: string | null | undefined, teamRole: string | null | undefined): Role {
  if (!teamOwnerId) return "owner";
  return (TEAM_ROLES as string[]).includes(String(teamRole)) ? (teamRole as Role) : "member";
}

/** Only known keys, true/false; differences from the role's defaults are kept, the rest dropped. */
export function cleanOverrides(role: Role, input: unknown): Record<string, boolean> | null {
  if (!input || typeof input !== "object") return null;
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!IS_PERM.has(k) || typeof v !== "boolean") continue;
    if (ROLE_DEFAULTS[role].has(k as Perm) !== v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function permsFor(role: Role, overrides: unknown, serverAdmin = false): Set<Perm> {
  if (role === "owner" || serverAdmin) return new Set(ALL);
  const set = new Set(ROLE_DEFAULTS[role]);
  for (const [k, v] of Object.entries((overrides ?? {}) as Record<string, unknown>)) {
    if (!IS_PERM.has(k) || typeof v !== "boolean") continue;
    if (v) set.add(k as Perm); else set.delete(k as Perm);
  }
  for (const p of [...set]) for (const n of NEEDS[p] ?? []) set.add(n);
  return set;
}

export const permLabel = (p: Perm) => PERMISSIONS.find((x) => x.key === p)?.label ?? p;
export const deniedText = (p: Perm) => `Your role does not allow this: "${permLabel(p)}". The owner or an admin can change it on the Team page.`;
