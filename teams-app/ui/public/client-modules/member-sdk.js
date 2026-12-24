// Copy-paste SDK snippets for calling a Teams member over its webhook API.
// Pure ESM so the browser module graph and node:test both exercise the same builders.

export const MEMBER_SDK_LANGUAGE_OPTIONS = [
  { id: "javascript", label: "JavaScript / TypeScript" },
  { id: "python", label: "Python" },
  { id: "php", label: "PHP" },
];

const PHP_ESCAPE = (value) => String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export function buildMemberSdkSnippet(language, context = {}) {
  const chatUrl = String(
    context.chatUrl || "https://your-host/api/webhooks/team/TEAM_ID/members/MEMBER_ID",
  );
  const workflowUrl = String(context.workflowUrl || `${chatUrl}/workflows/WORKFLOW_ID`);
  const token = String(context.token || "YOUR_BEARER_TOKEN");
  const hasWorkflow = context.hasWorkflow !== false;
  const workflowComment = hasWorkflow
    ? "  // Run a workflow assigned to this member with any JSON input."
    : "  // Assign a workflow to this member, then swap WORKFLOW_ID in MEMBER_WORKFLOW_URL.";

  if (language === "python") {
    return [
      "import requests",
      "",
      `MEMBER_CHAT_URL = ${JSON.stringify(chatUrl)}`,
      `MEMBER_WORKFLOW_URL = ${JSON.stringify(workflowUrl)}`,
      `MEMBER_TOKEN = ${JSON.stringify(token)}  # leave empty if your team has no bearer token set`,
      "",
      "",
      "def _call_member(url, payload):",
      '    headers = {"Authorization": f"Bearer {MEMBER_TOKEN}"} if MEMBER_TOKEN else {}',
      "    res = requests.post(url, json=payload, headers=headers, timeout=120)",
      "    res.raise_for_status()",
      "    return res.json()",
      "",
      "",
      "def chat(message, chat_id=None):",
      '    payload = {"message": message}',
      "    if chat_id:",
      '        payload["chat_id"] = chat_id',
      "    return _call_member(MEMBER_CHAT_URL, payload)",
      "",
      "",
      "def run_workflow(input_data=None):",
      "    return _call_member(MEMBER_WORKFLOW_URL, input_data or {})",
      "",
      "",
      "# Example:",
      '# reply = chat("Draft a reply to ticket 123")',
      '# print(reply["reply"])',
      '# follow_up = chat("Make it shorter", reply["chat_id"])',
      '# run = run_workflow({"ticket_id": "27460501123"})',
    ].join("\n");
  }

  if (language === "php") {
    return [
      "<?php",
      "// Lightweight member SDK — requires the PHP cURL extension.",
      `const MEMBER_CHAT_URL = '${PHP_ESCAPE(chatUrl)}';`,
      `const MEMBER_WORKFLOW_URL = '${PHP_ESCAPE(workflowUrl)}';`,
      `const MEMBER_TOKEN = '${PHP_ESCAPE(token)}'; // leave '' if your team has no bearer token set`,
      "",
      "function callMember(string $url, array $payload): array {",
      "    $ch = curl_init($url);",
      '    $headers = ["Content-Type: application/json"];',
      '    if (MEMBER_TOKEN !== "") {',
      '        $headers[] = "Authorization: Bearer " . MEMBER_TOKEN;',
      "    }",
      "    curl_setopt_array($ch, [",
      "        CURLOPT_POST => true,",
      "        CURLOPT_POSTFIELDS => json_encode($payload),",
      "        CURLOPT_RETURNTRANSFER => true,",
      "        CURLOPT_HTTPHEADER => $headers,",
      "        CURLOPT_TIMEOUT => 120,",
      "    ]);",
      "    $body = curl_exec($ch);",
      "    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);",
      "    curl_close($ch);",
      "    if ($body === false || $status >= 400) {",
      '        throw new RuntimeException("Member request failed ($status): " . ($body ?: "no response"));',
      "    }",
      "    return json_decode($body, true) ?: [];",
      "}",
      "",
      "function memberChat(string $message, ?string $chatId = null): array {",
      '    $payload = ["message" => $message];',
      "    if ($chatId) {",
      '        $payload["chat_id"] = $chatId;',
      "    }",
      "    return callMember(MEMBER_CHAT_URL, $payload);",
      "}",
      "",
      "function memberRunWorkflow(array $input = []): array {",
      "    return callMember(MEMBER_WORKFLOW_URL, $input);",
      "}",
      "",
      "// Example:",
      '// $reply = memberChat("Draft a reply to ticket 123");',
      '// echo $reply["reply"];',
      '// $next = memberChat("Make it shorter", $reply["chat_id"]);',
      '// $run = memberRunWorkflow(["ticket_id" => "27460501123"]);',
    ].join("\n");
  }

  return [
    "// Lightweight member SDK — works in browsers, Node 18+, and edge runtimes.",
    `const MEMBER_CHAT_URL = ${JSON.stringify(chatUrl)};`,
    `const MEMBER_WORKFLOW_URL = ${JSON.stringify(workflowUrl)};`,
    `const MEMBER_TOKEN = ${JSON.stringify(token)}; // leave "" if your team has no bearer token set`,
    "",
    "async function callMember(url, payload) {",
    "  const res = await fetch(url, {",
    '    method: "POST",',
    "    headers: {",
    '      "Content-Type": "application/json",',
    "      ...(MEMBER_TOKEN ? { Authorization: `Bearer ${MEMBER_TOKEN}` } : {}),",
    "    },",
    "    body: JSON.stringify(payload),",
    "  });",
    "  const data = await res.json().catch(() => ({}));",
    "  if (!res.ok) throw new Error(data.error || `Member request failed (${res.status})`);",
    "  return data;",
    "}",
    "",
    "export const member = {",
    "  // Continue a conversation by passing the chat_id returned from a previous call.",
    "  chat: (message, chatId) =>",
    "    callMember(MEMBER_CHAT_URL, chatId ? { message, chat_id: chatId } : { message }),",
    workflowComment,
    "  runWorkflow: (input = {}) => callMember(MEMBER_WORKFLOW_URL, input),",
    "};",
    "",
    "// Example:",
    '// const reply = await member.chat("Draft a reply to ticket 123");',
    "// console.log(reply.reply);",
    '// const next = await member.chat("Make it shorter", reply.chat_id);',
    '// const run = await member.runWorkflow({ ticket_id: "27460501123" });',
  ].join("\n");
}
