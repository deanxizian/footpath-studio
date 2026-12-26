import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { loadRunData } from "./history-model.js";
import { RunOverview } from "./RunOverview.jsx";
import { Icon, Segments } from "./StudioControls.jsx";
import { FootpathScene } from "./scene.js";
import {
  baselineTrajectories,
  comparisonTrajectories,
  runTrajectories,
  trajectoryBounds,
} from "./trajectory-model.js";

const referenceUrl = import.meta.env.VITE_TRAJECTORY_REFERENCE_URL;
let referencePromise;
function loadReferences() {
  referencePromise ??= fetch(referenceUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error("基准轨迹加载失败");
      const data = await response.json();
      if (data.format !== "footpath-trajectory-references-v1" || !data.runs)
        throw new Error("基准轨迹格式无效");
      return data.runs;
    })
    .catch((error) => {
      referencePromise = null;
      throw error;
    });
  return referencePromise;
}

function TrajectoryCanvas({
  data,
  emphasis,
  mirror,
  axes,
  sides,
  view,
  onFreeView,
}) {
  const host = useRef(null),
    scene = useRef(null);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      scene.current = new FootpathScene(host.current, onFreeView);
    } catch {
      setError("三维视图需要支持 WebGL 2 的浏览器。");
    }
    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
  }, [onFreeView]);
  useEffect(() => {
    if (!scene.current || !data.segments.length) return;
    scene.current.setData(data, mirror, true);
  }, [data, mirror]);
  useEffect(() => {
    scene.current?.setVisibleSides(sides);
  }, [sides]);
  useEffect(() => {
    scene.current?.setEmphasis(sides[emphasis] ? emphasis : 0);
  }, [emphasis, sides]);
  useEffect(() => {
    scene.current?.setAxesVisible(axes);
  }, [axes]);
  useEffect(() => {
    if (view !== "free") scene.current?.setView(view, true);
  }, [view]);
  return (
    <div
      ref={host}
      className="trajectory-canvas"
      data-testid="trajectory-canvas"
      data-view={view}
      data-mirror={mirror}
      data-axes={axes}
      data-current-curves={
        data.segments.filter((s) => s.comparisonRole === "current").length
      }
      data-baseline-curves={
        data.segments.filter((s) => s.comparisonRole === "baseline").length
      }
      data-curve-signature={data.segments
        .filter((s) => s.comparisonRole === "current")
        .map((s) => s.points[50].join(","))
        .join(";")}
    >
      {error && (
        <p className="trajectory-message" role="alert">
          {error}
        </p>
      )}
      {!sides[1] && !sides[2] && (
        <p className="trajectory-message">点击下方「左脚」或「右脚」显示轨迹</p>
      )}
    </div>
  );
}

export default function TrajectoryPanel({
  emphasis,
  selected,
  baseline,
  allRuns,
  stage,
  detailError,
  retryDetail,
  children,
}) {
  const [loaded, setLoaded] = useState(null);
  const [references, setReferences] = useState(null);
  const [errors, setErrors] = useState({});
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState("3d");
  const [axes, setAxes] = useState(false);
  const [mirror, setMirror] = useState(false);
  const [sides, setSides] = useState({ 1: true, 2: true });
  const onFreeView = useCallback(() => setView("free"), []);
  useEffect(() => {
    if (stage.fullRange) return;
    let active = true;
    setErrors((previous) => ({ ...previous, current: "" }));
    loadRunData(selected)
      .then((data) => {
        if (active) setLoaded({ id: selected.id, data });
      })
      .catch((error) => {
        if (active)
          setErrors((previous) => ({ ...previous, current: error.message }));
      });
    return () => {
      active = false;
    };
  }, [selected, stage.fullRange, retry]);
  const hasPublishedBaseline = !!baseline.trajectory;
  useEffect(() => {
    if (hasPublishedBaseline) return;
    let active = true;
    setErrors((previous) => ({ ...previous, reference: "" }));
    const promise = referenceUrl
      ? loadReferences()
      : Promise.resolve(
          Object.fromEntries(
            allRuns.map((run) => [
              run.id,
              runTrajectories(run.data, run.eligible, run.summary),
            ]),
          ),
        );
    promise
      .then((value) => {
        if (active) setReferences(value);
      })
      .catch((error) => {
        if (active)
          setErrors((previous) => ({ ...previous, reference: error.message }));
      });
    return () => {
      active = false;
    };
  }, [allRuns, hasPublishedBaseline, retry]);
  const data = loaded?.id === selected.id ? loaded.data : null;
  const whole = selected.trajectory ?? references?.[selected.id];
  const current = useMemo(
    () =>
      stage.fullRange
        ? whole
        : data
          ? runTrajectories(data, stage.rows, selected.summary)
          : null,
    [data, stage, selected.summary, whole],
  );
  const reference = useMemo(
    () =>
      baseline.trajectory ??
      (references ? baselineTrajectories(baseline.runs, references) : null),
    [baseline, references],
  );
  const bounds = useMemo(
    () => trajectoryBounds(whole, reference),
    [whole, reference],
  );
  const comparison = useMemo(
    () => comparisonTrajectories(current, reference, bounds, mirror),
    [current, reference, bounds, mirror],
  );
  const count = reference ? `${reference[1].n} / ${reference[2].n}` : "…";
  const error =
    detailError || (!stage.fullRange && errors.current) || errors.reference;
  return (
    <section
      className="studio-trajectory studio-panel"
      aria-label="三维轨迹对比"
    >
      <RunOverview key={selected.id} activity={selected.activity} />
      <div
        className="trajectory-plot"
        aria-busy={!error && (!current || !reference)}
      >
        {comparison.segments.length > 0 && (
          <TrajectoryCanvas
            emphasis={emphasis}
            data={comparison}
            mirror={mirror}
            axes={axes}
            sides={sides}
            view={view}
            onFreeView={onFreeView}
          />
        )}
        {!current && !error && (
          <p className="trajectory-message" role="status">
            正在加载本次轨迹…
          </p>
        )}
        {current && !current[1]?.points && !current[2]?.points && (
          <p className="trajectory-message" role="status">
            {stage.rows.length ? "这段轨迹数据不足" : "此公里区间没有轨迹片段"}
          </p>
        )}
        {error && (
          <div className="trajectory-message" role="alert">
            {error}
            <button
              onClick={detailError ? retryDetail : () => setRetry((n) => n + 1)}
            >
              重试
            </button>
          </div>
        )}
      </div>
      <div className="trajectory-legend">
        {[1, 2].map((side) => (
          <button
            key={side}
            className={`foot-dot ${side === 1 ? "foot-left" : "foot-right"}`}
            data-foot={side}
            aria-pressed={sides[side]}
            title={`${sides[side] ? "隐藏" : "显示"}${side === 1 ? "左脚" : "右脚"}轨迹`}
            onClick={() =>
              setSides((previous) => ({ ...previous, [side]: !previous[side] }))
            }
          >
            {side === 1 ? "左脚" : "右脚"}
          </button>
        ))}
        <span>
          <i />
          {stage.fullRange ? "本次" : "这段"}
        </span>
        <span title={`近 ${baseline.label}，左脚 / 右脚 ${count}`}>
          <i className="dashed" />
          均值
          {!reference && !error && " · 加载中"}
        </span>
      </div>
      <div className="trajectory-tools">
        <Segments
          label="轨迹视角"
          options={[
            ["3d", "3D"],
            ["side", "侧面"],
            ["back", "后方"],
            ["top", "俯视"],
          ]}
          value={view}
          onChange={setView}
        />
        <div className="trajectory-options" role="group" aria-label="轨迹设置">
          <button
            aria-label="显示坐标轴"
            aria-pressed={axes}
            onClick={() => setAxes(!axes)}
          >
            <Icon name="axes" /> 坐标轴
          </button>
          <button aria-pressed={mirror} onClick={() => setMirror(!mirror)}>
            <Icon name="mirror" /> 镜像左脚
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}
