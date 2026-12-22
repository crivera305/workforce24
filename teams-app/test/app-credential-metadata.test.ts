import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import {
  listCatalogPluginCredentialFiles,
  listCatalogPluginCredentialPatterns,
} from "../bot/lib/app-metadata.js";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import { assertNoSecretsInConfig } from "../bot/lib/app-credentials.js";

describe("app-declared credential metadata", () => {
  before(async () => {
    await loadCatalogAppPlugins();
  });

  it("collects credential files declared by catalog plugins", () => {
    const files = listCatalogPluginCredentialFiles();
    for (const expected of ["github.json", "ftp.json", "elevenlabs.json"]) {
      assert.equal(files.includes(expected), true, `missing credential file ${expected}`);
    }
  });

  it("uses plugin-declared credential patterns in the shareable config guard", () => {
    const labels = listCatalogPluginCredentialPatterns().map((pattern) => pattern.label);
    for (const expected of [
      "GitHub token",
      "GitHub fine-grained PAT",
      "Slack token",
      "Slack app token",
      "HubSpot PAT",
      "ElevenLabs webhook secret",
      "Notion integration token",
    ]) {
      assert.equal(labels.includes(expected), true, `missing plugin pattern ${expected}`);
    }

    const cases: Array<{ label: RegExp; value: string }> = [
      { label: /GitHub token/, value: "ghp_1234567890abcdefghij1234567890" },
      { label: /GitHub fine-grained PAT/, value: "github_pat_1234567890abcdefghij_1234567890" },
      { label: /Slack token/, value: "xoxb-1234567890-abcdefghij" },
      { label: /Slack app token/, value: "xapp-1-1234567890-abcdefghij" },
      { label: /HubSpot PAT/, value: "pat-na1-" + "12345678-1234-1234-1234-1234567890ab" },
      { label: /ElevenLabs webhook secret/, value: "wsec_1234567890abcdefghij" },
      { label: /Notion integration token/, value: "ntn_1234567890abcdefghij1234567890" },
    ];
    for (const item of cases) {
      assert.throws(
        () => assertNoSecretsInConfig({ note: item.value }, "test config"),
        item.label,
      );
    }
  });
});
