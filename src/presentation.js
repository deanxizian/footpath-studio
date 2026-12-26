import { elapsed } from "./model.js";

export const valueText = (value, digits = 1) =>
  Number.isFinite(value) ? value.toFixed(digits) : "—";
export const metricText = (value, metric) =>
  valueText(
    Number.isFinite(value) ? value * (metric.displayScale ?? 1) : null,
    metric.digits,
  );
function signedText(value, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  const text = value.toFixed(digits);
  if (Number(text) === 0) return (0).toFixed(digits);
  return value > 0 ? `+${text}` : text;
}
export const pct = (value) =>
  Number.isFinite(value) ? `${signedText(value)}%` : "—";

export function runStats(activity) {
  const meters = activity?.distance;
  const seconds = activity?.moving_time;
  const hasDistance = Number.isFinite(meters) && meters > 0;
  const hasDuration = Number.isFinite(seconds) && seconds > 0;
  const duration = hasDuration ? Math.round(seconds) : 0;
  const hours = Math.floor(duration / 3600);
  const pace =
    hasDuration && hasDistance ? Math.round((seconds * 1000) / meters) : null;
  return {
    distance: hasDistance ? valueText(meters / 1000, 2) : "—",
    time: !hasDuration
      ? "—"
      : hours
        ? `${hours}:${elapsed(duration % 3600)}`
        : elapsed(duration),
    pace:
      pace !== null
        ? `${Math.floor(pace / 60)}′${String(pace % 60).padStart(2, "0")}″`
        : "—",
  };
}

export function matchingRuns(options, query) {
  const term = query.trim().toLowerCase();
  if (!term) return options;
  const parts = term.match(/^(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})日?$/);
  if (parts) {
    const [, year, month, day] = parts;
    const date = [year, month.padStart(2, "0"), day.padStart(2, "0")]
      .filter(Boolean)
      .join("/");
    return options.filter(({ label }) => label.startsWith(date, year ? 0 : 5));
  }
  const compact = (text) => text.replace(/[\s年月日./:-]/g, "");
  const key = compact(term);
  return options.filter(
    ({ label, name }) =>
      name.toLowerCase().includes(term) ||
      (key && compact(label).includes(key)),
  );
}
