import type { User } from "@workspace/db";
import { isAdminUser } from "../middlewares/adminOnly.js";

/**
 * Workspace = the account whose ad connections, campaigns and factory runs are used.
 * An owner works in their own workspace; a team member (agency employee) works in the owner's.
 * Go-live approval needs the owner, an admin, or a member with role "reviewer".
 */
export interface Actor {
  workspaceId: string;
  actorId: string;
  email: string;
  name: string | null;
  isOwner: boolean;
  role: "owner" | "member" | "reviewer";
  canApprove: boolean;
}

export async function actorOf(user: User): Promise<Actor> {
  const isOwner = !user.teamOwnerId;
  const role = isOwner ? "owner" : user.teamRole === "reviewer" ? "reviewer" : "member";
  return {
    workspaceId: user.teamOwnerId ?? user.id,
    actorId: user.id,
    email: user.email,
    name: user.name,
    isOwner,
    role,
    canApprove: role !== "member" || (await isAdminUser(user.id)),
  };
}
