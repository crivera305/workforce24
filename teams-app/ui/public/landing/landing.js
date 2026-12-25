(() => {
  "use strict";

  const root = document.documentElement;
  const reduceMotion = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;

  /* ------------------------------------------------------------------ */
  /* Theme cycle                                                         */
  /* ------------------------------------------------------------------ */
  const themeAPI = window.Workforce24Theme;
  const themeToggle = document.getElementById("theme-toggle");
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  const THEME_LABELS = {
    system: {
      next: "light",
      icon: "system",
      label: "Theme preference: system. Switch to light theme.",
    },
    light: {
      next: "dark",
      icon: "light",
      label: "Theme preference: light. Switch to dark theme.",
    },
    dark: {
      next: "system",
      icon: "dark",
      label: "Theme preference: dark. Switch to system theme.",
    },
  };

  function syncThemeChrome() {
    if (!themeAPI) return;
    const pref = themeAPI.read();
    const resolved = themeAPI.apply(pref);
    const meta = THEME_LABELS[pref] || THEME_LABELS.system;
    if (themeToggle) {
      themeToggle.setAttribute("aria-label", meta.label);
      themeToggle.setAttribute("title", meta.label);
      themeToggle.dataset.themePref = pref;
    }
    if (themeColorMeta) {
      themeColorMeta.setAttribute("content", resolved === "dark" ? "#141714" : "#fcfcfc");
    }
  }

  if (themeToggle && themeAPI) {
    themeToggle.addEventListener("click", () => {
      const current = themeAPI.read();
      const next = (THEME_LABELS[current] || THEME_LABELS.system).next;
      try {
        window.localStorage.setItem(themeAPI.STORAGE_KEY, next);
      } catch {
        // Preference still applies for this page view.
      }
      themeAPI.apply(next);
      syncThemeChrome();
    });

    if (themeAPI.media) {
      const onMediaChange = () => {
        if (themeAPI.read() === "system") syncThemeChrome();
      };
      if (themeAPI.media.addEventListener) {
        themeAPI.media.addEventListener("change", onMediaChange);
      } else if (themeAPI.media.addListener) {
        themeAPI.media.addListener(onMediaChange);
      }
    }
  }
  syncThemeChrome();

  /* ------------------------------------------------------------------ */
  /* Header scroll state                                                 */
  /* ------------------------------------------------------------------ */
  const header = document.getElementById("site-header");
  if (header) {
    const syncHeader = () => {
      header.classList.toggle("is-scrolled", window.scrollY > 8);
    };
    syncHeader();
    window.addEventListener("scroll", syncHeader, { passive: true });
  }

  /* ------------------------------------------------------------------ */
  /* Mobile menu                                                         */
  /* ------------------------------------------------------------------ */
  const menuToggle = document.getElementById("menu-toggle");
  const mobileMenu = document.getElementById("mobile-menu");

  function setMenu(open) {
    if (!menuToggle || !mobileMenu) return;
    menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    mobileMenu.hidden = !open;
    mobileMenu.classList.toggle("is-open", open);
  }

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener("click", () => {
      const open = menuToggle.getAttribute("aria-expanded") !== "true";
      setMenu(open);
    });

    mobileMenu.addEventListener("click", (event) => {
      const link = event.target.closest("a");
      if (link) setMenu(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menuToggle.getAttribute("aria-expanded") === "true") {
        setMenu(false);
        menuToggle.focus();
      }
    });

    if (window.matchMedia) {
      const desktop = window.matchMedia("(min-width: 861px)");
      const onChange = () => {
        if (desktop.matches) setMenu(false);
      };
      if (desktop.addEventListener) desktop.addEventListener("change", onChange);
      else if (desktop.addListener) desktop.addListener(onChange);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Clipboard helpers                                                   */
  /* ------------------------------------------------------------------ */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the legacy path.
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  /* Install command snippets */
  if (window.location.protocol === "http:" || window.location.protocol === "https:") {
    const origin = window.location.origin;
    document.querySelectorAll("[data-install-command]").forEach((el) => {
      el.textContent = `curl -fsSL ${origin}/install.sh | sh`;
    });
  }

  const installButtons = Array.from(document.querySelectorAll("[data-copy-install]"));
  const savedTimers = new WeakMap();

  installButtons.forEach((button) => {
    button.addEventListener("click", async () => {
      const snippet = button.closest("[data-install-snippet]");
      const commandEl = snippet ? snippet.querySelector("[data-install-command]") : null;
      if (!commandEl) return;
      const ok = await copyText(commandEl.textContent.trim());
      if (!ok) return;
      button.classList.add("is-copied");
      button.setAttribute("aria-label", "Install command copied");
      button.setAttribute("title", "Copied");
      const existing = savedTimers.get(button);
      if (existing) window.clearTimeout(existing);
      savedTimers.set(
        button,
        window.setTimeout(() => {
          button.classList.remove("is-copied");
          button.setAttribute("aria-label", "Copy install command");
          button.setAttribute("title", "Copy install command");
        }, 1600),
      );
    });
  });

  /* ------------------------------------------------------------------ */
  /* FAQ accordion                                                       */
  /* ------------------------------------------------------------------ */
  const faqButtons = Array.from(document.querySelectorAll(".faq-question"));
  faqButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const item = button.closest(".faq-item");
      const answerId = button.getAttribute("aria-controls");
      const answer = answerId ? document.getElementById(answerId) : null;
      if (!item || !answer) return;
      const open = !item.classList.contains("is-open");
      item.classList.toggle("is-open", open);
      button.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        answer.removeAttribute("inert");
        answer.removeAttribute("aria-hidden");
      } else {
        answer.setAttribute("inert", "");
        answer.setAttribute("aria-hidden", "true");
      }
    });
  });

  /* ------------------------------------------------------------------ */
  /* Workflow prompt tabs                                                */
  /* ------------------------------------------------------------------ */
  const promptTabs = Array.from(document.querySelectorAll("[data-prompt-tab]"));
  const promptBody = document.getElementById("prompt-body");
  const promptPanel = document.getElementById("prompt-panel");
  const promptFileName = document.getElementById("prompt-file-name");
  const copyPromptButton = document.getElementById("copy-prompt");
  const copyPromptLabel = document.getElementById("copy-label");
  const promptTemplates = new Map(
    Array.from(document.querySelectorAll("template[data-prompt]")).map((tpl) => [
      tpl.dataset.prompt,
      {
        text: tpl.content.textContent.replace(/^\n+|\s+$/g, ""),
        file: tpl.dataset.file || "workflow.prompt",
      },
    ]),
  );
  let activePrompt = "triage";
  let promptTimer = null;

  function resetCopyPromptButton() {
    if (!copyPromptButton) return;
    copyPromptButton.classList.remove("is-copied");
    if (copyPromptLabel) copyPromptLabel.textContent = "Copy prompt";
  }

  function selectPrompt(id, focusTab) {
    const entry = promptTemplates.get(id);
    if (!entry || !promptBody) return;
    activePrompt = id;
    promptTabs.forEach((tab) => {
      const selected = tab.dataset.promptTab === id;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.setAttribute("tabindex", selected ? "0" : "-1");
      if (selected && promptPanel) promptPanel.setAttribute("aria-labelledby", tab.id);
      if (selected && focusTab) tab.focus();
    });
    promptBody.textContent = entry.text;
    if (promptFileName) promptFileName.textContent = entry.file;
    if (promptPanel) promptPanel.scrollTop = 0;
    resetCopyPromptButton();
  }

  if (promptTabs.length && promptTemplates.size) {
    promptTabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectPrompt(tab.dataset.promptTab, false));
      tab.addEventListener("keydown", (event) => {
        let nextIndex = null;
        if (event.key === "ArrowRight") nextIndex = (index + 1) % promptTabs.length;
        else if (event.key === "ArrowLeft") nextIndex = (index - 1 + promptTabs.length) % promptTabs.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = promptTabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        selectPrompt(promptTabs[nextIndex].dataset.promptTab, true);
      });
    });

    const initial = promptTabs.find((tab) => tab.classList.contains("is-active")) || promptTabs[0];
    selectPrompt(initial.dataset.promptTab, false);

    if (promptBody) {
      promptBody.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        const currentIndex = promptTabs.findIndex((tab) => tab.dataset.promptTab === activePrompt);
        if (currentIndex < 0) return;
        const offset = event.key === "ArrowRight" ? 1 : -1;
        const nextTab = promptTabs[(currentIndex + offset + promptTabs.length) % promptTabs.length];
        event.preventDefault();
        selectPrompt(nextTab.dataset.promptTab, true);
      });
    }
  }

  if (copyPromptButton) {
    copyPromptButton.addEventListener("click", async () => {
      const entry = promptTemplates.get(activePrompt);
      const text = entry ? entry.text : promptBody ? promptBody.textContent.trim() : "";
      if (!text) return;
      const ok = await copyText(text);
      if (!ok) return;
      copyPromptButton.classList.add("is-copied");
      if (copyPromptLabel) copyPromptLabel.textContent = "Copied";
      if (promptTimer) window.clearTimeout(promptTimer);
      promptTimer = window.setTimeout(resetCopyPromptButton, 1600);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Hero app preview reveal                                             */
  /* ------------------------------------------------------------------ */
  const heroPreview = document.getElementById("hero-app");
  if (heroPreview) {
    const steps = Array.from(heroPreview.querySelectorAll("[data-preview-step]"));
    if (steps.length && !(reduceMotion && reduceMotion.matches)) {
      document.body.classList.add("is-animating");
      const reveal = () => {
        steps.forEach((step, index) => {
          window.setTimeout(() => step.classList.add("is-visible"), 240 + index * 280);
        });
        window.setTimeout(() => {
          document.body.classList.remove("is-animating");
          steps.forEach((step) => step.classList.remove("is-visible"));
        }, 240 + steps.length * 280 + 400);
      };
      if (window.requestAnimationFrame) window.requestAnimationFrame(reveal);
      else reveal();
    }
  }
})();
