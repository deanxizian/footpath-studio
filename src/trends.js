export const METRICS = [
  { key: "zSpan", label: "Z 轴幅度", unit: "m", digits: 4 },
  { key: "xSpan", label: "X 轴幅度", unit: "m", digits: 4 },
  { key: "ySpan", label: "Y 轴幅度", unit: "m", digits: 4 },
  { key: "groundContactTime", label: "触地时间", unit: "ms", digits: 0 },
  { key: "strideTime", label: "周期时间", unit: "ms", digits: 0 },
];
export const MIN_SAMPLES = 3;
const finite = Number.isFinite;
const positive = (x) => (finite(x) && x > 0 ? x : null);

export function median(values) {
  return percentile(
    values.filter(finite).sort((a, b) => a - b),
    0.5,
  );
}

export function percentile(sorted, probability) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * probability;
  const lo = Math.floor(index),
    hi = Math.ceil(index);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
}

export function deriveRows(data) {
  return data.segments
    .map((segment) => {
      const bounds = [0, 1, 2].map((axis) => {
        let min = Infinity,
          max = -Infinity;
        for (const point of segment.points) {
          min = Math.min(min, point[axis]);
          max = Math.max(max, point[axis]);
        }
        return max - min;
      });
      return {
        index: segment.index,
        side: segment.side,
        time: segment.time,
        elapsed: segment.time - data.start,
        xSpan: bounds[0],
        ySpan: bounds[1],
        zSpan: bounds[2],
        speed: positive(segment.speed),
        groundContactTime: positive(segment.groundContactTime),
        strideTime: positive(segment.strideTime),
      };
    })
    .sort((a, b) => a.time - b.time || a.index - b.index);
}

// Select a real recorded fragment closest to the three coordinate-span medians.
// Each relative deviation has equal weight; no synthetic mean trajectory is drawn.
export function representative(rows, side) {
  const candidates = rows.filter((row) => row.side === side);
  if (candidates.length < MIN_SAMPLES) return null;
  const keys = ["xSpan", "ySpan", "zSpan"];
  const medians = keys.map((key) => median(candidates.map((row) => row[key])));
  let best = null,
    bestScore = Infinity;
  for (const row of candidates) {
    const score = keys.reduce(
      (sum, key, i) =>
        sum + ((row[key] - medians[i]) / (Math.abs(medians[i]) || 1)) ** 2,
      0,
    );
    if (score < bestScore) {
      best = row.index;
      bestScore = score;
    }
  }
  return best;
}
