// 26c-governance.js — Team governance panel: policy-as-code for app writes, one-click evidence report download, and the configuration audit trail.

function governancePanelValue(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  return value;
}

function governanceAppsFromInput(raw) {
  const text = governancePanelValue(raw);
  if (!text) return [];
  return text
    .split(/[,\n]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

function governanceFormatWhen(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function renderGovernanceAudit(entries, total) {
  const list = document.getElementById("governance-config-audit");
  const countEl = document.getElementById("governance-audit-count");
  if (countEl) {
    countEl.textContent = total ? `${total} recorded change${total === 1 ? "" : "s"}` : "";
  }
  if (!list) return;
  if (!entries || !entries.length) {
    list.innerHTML = `<p class="empty settings-empty">No configuration changes recorded yet. Changes to workflows, members, permissions, team settings, and governance policies will appear here.</p>`;
    return;
  }
  list.innerHTML = entries
    .map((entry) => {
      const actor = entry.actor && entry.actor.username ? entry.actor.username : "system";
      const target = entry.entity_id ? ` · ${escapeHtml(entry.entity_id)}` : "";
      const when = governanceFormatWhen(entry.at);
      return `<div class="item governance-audit-row">
        <div class="team-user-copy">
          <strong>${escapeHtml(entry.summary || entry.action)}</strong>
          <span class="meta">${escapeHtml(entry.action)}${target} · ${escapeHtml(actor)} · ${escapeHtml(when)}</span>
        </div>
      </div>`;
    })
    .join("");
}

async function loadGovernancePanel() {
  const list = document.getElementById("governance-config-audit");
  if (list && !list.querySelector(".governance-audit-row")) {
    list.innerHTML = `<p class="meta">Loading governance status…</p>`;
  }
  const data = await api("/api/governance");
  const policy = data.policy || {};
  const requireApproval = document.getElementById("governance-require-approval");
  const appsInput = document.getElementById("governance-approval-apps");
  if (requireApproval) requireApproval.checked = Boolean(policy.require_approval_for_app_writes);
  if (appsInput && document.activeElement !== appsInput) {
    appsInput.value = (policy.approval_apps || []).join(", ");
  }
  renderGovernanceAudit(data.config_audit || [], Number(data.config_audit_total) || 0);
}

function governanceReportUrl() {
  if (!activeTeamId) return "/api/governance/report";
  return `/api/team/${encodeURIComponent(activeTeamId)}/governance/report`;
}

document.getElementById("governance-policy-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.target.querySelector('button[type="submit"]');
  const checkbox = document.getElementById("governance-require-approval");
  const appsInput = document.getElementById("governance-approval-apps");
  if (submit) submit.disabled = true;
  try {
    const payload = await api("/api/governance/policy", {
      method: "PUT",
      body: JSON.stringify({
        require_approval_for_app_writes: Boolean(checkbox?.checked),
        approval_apps: governanceAppsFromInput(appsInput?.value),
      }),
    });
    const policy = payload.policy || {};
    toast(
      policy.require_approval_for_app_writes
        ? `Governance policy saved — approval required for ${
            (policy.approval_apps || []).length ? policy.approval_apps.join(", ") : "all apps"
          }`
        : "Governance policy saved — approval policy disabled",
    );
    await loadGovernancePanel();
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (submit) submit.disabled = false;
  }
});

document.getElementById("governance-report-download")?.addEventListener("click", () => {
  const link = document.createElement("a");
  link.href = governanceReportUrl();
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
});
