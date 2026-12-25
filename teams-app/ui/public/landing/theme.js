(() => {
  "use strict";

  const STORAGE_KEY = "workforce24-theme";
  const PREFS = ["system", "light", "dark"];
  const media = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  function read() {
    try {
      const value = window.localStorage.getItem(STORAGE_KEY);
      return PREFS.includes(value) ? value : "system";
    } catch {
      return "system";
    }
  }

  function resolve(pref) {
    if (pref === "light" || pref === "dark") return pref;
    return media && media.matches ? "dark" : "light";
  }

  function apply(pref) {
    const next = PREFS.includes(pref) ? pref : "system";
    const resolved = resolve(next);
    document.documentElement.dataset.themePref = next;
    document.documentElement.dataset.colorScheme = resolved;
    return resolved;
  }

  apply(read());

  window.Workforce24Theme = { STORAGE_KEY, PREFS, read, resolve, apply, media };
})();
