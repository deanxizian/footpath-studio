import { useMemo } from "react";
import { expandRows } from "./history-model.js";
import { loadRunDetail } from "./site-data.js";
import { useResource } from "./use-resource.js";

export function useAnalysisRun(run, latest) {
  const inline = latest?.id === run.id;
  const request = useResource(latest && !inline ? run : null, loadRunDetail);
  const detail = inline ? latest : request.data;
  const selected = useMemo(() => {
    if (!latest) return run;
    return {
      ...run,
      rows: detail ? expandRows(detail.rows, run.start) : [],
      summary: detail?.summary ?? run.summary,
      trajectory: detail?.trajectory,
    };
  }, [run, detail, latest]);
  return {
    selected,
    ready: !latest || !!detail,
    error: request.error,
    retry: request.retry,
  };
}
