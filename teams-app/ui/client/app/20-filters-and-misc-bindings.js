// 20-filters-and-misc-bindings.js — Member filter bindings, KPI shortcuts, and remaining workspace settings listeners. (source lines 13795-14096; concatenated in filename order into /app.js)
function bindMemberFilter(id, key) {
  document.getElementById(id)?.addEventListener("change", (e) => {
    memberFilters[key] = e.target.value;
    resetTablePage("members-directory");
    renderMembers();
  });
}
bindMemberFilter("members-filter-provider", "provider");
bindMemberFilter("members-filter-app", "app");
bindMemberFilter("members-filter-delegation", "delegation");

document.getElementById("members-filter-clear")?.addEventListener("click", () => {
  Object.assign(memberFilters, { search: "", provider: "", app: "", delegation: "" });
  const search = document.getElementById("members-search");
  if (search) search.value = "";
  populateMemberFilters();
  resetTablePage("members-directory");
  renderMembers();
});

// Dashboard actions
document.getElementById("kpi-members")?.addEventListener("click", () => {
  navigate(teamHash("/members"));
});
document.getElementById("kpi-workflows")?.addEventListener("click", () => {
  navigate(teamHash("/workflows"));
});
document.getElementById("kpi-executions")?.addEventListener("click", () => {
  navigate(teamHash("/executions"));
});
document.getElementById("kpi-providers")?.addEventListener("click", () => {
  pendingSettingsScrollTo = "#team-providers-panel";
  navigate(teamHash("/settings"));
});
document.getElementById("kpi-apps")?.addEventListener("click", () => {
  navigate(teamHash("/apps"));
});
document.getElementById("kpi-users")?.addEventListener("click", () => {
  navigate(teamHash("/users"));
});
document.getElementById("dash-view-all-members")?.addEventListener("click", () => {
  navigate(teamHash("/members"));
});
document.getElementById("dash-view-all-schedules")?.addEventListener("click", () => {
  navigate(teamHash("/schedules"));
});
document.getElementById("dash-members")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-dash-open-member]");
  if (btn) navigate(teamHash(`/members/${btn.dataset.dashOpenMember}`));
});

onRouteChange(() => {
  routeFromHash().catch((err) => toast(err.message, true));
});

// Keep the loading cover up until the first route has rendered, then reveal the app.
// Do not use top-level await here: /app.js is one module, and a top-level await
// would suspend evaluation of later partials, leaving their let/const state in
// the TDZ while the first route renders (e.g. direct links to a member page).
(async () => {
  try {
    checkHealth().catch((err) => {
      console.warn("[ui] health check failed:", err?.message || err);
      return undefined;
    });
    try {
      const me = await api("/api/auth/me");
      currentUser = me.user || null;
    } catch {
      currentUser = null;
    }
    if (typeof applyRoleUi === "function") applyRoleUi();
    await loadTeams();
    // The root goes to Team Admin.
    if (currentPath() === "/") {
      history.replaceState(null, "", "/admin");
    }
    await initIntegrationRegistry({
      api,
      toast,
      copyText,
      navigate,
      teamHash,
      workspaceHashFor,
      skillDisplayName,
      focusTeamAppSettings,
      getTeamId: () => activeTeamId,
      getActiveMemberId: () => activeMemberId,
      isWorkspaceAppAvailable: (id) => enabledConfiguredWorkspaceApps().some((a) => a.id === id),
    });
    await routeFromHash();
    mountStatusWidgets(document.getElementById("hs-status-toolbar"));
  } catch (err) {
    toast(err.message, true);
  } finally {
    document.body.classList.remove("app-booting");
  }
})();

// Mobile sidebar menu: the nav collapses into a dropdown on phones.
// The toggle shows the current page name and closes after a link is chosen.
(() => {
  const aside = document.querySelector(".hs-sidebar");
  const toggle = document.getElementById("hs-mobile-nav-toggle");
  const label = document.getElementById("hs-mobile-nav-label");
  if (!aside || !toggle || !label) return;

  const setOpen = (open) => {
    aside.classList.toggle("is-menu-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };

  const refreshLabel = () => {
    const activeItem = [...aside.querySelectorAll(".hs-sidebar-nav:not(.hidden) .hs-nav-item.active")][0];
    label.textContent = activeItem ? activeItem.textContent.trim() : "Menu";
  };

  toggle.addEventListener("click", () => setOpen(!aside.classList.contains("is-menu-open")));
  aside.addEventListener("click", (event) => {
    if (event.target.closest(".hs-nav-item")) setOpen(false);
  });
  new MutationObserver(refreshLabel).observe(aside, { subtree: true, attributes: true, attributeFilter: ["class"] });
  refreshLabel();
})();

/* ==========================================================================
   Webhook code samples (language dropdown)
   ========================================================================== */

const pyLiteral = (value, indent = 0) => {
  const pad = "    ".repeat(indent + 1);
  const end = "    ".repeat(indent);
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (Array.isArray(value)) {
    return value.length ? `[\n${value.map((v) => pad + pyLiteral(v, indent + 1)).join(",\n")}\n${end}]` : "[]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value);
    return keys.length
      ? `{\n${keys.map((k) => `${pad}${JSON.stringify(k)}: ${pyLiteral(value[k], indent + 1)}`).join(",\n")}\n${end}}`
      : "{}";
  }
  return JSON.stringify(value);
};

const WH_LANGUAGES = {
  curl: {
    label: "cURL",
    build: ({ url, json, secret }) =>
      `curl -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${secret}" \\\n  -d '${JSON.stringify(JSON.parse(json))}'`,
  },
  javascript: {
    label: "JavaScript (fetch)",
    build: ({ url, json, secret }) => `const response = await fetch("${url}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer ${secret}",
  },
  body: JSON.stringify(${json}),
});

console.log(response.status, await response.json());`,
  },
  node: {
    label: "Node.js (axios)",
    build: ({ url, json, secret }) => `import axios from "axios";

const { status, data } = await axios.post(
  "${url}",
  ${json.replace(/\n/g, "\n  ")},
  { headers: { Authorization: "Bearer ${secret}" } },
);

console.log(status, data);`,
  },
  python: {
    label: "Python (requests)",
    build: ({ url, json, secret }) => `import requests

response = requests.post(
    "${url}",
    headers={"Authorization": "Bearer ${secret}"},
    json=${pyLiteral(JSON.parse(json), 1)},
    timeout=60,
)

print(response.status_code, response.json())`,
  },
  php: {
    label: "PHP (cURL)",
    build: ({ url, json, secret }) => `<?php
$payload = <<<'JSON'
${json}
JSON;

$ch = curl_init("${url}");
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => $payload,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        "Content-Type: application/json",
        "Authorization: Bearer ${secret}",
    ],
]);

$body = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

echo $status . " " . $body;`,
  },
  ruby: {
    label: "Ruby (Net::HTTP)",
    build: ({ url, json, secret }) => `require "net/http"
require "json"

uri = URI("${url}")
request = Net::HTTP::Post.new(uri, {
  "Content-Type" => "application/json",
  "Authorization" => "Bearer ${secret}",
})
request.body = <<~JSON
${json}
JSON

response = Net::HTTP.start(uri.hostname, uri.port, use_ssl: uri.scheme == "https") do |http|
  http.request(request)
end

puts response.code, response.body`,
  },
  go: {
    label: "Go",
    build: ({ url, json, secret }) => `package main

import (
	"fmt"
	"io"
	"net/http"
	"strings"
)

func main() {
	payload := strings.NewReader(\`${json}\`)

	req, _ := http.NewRequest("POST", "${url}", payload)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer ${secret}")

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		panic(err)
	}
	defer res.Body.Close()

	body, _ := io.ReadAll(res.Body)
	fmt.Println(res.StatusCode, string(body))
}`,
  },
  java: {
    label: "Java (HttpClient)",
    build: ({ url, json, secret }) => `import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

public class WebhookExample {
    public static void main(String[] args) throws Exception {
        String payload = """
${json.replace(/^/gm, "            ")}
            """;

        HttpRequest request = HttpRequest.newBuilder()
            .uri(URI.create("${url}"))
            .header("Content-Type", "application/json")
            .header("Authorization", "Bearer ${secret}")
            .POST(HttpRequest.BodyPublishers.ofString(payload))
            .build();

        HttpResponse<String> response = HttpClient.newHttpClient()
            .send(request, HttpResponse.BodyHandlers.ofString());

        System.out.println(response.statusCode() + " " + response.body());
    }
}`,
  },
  csharp: {
    label: "C# (HttpClient)",
    build: ({ url, json, secret }) => `using System.Net.Http;
using System.Text;

using var client = new HttpClient();
client.DefaultRequestHeaders.Add("Authorization", "Bearer ${secret}");

var payload = @"${json.replace(/"/g, '""')}";

var response = await client.PostAsync(
    "${url}",
    new StringContent(payload, Encoding.UTF8, "application/json"));

Console.WriteLine($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");`,
  },
  powershell: {
    label: "PowerShell",
    build: ({ url, json, secret }) => `$body = @'
${json}
'@

Invoke-RestMethod -Method Post -Uri "${url}" \`
  -ContentType "application/json" \`
  -Headers @{ "Authorization" = "Bearer ${secret}" } \`
  -Body $body`,
  },
};

