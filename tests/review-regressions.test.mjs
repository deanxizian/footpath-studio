import test from "node:test";
import assert from "node:assert/strict";
import { Group, OrthographicCamera, Vector3 } from "three";
import { createDemoRun } from "../src/demo.js";
import { runFromRaw, mergeRuns, defaultTarget } from "../src/history-model.js";
import { FootpathScene } from "../src/scene.js";
import { plotPoint } from "../src/model.js";

test("distinct retained imports remain independently addressable", () => {
  const first = createDemoRun(0);
  const second = structuredClone(first);
  second.segments[0].points.push([0, 0, 0]);
  const runs = mergeRuns(
    [],
    [runFromRaw(first, "first"), runFromRaw(second, "second")],
  );
  assert.equal(runs.length, 2);
  assert.equal(new Set(runs.map((run) => run.id)).size, 2);
  for (const run of runs)
    assert.equal(
      runs.find((candidate) => candidate.id === run.id).data,
      run.data,
    );
});

test("archive defaults retain slow and fast runs without filtering their samples", () => {
  for (const speed of [1.25, 6.75]) {
    const runs = [{ rows: [{ speed }, { speed }, { speed }] }];
    assert.equal(defaultTarget(runs), speed);
  }
});

function palette(
  left = "#ff7b19",
  right = "#2b74ff",
  dim = "0.24",
  floor = "#e6ebfb",
) {
  const colors = {
    "--left": left,
    "--right": right,
    "--dim-opacity": dim,
    "--floor": floor,
  };
  return { getPropertyValue: (key) => colors[key] ?? "" };
}

function comparisonScene() {
  const scene = Object.assign(Object.create(FootpathScene.prototype), {
    camera: new OrthographicCamera(-1, 1, 1, -1, 0.01, 100),
    controls: { target: new Vector3(), update() {}, enableDamping: true },
    curves: new Group(),
    grid: new Group(),
    width: 800,
    height: 500,
    visibleSides: { 1: true, 2: true },
    view: "3d",
    requestRender() {},
    colorScheme: { matches: false },
    renderer: { render() {} },
  });
  scene.setPalette(palette());
  return scene;
}

function comparisonData(min, max) {
  return {
    segments: [{ side: 1, points: [min, max] }],
    viewBounds: { min, max },
  };
}

test("display coordinates match Stryd's Y convention without modifying source points", () => {
  const left = [0.1, -0.04, 0.2];
  const right = [0.1, 0.05, 0.2];
  assert.deepEqual(plotPoint(left, 1, false), [0.1, 0.04, 0.2]);
  assert.deepEqual(plotPoint(right, 2, false), [0.1, -0.05, 0.2]);
  assert.deepEqual(plotPoint(left, 1, true), [0.1, -0.04, 0.2]);
  assert.deepEqual(plotPoint(right, 2, true), [0.1, -0.05, 0.2]);
  assert.deepEqual(left, [0.1, -0.04, 0.2]);
  assert.deepEqual(right, [0.1, 0.05, 0.2]);
});

test("rear view looks forward and places the unmirrored left foot on screen left with Z pointing up", () => {
  const scene = comparisonScene();
  const left = [0, -0.05, 0.1];
  const right = [0, 0.05, 0.1];
  scene.setData(
    {
      segments: [
        { side: 1, points: [[0, 0, 0], left] },
        { side: 2, points: [[0, 0, 0], right] },
      ],
    },
    false,
  );
  scene.setView("back");
  assert.ok(scene.camera.getWorldDirection(new Vector3()).x > 0.99);
  assert.equal(scene.curves.children.length, 2);
  const leftGeometry = scene.curves.children.find(
    (line) => line.userData.side === 1,
  ).geometry;
  const rightGeometry = scene.curves.children.find(
    (line) => line.userData.side === 2,
  ).geometry;
  const leftScreen = new Vector3()
    .fromBufferAttribute(leftGeometry.getAttribute("instanceEnd"), 0)
    .project(scene.camera);
  const rightScreen = new Vector3()
    .fromBufferAttribute(rightGeometry.getAttribute("instanceEnd"), 0)
    .project(scene.camera);
  const groundScreen = new Vector3(
    ...plotPoint([0, left[1], 0], 1, false),
  ).project(scene.camera);
  assert.ok(
    leftScreen.x < rightScreen.x,
    "left foot must appear left of right foot",
  );
  assert.ok(
    leftScreen.y > groundScreen.y,
    "positive Z must point up on screen",
  );
  for (const offset of [
    [-3, 3, 0.6],
    [-3, -3, 0.6],
  ]) {
    scene.camera.position
      .copy(scene.controls.target)
      .add(new Vector3(...offset));
    scene.camera.lookAt(scene.controls.target);
    scene.camera.updateMatrixWorld();
    const leftOblique = new Vector3()
      .fromBufferAttribute(leftGeometry.getAttribute("instanceEnd"), 0)
      .project(scene.camera);
    const rightOblique = new Vector3()
      .fromBufferAttribute(rightGeometry.getAttribute("instanceEnd"), 0)
      .project(scene.camera);
    assert.ok(
      leftOblique.x < rightOblique.x,
      "both rear oblique angles must retain the feet's left/right order",
    );
  }
});

test("scrubbing within fixed bounds preserves a manually positioned camera", () => {
  const scene = comparisonScene();
  const data = comparisonData([-1, -0.1, 0], [0, 0.1, 0.3]);
  scene.setData(data, false, true);
  const grid = scene.grid.children[0];
  scene.setVisibleSides({ 1: false, 2: true });
  scene.view = "free";
  scene.camera.position.set(2, -4, 3);
  scene.camera.zoom = 1.5;
  scene.controls.target.set(0.2, 0.1, 0.3);
  const next = structuredClone(data);
  next.segments[0].points = [
    [-0.6, 0, 0.1],
    [-0.1, 0.1, 0.2],
  ];
  scene.setData(next, false, true);
  assert.equal(scene.grid.children[0], grid);
  assert.equal(scene.curves.children.length, 1);
  assert.equal(scene.curves.children[0].visible, false);
  scene.setVisibleSides({ 1: true, 2: true });
  assert.equal(scene.curves.children[0].visible, true);
  assert.equal(scene.view, "free");
  assert.equal(scene.camera.zoom, 1.5);
  assert.deepEqual(scene.camera.position.toArray(), [2, -4, 3]);
  assert.deepEqual(scene.controls.target.toArray(), [0.2, 0.1, 0.3]);
});

test("changing baseline bounds recenters and fits the complete comparison", () => {
  const scene = comparisonScene();
  scene.view = "side";
  scene.setData(comparisonData([-1, -0.1, 0], [0, 0.1, 0.3]), false, true);
  const initialZoom = scene.camera.zoom;
  for (const [min, max] of [
    [
      [-4, -1, 0],
      [1, 1, 2],
    ],
    [
      [4, 1, 0],
      [9, 3, 2],
    ],
  ]) {
    scene.setData(comparisonData(min, max), false, true);
    assert.equal(scene.view, "side");
    assert.ok(scene.camera.zoom < initialZoom);
    assert.equal(
      scene.controls.target.distanceTo(
        new Vector3(
          ...plotPoint(
            min.map((v, i) => (v + max[i]) / 2),
            2,
            false,
          ),
        ),
      ),
      0,
    );
    for (const x of [min[0], max[0]])
      for (const y of [min[1], max[1]])
        for (const z of [min[2], max[2]]) {
          const projected = new Vector3(
            ...plotPoint([x, y, z], 2, false),
          ).project(scene.camera);
          assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1);
        }
  }
});

test("preset transitions can be redirected mid-orbit and stop precisely on target", () => {
  const scene = comparisonScene();
  scene.motion = { matches: true };
  scene.setData(comparisonData([-1, -0.1, 0], [0, 0.1, 0.3]), false);
  scene.setView("side");
  const start = scene.camera.position.clone();
  scene.setView("back", true);
  assert.ok(scene.camera.position.distanceTo(start) < 1e-6);
  scene.advanceView(scene.orbit.started + 220);
  const mid = scene.camera.position.clone();
  assert.ok(mid.x < scene.center.x && mid.y < scene.center.y);
  assert.ok(Math.abs(mid.distanceTo(scene.center) - 3) < 1e-6);
  scene.setView("top", true);
  assert.ok(scene.camera.position.distanceTo(mid) < 1e-6);
  scene.advanceView(scene.orbit.started + 500);
  assert.equal(scene.orbit, null);
  assert.ok(scene.camera.getWorldDirection(new Vector3()).z < -0.999);
  scene.motion.matches = false;
  scene.setView("back", true);
  assert.equal(scene.orbit, null);
  assert.ok(scene.camera.getWorldDirection(new Vector3()).x > 0.999);
});

test("linked emphasis preserves hidden curves, restores weights and respects reduced motion", () => {
  const scene = comparisonScene();
  const data = comparisonData([-1, -0.1, 0], [0, 0.1, 0.3]);
  data.segments.push({
    ...data.segments[0],
    side: 2,
    dashed: true,
    opacity: 0.48,
  });
  scene.setData(data, false);
  scene.setVisibleSides({ 1: true, 2: false });
  const [a, b] = scene.curves.children;
  const original = a.material.linewidth;
  scene.motion = { matches: true };
  scene.setEmphasis(1);
  scene.advanceEmphasis(scene.fade.start + 85);
  assert.ok(b.material.opacity > 0 && b.material.opacity < 0.48);
  assert.ok(a.material.linewidth > original);
  scene.advanceEmphasis(scene.fade.start + 185);
  assert.equal(scene.fade, null);
  assert.equal(b.visible, false);
  scene.motion.matches = false;
  scene.setEmphasis(0);
  assert.equal(scene.fade, null);
  assert.equal(a.material.linewidth, original);
  assert.equal(b.material.opacity, 0.48);
  assert.equal(b.visible, false);
});

test("theme changes retint existing curves without resetting view, selection or custom colors", () => {
  const scene = comparisonScene();
  const data = comparisonData([-1, -0.1, 0], [0, 0.1, 0.3]);
  data.segments.push(
    { ...data.segments[0], side: 2 },
    { ...data.segments[0], color: "#246810" },
  );
  scene.setData(data, false);
  scene.setView("side");
  scene.setEmphasis(1);
  const [left, right, custom] = scene.curves.children;
  const position = scene.camera.position.clone();
  const zoom = scene.camera.zoom;
  const grid = scene.grid.children[0];
  scene.setPalette(palette("#ffaa77", "#88bbff", "0.54", "#303641"));
  assert.equal(grid.material.color.getHexString(), "303641");
  assert.equal(left.material.color.getHexString(), "ffaa77");
  assert.equal(right.material.color.getHexString(), "88bbff");
  assert.equal(custom.material.color.getHexString(), "246810");
  assert.equal(right.material.opacity, right.userData.opacity * 0.54);
  scene.setPalette(palette("#ee6600"));
  assert.equal(left.material.color.getHexString(), "ee6600");
  assert.equal(right.material.opacity, right.userData.opacity * 0.24);
  assert.equal(scene.curves.children[0], left);
  assert.equal(scene.camera.zoom, zoom);
  assert.deepEqual(scene.camera.position, position);
});
