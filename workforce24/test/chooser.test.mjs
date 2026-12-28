import test from "node:test";
import assert from "node:assert/strict";

import { PRODUCTS, QUESTIONS, productsForHostname, recommend } from "../chooser.js";

test("chooser ships three binary questions with unique ids", () => {
  assert.equal(QUESTIONS.length, 3);
  const questionIds = new Set();
  for (const question of QUESTIONS) {
    assert.ok(question.id);
    assert.ok(question.prompt);
    assert.equal(question.options.length, 2);
    assert.equal(questionIds.has(question.id), false);
    questionIds.add(question.id);

    const optionIds = new Set();
    for (const option of question.options) {
      assert.ok(option.id);
      assert.ok(option.label);
      assert.ok(option.detail);
      assert.ok(option.short);
      assert.ok(option.fit === "agents" || option.fit === "teams");
      assert.equal(optionIds.has(option.id), false);
      optionIds.add(option.id);
    }
  }
});

test("recommend returns Agents when most answers fit separate agents", () => {
  const result = recommend({ shape: "separate", work: "single", needs: "quick" });
  assert.equal(result.product, "agents");
  assert.equal(result.productInfo.url, PRODUCTS.agents.url);
  assert.equal(result.otherProduct, "teams");
  assert.equal(result.otherInfo.url, PRODUCTS.teams.url);
  assert.deepEqual(result.scores, { agents: 3, teams: 0 });
  assert.equal(result.reason, "3 of your 3 answers point to Agents.");
  assert.equal(result.answers.length, 3);
  assert.match(result.summary, /separate agents/i);
  assert.match(result.tip, /upgrades in place/i);
});

test("recommend returns Teams when most answers fit collaboration", () => {
  const result = recommend({ shape: "together", work: "multi", needs: "controls" });
  assert.equal(result.product, "teams");
  assert.equal(result.productInfo.url, PRODUCTS.teams.url);
  assert.equal(result.otherProduct, "agents");
  assert.deepEqual(result.scores, { agents: 0, teams: 3 });
  assert.equal(result.reason, "3 of your 3 answers point to Teams.");
  assert.match(result.summary, /coordinated team/i);
  assert.match(result.tip, /start with Agents/i);
});

test("recommend uses the strict majority for mixed answers", () => {
  const teamsLean = recommend({ shape: "separate", work: "multi", needs: "controls" });
  assert.equal(teamsLean.product, "teams");
  assert.deepEqual(teamsLean.scores, { agents: 1, teams: 2 });
  assert.equal(teamsLean.reason, "2 of your 3 answers point to Teams.");
  assert.match(teamsLean.summary, /leans toward agents collaborating/i);

  const agentsLean = recommend({ shape: "separate", work: "single", needs: "controls" });
  assert.equal(agentsLean.product, "agents");
  assert.deepEqual(agentsLean.scores, { agents: 2, teams: 1 });
  assert.equal(agentsLean.reason, "2 of your 3 answers point to Agents.");
  assert.match(agentsLean.summary, /Most of your answers/i);
});

test("recommend throws on missing or unknown answers", () => {
  assert.throws(() => recommend({}), /Missing or invalid answer for "shape"/);
  assert.throws(
    () => recommend({ shape: "separate", work: "single", needs: "nope" }),
    /Missing or invalid answer for "needs"/,
  );
  assert.throws(() => recommend(null), /Missing or invalid answer for "shape"/);
});

test("product catalog points at the two product hosts", () => {
  assert.equal(PRODUCTS.agents.url, "https://agents.workforce24.dev");
  assert.equal(PRODUCTS.teams.url, "https://teams.workforce24.dev");
});

test("chooser links resolve to local references on local hostnames", () => {
  for (const host of ["workforce.localhost", "localhost", "127.0.0.1"]) {
    const products = productsForHostname(host);
    assert.equal(products.agents.url, "http://agents.localhost", host);
    assert.equal(products.teams.url, "http://teams.localhost", host);
  }
  const result = recommend(
    { shape: "separate", work: "single", needs: "quick" },
    productsForHostname("workforce.localhost"),
  );
  assert.equal(result.productInfo.url, "http://agents.localhost");
  assert.equal(result.otherInfo.url, "http://teams.localhost");
});

test("chooser links resolve to deployed references on deployed hostnames", () => {
  for (const host of ["workforce24.dev", "www.workforce24.dev", "agents.workforce24.dev"]) {
    const products = productsForHostname(host);
    assert.equal(products.agents.url, "https://agents.workforce24.dev", host);
    assert.equal(products.teams.url, "https://teams.workforce24.dev", host);
  }
});
