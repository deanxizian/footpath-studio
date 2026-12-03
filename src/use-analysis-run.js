import { useEffect, useMemo, useState } from "react";
import { expandRows } from "./history-model.js";
import { readAnalysisJson } from "./site-data.js";

const emptyRows = [];

export function useAnalysisRun(run, latestDetail) {
  const [loaded, setLoaded] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const url = run.detailUrl;
  useEffect(() => {
    if (!url) return;
    let active = true;
    readAnalysisJson(url)
      .then((detail) => {
        if (
          detail.id !== run.id ||
          !Array.isArray(detail.rows) ||
          !detail.trajectory ||
          !detail.summary
        )
          throw new Error("跑步明细与所选活动不匹配。");
        if (active) setLoaded({ url, detail });
      })
      .catch((error) => {
        if (active)
          setLoaded({ url, error: error.message || "跑步明细加载失败。" });
      });
    return () => {
      active = false;
    };
  }, [url, run.id, attempt]);
  const result = loaded?.url === url ? loaded : null;
  const detail = latestDetail?.id === run.id ? latestDetail : result?.detail;
  const selected = useMemo(() => {
    if (!latestDetail) return run;
    const rows = detail ? expandRows(detail.rows, run.start) : emptyRows;
    return {
      ...run,
      rows,
      eligible: rows,
      summary: detail?.summary ?? run.summary,
      trajectory: detail?.trajectory,
    };
  }, [run, detail, latestDetail]);
  return {
    selected,
    ready: !latestDetail || !!detail,
    error: result?.error,
    retry: () => {
      setLoaded(null);
      setAttempt((n) => n + 1);
    },
  };
}
