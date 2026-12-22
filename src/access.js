// Who is asking and what they may do. Every answer comes from Jira, as the signed-in user.
import { AppError } from "./errors.js";
import { expectOk, path } from "./http.js";

const VIEW = "BROWSE_PROJECTS";
const ADMIN = "ADMINISTER_PROJECTS";
const CREATE = "CREATE_ISSUES";

/** The user's own permissions in one project. */
export async function permissionsFor(app, projectId) {
  if (!/^\d+$/.test(String(projectId ?? ""))) throw new AppError("BAD_INPUT", "Open Recourse from inside a Jira project.");
  const answer = await app.jira("GET", path`/rest/api/3/mypermissions?projectId=${projectId}&permissions=${[VIEW, ADMIN, CREATE].join(",")}`);
  if ([401, 403, 404].includes(answer.status)) return { view: false, admin: false, create: false };
  const held = expectOk(answer, "Your permissions").permissions ?? {};
  const has = (name) => held[name]?.havePermission === true;
  return { view: has(VIEW), admin: has(VIEW) && has(ADMIN), create: has(VIEW) && has(CREATE) };
}

export async function requireView(app, who, projectId) {
  if (!who?.accountId) throw new AppError("FORBIDDEN", "Sign in to Jira to use Recourse.");
  const permissions = await permissionsFor(app, projectId);
  if (!permissions.view) throw new AppError("FORBIDDEN", "You do not have access to this project.");
  return permissions;
}

export async function requireAdmin(app, who, projectId) {
  const permissions = await requireView(app, who, projectId);
  if (!permissions.admin) throw new AppError("NOT_ALLOWED", "Only an administrator of this Jira project can do this.");
  return permissions;
}

/**
 * The name to record against a decision. Refused when an admin is logged in as someone
 * else, because the record would name a person who did not decide anything.
 */
export async function requirePerson(app, who) {
  if (who?.actorAccountId) {
    throw new AppError("IMPERSONATED", "This cannot be done while logged in as another user. The person must do it themselves.");
  }
  if (!who?.accountId) throw new AppError("FORBIDDEN", "Sign in to Jira to do this.");
  return { accountId: who.accountId, name: await personName(app, who) };
}

/** The display name of the signed-in user, from Jira. */
export async function personName(app, who) {
  const me = expectOk(await app.jira("GET", "/rest/api/3/myself"), "Your Jira profile");
  if (me.accountId !== who.accountId) throw new AppError("FORBIDDEN", "Your Jira sign-in could not be confirmed. Reload the page.");
  return me.displayName?.trim() || "Unnamed user";
}
