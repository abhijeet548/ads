# Roles, permissions and the activity log

Code: `artifacts/api-server/src/lib/permissions.ts` (the one list), `lib/team.ts` (actor.perms), checks in `routes/agentic.ts` (`need()`), `routes/assistant.ts` (chat, Library, Team), `routes/skills.ts`, `mcp/server.ts` (`mcpToolOffered`, connector / panel-chat key check). UI: Team page (role, Permissions switches, Access, Roles table, Activity log, Login activity); the menu shows only allowed pages.

## Roles (defaults)
| Permission | Admin | Reviewer | Member | Viewer |
|---|---|---|---|---|
| Ads Assistant chat | ✓ | ✓ | ✓ | ✓ |
| See campaigns | ✓ | ✓ | ✓ | ✓ |
| Create and change campaigns (always PAUSED) | ✓ | ✓ | ✓ | — |
| Approve campaigns, changes and knowledge | ✓ | ✓ | — | — |
| See Performance | ✓ | ✓ | ✓ | ✓ |
| See Account status / run a check | ✓ | ✓ | ✓ | ✓ |
| Prepare appeals / mark sent | ✓ | ✓ | ✓ | — |
| Landing page tags | ✓ | — | — | — |
| Library upload / delete | ✓ | ✓ | ✓ | — |
| AI rules & memory | ✓ | ✓ | ✓ | — |
| Team settings and playbooks (password asked) | ✓ | — | — | — |
| AI keys | ✓ | ✓ | — | — |
| Claude / ChatGPT connector | ✓ | ✓ | ✓ | — |
| Manage the team, see everyone's activity | ✓ | — | — | — |

Owner and server admins (ADMIN_EMAILS): everything, always. Day one: members and reviewers keep what they had.

## Rules
- Per-person switches (`users.permissions`) are stored as differences from the role; a permission brings what it needs (approve → see campaigns, appeals → Account status).
- Only the owner (or a server admin) adds, changes or removes admins. Nobody changes their own role, permissions, access or password on the Team page.
- Refusals return 403 with the permission's name and are logged as "Refused: …".
- Panel chat turns need "chat"; any other connector key needs "connector.use". Without "Create and change campaigns" only read tools are offered. The go-live guard (toolBridge) is separate and unchanged.

## Activity log (Team page)
Every change in the panel (method + path → plain words, `lib/activity.ts`), every AI tool on an ad account, every refusal. Team changes write their own line with before → after (role, permissions, access, password reset, added / removed). Filters: person, type, text, dates, "Team & access changes"; CSV download (up to 20 000 lines). Login activity: panel logins, failures, connector connections, with IP and device.
