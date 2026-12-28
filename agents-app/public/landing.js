(() => {
  "use strict";

  const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  /* Header scroll state */
  const header = document.getElementById("site-header");
  if (header) {
    const syncHeader = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
    syncHeader();
    window.addEventListener("scroll", syncHeader, { passive: true });
  }

  /* Mobile menu */
  const menuToggle = document.getElementById("menu-toggle");
  const mobileMenu = document.getElementById("mobile-menu");
  if (menuToggle && mobileMenu) {
    const setMenu = (open) => {
      menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
      menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      mobileMenu.hidden = !open;
    };

    menuToggle.addEventListener("click", () => {
      setMenu(menuToggle.getAttribute("aria-expanded") !== "true");
    });

    mobileMenu.addEventListener("click", (event) => {
      if (event.target.closest("a")) setMenu(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menuToggle.getAttribute("aria-expanded") === "true") {
        setMenu(false);
        menuToggle.focus();
      }
    });

    if (window.matchMedia) {
      const desktop = window.matchMedia("(min-width: 1025px)");
      const onChange = () => {
        if (desktop.matches) setMenu(false);
      };
      if (desktop.addEventListener) desktop.addEventListener("change", onChange);
      else if (desktop.addListener) desktop.addListener(onChange);
    }
  }

  /* Pricing interval toggle (monthly / quarterly / annual) */
  const billingIntervals = ["monthly", "quarterly", "annual"];
  const billingButtons = Array.from(document.querySelectorAll("[data-billing-interval]"));
  const setBillingInterval = (interval) => {
    const selected = billingIntervals.includes(interval) ? interval : "annual";
    billingButtons.forEach((btn) => {
      const on = btn.dataset.billingInterval === selected;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    billingIntervals.forEach((name) => {
      document.querySelectorAll(`[data-price-${name}]`).forEach((el) => {
        el.hidden = name !== selected;
      });
    });
    document.querySelectorAll("[data-interval-note]").forEach((el) => {
      el.hidden = el.dataset.intervalNote !== selected;
    });
    document.querySelectorAll("[data-plan-cta]").forEach((link) => {
      const plan = link.dataset.plan || "agents";
      link.setAttribute(
        "href",
        `/signup?plan=${encodeURIComponent(plan)}&interval=${encodeURIComponent(selected)}`,
      );
      link.dataset.interval = selected;
    });
  };
  billingButtons.forEach((btn) => {
    btn.addEventListener("click", () => setBillingInterval(btn.dataset.billingInterval));
  });
  // Annual billing is the default; users opt into quarterly or monthly explicitly.
  const requestedInterval = new URLSearchParams(location.search).get("interval");
  const initialInterval = billingIntervals.includes(requestedInterval) ? requestedInterval : "annual";
  setBillingInterval(initialInterval);

  /* Accessible tab lists (demo tasks and comparison views) */
  const setupTabs = (tabs, panels, tabKey, panelKey) => {
    if (!tabs.length || !panels.length) return;
    const selectTab = (key, focusTab) => {
      tabs.forEach((tab) => {
        const active = tab.dataset[tabKey] === key;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", active ? "true" : "false");
        tab.tabIndex = active ? 0 : -1;
        if (active && focusTab) tab.focus();
      });
      panels.forEach((panel) => {
        const active = panel.dataset[panelKey] === key;
        panel.classList.toggle("is-active", active);
        panel.hidden = !active;
      });
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectTab(tab.dataset[tabKey], false));
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        let next = index;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        selectTab(tabs[next].dataset[tabKey], true);
      });
    });
  };

  /* "Try a task" demo tabs on the How it works section */
  setupTabs(
    Array.from(document.querySelectorAll("[data-demo-tab]")),
    Array.from(document.querySelectorAll("[data-demo-panel]")),
    "demoTab",
    "demoPanel",
  );

  /* Pricing / feature comparison tabs in the compare card */
  setupTabs(
    Array.from(document.querySelectorAll("[data-compare-tab]")),
    Array.from(document.querySelectorAll("[data-compare-panel]")),
    "compareTab",
    "comparePanel",
  );

  /* "Four simple steps": loop through 1-4 every 5s, click a step to review it */
  const stepTabs = Array.from(document.querySelectorAll("[data-step-tab]"));
  const stepPanels = Array.from(document.querySelectorAll("[data-step-panel]"));
  const howGrid = document.querySelector(".how-grid");
  const STEP_INTERVAL = 5000;

  if (stepTabs.length && stepPanels.length && howGrid) {
    const prefersReducedStepMotion = Boolean(reduceMotion && reduceMotion.matches);
    let activeStep = stepTabs[0].dataset.stepTab;
    let stepTimer = null;
    let sectionVisible = false;
    let pointerPaused = false;
    let progressRunning = false;
    howGrid.classList.toggle("is-static", prefersReducedStepMotion);
    howGrid.classList.toggle("is-paused", prefersReducedStepMotion);

    const canAutoplay = () =>
      !prefersReducedStepMotion && sectionVisible && !pointerPaused && !document.hidden;

    const stopStepTimer = () => {
      if (stepTimer !== null) window.clearTimeout(stepTimer);
      stepTimer = null;
      progressRunning = false;
      howGrid.classList.add("is-paused");
    };

    const restartStepProgress = (tab) => {
      const progress = tab ? tab.querySelector(".step-progress") : null;
      if (!progress) return;
      progress.style.animation = "none";
      // Force reflow so the progress bar animation restarts cleanly.
      void progress.offsetWidth;
      progress.style.animation = "";
    };

    const selectStep = (key, focusTab) => {
      activeStep = key;
      stepTabs.forEach((tab) => {
        const on = tab.dataset.stepTab === key;
        tab.classList.toggle("is-active", on);
        tab.setAttribute("aria-selected", on ? "true" : "false");
        tab.tabIndex = on ? 0 : -1;
        if (on && focusTab) tab.focus();
      });
      stepPanels.forEach((panel) => {
        const on = panel.dataset.stepPanel === key;
        panel.classList.toggle("is-active", on);
        panel.hidden = !on;
      });
      progressRunning = false;
      restartStepProgress(stepTabs.find((tab) => tab.dataset.stepTab === key));
      scheduleStep();
    };

    const scheduleStep = () => {
      if (stepTimer !== null) window.clearTimeout(stepTimer);
      stepTimer = null;
      if (!canAutoplay()) {
        stopStepTimer();
        return;
      }
      const resumed = !progressRunning;
      howGrid.classList.remove("is-paused");
      progressRunning = true;
      if (resumed) {
        restartStepProgress(stepTabs.find((tab) => tab.dataset.stepTab === activeStep));
      }
      stepTimer = window.setTimeout(() => {
        const index = stepTabs.findIndex((tab) => tab.dataset.stepTab === activeStep);
        const nextTab = stepTabs[(index + 1) % stepTabs.length];
        selectStep(nextTab.dataset.stepTab, false);
      }, STEP_INTERVAL);
    };

    stepTabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectStep(tab.dataset.stepTab, false));
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) {
          return;
        }
        event.preventDefault();
        let next = index;
        if (event.key === "ArrowDown" || event.key === "ArrowRight") {
          next = (index + 1) % stepTabs.length;
        }
        if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
          next = (index - 1 + stepTabs.length) % stepTabs.length;
        }
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = stepTabs.length - 1;
        selectStep(stepTabs[next].dataset.stepTab, true);
      });
    });

    /* Pause while the visitor is hovering over the steps or example card. */
    howGrid.addEventListener("pointerenter", () => {
      pointerPaused = true;
      stopStepTimer();
    });
    howGrid.addEventListener("pointerleave", () => {
      pointerPaused = false;
      scheduleStep();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopStepTimer();
      else scheduleStep();
    });

    if (!prefersReducedStepMotion) {
      if ("IntersectionObserver" in window) {
        const stepObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              sectionVisible = entry.isIntersecting;
              if (sectionVisible) scheduleStep();
              else stopStepTimer();
            }
          },
          { threshold: 0.25 },
        );
        stepObserver.observe(howGrid);
      } else {
        sectionVisible = true;
        scheduleStep();
      }
    }
  }

  /* Reveal sections on scroll */
  const revealNodes = document.querySelectorAll(".reveal");
  if (revealNodes.length) {
    if (reduceMotion && reduceMotion.matches) {
      revealNodes.forEach((node) => node.classList.add("is-visible"));
    } else if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const node = entry.target;
            const siblings = Array.from(node.parentElement ? node.parentElement.children : []);
            const position = Math.max(0, siblings.indexOf(node));
            const delayMs = Math.min(position, 7) * 55;
            node.style.transitionDelay = `${delayMs}ms`;
            node.classList.add("is-visible");
            // Clear the stagger once the reveal finishes so hover transitions are not delayed.
            window.setTimeout(() => {
              node.style.transitionDelay = "";
            }, delayMs + 700);
            observer.unobserve(node);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
      );
      revealNodes.forEach((node) => observer.observe(node));
    } else {
      revealNodes.forEach((node) => node.classList.add("is-visible"));
    }
  }

  /* Footer year */
  const year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
