import { appendMemberLog } from "./member-logs.js";
import { getMemberDetail, memberExists, readMember } from "./team.js";

export function memberAssignedApp(memberId: string, appId: string) {
  const detail = getMemberDetail(memberId);
  return detail.apps.find((a) => a.id === appId) ?? null;
}

export function appSkillPermissions(
  memberId: string,
  appId: string,
): { tools: string[]; procedures: string[] } | null {
  const app = memberAssignedApp(memberId, appId);
  if (!app) return null;
  return {
    tools: app.assignment?.permissions?.tools || [],
    procedures: app.assignment?.permissions?.procedures || [],
  };
}

function delegateMemberIds(memberId: string): string[] {
  const detail = getMemberDetail(memberId);
  return (detail.permissions?.members || []).filter((id) => id !== memberId && memberExists(id));
}

/**
 * Prefer the requester when they have the capability; otherwise the first
 * roster peer who does. Enables end-to-end assist without the model inventing a handoff.
 */
export function resolveCapabilityActor(
  requesterId: string,
  can: (memberId: string) => boolean,
): { actorId: string; delegatedFrom: string | null } | null {
  if (can(requesterId)) {
    return { actorId: requesterId, delegatedFrom: null };
  }
  for (const peerId of delegateMemberIds(requesterId)) {
    if (can(peerId)) {
      return { actorId: peerId, delegatedFrom: requesterId };
    }
  }
  return null;
}

export function formatDelegationPrefix(actorId: string, delegatedFrom: string | null): string {
  if (!delegatedFrom) return "";
  const actor = readMember(actorId);
  return `Delegated to ${actor.name} (${actor.id}). `;
}

export function logDelegation(
  requesterId: string,
  actorId: string,
  delegatedFrom: string | null,
  action: string,
  details: Record<string, unknown> = {},
): void {
  if (!delegatedFrom) return;
  appendMemberLog(requesterId, {
    level: "action",
    source: "delegation",
    message: `Delegated ${action} to ${actorId}`,
    details: { actor_id: actorId, action, ...details },
  });
  appendMemberLog(actorId, {
    level: "action",
    source: "delegation",
    message: `Assisting ${requesterId} with ${action}`,
    details: { requested_by: requesterId, action, ...details },
  });
}
