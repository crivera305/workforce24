import { currentTeamId } from "../../../../bot/lib/paths.js";
import { listMembers } from "../../../../bot/lib/team.js";
import { readTeam } from "../../../../bot/lib/team-settings.js";
import {
  loadScopeEntries,
  notionMemoryPageTitle,
  notionMemoryUnavailableReason,
  notionTeamMemoryPageTitle,
  type NotionMemoryEntry,
} from "./memory.js";
import { queryNotionDatabase } from "./notion.js";
import { getNotionWorkspaceSummary, type NotionWorkspaceSummary } from "./provision.js";

export type NotionKnowledgeGraphNodeKind =
  | "workspace"
  | "database"
  | "team_memory"
  | "member_memory"
  | "knowledge_page"
  | "team_entry"
  | "member_entry"
  | "tag";

export type NotionKnowledgeGraphEdgeKind = "contains" | "corrects" | "tagged";

export type NotionKnowledgeGraphNode = {
  id: string;
  kind: NotionKnowledgeGraphNodeKind;
  label: string;
  scope: "workspace" | "team" | "member";
  member_id: string | null;
  page_id: string | null;
  url: string | null;
  detail: string | null;
  tags: string[];
  entry_id: string | null;
  entry_kind: string | null;
  timestamp: string | null;
  superseded: boolean;
  count: number | null;
};

export type NotionKnowledgeGraphEdge = {
  id: string;
  source: string;
  target: string;
  kind: NotionKnowledgeGraphEdgeKind;
  label: string | null;
};

export type NotionKnowledgeGraphStats = {
  nodes: number;
  edges: number;
  team_entries: number;
  member_entries: number;
  members: number;
  knowledge_pages: number;
  tags: number;
  superseded_entries: number;
};

export type NotionKnowledgeGraph = {
  ready: boolean;
  reason: string | null;
  generated_at: string;
  stats: NotionKnowledgeGraphStats;
  nodes: NotionKnowledgeGraphNode[];
  edges: NotionKnowledgeGraphEdge[];
};

export type NotionKnowledgeGraphInput = {
  team_id: string;
  team_name: string;
  workspace: NotionWorkspaceSummary;
  team: {
    title: string;
    page_id: string | null;
    url: string | null;
    entries: NotionMemoryEntry[];
  };
  members: Array<{
    member_id: string;
    name: string;
    title: string;
    page_id: string | null;
    url: string | null;
    entries: NotionMemoryEntry[];
  }>;
  knowledge_pages: Array<{
    id: string;
    title: string;
    url: string;
    last_edited_time?: string | null;
  }>;
  generated_at?: string;
};

type EntryNodeRecord = {
  nodeId: string;
  scope: "team" | "member";
  memberId: string | null;
  entry: NotionMemoryEntry;
};

function emptyStats(): NotionKnowledgeGraphStats {
  return {
    nodes: 0,
    edges: 0,
    team_entries: 0,
    member_entries: 0,
    members: 0,
    knowledge_pages: 0,
    tags: 0,
    superseded_entries: 0,
  };
}

function clip(value: string, max: number): string {
  const compact = String(value ?? "").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function tagKey(tag: string): string {
  return (
    String(tag ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "tag"
  );
}

function entryNodeBase(scope: "team" | "member"): NotionKnowledgeGraphNode["scope"] {
  return scope === "team" ? "team" : "member";
}

export function buildNotionKnowledgeGraph(
  input: NotionKnowledgeGraphInput,
): NotionKnowledgeGraph {
  const nodes = new Map<string, NotionKnowledgeGraphNode>();
  const edgeIds = new Set<string>();
  const edges: NotionKnowledgeGraphEdge[] = [];

  const addNode = (node: NotionKnowledgeGraphNode): NotionKnowledgeGraphNode => {
    const existing = nodes.get(node.id);
    if (existing) return existing;
    nodes.set(node.id, node);
    return node;
  };
  const addEdge = (
    source: string,
    target: string,
    kind: NotionKnowledgeGraphEdgeKind,
    label?: string,
  ): void => {
    if (!source || !target || source === target) return;
    const id = `${kind}:${source}->${target}`;
    if (edgeIds.has(id)) return;
    edgeIds.add(id);
    edges.push({ id, source, target, kind, label: label ?? null });
  };

  const hub = input.workspace.hub_page;
  const workspaceId = hub?.id ? `workspace:${hub.id}` : "workspace:team";
  addNode({
    id: workspaceId,
    kind: "workspace",
    label: hub?.title || `${input.team_name} workspace`,
    scope: "workspace",
    member_id: null,
    page_id: hub?.id ?? null,
    url: hub?.url ?? null,
    detail: `Team workspace for ${input.team_name} (${input.team_id}).`,
    tags: [],
    entry_id: null,
    entry_kind: null,
    timestamp: null,
    superseded: false,
    count: null,
  });

  const database = input.workspace.database;
  let databaseNodeId: string | null = null;
  if (database?.id) {
    databaseNodeId = `database:${database.id}`;
    addNode({
      id: databaseNodeId,
      kind: "database",
      label: database.title || "Knowledge database",
      scope: "workspace",
      member_id: null,
      page_id: database.id,
      url: database.url ?? null,
      detail: "Shared knowledge database for the team.",
      tags: [],
      entry_id: null,
      entry_kind: null,
      timestamp: null,
      superseded: false,
      count: input.knowledge_pages.length,
    });
    addEdge(workspaceId, databaseNodeId, "contains", "knowledge database");
  }

  const entryRecords: EntryNodeRecord[] = [];
  const entryNodesById = new Map<string, string[]>();
  const rememberEntry = (record: EntryNodeRecord) => {
    entryRecords.push(record);
    const list = entryNodesById.get(record.entry.id) ?? [];
    list.push(record.nodeId);
    entryNodesById.set(record.entry.id, list);
  };

  const teamEntries = Array.isArray(input.team.entries) ? input.team.entries : [];
  let teamMemoryNodeId: string | null = null;
  if (input.team.page_id || teamEntries.length) {
    teamMemoryNodeId = "memory:team";
    addNode({
      id: teamMemoryNodeId,
      kind: "team_memory",
      label: input.team.title || `${input.team_name} Team Memory`,
      scope: "team",
      member_id: null,
      page_id: input.team.page_id,
      url: input.team.url,
      detail: `Shared team memory. Every member reviews these entries before work; ${teamEntries.length} recorded.`,
      tags: [],
      entry_id: null,
      entry_kind: null,
      timestamp: null,
      superseded: false,
      count: teamEntries.length,
    });
    addEdge(workspaceId, teamMemoryNodeId, "contains", "team memory");
    for (const entry of teamEntries) {
      const nodeId = `entry:team:${entry.id}`;
      addNode({
        id: nodeId,
        kind: "team_entry",
        label: entry.title || "Team memory entry",
        scope: entryNodeBase("team"),
        member_id: null,
        page_id: input.team.page_id,
        url: input.team.url,
        detail: clip(entry.content, 800) || null,
        tags: entry.tags ?? [],
        entry_id: entry.id,
        entry_kind: entry.kind || "learning",
        timestamp: entry.timestamp,
        superseded: entry.superseded,
        count: null,
      });
      addEdge(teamMemoryNodeId, nodeId, "contains", "entry");
      rememberEntry({ nodeId, scope: "team", memberId: null, entry });
    }
  }

  const members = Array.isArray(input.members) ? input.members : [];
  let memberEntryCount = 0;
  for (const member of members) {
    const entries = Array.isArray(member.entries) ? member.entries : [];
    if (!member.page_id && !entries.length) continue;
    const memoryNodeId = `memory:member:${member.member_id}`;
    addNode({
      id: memoryNodeId,
      kind: "member_memory",
      label: member.title || notionMemoryPageTitle(member.member_id),
      scope: "member",
      member_id: member.member_id,
      page_id: member.page_id,
      url: member.url,
      detail: `Private memory page for ${member.name} (${member.member_id}). Isolated from other members; ${entries.length} recorded.`,
      tags: [],
      entry_id: null,
      entry_kind: null,
      timestamp: null,
      superseded: false,
      count: entries.length,
    });
    addEdge(workspaceId, memoryNodeId, "contains", `member memory: ${member.name}`);
    for (const entry of entries) {
      memberEntryCount += 1;
      const nodeId = `entry:member:${member.member_id}:${entry.id}`;
      addNode({
        id: nodeId,
        kind: "member_entry",
        label: entry.title || "Member memory entry",
        scope: entryNodeBase("member"),
        member_id: member.member_id,
        page_id: member.page_id,
        url: member.url,
        detail: clip(entry.content, 800) || null,
        tags: entry.tags ?? [],
        entry_id: entry.id,
        entry_kind: entry.kind || "learning",
        timestamp: entry.timestamp,
        superseded: entry.superseded,
        count: null,
      });
      addEdge(memoryNodeId, nodeId, "contains", "entry");
      rememberEntry({ nodeId, scope: "member", memberId: member.member_id, entry });
    }
  }

  const knowledgePages = Array.isArray(input.knowledge_pages) ? input.knowledge_pages : [];
  for (const page of knowledgePages) {
    const nodeId = `page:${page.id}`;
    addNode({
      id: nodeId,
      kind: "knowledge_page",
      label: page.title || "Untitled page",
      scope: "workspace",
      member_id: null,
      page_id: page.id,
      url: page.url || null,
      detail: page.last_edited_time
        ? `Knowledge database page · edited ${page.last_edited_time}`
        : "Knowledge database page.",
      tags: [],
      entry_id: null,
      entry_kind: null,
      timestamp: page.last_edited_time ?? null,
      superseded: false,
      count: null,
    });
    addEdge(databaseNodeId ?? workspaceId, nodeId, "contains", "knowledge page");
  }

  const tagNodes = new Map<string, string>();
  for (const record of entryRecords) {
    for (const rawTag of record.entry.tags ?? []) {
      const clean = String(rawTag ?? "").trim();
      if (!clean) continue;
      const key = tagKey(clean);
      let tagNodeId = tagNodes.get(key);
      if (!tagNodeId) {
        tagNodeId = `tag:${key}`;
        tagNodes.set(key, tagNodeId);
        addNode({
          id: tagNodeId,
          kind: "tag",
          label: `#${clean}`,
          scope: "workspace",
          member_id: null,
          page_id: null,
          url: null,
          detail: `Shared tag “${clean}” connecting memory entries.`,
          tags: [clean],
          entry_id: null,
          entry_kind: null,
          timestamp: null,
          superseded: false,
          count: null,
        });
      }
      addEdge(record.nodeId, tagNodeId, "tagged", clean);
    }
  }

  for (const record of entryRecords) {
    for (const targetId of record.entry.corrects ?? []) {
      const scopedTarget =
        record.scope === "team"
          ? `entry:team:${targetId}`
          : `entry:member:${record.memberId}:${targetId}`;
      let targetNodeId = nodes.has(scopedTarget) ? scopedTarget : null;
      if (!targetNodeId) {
        const candidates = entryNodesById.get(targetId) ?? [];
        if (candidates.length === 1) targetNodeId = candidates[0];
      }
      if (targetNodeId && targetNodeId !== record.nodeId) {
        addEdge(record.nodeId, targetNodeId, "corrects", "corrects / retracts");
      }
    }
  }

  const nodeList = [...nodes.values()];
  const teamEntryCount = entryRecords.filter((record) => record.scope === "team").length;
  const supersededCount = entryRecords.filter((record) => record.entry.superseded).length;
  return {
    ready: true,
    reason: null,
    generated_at: input.generated_at ?? new Date().toISOString(),
    stats: {
      nodes: nodeList.length,
      edges: edges.length,
      team_entries: teamEntryCount,
      member_entries: memberEntryCount,
      members: members.length,
      knowledge_pages: knowledgePages.length,
      tags: tagNodes.size,
      superseded_entries: supersededCount,
    },
    nodes: nodeList,
    edges,
  };
}

async function loadScopeForGraph(
  scope: "team" | "member",
  memberId: string | undefined,
): Promise<{ page: { id: string; url: string; title: string } | null; entries: NotionMemoryEntry[] }> {
  try {
    const loaded = await loadScopeEntries(scope, memberId);
    return { page: loaded.page, entries: loaded.entries };
  } catch {
    return { page: null, entries: [] };
  }
}

export async function getNotionKnowledgeGraph(
  options: { memberId?: string; includeKnowledgePages?: boolean } = {},
): Promise<NotionKnowledgeGraph> {
  const generated_at = new Date().toISOString();
  const reason = notionMemoryUnavailableReason();
  if (reason) {
    return {
      ready: false,
      reason,
      generated_at,
      stats: emptyStats(),
      nodes: [],
      edges: [],
    };
  }

  const teamId = currentTeamId();
  const teamName = readTeam().name || teamId;
  const workspace = getNotionWorkspaceSummary();
  const allMembers = listMembers();
  const members = options.memberId
    ? allMembers.filter((member) => member.id === options.memberId)
    : allMembers;
  const [teamLoaded, memberRows] = await Promise.all([
    loadScopeForGraph("team", undefined),
    Promise.all(
      members.map(async (member) => {
        const loaded = await loadScopeForGraph("member", member.id);
        return {
          member_id: member.id,
          name: member.name,
          title: loaded.page?.title || notionMemoryPageTitle(member.id),
          page_id: loaded.page?.id ?? null,
          url: loaded.page?.url || null,
          entries: loaded.entries,
        };
      }),
    ),
  ]);

  let knowledgePages: NotionKnowledgeGraphInput["knowledge_pages"] = [];
  if (options.includeKnowledgePages !== false && workspace.database?.id) {
    try {
      const query = await queryNotionDatabase(workspace.database.id, { limit: 100 });
      knowledgePages = query.pages.map((page) => ({
        id: page.id,
        title: page.title,
        url: page.url,
        last_edited_time: page.last_edited_time,
      }));
    } catch {
      // The graph is still useful when the knowledge database cannot be queried.
    }
  }

  return buildNotionKnowledgeGraph({
    team_id: teamId,
    team_name: teamName,
    workspace,
    team: {
      title: teamLoaded.page?.title || notionTeamMemoryPageTitle(),
      page_id: teamLoaded.page?.id ?? null,
      url: teamLoaded.page?.url || null,
      entries: teamLoaded.entries,
    },
    members: memberRows,
    knowledge_pages: knowledgePages,
    generated_at,
  });
}
