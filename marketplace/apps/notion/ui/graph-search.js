// Pure helpers for searching the Notion knowledge graph in the browser.

export const GRAPH_KINDS = [
  ["workspace", "Workspace"],
  ["database", "Knowledge DB"],
  ["team_memory", "Team memory"],
  ["member_memory", "Member memory"],
  ["knowledge_page", "Knowledge pages"],
  ["team_entry", "Team entries"],
  ["member_entry", "Member entries"],
  ["tag", "Tags"],
];

const KIND_ORDER = new Map(GRAPH_KINDS.map(([kind], index) => [kind, index]));

export function graphKindLabel(kind) {
  const found = GRAPH_KINDS.find(([key]) => key === kind);
  return found ? found[1] : String(kind || "Node");
}

export function graphQueryTokens(query) {
  return String(query ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** All searchable text for a graph node, lowercased. */
export function graphNodeSearchText(node) {
  if (!node || typeof node !== "object") return "";
  const tags = Array.isArray(node.tags) ? node.tags : [];
  const kind = String(node.kind || "");
  return [
    node.label,
    node.detail,
    ...tags,
    ...tags.map((tag) => `#${tag}`),
    kind,
    kind.replace(/_/g, " "),
    graphKindLabel(node.kind),
    node.entry_kind,
    node.entry_id,
    node.member_id,
    node.scope,
    node.id,
  ]
    .filter((value) => typeof value === "string" && value.trim())
    .join(" ")
    .toLowerCase();
}

/** A node matches when every query token appears somewhere in its searchable text. */
export function graphNodeMatchesQuery(node, query) {
  const tokens = graphQueryTokens(query);
  if (!tokens.length) return true;
  const text = graphNodeSearchText(node);
  return tokens.every((token) => text.includes(token));
}

/**
 * Search graph nodes by label, detail, tags, kind, scope, or member.
 * Ranks label matches first (exact, prefix, substring), then other matches by
 * graph kind and label.
 */
export function searchGraphNodes(nodes, query) {
  if (!graphQueryTokens(query).length) return [];
  const rawQuery = String(query ?? "")
    .trim()
    .toLowerCase();
  const scored = [];
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!graphNodeMatchesQuery(node, query)) continue;
    const label = String(node?.label ?? "")
      .trim()
      .toLowerCase();
    let rank = 3;
    if (label === rawQuery) rank = 0;
    else if (label.startsWith(rawQuery)) rank = 1;
    else if (label.includes(rawQuery)) rank = 2;
    scored.push({
      node,
      rank,
      kindOrder: KIND_ORDER.get(node?.kind) ?? GRAPH_KINDS.length,
      label,
    });
  }
  scored.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.kindOrder !== b.kindOrder) return a.kindOrder - b.kindOrder;
    return a.label.localeCompare(b.label);
  });
  return scored.map((entry) => entry.node);
}
