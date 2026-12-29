/**
 * Product chooser logic for the Workforce24 main site.
 *
 * Pure data + functions so the same module runs in the browser (app.js) and
 * in Node tests (test/chooser.test.mjs). No DOM access here.
 */

import { resolveSiteLinksForHostname } from "./site-links.mjs";

export const PRODUCTS = {
  agents: {
    id: "agents",
    name: "Agents",
    fullName: "Workforce24 Agents",
    url: "https://agents.workforce24.dev",
    cta: "Start with Agents",
    tagline: "Separate AI agents, each with its own chat, apps, and automations.",
  },
  teams: {
    id: "teams",
    name: "Teams",
    fullName: "Workforce24 Teams",
    url: "https://teams.workforce24.dev",
    cta: "Start with Teams",
    tagline: "Multiplayer AI teams framework — people and AI members in one team, with workflows, guardrails, and proof.",
  },
};

/**
 * Product links for the current hostname: local *.localhost hosts point at the
 * local containers and deployed hosts point at the *.workforce24.dev domains.
 */
export function productsForHostname(hostname) {
  const links = resolveSiteLinksForHostname(hostname, {});
  return {
    agents: { ...PRODUCTS.agents, url: links.agents },
    teams: { ...PRODUCTS.teams, url: links.teams },
  };
}

export const QUESTIONS = [
  {
    id: "shape",
    prompt: "How do you picture the AI doing the work?",
    hint: "Think about how tasks get handed out on your team today.",
    options: [
      {
        id: "separate",
        label: "Separate agents, each with its own chat and job.",
        detail: "One agent owns a task from start to finish.",
        fit: "agents",
        short: "Separate agents with their own chats",
      },
      {
        id: "together",
        label: "Agents that hand work to each other toward one goal.",
        detail: "A team leader delegates across specialists.",
        fit: "teams",
        short: "Agents working together toward one goal",
      },
    ],
  },
  {
    id: "work",
    prompt: "What does the work look like?",
    hint: "Match the shape of your process, not the feature list.",
    options: [
      {
        id: "single",
        label: "Recurring tasks and simple automations.",
        detail: "One agent, one task, on a schedule or event.",
        fit: "agents",
        short: "Recurring tasks with one agent at a time",
      },
      {
        id: "multi",
        label: "Multi-step processes with branches or app-only steps.",
        detail: "YAML workflows, conditions, webhooks, and API triggers.",
        fit: "teams",
        short: "Multi-step workflows and processes",
      },
    ],
  },
  {
    id: "needs",
    prompt: "What do you need around it?",
    hint: "This is usually the deciding question.",
    options: [
      {
        id: "quick",
        label: "A quick start — cloud-hosted, nothing to install.",
        detail: "Sign in and hire up to 32 AI employees.",
        fit: "agents",
        short: "Quick, cloud-hosted start",
      },
      {
        id: "controls",
        label: "Audit trails, RBAC/SSO, or running it locally.",
        detail: "Step-level trails, permissions, webhooks, self-hosting.",
        fit: "teams",
        short: "Audit trails, controls, or local hosting",
      },
    ],
  },
];

const SUMMARIES = {
  agents: {
    strong:
      "Your answers point to separate agents: each with its own chat, apps, and automations, owned by one person at a time. Agents is cloud-hosted, so you can hire your first agent in minutes and upgrade in place whenever you need more.",
    close:
      "Most of your answers fit separate agents, each owning its own chat, apps, and automations. Start cloud-hosted with Agents — your agents, Brain, and automations carry over if you upgrade to Teams later.",
  },
  teams: {
    strong:
      "Your answers point to a coordinated team that's multiplayer: people and AI members working together, delegating to each other, running multi-step processes, and keeping controls around every run. Teams is the multiplayer AI teams framework and includes everything in Agents, plus Team Chat, workflows, execution trails, and governance — cloud-hosted or run locally.",
    close:
      "Your work leans toward agents collaborating on a goal with repeatable steps behind them — a multiplayer team of people and AI members. Teams includes everything in Agents, so you can start with the collaborative pieces you need — cloud-hosted or run locally.",
  },
};

const TIPS = {
  agents:
    "Need collaboration later? Teams upgrades in place — your agents, Brain, connected apps, and automations stay exactly as they are.",
  teams:
    "Not ready for the full setup? You can start with Agents and upgrade to Teams in place — nothing migrates.",
};

/**
 * Recommend Agents or Teams from a map of question id -> option id.
 *
 * Rules: each answer adds one point to its matching product. You have an odd
 * number of questions, so the strict majority wins (2 of 3 or 3 of 3).
 * Unanswered or unknown answers throw so callers never show a bogus result.
 *
 * @param {Record<string, string>} answers
 * @param {{ agents: typeof PRODUCTS.agents, teams: typeof PRODUCTS.teams }} [products]
 * @returns {{
 *   product: "agents" | "teams",
 *   productInfo: typeof PRODUCTS.agents,
 *   otherProduct: "agents" | "teams",
 *   otherInfo: typeof PRODUCTS.agents,
 *   scores: { agents: number, teams: number },
 *   total: number,
 *   reason: string,
 *   summary: string,
 *   tip: string,
 *   answers: Array<{questionId: string, question: string, optionId: string, label: string, detail: string, fit: "agents" | "teams", short: string}>
 * }}
 */
export function recommend(answers, products = PRODUCTS) {
  const picked = [];

  for (const question of QUESTIONS) {
    const optionId = answers && answers[question.id];
    const option = question.options.find((candidate) => candidate.id === optionId);
    if (!option) {
      throw new Error(`Missing or invalid answer for "${question.id}"`);
    }
    picked.push({
      questionId: question.id,
      question: question.prompt,
      optionId: option.id,
      label: option.label,
      detail: option.detail,
      fit: option.fit,
      short: option.short,
    });
  }

  const scores = { agents: 0, teams: 0 };
  for (const answer of picked) {
    scores[answer.fit] += 1;
  }

  const product = scores.teams > scores.agents ? "teams" : "agents";
  const other = product === "agents" ? "teams" : "agents";
  const winnerScore = scores[product];
  const total = picked.length;
  const strength = winnerScore === total ? "strong" : "close";

  return {
    product,
    productInfo: products[product],
    otherProduct: other,
    otherInfo: products[other],
    scores,
    total,
    reason: `${winnerScore} of your ${total} answers point to ${products[product].name}.`,
    summary: SUMMARIES[product][strength],
    tip: TIPS[product],
    answers: picked,
  };
}
