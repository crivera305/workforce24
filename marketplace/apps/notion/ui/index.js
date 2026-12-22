import { escapeHtml } from "../../core/format.js";
import { GRAPH_KINDS, graphKindLabel, searchGraphNodes } from "./graph-search.js";

let ctx = null;
let mountEl = null;
let isMounted = false;
let mountAbort = null;

const state = {
  teamId: null,
  loadSeq: 0,
  leftTab: "all",
  query: "",
  loading: false,
  searchExecuted: false,
  searchError: "",
  results: [],
  databaseLoading: false,
  databaseConfigured: false,
  databaseError: "",
  memory: null,
  database: null,
  databasePages: [],
  selectedPageId: null,
  selectedPage: null,
  pageLoading: false,
  pageError: "",
  composeOpen: false,
  composeSaving: false,
  composeError: "",
  composeDraft: { title: "", content: "" },
  appendOpen: false,
  appendSaving: false,
  appendError: "",
  appendNotice: "",
  appendDraft: "",
  provisioning: false,
  provisionError: "",
  graphOpen: false,
  graphLoading: false,
  graphError: "",
  graph: null,
  graphLayout: null,
  graphSelectedId: null,
  graphZoom: 1,
  graphQuery: "",
  graphFocusId: null,
};

function resetState(teamId) {
  state.teamId = teamId ?? null;
  state.loadSeq += 1;
  state.leftTab = "all";
  state.query = "";
  state.loading = false;
  state.searchExecuted = false;
  state.searchError = "";
  state.results = [];
  state.databaseLoading = false;
  state.databaseConfigured = false;
  state.databaseError = "";
  state.memory = null;
  state.database = null;
  state.databasePages = [];
  state.selectedPageId = null;
  state.selectedPage = null;
  state.pageLoading = false;
  state.pageError = "";
  state.composeOpen = false;
  state.composeSaving = false;
  state.composeError = "";
  state.composeDraft = { title: "", content: "" };
  state.appendOpen = false;
  state.appendSaving = false;
  state.appendError = "";
  state.appendNotice = "";
  state.appendDraft = "";
  state.provisioning = false;
  state.provisionError = "";
  state.graphOpen = false;
  state.graphLoading = false;
  state.graphError = "";
  state.graph = null;
  state.graphLayout = null;
  state.graphSelectedId = null;
  state.graphZoom = 1;
  state.graphQuery = "";
  state.graphFocusId = null;
}

function safeHref(url) {
  const value = String(url ?? "").trim();
  return /^https?:\/\//i.test(value) ? value : "";
}

function formatNotionTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}

async function loadSearch(query = state.query) {
  const seq = state.loadSeq;
  state.loading = true;
  state.searchError = "";
  render();
  try {
    const params = new URLSearchParams({ limit: "25" });
    if (String(query ?? "").trim()) params.set("q", String(query).trim());
    const data = await ctx.api(`/api/notion/search?${params.toString()}`);
    if (seq !== state.loadSeq) return;
    state.results = Array.isArray(data?.results) ? data.results : [];
    state.searchExecuted = true;
  } catch (err) {
    if (seq !== state.loadSeq) return;
    state.results = [];
    state.searchError = errorText(err);
    state.searchExecuted = true;
  } finally {
    if (seq === state.loadSeq) {
      state.loading = false;
      if (isMounted) render();
    }
  }
}

async function loadDatabase() {
  const seq = state.loadSeq;
  state.databaseLoading = true;
  state.databaseError = "";
  render();
  try {
    const data = await ctx.api("/api/notion/database");
    if (seq !== state.loadSeq) return;
    state.databaseConfigured = Boolean(data?.database_id);
    state.database = data?.database || null;
    state.databasePages = Array.isArray(data?.pages) ? data.pages : [];
  } catch (err) {
    if (seq !== state.loadSeq) return;
    state.databaseConfigured = false;
    state.database = null;
    state.databasePages = [];
    state.databaseError = errorText(err);
  } finally {
    if (seq === state.loadSeq) {
      state.databaseLoading = false;
      if (isMounted) render();
    }
  }
}

async function loadMemory() {
  try {
    const data = await ctx.api("/api/notion/memory");
    state.memory = data || null;
  } catch {
    state.memory = { ready: false, reason: "Could not load Notion memory status." };
  }
  if (isMounted) render();
}

async function loadInitial() {
  render();
  await Promise.allSettled([loadSearch(state.query), loadDatabase(), loadMemory()]);
}

const GRAPH_WIDTH = 920;
const GRAPH_HEIGHT = 560;

function graphNodeRadius(kind) {
  if (kind === "workspace") return 19;
  if (kind === "database") return 15;
  if (kind === "team_memory") return 14;
  if (kind === "member_memory") return 12;
  if (kind === "knowledge_page") return 10;
  if (kind === "team_entry" || kind === "member_entry") return 8;
  if (kind === "tag") return 5;
  return 9;
}

function clipText(value, max) {
  const text = String(value ?? "").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function computeGraphLayout(nodes, edges) {
  const width = GRAPH_WIDTH;
  const height = GRAPH_HEIGHT;
  const cx = width / 2;
  const cy = height / 2;
  const positions = {};
  const points = [];
  const count = Math.max(1, nodes.length);
  nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2;
    const ring =
      node.kind === "workspace"
        ? 0
        : node.kind === "database" || node.kind === "team_memory" || node.kind === "member_memory"
          ? 0.22
          : node.kind === "knowledge_page"
            ? 0.48
            : node.kind === "tag"
              ? 0.62
              : 0.4;
    const point = {
      x: cx + Math.cos(angle) * ring * width * 0.42,
      y: cy + Math.sin(angle) * ring * height * 0.42,
      vx: 0,
      vy: 0,
    };
    positions[node.id] = point;
    points.push(point);
  });
  const links = [];
  for (const edge of edges || []) {
    const source = positions[edge.source];
    const target = positions[edge.target];
    if (source && target && source !== target) links.push({ source, target, kind: edge.kind });
  }
  const iterations = points.length > 160 ? 70 : 140;
  for (let step = 0; step < iterations; step += 1) {
    const cooling = 1 - step / iterations;
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        const a = points[i];
        const b = points[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dist2 = dx * dx + dy * dy;
        if (dist2 < 0.01) {
          dx = (i - j) * 0.1 + 0.05;
          dy = (j - i) * 0.1 - 0.05;
          dist2 = dx * dx + dy * dy;
        }
        const dist = Math.sqrt(dist2) || 1;
        const repulsion = 2600 / Math.max(dist2, 60);
        const fx = (dx / dist) * repulsion;
        const fy = (dy / dist) * repulsion;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }
    for (const link of links) {
      const dx = link.target.x - link.source.x;
      const dy = link.target.y - link.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const desired = link.kind === "contains" ? 82 : 135;
      const strength = link.kind === "contains" ? 0.022 : 0.007;
      const pull = (dist - desired) * strength;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      link.source.vx += fx;
      link.source.vy += fy;
      link.target.vx -= fx;
      link.target.vy -= fy;
    }
    for (const point of points) {
      point.vx += (cx - point.x) * 0.0025;
      point.vy += (cy - point.y) * 0.0025;
      point.x = Math.max(45, Math.min(width - 45, point.x + Math.max(-18, Math.min(18, point.vx * cooling))));
      point.y = Math.max(45, Math.min(height - 45, point.y + Math.max(-18, Math.min(18, point.vy * cooling))));
      point.vx *= 0.72;
      point.vy *= 0.72;
    }
  }
  if (points.length > 1) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    const pad = 55;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY, 1.4);
    const offsetX = (width - spanX * scale) / 2;
    const offsetY = (height - spanY * scale) / 2;
    for (const point of points) {
      point.x = offsetX + (point.x - minX) * scale;
      point.y = offsetY + (point.y - minY) * scale;
    }
  } else if (points.length === 1) {
    points[0].x = cx;
    points[0].y = cy;
  }
  return { width, height, positions };
}

async function loadGraph() {
  state.graphLoading = true;
  state.graphError = "";
  render();
  try {
    const data = await ctx.api("/api/notion/graph");
    state.graph = data || null;
    state.graphLayout =
      data && data.ready && Array.isArray(data.nodes) && data.nodes.length
        ? computeGraphLayout(data.nodes, Array.isArray(data.edges) ? data.edges : [])
        : null;
    if (state.graphSelectedId && !data?.nodes?.some((node) => node.id === state.graphSelectedId)) {
      state.graphSelectedId = null;
    }
    if (state.graphFocusId && !data?.nodes?.some((node) => node.id === state.graphFocusId)) {
      state.graphFocusId = null;
    }
  } catch (err) {
    state.graph = null;
    state.graphLayout = null;
    state.graphError = errorText(err);
  } finally {
    state.graphLoading = false;
    if (isMounted) render();
  }
}

function renderGraphDetails(node, graph) {
  if (!node) {
    return `<aside class="ws-notion-graph-details">
      <p class="meta">Select a node to inspect its connections and details.</p>
      <p class="meta">Team memory is shared with every member. Member memory stays private to each member. Corrected entries are linked with a dashed arrow.</p>
    </aside>`;
  }
  const href = safeHref(node.url);
  const connections = (graph.edges || []).filter(
    (edge) => edge.source === node.id || edge.target === node.id,
  );
  const byId = new Map((graph.nodes || []).map((item) => [item.id, item]));
  const related = connections
    .slice(0, 8)
    .map((edge) => {
      const outgoing = edge.source === node.id;
      const other = byId.get(outgoing ? edge.target : edge.source);
      if (!other) return "";
      const label = clipText(other.label, 52);
      if (edge.kind === "tagged") return `<li>tagged ${escapeHtml(label)}</li>`;
      if (edge.kind === "corrects") {
        return `<li>${outgoing ? "corrects" : "corrected by"} ${escapeHtml(label)}</li>`;
      }
      return `<li>${outgoing ? "contains" : "in"} ${escapeHtml(label)}</li>`;
    })
    .filter(Boolean)
    .join("");
  const meta = [
    graphKindLabel(node.kind),
    node.scope === "member" && node.member_id ? `member ${node.member_id}` : node.scope,
    node.entry_kind ? node.entry_kind : "",
    node.timestamp ? String(node.timestamp).slice(0, 10) : "",
    node.superseded ? "superseded" : "",
  ].filter(Boolean);
  const tags = Array.isArray(node.tags) ? node.tags : [];
  return `<aside class="ws-notion-graph-details" data-ws-notion-graph-details>
    <h3>${escapeHtml(node.label || "Untitled node")}</h3>
    <p class="meta">${escapeHtml(meta.join(" · "))}</p>
    <p class="meta">${connections.length} connection${connections.length === 1 ? "" : "s"}</p>
    ${
      node.detail
        ? `<p class="ws-notion-graph-detail-text">${escapeHtml(node.detail)}</p>`
        : ""
    }
    ${
      tags.length
        ? `<div class="ws-notion-graph-tags">${tags
            .map((tag) => `<span class="ws-notion-graph-tag">#${escapeHtml(tag)}</span>`)
            .join("")}</div>`
        : ""
    }
    ${
      related
        ? `<div class="ws-notion-graph-related"><strong>Connections</strong><ul>${related}</ul></div>`
        : ""
    }
    <div class="ws-notion-page-actions">
      ${node.page_id ? `<button type="button" class="ghost small" data-ws-notion-open-page="${escapeHtml(node.page_id)}">Open page</button>` : ""}
      ${href ? `<a class="ghost small" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">Open in Notion</a>` : ""}
    </div>
  </aside>`;
}

function renderGraphSearchResults(matches, query, selectedId) {
  if (!query) return "";
  if (!matches.length) {
    return `<p class="meta ws-notion-graph-search-empty" data-ws-notion-graph-search-empty>No nodes match “${escapeHtml(query)}”. Try a tag, member name, or memory content.</p>`;
  }
  const max = 40;
  const shown = matches.slice(0, max);
  const rows = shown
    .map((node) => {
      const active = selectedId === node.id;
      const metaBits = [graphKindLabel(node.kind)];
      if (node.member_id) metaBits.push(node.member_id);
      if (node.superseded) metaBits.push("superseded");
      const snippet =
        node.detail && node.detail !== node.label ? clipText(node.detail, 120) : "";
      return `<button type="button" class="ws-notion-graph-search-result${active ? " is-active" : ""}" data-ws-notion-graph-result="${escapeHtml(node.id)}" aria-pressed="${active ? "true" : "false"}">
        <i class="ws-notion-graph-dot ws-notion-graph-kind-${escapeHtml(node.kind)}"></i>
        <span class="ws-notion-graph-search-result-text">
          <span class="ws-notion-graph-search-result-label">${escapeHtml(clipText(node.label || node.id, 80))}</span>
          ${snippet ? `<span class="ws-notion-graph-search-result-snippet">${escapeHtml(snippet)}</span>` : ""}
        </span>
        <span class="ws-notion-graph-search-result-meta">${escapeHtml(metaBits.join(" · "))}</span>
      </button>`;
    })
    .join("");
  const hidden = matches.length - shown.length;
  const more = hidden > 0
    ? `<p class="meta ws-notion-graph-search-more">${hidden} more match${hidden === 1 ? "" : "es"} — refine your search.</p>`
    : "";
  return `<div class="ws-notion-graph-search-results" data-ws-notion-graph-search-results>${rows}${more}</div>`;
}

function renderGraphView() {
  if (state.graphLoading) {
    return `<section class="ws-notion-graph-panel panel" data-ws-notion-graph-root><p class="meta ws-notion-empty">Building knowledge graph…</p></section>`;
  }
  if (state.graphError) {
    return `<section class="ws-notion-graph-panel panel" data-ws-notion-graph-root><p class="ws-notion-error">${escapeHtml(state.graphError)}</p></section>`;
  }
  const graph = state.graph;
  if (!graph) {
    return `<section class="ws-notion-graph-panel panel" data-ws-notion-graph-root><p class="meta ws-notion-empty">Loading the knowledge graph…</p></section>`;
  }
  if (!graph.ready) {
    return `<section class="ws-notion-graph-panel panel" data-ws-notion-graph-root><p class="meta ws-notion-empty">Knowledge graph unavailable: ${escapeHtml(graph.reason || "Notion is not connected yet.")}</p></section>`;
  }
  const layout = state.graphLayout;
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  if (!layout || !nodes.length) {
    return `<section class="ws-notion-graph-panel panel" data-ws-notion-graph-root><p class="meta ws-notion-empty">No knowledge or memory nodes to graph yet. Capture a memory or create a Notion page to populate the graph.</p></section>`;
  }
  const zoom = Number(state.graphZoom) || 1;
  const selectedId = state.graphSelectedId;
  const selectedNode = selectedId ? nodes.find((node) => node.id === selectedId) || null : null;
  const query = String(state.graphQuery || "").trim();
  const searching = Boolean(query);
  const matches = searching ? searchGraphNodes(nodes, query) : [];
  const matchIds = new Set(matches.map((node) => node.id));
  const showEntryLabels = nodes.length <= 42 || zoom >= 1.35;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edgeSvg = (graph.edges || [])
    .filter((edge) => layout.positions[edge.source] && layout.positions[edge.target])
    .map((edge) => {
      const a = layout.positions[edge.source];
      const b = layout.positions[edge.target];
      let d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (edge.kind === "corrects" || edge.kind === "tagged") {
        const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.14;
        const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.14;
        d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      }
      const marker = edge.kind === "corrects" ? ' marker-end="url(#ws-notion-graph-arrow)"' : "";
      const source = nodeById.get(edge.source);
      const target = nodeById.get(edge.target);
      const title = `${source?.label || edge.source} → ${target?.label || edge.target}${edge.label ? ` (${edge.label})` : ""}`;
      const edgeMatch = searching && matchIds.has(edge.source) && matchIds.has(edge.target);
      const edgeClass = `ws-notion-graph-edge ws-notion-graph-edge-${escapeHtml(edge.kind)}${
        searching && !edgeMatch ? " is-dimmed" : ""
      }${edgeMatch ? " is-match" : ""}`;
      return `<path class="${edgeClass}" data-ws-notion-edge-source="${escapeHtml(edge.source)}" data-ws-notion-edge-target="${escapeHtml(edge.target)}" d="${d}"${marker}><title>${escapeHtml(title)}</title></path>`;
    })
    .join("");
  const nodeSvg = nodes
    .map((node) => {
      const point = layout.positions[node.id];
      if (!point) return "";
      const radius = graphNodeRadius(node.kind);
      const selected = selectedId === node.id;
      const isMatch = searching && matchIds.has(node.id);
      const classes = [
        "ws-notion-graph-node",
        `ws-notion-graph-kind-${escapeHtml(node.kind)}`,
        selected ? "is-selected" : "",
        isMatch ? "is-match" : "",
        searching && !isMatch ? "is-dimmed" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const showLabel =
        node.kind !== "team_entry" && node.kind !== "member_entry" && node.kind !== "tag"
          ? true
          : showEntryLabels || selected || isMatch;
      const label = clipText(node.label || node.id, 30);
      return `<g class="${classes}" data-ws-notion-graph-node="${escapeHtml(node.id)}" data-ws-notion-label-visible="${showLabel ? "true" : "false"}" transform="translate(${point.x.toFixed(1)} ${point.y.toFixed(1)})" role="button" tabindex="0" aria-label="${escapeHtml(`${node.label} (${graphKindLabel(node.kind)})`)}">
        <title>${escapeHtml(node.label || node.id)}</title>
        <circle r="${radius}"></circle>
        <text class="ws-notion-graph-node-label${showLabel ? "" : " is-hidden"}" y="${radius + 12}" text-anchor="middle">${escapeHtml(label)}</text>
      </g>`;
    })
    .join("");
  const stats = graph.stats || {};
  const legend = GRAPH_KINDS.map(
    ([kind, label]) =>
      `<span class="ws-notion-graph-legend-item"><i class="ws-notion-graph-dot ws-notion-graph-kind-${kind}"></i>${label}</span>`,
  ).join("");
  const focusPoint = state.graphFocusId ? layout.positions[state.graphFocusId] : null;
  const viewCenterX = focusPoint ? focusPoint.x : layout.width / 2;
  const viewCenterY = focusPoint ? focusPoint.y : layout.height / 2;
  const searchCount = `<span class="ws-notion-graph-search-count" data-ws-notion-graph-search-count${searching ? "" : " hidden"}>${matches.length} match${matches.length === 1 ? "" : "es"}</span>`;
  return `<section class="ws-notion-graph-panel panel" data-ws-notion-graph-root>
    <div class="ws-notion-graph-toolbar">
      <div class="ws-notion-graph-legend">${legend}</div>
      <div class="ws-notion-graph-actions">
        <button type="button" class="ghost small" data-ws-notion-graph-refresh>Refresh</button>
        <button type="button" class="ghost small" data-ws-notion-graph-zoom="out" aria-label="Zoom out">−</button>
        <span class="ws-notion-graph-zoom-label">${Math.round(zoom * 100)}%</span>
        <button type="button" class="ghost small" data-ws-notion-graph-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" class="ghost small" data-ws-notion-graph-zoom="reset">Reset</button>
      </div>
    </div>
    <form class="ws-notion-graph-search" data-ws-notion-graph-search-form role="search">
      <input
        id="ws-notion-graph-search-input"
        type="search"
        name="graph_q"
        value="${escapeHtml(state.graphQuery)}"
        placeholder="Search the knowledge graph — labels, memory content, tags, members…"
        aria-label="Search knowledge graph"
        autocomplete="off"
        data-ws-notion-graph-search-input
      />
      ${searchCount}
      <button type="button" class="ghost small" data-ws-notion-graph-clear aria-label="Clear graph search"${state.graphQuery ? "" : " hidden"}>Clear</button>
    </form>
    <div data-ws-notion-graph-search-panel>${renderGraphSearchResults(matches, query, selectedId)}</div>
    <p class="meta ws-notion-graph-stats" data-ws-notion-graph-stats>${Number(stats.nodes || nodes.length)} nodes · ${Number(stats.edges || 0)} links · ${Number(stats.team_entries || 0)} team entries · ${Number(stats.member_entries || 0)} member entries · ${Number(stats.knowledge_pages || 0)} knowledge pages · ${Number(stats.tags || 0)} tags</p>
    <div class="ws-notion-graph-wrap">
      <div class="ws-notion-graph-canvas">
        <svg class="ws-notion-graph-svg" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="Notion knowledge graph">
          <defs>
            <marker id="ws-notion-graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z"></path>
            </marker>
          </defs>
          <g data-ws-notion-graph-view transform="translate(${layout.width / 2} ${layout.height / 2}) scale(${zoom}) translate(${(-viewCenterX).toFixed(1)} ${(-viewCenterY).toFixed(1)})">
            ${edgeSvg}
            ${nodeSvg}
          </g>
        </svg>
      </div>
      ${renderGraphDetails(selectedNode, graph)}
    </div>
  </section>`;
}

/** Update search highlighting/results in place so the search input keeps focus while typing. */
function syncGraphSearchDom() {
  const root = mountEl?.querySelector("[data-ws-notion-graph-root]");
  const graph = state.graph;
  if (!root || !graph) return;
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const query = String(state.graphQuery || "").trim();
  const searching = Boolean(query);
  const matches = searching ? searchGraphNodes(nodes, query) : [];
  const matchIds = new Set(matches.map((node) => node.id));

  root.querySelectorAll("[data-ws-notion-graph-node]").forEach((el) => {
    const nodeId = el.getAttribute("data-ws-notion-graph-node");
    const isMatch = searching && matchIds.has(nodeId);
    el.classList.toggle("is-match", isMatch);
    el.classList.toggle("is-dimmed", searching && !isMatch);
    const labelEl = el.querySelector(".ws-notion-graph-node-label");
    if (labelEl) {
      const baseVisible = el.getAttribute("data-ws-notion-label-visible") === "true";
      labelEl.classList.toggle("is-hidden", !(baseVisible || isMatch));
    }
  });
  root.querySelectorAll("[data-ws-notion-edge-source]").forEach((el) => {
    const source = el.getAttribute("data-ws-notion-edge-source");
    const target = el.getAttribute("data-ws-notion-edge-target");
    const edgeMatch = searching && matchIds.has(source) && matchIds.has(target);
    el.classList.toggle("is-match", edgeMatch);
    el.classList.toggle("is-dimmed", searching && !edgeMatch);
  });

  const input = root.querySelector("[data-ws-notion-graph-search-input]");
  if (input instanceof HTMLInputElement && input.value !== state.graphQuery) {
    input.value = state.graphQuery;
  }
  const countEl = root.querySelector("[data-ws-notion-graph-search-count]");
  if (countEl instanceof HTMLElement) {
    countEl.textContent = `${matches.length} match${matches.length === 1 ? "" : "es"}`;
    countEl.hidden = !searching;
  }
  const clearBtn = root.querySelector("[data-ws-notion-graph-clear]");
  if (clearBtn instanceof HTMLElement) clearBtn.hidden = !state.graphQuery;
  const panel = root.querySelector("[data-ws-notion-graph-search-panel]");
  if (panel) panel.innerHTML = renderGraphSearchResults(matches, query, state.graphSelectedId);

  const layout = state.graphLayout;
  const viewGroup = root.querySelector("[data-ws-notion-graph-view]");
  if (layout && viewGroup && !state.graphFocusId) {
    const zoom = Number(state.graphZoom) || 1;
    viewGroup.setAttribute(
      "transform",
      `translate(${layout.width / 2} ${layout.height / 2}) scale(${zoom}) translate(${(-layout.width / 2).toFixed(1)} ${(-layout.height / 2).toFixed(1)})`,
    );
  }
}

async function runProvision() {
  if (state.provisioning) return;
  state.provisioning = true;
  state.provisionError = "";
  render();
  try {
    const data = await ctx.api("/api/notion/provision", { method: "POST" });
    state.provisioning = false;
    if (data?.ok) {
      state.provisionError = "";
      ctx.toast("Notion workspace ready");
    } else if (data?.error) {
      state.provisionError = String(data.error);
    }
    await Promise.allSettled([loadMemory(), loadDatabase(), loadSearch(state.query)]);
    if (isMounted) render();
  } catch (err) {
    state.provisioning = false;
    state.provisionError = errorText(err);
    render();
    await loadMemory();
  }
}

async function selectPage(pageId) {
  const seq = state.loadSeq;
  state.selectedPageId = pageId;
  state.selectedPage = null;
  state.pageLoading = true;
  state.pageError = "";
  state.appendOpen = false;
  state.appendSaving = false;
  state.appendError = "";
  state.appendNotice = "";
  state.appendDraft = "";
  render();
  try {
    const data = await ctx.api(`/api/notion/pages/${encodeURIComponent(pageId)}`);
    if (seq !== state.loadSeq) return;
    state.selectedPage = data?.page || null;
    state.pageError = state.selectedPage ? "" : "Notion did not return this page.";
  } catch (err) {
    if (seq !== state.loadSeq) return;
    state.pageError = errorText(err);
  } finally {
    if (seq === state.loadSeq) {
      state.pageLoading = false;
      if (isMounted) render();
    }
  }
}

function renderCompose() {
  if (!state.composeOpen) return "";
  return `
    <form class="ws-notion-compose panel" data-ws-notion-compose-form>
      <div class="panel-head">
        <div>
          <h3>New knowledge page</h3>
          <p class="meta">Creates the page in this team's default Notion database, or under its configured parent page.</p>
        </div>
      </div>
      <label>Title
        <input name="title" type="text" placeholder="Runbook: onboarding checklist" value="${escapeHtml(state.composeDraft.title)}" required />
      </label>
      <label>Content
        <textarea name="content" rows="6" placeholder="Markdown supported: # Heading, - bullet, - [ ] task, &gt; quote, \`\`\` code">${escapeHtml(state.composeDraft.content)}</textarea>
      </label>
      ${state.composeError ? `<p class="ws-notion-error">${escapeHtml(state.composeError)}</p>` : ""}
      <div class="form-actions">
        <button type="button" class="ghost" data-ws-notion-toggle-compose>Cancel</button>
        <button type="submit" class="primary" ${state.composeSaving ? "disabled" : ""}>${state.composeSaving ? "Saving…" : "Save page"}</button>
      </div>
    </form>`;
}

function renderResultList() {
  if (state.loading) {
    return `<p class="meta ws-notion-empty">Searching Notion…</p>`;
  }
  if (state.searchError) {
    return `<p class="ws-notion-error">${escapeHtml(state.searchError)}</p>`;
  }
  if (!state.results.length) {
    return `<p class="meta ws-notion-empty">${
      state.query
        ? `No pages or databases matched "${escapeHtml(state.query)}".`
        : "No pages are shared with this team's Notion integration yet."
    }</p>`;
  }
  return `<div class="ws-notion-list">${state.results
    .map((item) => {
      const title = escapeHtml(item.title || "Untitled");
      const edited = item.last_edited_time
        ? ` · edited ${escapeHtml(formatNotionTime(item.last_edited_time))}`
        : "";
      if (item.object === "database") {
        const href = safeHref(item.url);
        return `<div class="ws-notion-result ws-notion-result-db">
          <span class="ws-notion-result-title">${title}</span>
          <span class="ws-notion-result-meta">Database${edited}</span>
          ${href ? `<a class="ws-notion-inline-link" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">Open in Notion</a>` : ""}
        </div>`;
      }
      const active = state.selectedPageId === item.id ? " is-active" : "";
      return `<button type="button" class="ws-notion-result${active}" data-ws-notion-open-page="${escapeHtml(item.id)}">
        <span class="ws-notion-result-title">${title}</span>
        <span class="ws-notion-result-meta">Page${edited}</span>
      </button>`;
    })
    .join("")}</div>`;
}

function renderDatabasePane() {
  if (state.databaseLoading) {
    return `<p class="meta ws-notion-empty">Loading the team's knowledge database…</p>`;
  }
  if (state.databaseError) {
    return `<p class="ws-notion-error">${escapeHtml(state.databaseError)}</p>`;
  }
  if (!state.databaseConfigured) {
    return `<p class="meta ws-notion-empty">No default database configured. Add <span class="mono">NOTION_DATABASE_ID</span> in Notion settings, or use All pages to search the workspace.</p>`;
  }
  const dbTitle = escapeHtml(state.database?.title || "Knowledge database");
  const propNames = Object.keys(state.database?.properties || {});
  const list = state.databasePages.length
    ? `<div class="ws-notion-list">${state.databasePages
        .map((page) => {
          const active = state.selectedPageId === page.id ? " is-active" : "";
          const edited = page.last_edited_time
            ? ` · edited ${escapeHtml(formatNotionTime(page.last_edited_time))}`
            : "";
          const summaryProps = Object.entries(page.properties || {})
            .filter(([key, value]) => {
              if (!value || key.toLowerCase() === "name" || key.toLowerCase() === "title") return false;
              if (Array.isArray(value)) return value.length > 0;
              return typeof value === "string" ? Boolean(value.trim()) : typeof value === "number" || typeof value === "boolean";
            })
            .slice(0, 2)
            .map(([key, value]) => `${escapeHtml(key)}: ${escapeHtml(Array.isArray(value) ? value.join(", ") : String(value))}`)
            .join(" · ");
          return `<button type="button" class="ws-notion-result${active}" data-ws-notion-open-page="${escapeHtml(page.id)}">
            <span class="ws-notion-result-title">${escapeHtml(page.title || "Untitled")}</span>
            <span class="ws-notion-result-meta">${summaryProps ? `${summaryProps}${edited}` : `Page${edited}`}</span>
          </button>`;
        })
        .join("")}</div>`
    : `<p class="meta ws-notion-empty">No pages in this database yet. Use New page to add the first one.</p>`;
  return `
    <div class="ws-notion-db-head">
      <strong>${dbTitle}</strong>
      ${propNames.length ? `<span class="meta">${escapeHtml(propNames.slice(0, 4).join(" · "))}${propNames.length > 4 ? " · …" : ""}</span>` : ""}
    </div>
    ${list}`;
}

function renderSidebar() {
  const allTab = state.leftTab !== "database";
  return `
    <aside class="ws-notion-sidebar panel">
      <div class="ws-notion-tabs" role="tablist" aria-label="Notion knowledge sources">
        <button type="button" class="ws-notion-tab${allTab ? " is-active" : ""}" role="tab" aria-selected="${allTab ? "true" : "false"}" data-ws-notion-tab="all">All pages</button>
        <button type="button" class="ws-notion-tab${!allTab ? " is-active" : ""}" role="tab" aria-selected="${!allTab ? "true" : "false"}" data-ws-notion-tab="database">Database</button>
      </div>
      ${
        allTab
          ? `<form class="ws-notion-search" data-ws-notion-search-form>
              <input type="search" name="q" value="${escapeHtml(state.query)}" placeholder="Search Notion…" aria-label="Search Notion" />
              <button type="submit" class="primary small">Search</button>
            </form>`
          : ""
      }
      <div class="ws-notion-pane-body">
        ${allTab ? renderResultList() : renderDatabasePane()}
      </div>
    </aside>`;
}

function renderViewer() {
  if (state.pageLoading) {
    return `<div class="ws-notion-viewer panel"><p class="meta ws-notion-empty">Loading page…</p></div>`;
  }
  if (state.pageError) {
    return `<div class="ws-notion-viewer panel"><p class="ws-notion-error">${escapeHtml(state.pageError)}</p></div>`;
  }
  const page = state.selectedPage;
  if (!page) {
    return `<div class="ws-notion-viewer panel">
      <div class="ws-notion-empty-view">
        <h3>Explore the team's Notion knowledge</h3>
        <p class="meta">Select a page from the list to read it, browse the knowledge database, or create a new page. Pages and databases must be shared with the team's Notion integration.</p>
      </div>
    </div>`;
  }
  const href = safeHref(page.url);
  const metaParts = [
    `id ${page.id}`,
    page.last_edited_time ? `edited ${formatNotionTime(page.last_edited_time)}` : "",
  ].filter(Boolean);
  return `<div class="ws-notion-viewer panel">
    <div class="ws-notion-page-head">
      <div>
        <h3>${escapeHtml(page.title || "Untitled")}</h3>
        <p class="meta">${escapeHtml(metaParts.join(" · "))}</p>
      </div>
      <div class="ws-notion-page-actions">
        ${href ? `<a class="ghost small" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">Open in Notion</a>` : ""}
        <button type="button" class="ghost small" data-ws-notion-toggle-append>${state.appendOpen ? "Close note" : "Add note"}</button>
      </div>
    </div>
    <pre class="ws-notion-page-content">${escapeHtml(page.content || "(This page has no readable content yet.)")}</pre>
    ${
      state.appendOpen
        ? `<form class="ws-notion-append" data-ws-notion-append-form>
            <label>Append a note (Markdown)
              <textarea name="content" rows="4" placeholder="- Follow-up: verified with support">${escapeHtml(state.appendDraft)}</textarea>
            </label>
            ${state.appendError ? `<p class="ws-notion-error">${escapeHtml(state.appendError)}</p>` : ""}
            ${state.appendNotice ? `<p class="ws-notion-notice">${escapeHtml(state.appendNotice)}</p>` : ""}
            <div class="form-actions">
              <button type="button" class="ghost" data-ws-notion-toggle-append>Cancel</button>
              <button type="submit" class="primary" ${state.appendSaving ? "disabled" : ""}>${state.appendSaving ? "Appending…" : "Append note"}</button>
            </div>
          </form>`
        : state.appendNotice
          ? `<p class="ws-notion-notice">${escapeHtml(state.appendNotice)}</p>`
          : ""
    }
  </div>`;
}

function renderMemorySummary() {
  const memory = state.memory;
  if (!memory) return "";
  if (!memory.ready) {
    return `<p class="meta ws-notion-memory" data-ws-notion-memory-summary>Two-level memory: ${escapeHtml(memory.reason || "not available yet.")}</p>`;
  }
  const teamHref = safeHref(memory.team?.url);
  const teamCount = Number(memory.team?.count || 0);
  const teamLink = teamHref
    ? ` · <a class="ws-notion-inline-link" href="${escapeHtml(teamHref)}" target="_blank" rel="noreferrer">Open team memory</a>`
    : "";
  const memberLinks = (memory.members || [])
    .map((member) => {
      const href = safeHref(member.url);
      const label = `${member.name} (${Number(member.count || 0)})`;
      return href
        ? `<a class="ws-notion-inline-link" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`
        : `<span>${escapeHtml(label)}</span>`;
    })
    .join(" · ");
  const workspace = memory.workspace || null;
  const workspaceBits = [];
  const hub = workspace?.hub_page || null;
  const hubHref = safeHref(hub?.url);
  if (hub?.id) {
    const label = hub.title || "Team workspace";
    workspaceBits.push(
      hubHref
        ? `<a class="ws-notion-inline-link" href="${escapeHtml(hubHref)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`
        : escapeHtml(label),
    );
  }
  const db = workspace?.database || null;
  const dbHref = safeHref(db?.url);
  if (db?.id) {
    const label = db.title || "Knowledge database";
    workspaceBits.push(
      dbHref
        ? `Knowledge database: <a class="ws-notion-inline-link" href="${escapeHtml(dbHref)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`
        : `Knowledge database: ${escapeHtml(label)}`,
    );
  }
  const wsStatus = workspace?.status || "pending";
  let setupLine = "";
  if (wsStatus === "needs_access" || wsStatus === "error") {
    setupLine = `<p class="ws-notion-error" data-ws-notion-provision-status>${escapeHtml(
      workspace?.error || "Notion auto-setup needs attention.",
    )}</p>`;
  } else if (wsStatus === "pending") {
    setupLine =
      '<p class="meta" data-ws-notion-provision-status>Auto-provisioning the team workspace, knowledge database, and memory pages…</p>';
  } else if (workspaceBits.length) {
    setupLine = `<p class="meta" data-ws-notion-provision-status>Notion workspace: ${workspaceBits.join(" · ")}</p>`;
  }
  if (state.provisionError) {
    setupLine += `<p class="ws-notion-error" data-ws-notion-provision-error>${escapeHtml(state.provisionError)}</p>`;
  }
  return `<div class="ws-notion-memory" data-ws-notion-memory-summary>
    <p class="meta"><strong>Two-level memory</strong> · Team memory: ${teamCount} active${teamLink}</p>
    ${memberLinks ? `<p class="meta">Member memory (private per member): ${memberLinks}</p>` : ""}
    ${setupLine}
  </div>`;
}

function render() {
  if (!mountEl) return;
  mountEl.innerHTML = `
    <div class="ws-notion" data-ws-notion-root>
      <section class="ws-notion-hero">
        <div>
          <h2>Notion knowledge</h2>
          <p class="meta">Search and read pages shared with this team's Notion integration, browse the team's knowledge database, and capture new pages.</p>
          ${renderMemorySummary()}
        </div>
        <div class="ws-notion-hero-actions">
          <button type="button" class="ghost" data-ws-notion-toggle-graph aria-pressed="${state.graphOpen ? "true" : "false"}">${state.graphOpen ? "Close graph" : "Knowledge graph"}</button>
          ${
            state.memory?.ready
              ? `<button type="button" class="ghost" data-ws-notion-provision ${state.provisioning ? "disabled" : ""}>${
                  state.provisioning ? "Setting up…" : "Re-run setup"
                }</button>`
              : ""
          }
          <button type="button" class="ghost" data-ws-notion-configure>Notion settings</button>
          <button type="button" class="primary" data-ws-notion-toggle-compose>${state.composeOpen ? "Close" : "New page"}</button>
        </div>
      </section>
      ${renderCompose()}
      ${
        state.graphOpen
          ? renderGraphView()
          : `<div class="ws-notion-layout">
        ${renderSidebar()}
        ${renderViewer()}
      </div>`
      }
    </div>`;
}

async function handleComposeSubmit(form) {
  const title = String(form.querySelector('input[name="title"]')?.value ?? "").trim();
  const content = String(form.querySelector('textarea[name="content"]')?.value ?? "");
  state.composeDraft = { title, content };
  if (!title) {
    state.composeError = "Add a page title before saving.";
    render();
    return;
  }
  state.composeSaving = true;
  state.composeError = "";
  render();
  try {
    const data = await ctx.api("/api/notion/pages", {
      method: "POST",
      body: JSON.stringify({ title, content }),
    });
    state.composeSaving = false;
    state.composeOpen = false;
    state.composeDraft = { title: "", content: "" };
    ctx.toast("Notion page created");
    await Promise.allSettled([loadSearch(state.query), loadDatabase()]);
    if (data?.page?.id) await selectPage(data.page.id);
  } catch (err) {
    state.composeSaving = false;
    state.composeError = errorText(err);
    render();
  }
}

async function handleAppendSubmit(form) {
  const pageId = state.selectedPageId;
  if (!pageId) return;
  const content = String(form.querySelector('textarea[name="content"]')?.value ?? "");
  state.appendDraft = content;
  if (!content.trim()) {
    state.appendError = "Add a note before appending.";
    render();
    return;
  }
  const seq = state.loadSeq;
  state.appendSaving = true;
  state.appendError = "";
  state.appendNotice = "";
  render();
  try {
    const result = await ctx.api(`/api/notion/pages/${encodeURIComponent(pageId)}/append`, {
      method: "POST",
      body: JSON.stringify({ content }),
    });
    const pageData = await ctx.api(`/api/notion/pages/${encodeURIComponent(pageId)}`);
    if (seq !== state.loadSeq) return;
    state.appendSaving = false;
    state.appendOpen = false;
    state.appendDraft = "";
    state.appendError = "";
    state.appendNotice = `Appended ${result.blocks_added} block${result.blocks_added === 1 ? "" : "s"} to this page.`;
    state.selectedPage = pageData?.page || state.selectedPage;
    ctx.toast("Notion page updated");
    render();
  } catch (err) {
    if (seq !== state.loadSeq) return;
    state.appendSaving = false;
    state.appendError = errorText(err);
    render();
  }
}

function onClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;

  if (target.closest("[data-ws-notion-toggle-graph]")) {
    state.graphOpen = !state.graphOpen;
    if (state.graphOpen) {
      void loadGraph();
    } else {
      render();
    }
    return;
  }

  if (target.closest("[data-ws-notion-graph-refresh]")) {
    void loadGraph();
    return;
  }

  if (target.closest("[data-ws-notion-graph-clear]")) {
    state.graphQuery = "";
    state.graphFocusId = null;
    syncGraphSearchDom();
    mountEl?.querySelector("[data-ws-notion-graph-search-input]")?.focus();
    return;
  }

  const graphResultBtn = target.closest("[data-ws-notion-graph-result]");
  if (graphResultBtn) {
    const nodeId = graphResultBtn.getAttribute("data-ws-notion-graph-result");
    if (nodeId) {
      state.graphSelectedId = nodeId;
      state.graphFocusId = nodeId;
      render();
    }
    return;
  }

  const graphZoomBtn = target.closest("[data-ws-notion-graph-zoom]");
  if (graphZoomBtn) {
    const action = graphZoomBtn.getAttribute("data-ws-notion-graph-zoom");
    if (action === "in") state.graphZoom = Math.min(2.4, (Number(state.graphZoom) || 1) * 1.2);
    else if (action === "out") state.graphZoom = Math.max(0.5, (Number(state.graphZoom) || 1) / 1.2);
    else {
      state.graphZoom = 1;
      state.graphFocusId = null;
    }
    render();
    return;
  }

  const graphNodeBtn = target.closest("[data-ws-notion-graph-node]");
  if (graphNodeBtn) {
    const nodeId = graphNodeBtn.getAttribute("data-ws-notion-graph-node");
    if (nodeId) {
      state.graphSelectedId = state.graphSelectedId === nodeId ? null : nodeId;
      state.graphFocusId = null;
      render();
    }
    return;
  }

  if (target.closest("[data-ws-notion-provision]")) {
    void runProvision();
    return;
  }

  if (target.closest("[data-ws-notion-configure]")) {
    if (typeof ctx?.focusTeamAppSettings === "function") {
      void ctx.focusTeamAppSettings("notion");
    }
    return;
  }

  if (target.closest("[data-ws-notion-toggle-compose]")) {
    state.composeOpen = !state.composeOpen;
    state.composeError = "";
    render();
    if (state.composeOpen) mountEl?.querySelector('input[name="title"]')?.focus();
    return;
  }

  const tabBtn = target.closest("[data-ws-notion-tab]");
  if (tabBtn) {
    const nextTab = tabBtn.getAttribute("data-ws-notion-tab");
    if (nextTab && state.leftTab !== nextTab) {
      state.leftTab = nextTab;
      render();
    }
    return;
  }

  const openPageBtn = target.closest("[data-ws-notion-open-page]");
  if (openPageBtn) {
    const pageId = openPageBtn.getAttribute("data-ws-notion-open-page");
    if (pageId) {
      state.graphOpen = false;
      void selectPage(pageId);
    }
    return;
  }

  if (target.closest("[data-ws-notion-toggle-append]")) {
    state.appendOpen = !state.appendOpen;
    state.appendError = "";
    if (!state.appendOpen) state.appendNotice = "";
    // Keep notice visible only after a successful append.
    if (state.appendOpen && state.appendNotice) state.appendNotice = "";
    render();
    if (state.appendOpen) mountEl?.querySelector(".ws-notion-append textarea")?.focus();
  }
}

function onInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (
    target instanceof HTMLInputElement &&
    target.matches("[data-ws-notion-graph-search-input]")
  ) {
    state.graphQuery = target.value;
    state.graphFocusId = null;
    syncGraphSearchDom();
    return;
  }
  const composeForm = target.closest("[data-ws-notion-compose-form]");
  if (composeForm) {
    const title = composeForm.querySelector('input[name="title"]');
    const content = composeForm.querySelector('textarea[name="content"]');
    state.composeDraft = {
      title: title instanceof HTMLInputElement ? title.value : state.composeDraft.title,
      content: content instanceof HTMLTextAreaElement ? content.value : state.composeDraft.content,
    };
    return;
  }
  const appendForm = target.closest("[data-ws-notion-append-form]");
  if (appendForm && target instanceof HTMLTextAreaElement) {
    state.appendDraft = target.value;
  }
}

function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;

  if (form.matches("[data-ws-notion-search-form]")) {
    event.preventDefault();
    const input = form.querySelector('input[name="q"]');
    state.query = input instanceof HTMLInputElement ? input.value.trim() : "";
    state.leftTab = "all";
    void loadSearch(state.query);
    return;
  }

  if (form.matches("[data-ws-notion-graph-search-form]")) {
    event.preventDefault();
    const input = form.querySelector("[data-ws-notion-graph-search-input]");
    state.graphQuery = input instanceof HTMLInputElement ? input.value : state.graphQuery;
    const first = searchGraphNodes(state.graph?.nodes || [], state.graphQuery)[0];
    if (first) {
      state.graphSelectedId = first.id;
      state.graphFocusId = first.id;
    }
    render();
    return;
  }

  if (form.matches("[data-ws-notion-compose-form]")) {
    event.preventDefault();
    if (!state.composeSaving) void handleComposeSubmit(form);
    return;
  }

  if (form.matches("[data-ws-notion-append-form]")) {
    event.preventDefault();
    if (!state.appendSaving) void handleAppendSubmit(form);
  }
}

function onKeydown(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (
    event.key === "Escape" &&
    target.matches("[data-ws-notion-graph-search-input]")
  ) {
    if (state.graphQuery) {
      event.preventDefault();
      state.graphQuery = "";
      state.graphFocusId = null;
      syncGraphSearchDom();
      mountEl?.querySelector("[data-ws-notion-graph-search-input]")?.focus();
    }
    return;
  }
  if (
    event.key === "Enter" &&
    target instanceof HTMLInputElement &&
    target.matches("[data-ws-notion-graph-search-input]")
  ) {
    event.preventDefault();
    state.graphQuery = target.value;
    const first = searchGraphNodes(state.graph?.nodes || [], state.graphQuery)[0];
    if (first) {
      state.graphSelectedId = first.id;
      state.graphFocusId = first.id;
    }
    render();
    return;
  }
  if (event.key !== "Enter" && event.key !== " ") return;
  const nodeEl = target.closest("[data-ws-notion-graph-node]");
  if (!nodeEl) return;
  event.preventDefault();
  const nodeId = nodeEl.getAttribute("data-ws-notion-graph-node");
  if (nodeId) {
    state.graphSelectedId = state.graphSelectedId === nodeId ? null : nodeId;
    state.graphFocusId = null;
    render();
  }
}

function mountNotionWorkspace(container, hostCtx) {
  ctx = hostCtx;
  mountEl = container;
  isMounted = true;
  mountAbort?.abort();
  mountAbort = new AbortController();
  const { signal } = mountAbort;

  container.addEventListener("click", onClick, { signal });
  container.addEventListener("keydown", onKeydown, { signal });
  container.addEventListener("input", onInput, { signal });
  container.addEventListener("submit", onSubmit, { signal });

  resetState(typeof hostCtx?.getTeamId === "function" ? hostCtx.getTeamId() : null);
  void loadInitial();

  return {
    unmount() {
      isMounted = false;
      mountAbort?.abort();
      mountAbort = null;
      mountEl = null;
    },
  };
}

function onTeamChange(teamId) {
  resetState(teamId);
  if (!isMounted) return;
  void loadInitial();
}

export default {
  id: "notion",

  teamSettings: {
    title: "Notion integration",
    introHtml: `
      <p class="meta">Create a Notion <strong>internal integration</strong> at <span class="mono">notion.so/my-integrations</span> and paste its integration secret. That's all you need: the team workspace page, knowledge database, shared Team Memory page, and private member memory pages are provisioned automatically when you save.</p>
      <p class="meta">If the integration cannot create pages on its own, share any page with it in Notion (page ••• → Connections) and save again. The fields below are optional overrides. Each team stores its own Notion token.</p>
    `,
    isConfigured: (secrets) => Boolean(secrets.NOTION_API_TOKEN),
    statusText: (secrets) =>
      secrets.NOTION_API_TOKEN
        ? seedsText(secrets)
        : "Add a Notion integration token to connect this team's workspace.",
    fields: [
      {
        key: "NOTION_API_TOKEN",
        label: "Notion integration secret (NOTION_API_TOKEN)",
        type: "password",
        placeholder: "ntn_… or secret_…",
        configuredKey: "NOTION_API_TOKEN",
        trim: false,
      },
      {
        key: "NOTION_PARENT_PAGE_ID",
        label: "Default parent page URL or ID (NOTION_PARENT_PAGE_ID, optional)",
        type: "text",
        placeholder: "Leave blank to auto-provision the team workspace page",
        valueKey: "NOTION_PARENT_PAGE_ID_VALUE",
      },
      {
        key: "NOTION_DATABASE_ID",
        label: "Knowledge database URL or ID (NOTION_DATABASE_ID, optional)",
        type: "text",
        placeholder: "Leave blank to auto-provision the knowledge database",
        valueKey: "NOTION_DATABASE_ID_VALUE",
      },
      {
        key: "NOTION_TEAM_MEMORY_PAGE_ID",
        label: "Team memory page URL or ID (NOTION_TEAM_MEMORY_PAGE_ID, optional)",
        type: "text",
        placeholder: "Leave blank to auto-create the shared Team Memory page",
        valueKey: "NOTION_TEAM_MEMORY_PAGE_ID_VALUE",
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/notion/validate",
    validateLabel: "Validate token",
    validatingMessage: "Checking with Notion…",
    formatValidation: (result) => {
      const who = [result.bot_name, result.workspace_name].filter(Boolean).join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    formatValidationToast: (result) => {
      const who = [result.bot_name, result.workspace_name].filter(Boolean).join(" · ");
      return who ? `Notion token ok — ${who}` : "Notion token ok";
    },
    docsLink: { label: "Create a Notion integration", href: "https://www.notion.so/my-integrations" },
    saveLabel: "Save Notion",
    toastSaved: "Notion settings saved for this team",
  },

  memberSettings: {
    title: "Notion team connection",
    async load(_memberId, hostCtx) {
      try {
        const [payload, memory] = await Promise.all([
          hostCtx.api("/api/team-settings"),
          hostCtx.api("/api/notion/memory").catch(() => null),
        ]);
        const secrets = payload?.secrets || {};
        return {
          configured: Boolean(secrets.NOTION_API_TOKEN),
          hasDatabase: Boolean(secrets.NOTION_DATABASE_ID_VALUE),
          hasParentPage: Boolean(secrets.NOTION_PARENT_PAGE_ID_VALUE),
          workspace: memory?.workspace || null,
        };
      } catch {
        return { configured: false, hasDatabase: false, hasParentPage: false, workspace: null };
      }
    },
    render(data) {
      const configured = Boolean(data?.configured);
      const workspace = data?.workspace || null;
      let status =
        "Notion is not connected for this team yet. Open Team Notion settings to paste the integration token — the workspace page, knowledge database, and memory pages are provisioned automatically.";
      if (configured) {
        if (workspace && (workspace.status === "needs_access" || workspace.status === "error")) {
          status = `Notion is connected, but auto-setup needs attention: ${
            workspace.error || "open Team Notion settings and re-run setup."
          }`;
        } else if (workspace && workspace.status === "pending") {
          status =
            "Notion is connected. Auto-provisioning the team workspace, knowledge database, and memory pages…";
        } else if (!workspace && !data?.hasDatabase && !data?.hasParentPage) {
          status =
            "Notion token saved. Auto-provisioning the team workspace, knowledge database, and memory pages…";
        } else {
          status =
            "Notion is connected for this team. Every member reviews shared team memory and their own private member memory on each run; new pages and memories save to the team's auto-provisioned Notion workspace.";
        }
      }
      return `
        <div class="skill-perm-block" data-member-notion-team-settings>
          <div class="skill-perm-title">Team Notion credentials</div>
          <p class="meta">Notion connects once per team, not per member. Create an internal integration at <span class="mono">notion.so/my-integrations</span>, then paste its integration token in Team Settings → Apps → Notion. The team workspace, knowledge database, and memory pages are provisioned automatically.</p>
          <p class="meta" data-member-notion-status>${escapeHtml(status)}</p>
          <div class="form-actions">
            <button type="button" class="ghost small" data-notion-open-team-settings>Open Team Notion settings</button>
          </div>
        </div>`;
    },
    bind(panelEl, { ctx: hostCtx, signal }) {
      panelEl.addEventListener(
        "click",
        (event) => {
          const btn = event.target.closest?.("[data-notion-open-team-settings]");
          if (!btn) return;
          event.preventDefault();
          void hostCtx.focusTeamAppSettings("notion");
        },
        { signal },
      );
    },
  },

  workspaceApp: {
    name: "Notion",
    badge: "Knowledge",
    tagline:
      "Search and read team knowledge, browse the connected database, and capture new pages.",
    iconSvg: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 3.5h8.5L16 7v9.5H4z"/><path d="M7 13V8l5 5V8"/></svg>`,
    mount: mountNotionWorkspace,
    onTeamChange,
  },
};

function seedsText(secrets) {
  const parent = String(secrets.NOTION_PARENT_PAGE_ID_VALUE || "").trim();
  const database = String(secrets.NOTION_DATABASE_ID_VALUE || "").trim();
  if (database && parent) {
    return "Notion connected. Auto-setup keeps the workspace, knowledge database, and memory pages ready.";
  }
  if (database) {
    return "Notion connected with a knowledge database. Auto-setup provisions the workspace and memory pages on demand.";
  }
  if (parent) {
    return "Notion connected with a parent page. Auto-setup provisions the knowledge database and memory pages on demand.";
  }
  return "Notion token saved. Auto-setup creates the team workspace, knowledge database, Team Memory page, and member memory pages automatically.";
}
