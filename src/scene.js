import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { COLORS, CENTIMETERS_PER_METER, plotPoint } from "./model.js";

const coordinateTick = (value) =>
  Number((value * CENTIMETERS_PER_METER).toFixed(2)).toString();

function disposeGroup(group) {
  group.traverse((o) => {
    o.geometry?.dispose();
    if (o.material) {
      const materials = Array.isArray(o.material) ? o.material : [o.material];
      for (const material of materials) {
        material.map?.dispose();
        material.dispose();
      }
    }
  });
  group.clear();
}

function label(text, position, dimension) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const context = canvas.getContext("2d");
  context.font = "500 44px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#929da9";
  context.fillText(text, 128, 48);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      transparent: true,
    }),
  );
  sprite.position.set(...position);
  sprite.userData.axisLabel = true;
  sprite.userData.isAxisName = /^[XYZ](?: \(cm\))?$/.test(text);
  sprite.userData.dimension = dimension;
  return sprite;
}

export class FootpathScene {
  constructor(container, onInteract) {
    this.container = container;
    this.width = container.clientWidth;
    this.height = container.clientHeight;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#12151a");
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
    this.camera.up.set(0, 0, 1);
    this.labelDirection = new THREE.Vector3();
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute("aria-label", "可旋转的三维足部轨迹");
    this.renderer.domElement.setAttribute("role", "img");
    container.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.minZoom = 0.25;
    this.controls.maxZoom = 15;
    this.onInteract = () => {
      this.view = "free";
      onInteract?.();
    };
    this.controls.addEventListener("start", this.onInteract);
    this.curves = new THREE.Group();
    this.grid = new THREE.Group();
    this.scene.add(this.grid, this.curves);
    this.visibleSides = { 1: true, 2: true };
    this.view = "3d";
    // OrbitControls emits changes during damping, then stops when the view settles.
    this.requestRender = () => {
      if (this.frame != null) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.controls.update();
        this.updateLabelScale();
        this.renderer.render(this.scene, this.camera);
      });
    };
    this.controls.addEventListener("change", this.requestRender);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  resize() {
    this.width = Math.max(1, this.container.clientWidth);
    this.height = Math.max(1, this.container.clientHeight);
    const ratio = this.width / this.height;
    this.camera.left = -ratio * 0.5;
    this.camera.right = ratio * 0.5;
    this.camera.top = 0.5;
    this.camera.bottom = -0.5;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height);
    for (const line of this.curves.children)
      line.material.resolution.set(this.width, this.height);
    this.fit();
    this.requestRender();
  }

  updateLabelScale() {
    this.updateLabelVisibility();
    for (const sprite of this.grid.children) {
      if (!sprite.userData.axisLabel) continue;
      const pixels = sprite.userData.isAxisName
        ? 14
        : this.width < 600
          ? 10
          : 11;
      const height = (pixels * 96) / 44 / (this.height * this.camera.zoom);
      sprite.scale.set((height * 256) / 96, height, 1);
    }
  }

  setData(data, mirror, preserveCamera = false) {
    const box = new THREE.Box3();
    if (data.viewBounds) {
      // Whole-run bounds already include any optional mirror. Reflect Y for display.
      box.setFromPoints(
        [data.viewBounds.min, data.viewBounds.max].map(
          (point) => new THREE.Vector3(...plotPoint(point, 2, false)),
        ),
      );
    }
    disposeGroup(this.curves);
    for (const segment of data.segments) {
      const points = segment.points.map((p) =>
        plotPoint(p, segment.side, mirror),
      );
      if (!data.viewBounds)
        for (const point of points)
          box.expandByPoint(new THREE.Vector3(...point));
      const geometry = new LineGeometry();
      geometry.setPositions(points.flat());
      const material = new LineMaterial({
        color:
          segment.color ?? (segment.side === 1 ? COLORS.left : COLORS.right),
        linewidth: segment.linewidth ?? 2.8,
        transparent: true,
        opacity: segment.opacity ?? 0.96,
        depthTest: false,
        dashed: Boolean(segment.dashed),
        dashSize: 0.018,
        gapSize: 0.012,
      });
      material.resolution.set(this.width, this.height);
      const line = new Line2(geometry, material);
      if (segment.dashed) line.computeLineDistances();
      line.userData.side = segment.side;
      line.visible = this.visibleSides[segment.side];
      line.renderOrder = 5;
      this.curves.add(line);
    }
    // Scrubbing usually changes only the curves. Keep the grid, pan and zoom.
    if (preserveCamera && this.box?.equals(box)) {
      this.requestRender();
      return;
    }
    this.box = box;
    this.center = box.getCenter(new THREE.Vector3());
    disposeGroup(this.grid);
    this.makeGrid();
    this.setView(this.view === "free" ? "3d" : this.view);
  }

  setVisibleSides(sides) {
    this.visibleSides = sides;
    for (const line of this.curves.children)
      line.visible = sides[line.userData.side];
    this.requestRender();
  }

  makeGrid() {
    const b = this.box;
    const extent = Math.max(
      b.max.x - b.min.x,
      b.max.y - b.min.y,
      b.max.z - b.min.z,
    );
    const step = 10 ** Math.floor(Math.log10(extent / 7));
    const gridStep = extent / step > 15 ? step * 2 : step;
    const lower = [b.min.x, b.min.y, Math.min(0, b.min.z)].map(
      (n) => Math.floor(n / gridStep) * gridStep,
    );
    const upper = [b.max.x, b.max.y, b.max.z].map(
      (n) => Math.ceil(n / gridStep) * gridStep,
    );
    // Rounded tick bounds already leave room around the paths.
    // Avoid an extra grid cell that would make camera fitting shrink them.
    const vertices = [];
    const add = (a, c) => vertices.push(...a, ...c);
    for (let x = lower[0]; x <= upper[0] + 1e-8; x += gridStep)
      add([x, lower[1], 0], [x, upper[1], 0]);
    for (let y = lower[1]; y <= upper[1] + 1e-8; y += gridStep)
      add([lower[0], y, 0], [upper[0], y, 0]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices, 3),
    );
    this.grid.add(
      new THREE.LineSegments(
        geometry,
        new THREE.LineBasicMaterial({ color: "#2b323c" }),
      ),
    );
    const line = (start, end) => {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...start),
        new THREE.Vector3(...end),
      ]);
      this.grid.add(
        new THREE.Line(g, new THREE.LineBasicMaterial({ color: "#55616e" })),
      );
    };
    line([lower[0], 0, 0], [upper[0], 0, 0]);
    line([0, lower[1], 0], [0, upper[1], 0]);
    line([0, 0, lower[2]], [0, 0, upper[2] + gridStep * 0.25]);
    this.grid.add(label("X (cm)", [upper[0] + gridStep * 0.3, 0, 0], "x"));
    this.grid.add(label("Y (cm)", [0, upper[1] + gridStep * 0.3, 0], "y"));
    this.grid.add(label("Z (cm)", [0, 0, upper[2] + gridStep * 0.45], "z"));
    for (let z = gridStep; z <= upper[2] + 1e-8; z += gridStep) {
      line([0, 0, z], [gridStep * 0.1, 0, z]);
      this.grid.add(label(coordinateTick(z), [gridStep * 0.36, 0, z], "z"));
    }
    // All three axes use the same coordinate increment.
    for (let x = lower[0]; x <= upper[0] + 1e-8; x += gridStep) {
      this.grid.add(
        label(coordinateTick(x), [x, lower[1] - gridStep * 0.23, 0], "x"),
      );
    }
    for (let y = lower[1]; y <= upper[1] + 1e-8; y += gridStep) {
      if (
        Math.abs(y) > 1e-8 &&
        y >= b.min.y - gridStep * 0.75 &&
        y <= b.max.y + gridStep * 0.75
      )
        this.grid.add(
          label(coordinateTick(y), [upper[0] + gridStep * 0.35, y, 0], "y"),
        );
    }
  }

  updateLabelVisibility() {
    const direction = this.camera.getWorldDirection(this.labelDirection);
    const hidden =
      Math.abs(direction.z) > 0.985
        ? "z"
        : Math.abs(direction.y) > 0.985
          ? "y"
          : Math.abs(direction.x) > 0.985
            ? "x"
            : undefined;
    for (const item of this.grid?.children ?? [])
      if (item.userData.axisLabel)
        item.visible = item.userData.dimension !== hidden;
  }

  setView(view) {
    if (!this.box) return;
    this.view = view;
    // Clear the drag's remaining inertia before applying a fixed projection.
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.camera.up.set(0, 0, 1);
    const offsets = {
      "3d": [-1.8, -1.8, 0.9],
      side: [0, -3, 0],
      back: [-3, 0, 0],
      top: [0, -0.00001, 3],
    };
    const offset = offsets[view] ?? offsets["3d"];
    this.controls.target.copy(this.center);
    this.camera.position.copy(this.center).add(new THREE.Vector3(...offset));
    this.camera.lookAt(this.center);
    this.controls.update();
    this.controls.enableDamping = damping;
    this.fit();
    this.requestRender();
  }

  fit() {
    if (!this.box) return;
    this.camera.zoom = 1;
    this.camera.updateMatrixWorld();
    this.camera.updateProjectionMatrix();
    this.updateLabelVisibility();
    let maxX = 0,
      maxY = 0;
    const padding = this.box.getSize(new THREE.Vector3()).length() * 0.03;
    const box = this.box.clone().expandByScalar(padding);
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const projected = new THREE.Vector3(x, y, z).project(this.camera);
          maxX = Math.max(maxX, Math.abs(projected.x));
          maxY = Math.max(maxY, Math.abs(projected.y));
        }
    // Include visible axis labels so orthographic views keep their ticks in frame.
    for (const item of this.grid.children) {
      if (!item.userData.axisLabel || !item.visible) continue;
      const projected = item.position.clone().project(this.camera);
      maxX = Math.max(maxX, Math.abs(projected.x));
      maxY = Math.max(maxY, Math.abs(projected.y));
    }
    this.camera.zoom = 0.94 / Math.max(maxX, maxY, 0.01);
    this.camera.updateProjectionMatrix();
  }

  copyCamera(source) {
    this.view = source.view;
    const pan = source.controls.target.clone().sub(source.center);
    const offset = source.camera.position.clone().sub(source.controls.target);
    this.controls.target.copy(this.center).add(pan);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.quaternion.copy(source.camera.quaternion);
    this.camera.up.copy(source.camera.up);
    this.camera.zoom = source.camera.zoom;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.removeEventListener("change", this.requestRender);
    this.controls.removeEventListener("start", this.onInteract);
    this.controls.dispose();
    disposeGroup(this.grid);
    disposeGroup(this.curves);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
