import { COLORS, dateText } from "./model.js";
import { representative } from "./trends.js";

// Compare recorded fragments selected with the same rule and speed filter.
// Keeping the source index makes every displayed curve traceable to raw data.
export function buildComparison(current, baseline, currentRows, baselineRows) {
  const segments = [];
  for (const [role, data, rows] of [
    ["baseline", baseline, baselineRows],
    ["current", current, currentRows],
  ]) {
    for (const side of [1, 2]) {
      const sourceIndex = representative(rows, side);
      if (sourceIndex === null) continue;
      const source = data.segments[sourceIndex];
      if (!source || source.side !== side)
        throw new Error("代表片段与原始数据不匹配。");
      segments.push({
        ...source,
        sourceIndex,
        comparisonRole: role,
        color: side === 1 ? COLORS.left : COLORS.right,
        dashed: role === "baseline",
        opacity: role === "baseline" ? 0.55 : 0.98,
        linewidth: role === "baseline" ? 2.2 : 3,
      });
    }
  }
  return {
    ...current,
    segments,
    pointCount: segments.reduce((n, s) => n + s.points.length, 0),
  };
}

export function searchRuns(runs, query) {
  const normalize = (value) =>
    String(value)
      .toLowerCase()
      .replace(/[\/\-\s]/g, "");
  const term = normalize(query.trim());
  return [...runs].reverse().filter((run) => {
    return normalize(
      `${dateText(run.start)} ${run.activity?.name ?? run.title ?? ""}`,
    ).includes(term);
  });
}
