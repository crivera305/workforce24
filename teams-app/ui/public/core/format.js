export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatCallSecs(secs) {
  if (secs === null || secs === undefined || !Number.isFinite(Number(secs))) return "—";
  const total = Math.max(0, Math.round(Number(secs)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function formatCallClockOffset(secs) {
  if (secs === null || secs === undefined || !Number.isFinite(Number(secs))) return "--:--";
  const total = Math.max(0, Math.round(Number(secs)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatCallTimestamp(unixSecs) {
  if (!unixSecs || !Number.isFinite(Number(unixSecs))) return "";
  try {
    return new Date(Number(unixSecs) * 1000).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function formatShortDate(raw) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function normalizeDialNumber(raw) {
  const trimmed = String(raw || "").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!trimmed) return "";
  if (!trimmed.startsWith("+") && digits.length === 10) {
    return `+1${digits}`;
  }
  if (!trimmed.startsWith("+") && digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  return `+${digits}`;
}
