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
