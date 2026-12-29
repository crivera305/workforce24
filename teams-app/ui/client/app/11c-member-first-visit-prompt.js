// 11c-member-first-visit-prompt.js — Onboarding hand-off: prefill the Home composer for newly created members.

const MEMBER_ONBOARDING_PROMPT_FALLBACK =
  "Based on the apps configured for me, please suggest things to schedule to get up and running. Include a Schedule link for each suggestion so I can set up my first automations.";

function memberOnboardingStarterPrompt(detail) {
  if (detail?.onboarding?.starter_prompt_pending !== true) return "";
  const prompt = String(detail.onboarding.starter_prompt || "").trim();
  return prompt || MEMBER_ONBOARDING_PROMPT_FALLBACK;
}

function applyMemberOnboardingPrompt(memberId, detail = memberDetailCache) {
  if (!memberId || memberId !== activeMemberId || !activeTeamId) return false;
  if (activeMemberSection !== "chat" || memberChatViewMode !== "home") return false;
  if (!document.getElementById("mw-hero-input")) return false;
  const prompt = memberOnboardingStarterPrompt(detail);
  if (!prompt) return false;
  const targetTeamId = activeTeamId;
  requestAnimationFrame(() => {
    if (activeMemberId !== memberId || activeTeamId !== targetTeamId) return;
    if (activeMemberSection !== "chat" || memberChatViewMode !== "home") return;
    const heroInput = document.getElementById("mw-hero-input");
    if (!heroInput || String(heroInput.value || "").trim()) return;
    if (typeof fillMemberPromptComposer === "function") {
      fillMemberPromptComposer(prompt);
      return;
    }
    heroInput.value = prompt;
    heroInput.dispatchEvent(new Event("input", { bubbles: true }));
    if (typeof syncComposerSendReady === "function") {
      syncComposerSendReady(heroInput, document.getElementById("mw-hero-send"));
    }
    heroInput.focus();
  });
  return true;
}
