// 13c-lander-examples.js — Interactive tab switchers on the onboarding lander
// (example teams + how-your-team-works building blocks).
(() => {
  function wireTabs(root, tabAttr, panelAttr) {
    if (!root) return;
    const tabSelector = `[${tabAttr}]`;
    const tabs = [...root.querySelectorAll(tabSelector)];
    const panels = [...root.querySelectorAll(`[${panelAttr}]`)];
    if (!tabs.length || !panels.length) return;

    function activate(key) {
      for (const tab of tabs) {
        const active = tab.getAttribute(tabAttr) === key;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      }
      for (const panel of panels) {
        const active = panel.getAttribute(panelAttr) === key;
        panel.hidden = !active;
      }
    }

    root.addEventListener("click", (event) => {
      const tab = event.target instanceof Element ? event.target.closest(tabSelector) : null;
      if (!tab || !root.contains(tab)) return;
      activate(tab.getAttribute(tabAttr) || "");
    });

    root.addEventListener("keydown", (event) => {
      const tab = event.target instanceof Element ? event.target.closest(tabSelector) : null;
      if (!tab || !root.contains(tab)) return;
      const visible = tabs.filter((item) => !item.hidden);
      const index = visible.indexOf(tab);
      if (index < 0) return;
      let nextIndex = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % visible.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        nextIndex = (index - 1 + visible.length) % visible.length;
      } else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = visible.length - 1;
      if (nextIndex < 0) return;
      event.preventDefault();
      const next = visible[nextIndex];
      activate(next.getAttribute(tabAttr) || "");
      next.focus();
    });

    return { activate, tabAttr };
  }

  function wireTypeFilter(root, tabsCtl, filterAttr, typeAttr) {
    if (!root || !tabsCtl) return;
    const select = root.querySelector(`select[${filterAttr}]`);
    if (!select) return;
    const tabButtons = [...root.querySelectorAll(`[${tabsCtl.tabAttr}]`)];
    const applyTypeFilter = (type) => {
      for (const tab of tabButtons) {
        tab.hidden = Boolean(type) && tab.getAttribute(typeAttr) !== type;
      }
      if (type) {
        const current = tabButtons.find((tab) => tab.classList.contains("is-active"));
        if (!current || current.hidden) {
          const first = tabButtons.find((tab) => !tab.hidden);
          if (first) tabsCtl.activate(first.getAttribute(tabsCtl.tabAttr) || "");
        }
      }
    };
    select.addEventListener("change", () => {
      applyTypeFilter(select.value);
    });
  }

  const exampleRoot = document.querySelector(".lander-example");
  if (exampleRoot) {
    exampleRoot.addEventListener("click", (event) => {
      const build = event.target instanceof Element ? event.target.closest("[data-lander-example-build]") : null;
      if (!build || !exampleRoot.contains(build)) return;
      event.preventDefault();
      if (typeof openMemberWizard === "function") openMemberWizard();
    });
    wireTabs(exampleRoot, "data-lander-example-tab", "data-lander-example-panel");
  }

  const howRoot = document.querySelector(".lander-how");
  wireTabs(howRoot, "data-lander-how-tab", "data-lander-how-panel");
  const hireRoot = howRoot?.querySelector(".lander-how-hire");
  const hireTabs = wireTabs(hireRoot, "data-lander-member-tab", "data-lander-member-panel");
  wireTypeFilter(hireRoot, hireTabs, "data-lander-member-type-filter", "data-lander-member-type");
  wireTabs(howRoot?.querySelector(".lander-how-apps"), "data-lander-app-tab", "data-lander-app-panel");
  const wfRoot = howRoot?.querySelector(".lander-wf");
  const wfTabs = wireTabs(howRoot?.querySelector(".lander-wf"), "data-lander-wf-tab", "data-lander-wf-panel");
  wireTypeFilter(wfRoot, wfTabs, "data-lander-wf-type-filter", "data-lander-wf-type");
  const exeRoot = howRoot?.querySelector(".lander-exe");
  const exeTabs = wireTabs(howRoot?.querySelector(".lander-exe"), "data-lander-exe-tab", "data-lander-exe-panel");
  wireTypeFilter(exeRoot, exeTabs, "data-lander-exe-type-filter", "data-lander-exe-type");
})();
