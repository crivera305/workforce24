import { QUESTIONS, PRODUCTS, recommend } from "./chooser.js";

const CHECK_ICON =
  '<svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>';
const ARROW_ICON =
  '<svg class="icon icon--arrow" aria-hidden="true"><use href="#i-arrow"></use></svg>';

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function setupChooser() {
  const card = document.getElementById("chooser-card");
  if (!card) return;

  const panel = document.getElementById("chooser-panel");
  const form = document.getElementById("chooser-form");
  const optionsEl = document.getElementById("chooser-options");
  const questionEl = document.getElementById("chooser-question");
  const hintEl = document.getElementById("chooser-hint");
  const stepLabel = document.getElementById("chooser-step-label");
  const progress = document.getElementById("chooser-progress");
  const progressFill = document.getElementById("chooser-progress-fill");
  const backBtn = document.getElementById("chooser-back");
  const nextBtn = document.getElementById("chooser-next");
  const nextLabel = document.getElementById("chooser-next-label");

  const resultEl = document.getElementById("chooser-result");
  const resultBadge = document.getElementById("result-badge");
  const resultReason = document.getElementById("result-reason");
  const resultTitle = document.getElementById("result-title");
  const resultSummary = document.getElementById("result-summary");
  const resultAnswers = document.getElementById("result-answers");
  const resultTip = document.getElementById("result-tip");
  const resultCta = document.getElementById("result-cta");
  const resultCtaLabel = document.getElementById("result-cta-label");
  const resultOther = document.getElementById("result-other");
  const retakeBtn = document.getElementById("chooser-retake");

  const state = { index: 0, answers: {} };

  function currentQuestion() {
    return QUESTIONS[state.index];
  }

  function syncSelected() {
    const question = currentQuestion();
    const selectedId = state.answers[question.id];
    for (const label of optionsEl.querySelectorAll(".option")) {
      const input = label.querySelector("input");
      const isSelected = Boolean(input && input.value === selectedId);
      label.classList.toggle("is-selected", isSelected);
      const inputEl = label.querySelector("input");
      if (inputEl) inputEl.checked = isSelected;
    }
    nextBtn.disabled = !selectedId;
  }

  function renderQuestion({ focus = false } = {}) {
    const question = currentQuestion();
    const total = QUESTIONS.length;
    const selectedId = state.answers[question.id];

    panel.hidden = false;
    resultEl.hidden = true;
    card.dataset.result = "";

    stepLabel.textContent = `Question ${state.index + 1} of ${total}`;
    progress.setAttribute("aria-valuenow", String(state.index + 1));
    progress.setAttribute("aria-valuetext", `Question ${state.index + 1} of ${total}`);
    progressFill.style.width = `${((state.index + 1) / total) * 100}%`;

    questionEl.textContent = question.prompt;
    hintEl.textContent = question.hint;

    optionsEl.innerHTML = question.options
      .map((option) => {
        const id = `opt-${question.id}-${option.id}`;
        const selected = option.id === selectedId;
        return `
          <label class="option${selected ? " is-selected" : ""}" for="${escapeHtml(id)}">
            <input
              class="option-input"
              type="radio"
              id="${escapeHtml(id)}"
              name="chooser-option"
              value="${escapeHtml(option.id)}"
              ${selected ? "checked" : ""}
            />
            <span class="option-body">
              <span class="option-label">${escapeHtml(option.label)}</span>
              <span class="option-detail">${escapeHtml(option.detail)}</span>
            </span>
            <span class="option-check" aria-hidden="true">${CHECK_ICON}</span>
          </label>`;
      })
      .join("");

    backBtn.disabled = state.index === 0;
    nextBtn.disabled = !selectedId;
    nextLabel.textContent = state.index === total - 1 ? "See my fit" : "Continue";
    nextBtn.setAttribute("aria-label", state.index === total - 1 ? "See my fit" : "Continue");

    if (focus) {
      questionEl.focus({ preventScroll: true });
    }
  }

  function showResult() {
    let result;
    try {
      result = recommend(state.answers);
    } catch (error) {
      console.error("Unable to compute recommendation", error);
      return;
    }

    panel.hidden = true;
    resultEl.hidden = false;
    card.dataset.result = result.product;

    const productIcon = result.product === "teams" ? "users" : "spark";
    resultBadge.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${productIcon}"></use></svg>Best fit · ${escapeHtml(result.productInfo.name)}`;
    resultReason.textContent = result.reason;
    resultTitle.textContent = `Start with ${result.productInfo.fullName}`;
    resultSummary.textContent = result.summary;

    resultAnswers.innerHTML = result.answers
      .map(
        (answer) => `
          <li>
            <span class="result-check" aria-hidden="true">${CHECK_ICON}</span>
            <span>${escapeHtml(answer.short)}</span>
          </li>`,
      )
      .join("");

    resultTip.innerHTML = `<strong>Keep in mind:</strong> ${escapeHtml(result.tip)}`;

    resultCta.href = result.productInfo.url;
    resultCta.setAttribute("aria-label", `${result.productInfo.cta} — opens ${result.productInfo.fullName}`);
    resultCtaLabel.textContent = result.productInfo.cta;

    resultOther.href = result.otherInfo.url;
    resultOther.textContent = `Open ${result.otherInfo.name} instead`;
    resultOther.setAttribute("aria-label", `Open ${result.otherInfo.fullName} instead`);

    resultTitle.focus({ preventScroll: true });
    resultEl.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  optionsEl.addEventListener("change", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.name !== "chooser-option") return;
    const question = currentQuestion();
    state.answers[question.id] = input.value;
    syncSelected();
  });

  backBtn.addEventListener("click", () => {
    if (state.index === 0) return;
    state.index -= 1;
    renderQuestion({ focus: true });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const question = currentQuestion();
    const selected = form.querySelector('input[name="chooser-option"]:checked');
    if (!selected) return;
    state.answers[question.id] = selected.value;

    if (state.index < QUESTIONS.length - 1) {
      state.index += 1;
      renderQuestion({ focus: true });
    } else {
      showResult();
    }
  });

  retakeBtn.addEventListener("click", () => {
    state.index = 0;
    state.answers = {};
    renderQuestion({ focus: true });
    card.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  });

  renderQuestion();
}

function setupProductsMenu() {
  const dropdown = document.getElementById("products-dropdown");
  const toggle = document.getElementById("products-menu-toggle");
  const menu = document.getElementById("products-menu");
  if (!dropdown || !toggle || !menu) return;

  function setOpen(open) {
    menu.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    dropdown.classList.toggle("is-open", open);
  }

  toggle.addEventListener("click", () => setOpen(menu.hidden));

  menu.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
  });

  document.addEventListener("click", (event) => {
    if (menu.hidden) return;
    if (event.target instanceof Node && dropdown.contains(event.target)) return;
    setOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });

  document.addEventListener("focusin", (event) => {
    if (menu.hidden) return;
    if (event.target instanceof Node && !dropdown.contains(event.target)) setOpen(false);
  });
}

function setupMobileMenu() {
  const toggle = document.getElementById("menu-toggle");
  const menu = document.getElementById("mobile-menu");
  if (!toggle || !menu) return;

  function setOpen(open) {
    menu.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    document.body.classList.toggle("menu-open", open);
  }

  toggle.addEventListener("click", () => setOpen(menu.hidden));
  menu.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (menu.hidden) return;
    if (event.target instanceof Node && (menu.contains(event.target) || toggle.contains(event.target))) {
      return;
    }
    setOpen(false);
  });
  if (window.matchMedia) {
    const desktop = window.matchMedia("(min-width: 900px)");
    const onChange = () => {
      if (desktop.matches) setOpen(false);
    };
    if (desktop.addEventListener) desktop.addEventListener("change", onChange);
  }
}

function setupHeader() {
  const header = document.getElementById("site-header");
  if (!header) return;
  const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
}

function markCurrentYear() {
  for (const el of document.querySelectorAll("[data-current-year]")) {
    el.textContent = String(new Date().getFullYear());
  }
}

function setupCopyInstall() {
  const buttons = document.querySelectorAll("[data-copy-install]");
  if (!buttons.length) return;

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // Clipboard permission may be denied; fall through to the textarea path.
      }
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand && document.execCommand("copy");
    area.remove();
    if (!copied) throw new Error("Clipboard unavailable");
  }

  for (const button of buttons) {
    const snippet = button.closest("[data-install-snippet]");
    const commandEl = snippet && snippet.querySelector("[data-install-command]");
    if (!commandEl) continue;
    const label = button.querySelector(".copy-label");

    button.addEventListener("click", async () => {
      try {
        await copyText(commandEl.textContent.trim());
        button.classList.add("is-copied");
        if (label) label.textContent = "Copied";
        window.setTimeout(() => {
          button.classList.remove("is-copied");
          if (label) label.textContent = "Copy";
        }, 1600);
      } catch (error) {
        console.warn("Unable to copy install command; selected it instead", error);
        const selection = window.getSelection && window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(commandEl);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        button.classList.add("is-copy-error");
        if (label) label.textContent = "Press Ctrl/⌘C";
        window.setTimeout(() => {
          button.classList.remove("is-copy-error");
          if (label) label.textContent = "Copy";
        }, 2600);
      }
    });
  }
}

setupChooser();
setupProductsMenu();
setupMobileMenu();
setupHeader();
setupCopyInstall();
markCurrentYear();

export { PRODUCTS };
