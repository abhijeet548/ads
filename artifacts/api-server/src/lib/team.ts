import type { User } from "@workspace/db";
import { isAdminUser } from "../middlewares/adminOnly.js";
import { permsFor, roleOf, type Perm, type Role } from "./permissions.js";

/**
 * Workspace = the account whose ad connections, campaigns and factory runs are used.
 * An owner works in their own workspace; a team member (agency employee) works in the owner's.
 * Roles and permissions: lib/permissions.ts (approving needs "campaigns.approve": owner, admin, reviewer, or a switch).
 */
export interface Actor {
  workspaceId: string;
  actorId: string;
  email: string;
  name: string | null;
  isOwner: boolean;
  role: Role;
  canApprove: boolean;
  /** Server admin (ADMIN_EMAILS): everything, like the owner. */
  serverAdmin: boolean;
  /** Effective permissions: role defaults + this person's switches (lib/permissions.ts). */
  perms: Set<Perm>;
}

export async function actorOf(user: User): Promise<Actor> {
  const isOwner = !user.teamOwnerId;
  const role = roleOf(user.teamOwnerId, user.teamRole);
  const serverAdmin = await isAdminUser(user.id);
  const perms = permsFor(role, (user as any).permissions, serverAdmin);
  return {
    workspaceId: user.teamOwnerId ?? user.id,
    actorId: user.id,
    email: user.email,
    name: user.name,
    isOwner,
    role,
    canApprove: perms.has("campaigns.approve"),
    serverAdmin,
    perms,
  };
}
