// 00-member-apps-tools-catalog.js — Member → Apps & Tools tool catalog, labels, and call-mapping helpers.
// Loaded before the route boot (20-filters-and-misc-bindings.js) so early renders can resolve labels.
const MEMBER_WORKSPACE_TOOL_DEFS = [
  {
    id: "workspace.read",
    label: "Read file",
    description: "Read file contents from this member's workspace.",
    match: /^read$/,
  },
  {
    id: "workspace.write",
    label: "Write file",
    description: "Create or overwrite files inside the member workspace.",
    match: /^write$/,
  },
  {
    id: "workspace.edit",
    label: "Edit file",
    description: "Apply targeted edits to workspace files.",
    match: /^edit$/,
  },
  {
    id: "workspace.ls",
    label: "List directory",
    description: "List files and folders in the member workspace.",
    match: /^ls$/,
  },
  {
    id: "workspace.find",
    label: "Find files",
    description: "Find files by name or glob pattern in the workspace.",
    match: /^find$/,
  },
  {
    id: "workspace.grep",
    label: "Search files",
    description: "Search workspace file contents with regex patterns.",
    match: /^grep$/,
  },
  {
    id: "workspace.bash",
    label: "Shell command",
    description: "Run a confined shell command inside the member workspace.",
    match: /^bash$/,
  },
];

const MEMBER_TOOL_LABELS_BY_ID = {
  "browser.page": "Pages",
  "browser.web": "Web search",
  "elevenlabs.agent": "Voice agents",
  "elevenlabs.voice": "Voices",
  "elevenlabs.call": "Calls",
  "elevenlabs.speech": "Text to speech",
  "ftp.file": "Files",
  "github.repo": "Repositories",
  "github.file": "Repository files",
  "github.pull-request": "Pull requests",
  "github.issue": "Issues",
  "hubspot.contact": "Contacts",
  "hubspot.deal": "Deals",
  "hubspot.ticket": "Tickets",
  "hubspot.note": "Notes",
  "notion.search": "Search",
  "notion.page": "Pages",
  "notion.database": "Databases",
  "openai.image": "Images",
  "runway.video": "Video generation",
  "slack.message": "Messages",
  "slack.user": "Users",
  "slack.channel": "Channels",
  "slack.reaction": "Reactions",
  "slack.canvas": "Canvas",
  "slack.workflow": "Workflows",
  "twilio.number": "Phone numbers",
  "twilio.sms": "SMS",
  "twilio.call": "Voice calls",
};

const MEMBER_TOOL_CALL_RULES = {
  openai: [
    [/image/, "openai.image"],
  ],
  runway: [
    [/video|animate|generate/, "runway.video"],
  ],
  elevenlabs: [
    [/agent/, "elevenlabs.agent"],
    [/voice/, "elevenlabs.voice"],
    [/call|transcript/, "elevenlabs.call"],
    [/speech|tts|synthes/, "elevenlabs.speech"],
  ],
  browser: [
    [/screenshot/, "browser.page"],
    [/web_search|search/, "browser.web"],
    [/navigate|open_url/, "browser.page"],
    [/click|type|press|scroll|wait|close|interact/, "browser.page"],
    [/read|snapshot|text/, "browser.page"],
  ],
  ftp: [
    [/list/, "ftp.file"],
    [/download/, "ftp.file"],
    [/upload/, "ftp.file"],
    [/delete|remove/, "ftp.file"],
  ],
  github: [
    [/list_issues|create_issue|issue/, "github.issue"],
    [/list_prs|pull_request|pull/, "github.pull-request"],
    [/comment/, "github.issue"],
    [/commit|branch|repo/, "github.repo"],
    [/file|code|search/, "github.file"],
  ],
  hubspot: [
    [/ticket/, "hubspot.ticket"],
    [/contact/, "hubspot.contact"],
    [/note/, "hubspot.note"],
    [/deal|pipeline/, "hubspot.deal"],
  ],
  notion: [
    [/memory_recall/, "notion.page"],
    [/memory_/, "notion.page"],
    [/database/, "notion.database"],
    [/get_page/, "notion.page"],
    [/create_page|append|update_page/, "notion.page"],
    [/search/, "notion.search"],
  ],
  slack: [
    [/post_message/, "slack.message"],
    [/read_messages/, "slack.channel"],
    [/list_users/, "slack.user"],
    [/list_channels/, "slack.channel"],
  ],
  twilio: [
    [/phone_number|numbers/, "twilio.number"],
    [/place_call|list_calls|call/, "twilio.call"],
    [/send_sms|list_messages|sms|message/, "twilio.sms"],
  ],
};

const MEMBER_APP_SPOTLIGHTS = {
  openai: [
    { label: "Images generated", match: /image/ },
  ],
  runway: [
    { label: "Videos generated", match: /video/ },
  ],
  elevenlabs: [
    { label: "Outbound calls", match: /outbound_call|place_call/ },
    { label: "Agent lookups", match: /agent/ },
    { label: "Transcript lookups", match: /transcript/ },
  ],
  github: [
    { label: "Issue actions", match: /issue/ },
    { label: "Pull request actions", match: /pr|pull/ },
    { label: "Code & repo actions", match: /search_code|get_file|commit|branch/ },
  ],
  hubspot: [
    { label: "Ticket actions", match: /ticket/ },
    { label: "Contact actions", match: /contact/ },
    { label: "Deal actions", match: /deal|pipeline/ },
  ],
  notion: [
    { label: "Pages read", match: /get_page|memory_recall/ },
    { label: "Pages written", match: /create_page|append|update_page|memory_save|memory_correct|memory_forget/ },
    { label: "Searches", match: /search/ },
  ],
  slack: [
    { label: "Messages posted", match: /post_message/ },
    { label: "History reads", match: /read_messages/ },
    { label: "Channel & user lookups", match: /list_channels|list_users/ },
  ],
  twilio: [
    { label: "SMS sent", match: /send_sms/ },
    { label: "Calls placed", match: /place_call/ },
    { label: "Phone numbers listed", match: /phone_number/ },
  ],
  browser: [
    { label: "Pages navigated", match: /navigate/ },
    { label: "Screenshots", match: /screenshot/ },
    { label: "Web searches", match: /web_search|search/ },
  ],
  ftp: [
    { label: "Uploads", match: /upload/ },
    { label: "Downloads", match: /download/ },
    { label: "Deletes", match: /delete/ },
  ],
};

function memberAppsToolsNormalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function memberAppsToolsTitleCase(value) {
  return String(value || "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function memberAppsToolsInitials(name) {
  const initials = String(name || "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
  return initials || "A";
}

function memberAppsToolsSafeColor(value) {
  const raw = String(value || "").trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return raw;
  if (/^(rgb|hsl)a?\([0-9.,%\s/]+\)$/i.test(raw)) return raw;
  return "";
}

function memberAppsToolsLabelForTool(toolId) {
  const id = String(toolId || "");
  if (MEMBER_TOOL_LABELS_BY_ID[id]) return MEMBER_TOOL_LABELS_BY_ID[id];
  const workspace = MEMBER_WORKSPACE_TOOL_DEFS.find((def) => def.id === id);
  if (workspace) return workspace.label;
  const suffix = id.includes(".") ? id.slice(id.indexOf(".") + 1) : id;
  return memberAppsToolsTitleCase(suffix) || id || "Tool";
}

function memberAppsToolsLabelForProcedure(procedureId) {
  const id = String(procedureId || "");
  const suffix = id.includes(".") ? id.slice(id.indexOf(".") + 1) : id;
  return memberAppsToolsTitleCase(suffix) || id || "Procedure";
}

function memberAppsToolsToolDescription(app, toolId, label) {
  const appName = skillDisplayName(app);
  return `${appName} capability for ${String(label || "this action").toLowerCase()} on behalf of this member. Calls are permission-gated and recorded below.`;
}

// Action (procedure) → tool overrides for exceptions only. Standard actions
// already encode their parent tool in the two-segment ID prefix
// (`hubspot.ticket.open` → `hubspot.ticket`), so only add entries here when an
// action does not sit directly under its tool id.
const MEMBER_PROCEDURE_TOOL_MAP = {};

const MEMBER_PROCEDURE_STOP_WORDS = new Set([
  "openai",
  "elevenlabs",
  "runway",
  "github",
  "hubspot",
  "notion",
  "slack",
  "twilio",
  "browser",
  "ftp",
  "workspace",
  "generate",
  "start",
  "list",
  "get",
  "create",
  "read",
  "write",
  "update",
  "post",
  "send",
  "add",
  "open",
  "inspect",
  "check",
  "fetch",
  "search",
  "find",
  "make",
  "run",
  "capture",
  "log",
]);

function memberAppsToolsProcedureTokens(value) {
  const stem = (token) => token.replace(/ies$/, "y").replace(/s$/, "");
  return String(value || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !MEMBER_PROCEDURE_STOP_WORDS.has(token))
    .map(stem);
}

/** Parent tool id encoded by an `<app>.<resource>.<verb>` capability id. */
function memberAppsToolsProcedureParent(procedureId) {
  const parts = String(procedureId || "").trim().split(".");
  return parts.length >= 3 && parts[0] && parts[1] ? `${parts[0]}.${parts[1]}` : "";
}

/** Tool id an action (procedure) belongs to: override first, then ID prefix. */
function memberAppsToolsToolIdForProcedure(procedureId) {
  const id = String(procedureId || "").trim();
  if (!id) return "";
  if (Object.prototype.hasOwnProperty.call(MEMBER_PROCEDURE_TOOL_MAP, id)) {
    return String(MEMBER_PROCEDURE_TOOL_MAP[id] || "");
  }
  return memberAppsToolsProcedureParent(id);
}

/** Best matching tool id for an action among `toolIds` (derived/map first, then token overlap). */
function memberAppsToolsToolForProcedure(procedureId, toolIds = []) {
  const explicit = memberAppsToolsToolIdForProcedure(procedureId);
  if (explicit) return explicit;
  const candidates = Array.isArray(toolIds) ? toolIds.map(String) : [];
  if (!candidates.length) return "";
  const procedureTokens = memberAppsToolsProcedureTokens(procedureId);
  if (!procedureTokens.length) return "";
  let best = "";
  let bestScore = 0;
  for (const toolId of candidates) {
    const toolTokens = memberAppsToolsProcedureTokens(toolId);
    const score = toolTokens.filter((token) => procedureTokens.includes(token)).length;
    if (score > bestScore) {
      best = toolId;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Capability ids are `<app>.<resource>` (tool) and `<app>.<resource>.<verb>`
 * (procedure). A granted resource scope like `hubspot.deal` covers every
 * capability beneath it; a concrete id only covers itself.
 */
function memberCapabilityAllowed(permissions, id) {
  const target = String(id || "");
  if (!target) return false;
  const granted = new Set([
    ...((permissions && Array.isArray(permissions.tools) && permissions.tools) || []),
    ...((permissions && Array.isArray(permissions.procedures) && permissions.procedures) || []),
  ]);
  if (granted.has(target)) return true;
  const parts = target.split(".");
  return parts.length >= 3 && granted.has(`${parts[0]}.${parts[1]}`);
}
