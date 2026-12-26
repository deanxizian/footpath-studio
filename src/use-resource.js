import { useEffect, useState } from "react";

// Only expose the result for the active input. A null source skips the request.
export function useResource(source, load) {
  const [result, setResult] = useState(null);
  const current = result?.source === source ? result : null;
  useEffect(() => {
    if (source == null || current) return;
    let active = true;
    async function request() {
      try {
        const data = await load(source);
        if (active) setResult({ source, data });
      } catch (error) {
        if (active)
          setResult({
            source,
            error: error.message || "数据加载失败，请重试。",
          });
      }
    }
    request();
    return () => {
      active = false;
    };
  }, [source, load, current]);

  return {
    data: current?.data,
    error: current?.error,
    retry: () => setResult(null),
  };
}
