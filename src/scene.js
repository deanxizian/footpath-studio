import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { CENTIMETERS_PER_METER, plotPoint } from "./model.js";

const { lerp, smoothstep } = THREE.MathUtils;
const heading = (v) => Math.atan2(v.y, v.x);
const incline = (v) => Math.atan2(v.z, Math.hypot(v.x, v.y));

const coordinateTick = (value) =>
  Number((value * CENTIMETERS_PER_METER).toFixed(2)).toString();

function disposeGroup(group) {
  for (const { geometry, material } of group.children) {
    geometry.dispose();
    material.map?.dispose();
    material.dispose();
  }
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
  // The sprite material tints the text without regenerating its texture.
  context.fillStyle = "#fff";
  context.fillText(text, 128, 48);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      name: "axis-label",
      map: texture,
      depthTest: false,
      transparent: true,
    }),
  );
  sprite.position.set(...position);
  sprite.userData.textWidth = context.measureText(text).width / 44;
  sprite.userData.isAxisName = /^[XYZ](?: \(cm\))?$/.test(text);
  sprite.userData.dimension = dimension;
  return sprite;
}

export class FootpathScene {
  constructor(container, onInteract) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
    this.camera.up.set(0, 0, 1);
    this.labelDirection = new THREE.Vector3();
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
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
    this.motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    this.onInteract = () => {
      this.orbit = null;
      this.view = "free";
      onInteract?.();
    };
    this.controls.addEventListener("start", this.onInteract);
    this.curves = new THREE.Group();
    this.grid = new THREE.Group();
    this.scene.add(this.grid, this.curves);
    this.visibleSides = { 1: true, 2: true };
    this.axesVisible = false;
    this.view = "3d";
    // OrbitControls emits changes during damping, then stops when the view settles.
    this.requestRender = () => {
      if (this.frame != null) return;
      this.frame = requestAnimationFrame((now) => {
        this.frame = null;
        if (this.orbit) this.advanceView(now);
        else this.controls.update();
        if (this.fade) this.advanceEmphasis(now);
        if (this.orbit || this.fade) this.requestRender();
        this.updateLabelScale();
        this.renderer.render(this.scene, this.camera);
      });
    };
    this.controls.addEventListener("change", this.requestRender);
    this.colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
    this.onColorSchemeChange = () =>
      this.setPalette(getComputedStyle(container));
    this.colorScheme.addEventListener("change", this.onColorSchemeChange);
    this.onColorSchemeChange();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  // Read the CSS palette once per theme change, never on drag or animation frames.
  setPalette(style) {
    this.dimOpacity = Number(style.getPropertyValue("--dim-opacity"));
    this.palette = Object.fromEntries(
      ["left", "right", "floor", "axis", "axis-label"].map((name) => [
        name,
        style.getPropertyValue("--" + name).trim(),
      ]),
    );
    this.applyColors(this.grid);
    this.applyColors(this.curves);
    this.paintEmphasis();
    // Repaint without advancing residual OrbitControls damping.
    if (this.box && this.frame == null)
      this.renderer.render(this.scene, this.camera);
  }

  applyColors(group) {
    for (const { material } of group.children) {
      if (material.name) material.color.set(this.palette[material.name]);
    }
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
    if (!this.axesVisible) return;
    this.updateLabelVisibility();
    this.camera.updateMatrixWorld();
    // Near a side view the floor projects onto the curves. Keep its ticks below them.
    const floorOffset =
      15 * (1 - smoothstep(Math.abs(this.labelDirection.z), 0.1, 0.35));
    // Axis names are inserted first. Skip ticks that would cover a label.
    const labels = [];
    for (const sprite of this.grid.children) {
      if (!sprite.isSprite || !sprite.visible) continue;
      const pixels = sprite.userData.isAxisName
        ? 14
        : this.width < 600
          ? 10
          : 11;
      const pos = sprite.position.clone().project(this.camera);
      const textureHeight = (pixels * 96) / 44;
      const offset = sprite.userData.dimension === "z" ? 0 : floorOffset;
      sprite.center.y = 0.5 + offset / textureHeight;
      const x = (pos.x * this.width) / 2,
        y = (pos.y * this.height) / 2 - offset;
      const half = (pixels * sprite.userData.textWidth) / 2 + 3;
      if (
        labels.some(
          (l) => Math.abs(l.x - x) < l.half + half && Math.abs(l.y - y) < 15,
        )
      ) {
        sprite.visible = false;
        continue;
      }
      labels.push({ x, y, half });
      const height = textureHeight / (this.height * this.camera.zoom);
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
      const side = segment.side === 1 ? "left" : "right";
      const material = new LineMaterial({
        name: segment.color == null ? side : "",
        color: segment.color ?? this.palette[side],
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
      line.userData = {
        side: segment.side,
        opacity: material.opacity,
        width: material.linewidth,
      };
      line.visible = this.visibleSides[segment.side];
      line.renderOrder = 5;
      this.curves.add(line);
    }
    this.paintEmphasis();
    // Scrubbing usually changes only the curves. Keep the grid, pan and zoom.
    if (preserveCamera && this.box?.equals(box)) {
      this.requestRender();
      return;
    }
    this.box = box;
    this.center = box.getCenter(new THREE.Vector3());
    this.rebuildGrid();
    if (this.view === "free") {
      const offset = this.camera.position.clone().sub(this.controls.target);
      this.controls.target.copy(this.center);
      this.camera.position.copy(this.center).add(offset);
      this.fit();
      this.requestRender();
    } else this.setView(this.view);
  }

  setVisibleSides(sides) {
    this.visibleSides = sides;
    for (const line of this.curves.children)
      line.visible = sides[line.userData.side];
    this.requestRender();
  }

  setEmphasis(side) {
    const to = side === 1 ? -1 : side === 2 ? 1 : 0;
    const from = this.emphasis ?? 0;
    this.fade = { from, to, start: performance.now() };
    if (!this.motion?.matches || from === to) this.advanceEmphasis(Infinity);
    this.requestRender();
  }

  advanceEmphasis(now) {
    const { from, to, start } = this.fade;
    const t = this.motion?.matches ? smoothstep(now - start, 0, 180) : 1;
    this.emphasis = lerp(from, to, t);
    this.paintEmphasis();
    if (t === 1) this.fade = null;
  }

  paintEmphasis() {
    for (const { material, userData } of this.curves.children) {
      const { side, opacity, width } = userData;
      const strength = (this.emphasis ?? 0) * (side === 1 ? -1 : 1);
      const alpha =
        material.dashed && this.colorScheme.matches
          ? Math.min(1, opacity * 1.16)
          : opacity;
      material.opacity =
        alpha * lerp(1, this.dimOpacity, Math.max(-strength, 0));
      material.linewidth = width + 0.9 * Math.max(strength, 0);
    }
  }

  setAxesVisible(visible) {
    if (this.axesVisible === visible) return;
    this.axesVisible = visible;
    if (!this.box) return;
    this.rebuildGrid();
    this.fit();
    this.requestRender();
  }

  rebuildGrid() {
    disposeGroup(this.grid);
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
    // Let the plain floor extend past the curves. Keep measured axes tight.
    if (!this.axesVisible) {
      for (const axis of [0, 1]) {
        lower[axis] -= 2 * gridStep;
        upper[axis] += 2 * gridStep;
      }
    }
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
        new THREE.LineBasicMaterial({ name: "floor" }),
      ),
    );
    if (this.axesVisible) this.addAxes(lower, upper, gridStep);
    this.applyColors(this.grid);
  }

  addAxes(lower, upper, gridStep) {
    const line = (start, end) => {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...start),
        new THREE.Vector3(...end),
      ]);
      this.grid.add(
        new THREE.Line(g, new THREE.LineBasicMaterial({ name: "axis" })),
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
        y >= this.box.min.y - gridStep * 0.75 &&
        y <= this.box.max.y + gridStep * 0.75
      )
        this.grid.add(
          label(coordinateTick(y), [upper[0] + gridStep * 0.35, y, 0], "y"),
        );
    }
  }

  updateLabelVisibility() {
    if (!this.axesVisible) return;
    const direction = this.camera.getWorldDirection(this.labelDirection);
    const hidden =
      Math.abs(direction.z) > 0.985
        ? "z"
        : Math.abs(direction.y) > 0.985
          ? "y"
          : Math.abs(direction.x) > 0.985
            ? "x"
            : undefined;
    for (const item of this.grid.children)
      if (item.isSprite) item.visible = item.userData.dimension !== hidden;
  }

  setView(view, animate = false) {
    if (!this.box) return;
    const offsets = {
      "3d": [-1.55, -2.15, 0.26],
      side: [0, -3, 0],
      back: [-3, 0, 0],
      top: [0, -0.00001, 3],
    };
    const end = new THREE.Vector3(...(offsets[view] ?? offsets["3d"]));
    const target = this.controls.target.clone();
    const start = this.camera.position.clone().sub(target);
    const bearing = heading(end) - heading(start);
    // Flush drag inertia and orbit along the shorter arc, never through the data.
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = damping;
    this.camera.up.set(0, 0, 1);
    this.orbit = {
      target,
      start,
      end,
      turn: Math.atan2(Math.sin(bearing), Math.cos(bearing)),
      started: performance.now(),
      zoom: this.camera.zoom,
    };
    const smooth = animate && this.motion?.matches && view !== this.view;
    this.view = view;
    this.advanceView(smooth ? this.orbit.started : Infinity);
    this.requestRender();
  }

  advanceView(now) {
    const { target, start, end, turn, started, zoom } = this.orbit;
    const t = this.motion?.matches ? smoothstep(now - started, 0, 440) : 1;
    this.controls.target.lerpVectors(target, this.center, t);
    const angle = heading(start) + turn * t;
    const pitch = lerp(incline(start), incline(end), t);
    const radius = lerp(start.length(), end.length(), t);
    const flat = radius * Math.cos(pitch);
    if (t === 1) {
      this.camera.position.copy(end);
      this.orbit = null;
    } else {
      this.camera.position.set(
        flat * Math.cos(angle),
        flat * Math.sin(angle),
        radius * Math.sin(pitch),
      );
    }
    this.camera.position.add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.fit();
    if (t < 1) {
      this.camera.zoom = Math.min(
        this.camera.zoom,
        lerp(zoom, this.camera.zoom, t),
      );
      this.camera.updateProjectionMatrix();
    }
  }

  fit() {
    if (!this.box) return;
    this.camera.zoom = 1;
    this.camera.updateMatrixWorld();
    this.camera.updateProjectionMatrix();
    this.updateLabelVisibility();
    let maxX = 0,
      maxY = 0;
    const padding =
      this.box.getSize(new THREE.Vector3()).length() *
      (this.axesVisible ? 0.03 : 0.012);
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
      if (!item.isSprite || !item.visible) continue;
      const projected = item.position.clone().project(this.camera);
      maxX = Math.max(
        maxX,
        Math.abs(projected.x) / Math.max(0.5, 1 - 50 / this.width),
      );
      maxY = Math.max(
        maxY,
        Math.abs(projected.y) / Math.max(0.5, 1 - 18 / this.height),
      );
    }
    this.camera.zoom = 0.94 / Math.max(maxX, maxY, 0.01);
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.colorScheme.removeEventListener("change", this.onColorSchemeChange);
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
