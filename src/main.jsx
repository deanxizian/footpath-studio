import React from "react";
import { useResource } from "./use-resource.js";
import { createRoot } from "react-dom/client";
import { Brand } from "./StudioControls.jsx";
import { loadHistory } from "./site-data.js";
import { createDemoSession } from "./demo.js";
import "./analysis.css";

const source =
  import.meta.env.VITE_LOCAL_ARCHIVE || import.meta.env.VITE_PUBLISHED_HISTORY
    ? "archive"
    : "demo";

async function start() {
  // Start the catalog request while the browser loads Three.js and the charts.
  const [{ default: App }, history] = await Promise.all([
    import("./App.jsx"),
    source === "demo" ? createDemoSession().history : loadHistory(),
  ]);
  return { App, history };
}

function Studio() {
  const { data, error, retry } = useResource(source, start);
  if (data) return <data.App history={data.history} source={source} />;
  return (
    <main className="studio-loading">
      <Brand />
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button onClick={retry}>重试</button>
        </>
      ) : (
        <p role="status">正在加载跑步记录…</p>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(<Studio />);
