import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import type { Matrix } from "ml-matrix";
import { Point3D } from "../core/Types";
import { ReferenceObject } from "../core/ReferenceObject";
import { poseFromProjection, pixelRay, type CameraPose } from "../core/CameraPose";
import { ViewCube } from "./view_cube";
import { settings, actionForKey, isTypingTarget, keyLabel, axisColors, type VizAction } from "../core/Settings";

export interface VisualizerData {
	// One entry per master frame, null where no position could be triangulated
	result: (Point3D | null)[];
	// Time of each result entry, relative to the trimmed start (seconds)
	times: number[];
	// Trimmed range of result entries to play
	range: { startFrame: number; endFrame: number };
	referenceObject: ReferenceObject | null;
	// Projection matrix of Camera A and B (null when unavailable)
	projections: (Matrix | null)[];
}

// Keybindings, frame step, colors and navigation sensitivity come from the Settings store
const frameStep = () => settings.get("frameStep");

interface Frame {
	t: number;
	p: THREE.Vector3 | null;
}

interface BallState {
	visible: boolean;
	pos: THREE.Vector3;
	ghost: boolean;
	note: string;
	speed: number | null;
	speedEstimated: boolean;
}

interface CameraGizmo {
	name: string;
	pose: CameraPose;
	group: THREE.Group;
	pick: THREE.Mesh;
	marker: THREE.Mesh;
}

interface CameraAnim {
	fromPos: THREE.Vector3;
	fromTarget: THREE.Vector3;
	fromUp: THREE.Vector3;
	fromFov: number;
	toPos: THREE.Vector3;
	toTarget: THREE.Vector3;
	toUp: THREE.Vector3;
	toFov: number;
	start: number;
	done?: () => void;
}

const Z_UP = new THREE.Vector3(0, 0, 1);
const animMs = () => (settings.get("reduceMotion") ? 0 : 450);
const AXIS_WIDTH_PX = 2.5;
const AXIS_OPACITY = 0.75;
const AXIS_NEG_OPACITY = 0.2;
const TRAIL_PLAYED_WIDTH_PX = 2;
const TRAIL_UPCOMING_WIDTH_PX = 2.5;
const TRAIL_GAP_WIDTH_PX = 1.5;
const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];
const FOV_MIN = 15;
const FOV_MAX = 120;

export class Visualizer3D {
	private root = document.getElementById("Visualizer3D") as HTMLDivElement;
	private viewport = document.getElementById("viz-viewport") as HTMLDivElement;
	private panel = document.getElementById("viz-panel") as HTMLDivElement;
	private chip = document.getElementById("viz-chip") as HTMLDivElement;
	private radiusInput = document.getElementById("viz-radius") as HTMLInputElement;
	private colorInput = document.getElementById("viz-color") as HTMLInputElement;
	private interpBtn = document.getElementById("viz-interp") as HTMLButtonElement;
	private followBtn = document.getElementById("viz-follow") as HTMLButtonElement;
	private speedSelect = document.getElementById("viz-speed") as HTMLSelectElement;
	private fovInput = document.getElementById("viz-fov") as HTMLInputElement;
	private fovLabel = document.getElementById("viz-fov-value") as HTMLSpanElement;
	private track = document.getElementById("viz-track") as HTMLDivElement;
	private trackCanvas = this.track.querySelector("canvas") as HTMLCanvasElement;
	private playhead = this.track.querySelector(".playhead") as HTMLDivElement;
	private playBtn = this.root.querySelector(".viz-player .play") as HTMLButtonElement;
	private timeLabel = this.root.querySelector(".viz-player .time") as HTMLDivElement;
	private frameLabel = this.root.querySelector(".viz-player .frame") as HTMLDivElement;
	private hud = {
		t: document.getElementById("viz-hud-t") as HTMLSpanElement,
		x: document.getElementById("viz-hud-x") as HTMLSpanElement,
		y: document.getElementById("viz-hud-y") as HTMLSpanElement,
		z: document.getElementById("viz-hud-z") as HTMLSpanElement,
		speed: document.getElementById("viz-hud-speed") as HTMLSpanElement,
		note: document.getElementById("viz-hud-note") as HTMLParagraphElement,
	};
	private hudCache = new Map<HTMLElement, string>();

	// three.js
	private renderer = new THREE.WebGLRenderer({ antialias: true });
	private scene = new THREE.Scene();
	private camera = new THREE.PerspectiveCamera(settings.get("vizDefaultFov"), 1, 0.01, 1000);
	private controls: OrbitControls;
	private viewCube: ViewCube;
	private raycaster = new THREE.Raycaster();

	private layers: Record<string, THREE.Group> = {
		target: new THREE.Group(),
		reference: new THREE.Group(),
		axes: new THREE.Group(),
		grid: new THREE.Group(),
		trail: new THREE.Group(),
		drop: new THREE.Group(),
		cameras: new THREE.Group(),
	};
	private ballMaterial = new THREE.MeshStandardMaterial({ color: 0x3bbb8e, roughness: 0.4, metalness: 0.1 });
	private ball = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), this.ballMaterial);
	private dropLine: THREE.Line;
	private dropMark: THREE.Mesh;
	private trailPlayed: LineSegments2 | null = null;
	private trailMaterials: LineMaterial[] = [];
	private trailSegEnd: number[] = [];
	private gizmos: CameraGizmo[] = [];
	private lineMaterials: LineMaterial[] = [];

	// Data
	private source: unknown = null;
	private data: VisualizerData | null = null;
	private frames: Frame[] = [];
	private prevRep = new Int32Array(0);
	private nextRep = new Int32Array(0);
	private dataBox = new THREE.Box3();
	private dataSize = 1;
	private decimals = 3;

	// Playback
	private simTime = 0;
	private playing = false;
	private speed = 1;
	private interpolate = settings.get("vizInterpolateDefault");
	private follow = false;
	private radius = 0.03;
	private lastBallPos: THREE.Vector3 | null = null;

	// Navigation
	private anim: CameraAnim | null = null;
	// Vertical FOV (degrees) of the free camera, set by the panel slider.
	// Camera A/B views use the real camera's lens instead and return to this on exit
	private userFov = settings.get("vizDefaultFov");
	private cameraView: { name: string } | null = null;
	private pointerDown: { x: number; y: number } | null = null;

	private rafId: number | null = null;
	private lastNow = 0;

	constructor() {
		this.renderer.setPixelRatio(window.devicePixelRatio);
		this.viewport.appendChild(this.renderer.domElement);

		this.scene.background = new THREE.Color(settings.get("vizBackground"));
		this.camera.up.copy(Z_UP);
		this.camera.position.set(2, -3, 2);
		this.controls = new OrbitControls(this.camera, this.renderer.domElement);
		this.controls.enableDamping = true;
		this.controls.dampingFactor = 0.12;
		this.controls.zoomToCursor = true;
		this.renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

		this.scene.add(new THREE.AmbientLight(0xffffff, 0.6));
		const sun = new THREE.DirectionalLight(0xffffff, 1.4);
		sun.position.set(3, -2, 5);
		this.scene.add(sun);
		this.scene.add(sun.target);
		Object.values(this.layers).forEach((g) => this.scene.add(g));

		// Static objects reused across opens
		this.layers.target.add(this.ball);
		this.dropLine = new THREE.Line(
			new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
			new THREE.LineDashedMaterial({ color: 0xa4a4a4, dashSize: 0.02, gapSize: 0.015, transparent: true, opacity: 0.8 }),
		);
		this.dropMark = new THREE.Mesh(
			new THREE.RingGeometry(0.7, 1, 32),
			new THREE.MeshBasicMaterial({ color: 0xa4a4a4, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }),
		);
		this.layers.drop.add(this.dropLine, this.dropMark);

		this.viewCube = new ViewCube(document.getElementById("viz-view-cube") as HTMLDivElement);
		this.viewCube.onSelect = (dir) => this.snapTo(dir);

		new ResizeObserver(() => this.resize()).observe(this.viewport);
		new ResizeObserver(() => this.drawTrack()).observe(this.track);

		this.bindPanel();
		this.bindPlayer();
		this.bindPicking();
		window.addEventListener("keydown", (e) => this.onKey(e));
		this.bindSettings();
	}

	// settings

	private bindSettings() {
		settings.watch(["vizBackground"], () => {
			(this.scene.background as THREE.Color).set(settings.get("vizBackground"));
		});
		// Colors baked into scene objects: rebuild the scene
		settings.watch(["axisXColor", "axisYColor", "axisZColor", "gridColor", "referenceColor", "cameraAColor", "cameraBColor"], () => {
			this.viewCube.setAxisColors(axisColors());
			if (this.data) this.buildScene(this.data);
		});
		settings.watch(["accentColor"], () => this.drawTrack(), false);
		settings.watch(["orbitRotateSpeed", "orbitZoomSpeed", "orbitPanSpeed", "orbitDamping"], () => {
			this.controls.rotateSpeed = settings.get("orbitRotateSpeed");
			this.controls.zoomSpeed = settings.get("orbitZoomSpeed");
			this.controls.panSpeed = settings.get("orbitPanSpeed");
			this.controls.enableDamping = settings.get("orbitDamping");
		});
		settings.watch(["vizShowHud"], () => {
			document.getElementById("viz-hud")!.classList.toggle("hidden", !settings.get("vizShowHud"));
		});
		settings.watch(["vizShowViewCube"], () => {
			document.getElementById("viz-view-cube")!.classList.toggle("hidden", !settings.get("vizShowViewCube"));
		});
		// Defaults also apply straight away, so changing them while the visualizer is open shows the effect
		settings.watch(["vizDefaultFov"], () => this.setUserFov(settings.get("vizDefaultFov")), false);
		settings.watch(["vizDefaultSpeed"], () => this.setSpeed(settings.get("vizDefaultSpeed")));
		settings.watch(["vizInterpolateDefault"], () => this.setInterpolate(settings.get("vizInterpolateDefault")));
		settings.watch(["vizKeys"], () => this.updateKeyTooltips());
	}

	// Button tooltips name the current keys
	private updateKeyTooltips() {
		const keys = settings.get("vizKeys");
		const tip = (el: Element | null, text: string, action: VizAction) => {
			if (!el) return;
			const k = keys[action].map(keyLabel).join(" / ");
			(el as HTMLElement).title = k ? `${text} (${k})` : text;
		};
		const q = (sel: string) => this.root.querySelector(`.viz-player ${sel}`);
		tip(q(".to-start"), "Start", "toStart");
		tip(q(".back"), "Previous frame", "prevFrame");
		tip(q(".play"), "Play/Pause", "playPause");
		tip(q(".forward"), "Next frame", "nextFrame");
		tip(q(".to-end"), "End", "toEnd");
		tip(document.getElementById("viz-fit"), "Fit", "fit");
		const slower = keys.slower.map(keyLabel).join("/");
		const faster = keys.faster.map(keyLabel).join("/");
		this.speedSelect.title = slower || faster ? `Playback speed (${[slower, faster].filter(Boolean).join(" / ")})` : "Playback speed";
		this.updateCollapseTitle();
	}

	private updateCollapseTitle() {
		const btn = document.getElementById("viz-collapse")!;
		const k = settings.get("vizKeys").togglePanel.map(keyLabel).join(" / ");
		const text = this.panel.classList.contains("collapsed") ? "Show panel" : "Hide panel";
		btn.title = k ? `${text} (${k})` : text;
	}

	private setSpeed(v: number) {
		this.speed = v;
		this.speedSelect.value = String(v);
	}

	private setInterpolate(on: boolean) {
		this.interpolate = on;
		this.interpBtn.classList.toggle("active", on);
	}

	// open / close

	public open(data: VisualizerData) {
		const sameSource = data.result === this.source;
		this.source = data.result;
		this.data = data;
		this.root.classList.add("active");
		this.resize();

		this.prepareFrames(data);
		this.buildScene(data);

		if (!sameSource) {
			this.radius = this.dataSize * 0.03;
			this.simTime = this.frames[0]?.t ?? 0;
			this.playing = false;
			this.setSpeed(settings.get("vizDefaultSpeed"));
			this.setInterpolate(settings.get("vizInterpolateDefault"));
			this.exitCameraView(false);
			this.resetCamera();
		}
		this.setupRadiusInput();
		this.updatePlayBtn();
		this.drawTrack();
		this.updateChip();

		this.lastNow = performance.now();
		if (this.rafId === null) this.rafId = requestAnimationFrame((t) => this.loop(t));
	}

	public close() {
		this.root.classList.remove("active");
		this.playing = false;
		this.updatePlayBtn();
		if (this.rafId !== null) cancelAnimationFrame(this.rafId);
		this.rafId = null;
	}

	private get isOpen() {
		return this.root.classList.contains("active");
	}

	// data

	private prepareFrames(data: VisualizerData) {
		const n = data.result.length;
		const start = Number.isFinite(data.range.startFrame) ? Math.max(0, data.range.startFrame) : 0;
		const end = Number.isFinite(data.range.endFrame) ? Math.min(n - 1, data.range.endFrame) : n - 1;

		this.frames = [];
		for (let i = start; i <= end; i++) {
			const t = data.times[i];
			if (!Number.isFinite(t)) continue;
			const r = data.result[i];
			const ok = r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.z);
			this.frames.push({ t, p: ok ? new THREE.Vector3(r.x, r.y, r.z) : null });
		}

		const count = this.frames.length;
		this.prevRep = new Int32Array(count);
		this.nextRep = new Int32Array(count);
		let last = -1;
		for (let k = 0; k < count; k++) {
			if (this.frames[k].p) last = k;
			this.prevRep[k] = last;
		}
		last = -1;
		for (let k = count - 1; k >= 0; k--) {
			if (this.frames[k].p) last = k;
			this.nextRep[k] = last;
		}

		// Size of what matters for framing: the trajectory and the reference object
		this.dataBox.makeEmpty();
		this.frames.forEach((f) => f.p && this.dataBox.expandByPoint(f.p));
		const ref = data.referenceObject;
		if (ref) {
			this.dataBox.expandByPoint(new THREE.Vector3(0, 0, 0));
			this.dataBox.expandByPoint(new THREE.Vector3(ref.width, ref.length, ref.height));
		}
		if (this.dataBox.isEmpty()) this.dataBox.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
		const size = this.dataBox.getSize(new THREE.Vector3());
		this.dataSize = Math.max(size.x, size.y, size.z) || 1;
		this.decimals = Math.min(6, Math.max(0, 3 - Math.floor(Math.log10(this.dataSize))));
	}

	private get t0() { return this.frames[0]?.t ?? 0; }
	private get tEnd() { return this.frames[this.frames.length - 1]?.t ?? 0; }

	// Last frame whose time is <= t
	private frameAt(t: number): number {
		const f = this.frames;
		if (f.length === 0) return -1;
		let lo = 0, hi = f.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (f[mid].t <= t + 1e-9) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	}

	// scene

	private buildScene(data: VisualizerData) {
		for (const name of ["reference", "axes", "grid", "trail", "cameras"]) clearGroup(this.layers[name]);
		this.gizmos = [];
		this.trailPlayed = null;
		this.trailMaterials = [];
		this.lineMaterials = [];

		const ref = data.referenceObject;
		const size = this.dataSize;

		// Reference object at its real dimensions: corners land exactly on ReferenceObject.corners_list
		if (ref && ref.width > 0 && ref.length > 0 && ref.height > 0) {
			const geo = new THREE.BoxGeometry(ref.width, ref.length, ref.height);
			const box = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color: settings.get("referenceColor"), transparent: true, opacity: 0.16, depthWrite: false }));
			const edges = new THREE.LineSegments(
				new THREE.EdgesGeometry(geo),
				new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }),
			);
			box.position.set(ref.width / 2, ref.length / 2, ref.height / 2);
			edges.position.copy(box.position);
			this.layers.reference.add(box, edges);
		}

		// Cameras (built before the grid so it can extend under them)
		const sceneBox = this.dataBox.clone();
		const center = this.dataBox.getCenter(new THREE.Vector3());
		data.projections.forEach((P, i) => {
			if (!P) return;
			const pose = poseFromProjection(P);
			if (!pose) return;
			const color = new THREE.Color(settings.get(i === 0 ? "cameraAColor" : "cameraBColor")).getHex();
			const gizmo = buildCameraGizmo(pose, i === 0 ? "A" : "B", color, center);
			this.gizmos.push(gizmo);
			this.layers.cameras.add(gizmo.group);
			sceneBox.expandByPoint(new THREE.Vector3(...pose.center));
		});

		// Axes from the origin, long enough to reach past the data
		const reach = Math.max(
			Math.abs(this.dataBox.min.x), Math.abs(this.dataBox.max.x),
			Math.abs(this.dataBox.min.y), Math.abs(this.dataBox.max.y),
			Math.abs(this.dataBox.min.z), Math.abs(this.dataBox.max.z),
		);
		const axisLen = Math.max(reach * 1.15, size * 0.3);
		const headLen = axisLen * 0.05;
		const axisHex = axisColors().map((c) => new THREE.Color(c).getHex());
		["x", "y", "z"].forEach((label, i) => {
			const color = axisHex[i];
			const dir = new THREE.Vector3().setComponent(i, 1);
			const shaftEnd = dir.clone().multiplyScalar(axisLen - headLen);
			const negEnd = dir.clone().multiplyScalar(-axisLen);
			const shaft = this.makeWideLines([0, 0, 0, shaftEnd.x, shaftEnd.y, shaftEnd.z], color, AXIS_OPACITY, AXIS_WIDTH_PX);
			const neg = this.makeWideLines([0, 0, 0, negEnd.x, negEnd.y, negEnd.z], color, AXIS_NEG_OPACITY, AXIS_WIDTH_PX);

			// Cone head: ConeGeometry points along +Y, so rotate +Y onto the axis
			const head = new THREE.Mesh(
				new THREE.ConeGeometry(headLen * 0.4, headLen, 16),
				new THREE.MeshBasicMaterial({ color, transparent: true, opacity: AXIS_OPACITY, depthWrite: false }),
			);
			head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
			head.position.copy(dir).multiplyScalar(axisLen - headLen / 2);

			const sprite = makeLabel(label, `#${color.toString(16).padStart(6, "0")}`, 0.045);
			sprite.material.opacity = AXIS_OPACITY;
			sprite.position.copy(dir).multiplyScalar(axisLen * 1.07);
			this.layers.axes.add(shaft, neg, head, sprite);
		});

		// Grid on z = 0, aligned so a line passes through the origin
		const gSize = sceneBox.getSize(new THREE.Vector3());
		const span = Math.max(gSize.x, gSize.y, size);
		const step = niceStep(span / 12);
		const gc = sceneBox.getCenter(new THREE.Vector3());
		const cx = Math.round(gc.x / step) * step;
		const cy = Math.round(gc.y / step) * step;
		const half = Math.max(
			Math.abs(sceneBox.min.x - cx), Math.abs(sceneBox.max.x - cx),
			Math.abs(sceneBox.min.y - cy), Math.abs(sceneBox.max.y - cy),
		);
		const divisions = Math.min(400, 2 * (Math.ceil(half / step) + 2));
		// Lines through the origin a little brighter than the rest
		const gridColor = new THREE.Color(settings.get("gridColor"));
		const gridCenter = gridColor.clone().offsetHSL(0, 0, 0.06);
		const grid = new THREE.GridHelper(divisions * step, divisions, gridCenter, gridColor);
		grid.rotation.x = Math.PI / 2;
		grid.position.set(cx, cy, 0);
		this.layers.grid.add(grid);
		const gridBtn = this.root.querySelector('[data-layer="grid"]') as HTMLButtonElement;
		gridBtn.lastChild!.textContent = `Grid · ${formatStep(step)} per cell`;

		this.buildTrail();

		// Clipping planes sized to everything, cameras included
		const all = sceneBox.getSize(new THREE.Vector3()).length() || 1;
		this.camera.near = Math.max(size * 1e-4, 1e-6);
		this.camera.far = all * 50;
		this.camera.updateProjectionMatrix();

		(this.dropLine.material as THREE.LineDashedMaterial).dashSize = size * 0.015;
		(this.dropLine.material as THREE.LineDashedMaterial).gapSize = size * 0.01;
	}

	private buildTrail() {
		const color = new THREE.Color(this.colorInput.value);
		const pts: number[] = [];
		const gaps: number[] = [];
		this.trailSegEnd = [];
		const f = this.frames;
		for (let k = 0; k + 1 < f.length; k++) {
			const a = f[k].p, b = f[k + 1].p;
			if (a && b) {
				pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
				this.trailSegEnd.push(k + 1);
			} else if (a && !b) {
				const nb = this.nextRep[k + 1];
				if (nb >= 0) {
					const p = f[nb].p!;
					gaps.push(a.x, a.y, a.z, p.x, p.y, p.z);
				}
			}
		}

		if (pts.length > 0) {
			const upcoming = this.makeWideLines(pts, color, 0.25, TRAIL_UPCOMING_WIDTH_PX);
			// Same segments drawn bright up to the playhead (instanceCount set each frame)
			this.trailPlayed = this.makeWideLines(pts, color, 0.95, TRAIL_PLAYED_WIDTH_PX);
			this.trailPlayed.renderOrder = 1;
			this.layers.trail.add(upcoming, this.trailPlayed);
			this.trailMaterials.push(upcoming.material, this.trailPlayed.material);
		}
		if (gaps.length > 0) {
			const gap = this.makeWideLines(gaps, color, 0.35, TRAIL_GAP_WIDTH_PX, {
				dashSize: this.dataSize * 0.01,
				gapSize: this.dataSize * 0.012,
			});
			this.layers.trail.add(gap);
			this.trailMaterials.push(gap.material);
		}
	}

	// --- main loop ---

	private loop(now: number) {
		this.rafId = requestAnimationFrame((t) => this.loop(t));
		const dt = Math.min(0.1, (now - this.lastNow) / 1000);
		this.lastNow = now;

		if (this.playing) {
			this.simTime += dt * this.speed;
			if (this.simTime >= this.tEnd) {
				this.simTime = this.tEnd;
				this.playing = false;
				this.updatePlayBtn();
			}
		}

		const k = this.frameAt(this.simTime);
		const ball = this.ballState(k);
		this.applyBall(ball);

		if (this.anim) {
			this.stepAnim(now);
		} else if (!this.cameraView) {
			if (this.follow && ball.visible) {
				const delta = ball.pos.clone().sub(this.controls.target);
				this.controls.target.add(delta);
				this.camera.position.add(delta);
			}
			this.controls.update();
		}

		if (this.trailPlayed) {
			const played = countAtMost(this.trailSegEnd, k);
			this.trailPlayed.geometry.instanceCount = played;
		}

		this.renderer.render(this.scene, this.camera);
		this.viewCube.render(this.camera.quaternion);
		this.updateHud(k, ball);
	}

	// Where the ball is drawn at the current time, and how
	private ballState(k: number): BallState {
		const hidden: BallState = { visible: false, pos: new THREE.Vector3(), ghost: false, note: "No position", speed: null, speedEstimated: false };
		if (k < 0) return hidden;
		const f = this.frames;
		const cur = f[k];
		const t = this.simTime;

		if (cur.p) {
			const next = f[k + 1];
			let pos = cur.p.clone();
			// Smooth motion between two reported frames (matters at slow playback)
			if (next?.p && t > cur.t) {
				pos = cur.p.clone().lerp(next.p, Math.min(1, (t - cur.t) / (next.t - cur.t)));
			}
			let speed: number | null = null;
			const prev = f[k - 1];
			if (prev?.p) speed = cur.p.distanceTo(prev.p) / (cur.t - prev.t);
			else if (next?.p) speed = next.p.distanceTo(cur.p) / (next.t - cur.t);
			return { visible: true, pos, ghost: false, note: "", speed, speedEstimated: false };
		}

		const a = this.prevRep[k];
		const b = this.nextRep[k];
		if (this.interpolate && a >= 0 && b >= 0) {
			const pa = f[a].p!, pb = f[b].p!;
			const alpha = (t - f[a].t) / (f[b].t - f[a].t);
			return {
				visible: true,
				pos: pa.clone().lerp(pb, Math.min(1, Math.max(0, alpha))),
				ghost: true,
				note: "No position · interpolated (est.)",
				speed: pb.distanceTo(pa) / (f[b].t - f[a].t),
				speedEstimated: true,
			};
		}
		if (a >= 0) {
			return { visible: true, pos: f[a].p!.clone(), ghost: true, note: "No position · showing last known", speed: null, speedEstimated: false };
		}
		return { ...hidden, note: "No position yet" };
	}

	private applyBall(b: BallState) {
		this.ball.visible = b.visible;
		this.dropLine.visible = this.dropMark.visible = b.visible;
		if (!b.visible) {
			this.lastBallPos = null;
			return;
		}
		this.ball.position.copy(b.pos);
		this.ball.scale.setScalar(this.radius);

		const m = this.ballMaterial;
		if (m.transparent !== b.ghost) {
			m.transparent = b.ghost;
			m.opacity = b.ghost ? 0.35 : 1;
			m.depthWrite = !b.ghost;
			m.needsUpdate = true;
		}

		if (!this.lastBallPos || !this.lastBallPos.equals(b.pos)) {
			const posAttr = this.dropLine.geometry.getAttribute("position") as THREE.BufferAttribute;
			posAttr.setXYZ(0, b.pos.x, b.pos.y, b.pos.z);
			posAttr.setXYZ(1, b.pos.x, b.pos.y, 0);
			posAttr.needsUpdate = true;
			this.dropLine.computeLineDistances();
			this.dropLine.geometry.computeBoundingSphere();
			this.lastBallPos = b.pos.clone();
		}
		this.dropMark.position.set(b.pos.x, b.pos.y, this.dataSize * 1e-4);
		this.dropMark.scale.setScalar(this.radius * 1.2);
	}

	private updateHud(k: number, b: BallState) {
		const d = this.decimals;
		const span = this.tEnd - this.t0;
		const rel = this.simTime - this.t0;
		this.setText(this.hud.t, k < 0 ? "-" : `${rel.toFixed(3)} s`);
		this.setText(this.hud.x, b.visible ? b.pos.x.toFixed(d) : "-");
		this.setText(this.hud.y, b.visible ? b.pos.y.toFixed(d) : "-");
		this.setText(this.hud.z, b.visible ? b.pos.z.toFixed(d) : "-");
		this.setText(this.hud.speed, b.speed === null || !Number.isFinite(b.speed)
			? "-"
			: `${b.speedEstimated ? "≈ " : ""}${b.speed.toFixed(d)} units/s`);
		this.setText(this.hud.note, k < 0 ? "No positions in the trimmed range" : b.note);

		this.setText(this.timeLabel, `${rel.toFixed(2)} / ${span.toFixed(2)}`);
		this.setText(this.frameLabel, `${k + 1}/${this.frames.length}`);
		this.playhead.style.left = `${span > 0 ? (rel / span) * 100 : 0}%`;
	}

	private setText(el: HTMLElement, text: string) {
		if (this.hudCache.get(el) === text) return;
		this.hudCache.set(el, text);
		el.textContent = text;
	}

	private resize() {
		const w = this.viewport.clientWidth;
		const h = this.viewport.clientHeight;
		if (w === 0 || h === 0) return;
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		// Wide-line widths are in pixels, so the materials need the viewport size
		this.lineMaterials.forEach((m) => m.resolution.set(w, h));
	}

	// Line segments (pairs of points) with a width in pixels
	private makeWideLines(
		positions: number[],
		color: THREE.ColorRepresentation,
		opacity: number,
		width: number,
		dash?: { dashSize: number; gapSize: number },
	): LineSegments2 {
		const material = new LineMaterial({
			color,
			linewidth: width,
			transparent: true,
			opacity,
			depthWrite: false,
			dashed: !!dash,
			...dash,
		});
		material.resolution.set(this.viewport.clientWidth || 1, this.viewport.clientHeight || 1);
		this.lineMaterials.push(material);
		const line = new LineSegments2(new LineSegmentsGeometry().setPositions(positions), material);
		if (dash) line.computeLineDistances();
		return line;
	}

	// camera moves

	private resetCamera() {
		const center = this.dataBox.getCenter(new THREE.Vector3());
		this.controls.target.copy(center);
		this.camera.up.copy(Z_UP);
		this.camera.position.copy(center).add(new THREE.Vector3(1, -1.5, 0.9).normalize().multiplyScalar(this.fitDistance()));
		this.camera.lookAt(center);
		this.controls.update();
	}

	private fitDistance(): number {
		const r = this.dataBox.getBoundingSphere(new THREE.Sphere()).radius || 1;
		const vFov = THREE.MathUtils.degToRad(this.camera.fov);
		const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
		return (r / Math.sin(Math.min(vFov, hFov) / 2)) * 1.1;
	}

	private fit() {
		this.exitCameraView(false);
		const center = this.dataBox.getCenter(new THREE.Vector3());
		const dir = this.camera.position.clone().sub(this.controls.target).normalize();
		this.animateCamera(center.clone().add(dir.multiplyScalar(this.fitDistance())), center, Z_UP, this.userFov);
	}

	// Look at the orbit target from a world direction (view cube / preset buttons)
	private snapTo(dir: THREE.Vector3) {
		this.exitCameraView(false);
		const d = dir.clone().normalize();
		// Looking straight along z would make the z-up camera degenerate: tilt so front stays at the bottom
		if (Math.abs(d.z) > 0.999) d.set(0, -1e-3, Math.sign(d.z)).normalize();
		const target = this.controls.target.clone();
		const dist = this.camera.position.distanceTo(target);
		this.animateCamera(target.clone().add(d.multiplyScalar(dist)), target, Z_UP, this.userFov);
	}

	private enterCameraView(g: CameraGizmo) {
		const pose = g.pose;
		const pos = new THREE.Vector3(...pose.center);
		// Aim through the centre of the video frame, with image-up as camera up
		const dir = new THREE.Vector3(...pixelRay(pose, pose.imageW / 2, pose.imageH / 2)).normalize();
		const up = new THREE.Vector3(...pose.down).negate();
		const vFov = 2 * Math.atan(pose.imageH / 2 / pose.fy);
		const hFov = 2 * Math.atan(pose.imageW / 2 / pose.fx);
		// Show the whole video frame whatever the window's shape
		const fov = Math.max(vFov, 2 * Math.atan(Math.tan(hFov / 2) / this.camera.aspect));
		const dist = Math.max(pos.distanceTo(this.dataBox.getCenter(new THREE.Vector3())), this.dataSize * 0.1);

		this.cameraView = { name: g.name };
		this.updateChip();
		this.animateCamera(pos, pos.clone().add(dir.multiplyScalar(dist)), up, THREE.MathUtils.radToDeg(fov));
	}

	private exitCameraView(animate = true) {
		if (!this.cameraView) return;
		this.cameraView = null;
		this.updateChip();
		if (animate) {
			// Restore z-up and the normal lens without moving the eye
			this.animateCamera(this.camera.position.clone(), this.controls.target.clone(), Z_UP, this.userFov);
		} else {
			this.anim = null;
			this.camera.up.copy(Z_UP);
			this.camera.fov = this.userFov;
			this.camera.updateProjectionMatrix();
			this.syncControls();
			this.controls.update();
		}
	}

	private animateCamera(pos: THREE.Vector3, target: THREE.Vector3, up: THREE.Vector3, fov: number, done?: () => void) {
		// Flush leftover damping so the orbit doesn't drift after the move
		this.controls.enableDamping = false;
		this.controls.update();
		this.controls.enableDamping = settings.get("orbitDamping");

		this.anim = {
			fromPos: this.camera.position.clone(),
			fromTarget: this.controls.target.clone(),
			fromUp: this.camera.up.clone(),
			fromFov: this.camera.fov,
			toPos: pos.clone(),
			toTarget: target.clone(),
			toUp: up.clone().normalize(),
			toFov: fov,
			start: performance.now(),
			done,
		};
		this.syncControls();
	}

	private stepAnim(now: number) {
		const a = this.anim!;
		const ms = animMs();
		const raw = ms > 0 ? Math.min(1, (now - a.start) / ms) : 1;
		const k = raw < 0.5 ? 4 * raw ** 3 : 1 - (-2 * raw + 2) ** 3 / 2;

		// Swing around the target instead of cutting through it
		const target = a.fromTarget.clone().lerp(a.toTarget, k);
		const fromOff = a.fromPos.clone().sub(a.fromTarget);
		const toOff = a.toPos.clone().sub(a.toTarget);
		const off = slerpDir(fromOff, toOff, k).multiplyScalar(THREE.MathUtils.lerp(fromOff.length(), toOff.length(), k));

		this.controls.target.copy(target);
		this.camera.position.copy(target).add(off);
		this.camera.up.copy(slerpDir(a.fromUp, a.toUp, k));
		this.camera.fov = THREE.MathUtils.lerp(a.fromFov, a.toFov, k);
		this.camera.updateProjectionMatrix();
		this.camera.lookAt(target);

		if (raw >= 1) {
			this.anim = null;
			a.done?.();
			this.syncControls();
			if (this.controls.enabled) this.controls.update();
		}
	}

	private syncControls() {
		this.controls.enabled = !this.anim && !this.cameraView;
	}

	private updateChip() {
		const text = this.cameraView ? `Viewing from Camera ${this.cameraView.name} · Esc or drag to exit` : "";
		this.chip.textContent = text;
		this.chip.classList.toggle("show", text !== "");
	}

	// picking cameras A/B perspective

	private bindPicking() {
		const canvas = this.renderer.domElement;
		// Capture phase on the parent runs before OrbitControls' own listener on the canvas,
		// so a drag that leaves camera view also starts orbiting straight away
		this.viewport.addEventListener("pointerdown", (e) => {
			this.pointerDown = { x: e.clientX, y: e.clientY };
			if (this.cameraView && !this.anim) this.exitCameraView(false);
		}, { capture: true });
		this.viewport.addEventListener("wheel", () => {
			if (this.cameraView && !this.anim) this.exitCameraView(false);
		}, { capture: true, passive: true });

		canvas.addEventListener("pointermove", (e) => {
			if (e.buttons !== 0) return;
			canvas.style.cursor = this.gizmoAt(e) ? "pointer" : "";
		});
		canvas.addEventListener("pointerup", (e) => {
			const start = this.pointerDown;
			this.pointerDown = null;
			if (!start || e.button !== 0 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
			const g = this.gizmoAt(e);
			if (g) this.enterCameraView(g);
		});
	}

	private gizmoAt(e: PointerEvent): CameraGizmo | null {
		if (!this.layers.cameras.visible || this.gizmos.length === 0) return null;
		const rect = this.renderer.domElement.getBoundingClientRect();
		const ndc = new THREE.Vector2(
			((e.clientX - rect.left) / rect.width) * 2 - 1,
			-((e.clientY - rect.top) / rect.height) * 2 + 1,
		);
		this.raycaster.setFromCamera(ndc, this.camera);
		const hit = this.raycaster.intersectObjects(this.gizmos.map((g) => g.pick), false)[0];
		return hit ? this.gizmos.find((g) => g.pick === hit.object) ?? null : null;
	}

	// panel

	private bindPanel() {
		document.getElementById("close-visualizer")!.addEventListener("click", () => this.close());
		document.getElementById("viz-collapse")!.addEventListener("click", () => this.togglePanel());

		this.root.querySelectorAll<HTMLButtonElement>("#viz-layers .viz-toggle").forEach((btn) => {
			btn.addEventListener("click", () => {
				const on = btn.classList.toggle("active");
				this.layers[btn.dataset.layer!].visible = on;
			});
		});

		this.interpBtn.addEventListener("click", () => this.setInterpolate(!this.interpolate));
		this.followBtn.addEventListener("click", () => {
			this.follow = this.followBtn.classList.toggle("active");
		});

		this.radiusInput.addEventListener("input", () => {
			const v = Number(this.radiusInput.value);
			if (Number.isFinite(v) && v > 0) this.radius = v;
		});
		// Invalid entry: show the radius still in use. Enter hands the keyboard back to the player
		this.radiusInput.addEventListener("change", () => {
			this.radiusInput.value = formatStep(this.radius);
			this.radiusInput.blur();
		});
		this.radiusInput.addEventListener("keydown", (e) => {
			if (e.key === "Enter") this.radiusInput.blur();
		});
		// Hand the keyboard back to the player once the picker is closed
		this.colorInput.addEventListener("change", () => this.colorInput.blur());
		this.colorInput.addEventListener("input", () => {
			const c = new THREE.Color(this.colorInput.value);
			this.ballMaterial.color.copy(c);
			this.trailMaterials.forEach((m) => m.color.copy(c));
		});

		document.getElementById("viz-fit")!.addEventListener("click", () => this.fit());

		this.fovInput.min = String(FOV_MIN);
		this.fovInput.max = String(FOV_MAX);
		this.fovInput.addEventListener("input", () => this.setUserFov(Number(this.fovInput.value)));
		// Hand the keyboard back to the player once the slider is released
		this.fovInput.addEventListener("change", () => this.fovInput.blur());
		this.setUserFov(this.userFov);
	}

	private togglePanel() {
		const collapsed = this.panel.classList.toggle("collapsed");
		document.getElementById("viz-collapse")!.textContent = collapsed ? "›" : "‹";
		this.updateCollapseTitle();
	}

	private setUserFov(deg: number) {
		if (!Number.isFinite(deg)) return;
		this.userFov = Math.min(FOV_MAX, Math.max(FOV_MIN, deg));
		this.fovInput.value = String(this.userFov);
		this.fovLabel.textContent = `${Math.round(this.userFov)}°`;
		// In Camera A/B view the real lens stays; the new value applies on exit
		if (this.cameraView) return;
		if (this.anim) {
			this.anim.toFov = this.userFov;
		} else {
			this.camera.fov = this.userFov;
			this.camera.updateProjectionMatrix();
		}
	}

	private setupRadiusInput() {
		// Arrow keys / spinner move by roughly 0.5% of the scene
		this.radiusInput.step = formatStep(niceStep(this.dataSize * 0.005));
		this.radiusInput.value = formatStep(this.radius);
	}

	// player

	private bindPlayer() {
		const q = (sel: string) => this.root.querySelector(`.viz-player ${sel}`) as HTMLButtonElement;
		q(".to-start").addEventListener("click", () => this.seekFrame(0));
		q(".to-end").addEventListener("click", () => this.seekFrame(this.frames.length - 1));
		q(".back").addEventListener("click", () => this.stepFrame(-frameStep()));
		q(".forward").addEventListener("click", () => this.stepFrame(frameStep()));
		this.playBtn.addEventListener("click", () => this.togglePlay());

		this.speedSelect.addEventListener("change", () => {
			this.speed = Number(this.speedSelect.value);
			this.speedSelect.blur();
		});

		// Scrub: click or drag on the track, snapping to frames
		const scrub = (e: PointerEvent) => {
			const rect = this.track.getBoundingClientRect();
			const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
			this.seekFrame(this.nearestFrame(this.t0 + frac * (this.tEnd - this.t0)));
		};
		this.track.addEventListener("pointerdown", (e) => {
			this.track.setPointerCapture(e.pointerId);
			scrub(e);
		});
		this.track.addEventListener("pointermove", (e) => {
			if (this.track.hasPointerCapture(e.pointerId)) scrub(e);
		});
	}

	private nearestFrame(t: number): number {
		const k = this.frameAt(t);
		const next = this.frames[k + 1];
		return next && next.t - t < t - this.frames[k].t ? k + 1 : k;
	}

	private seekFrame(k: number) {
		if (this.frames.length === 0) return;
		this.playing = false;
		this.updatePlayBtn();
		const i = Math.min(this.frames.length - 1, Math.max(0, k));
		this.simTime = this.frames[i].t;
	}

	private stepFrame(delta: number) {
		this.seekFrame(this.frameAt(this.simTime) + delta);
	}

	private togglePlay() {
		if (this.frames.length < 2) return;
		this.playing = !this.playing;
		// Playing from the end starts over
		if (this.playing && this.simTime >= this.tEnd) this.simTime = this.t0;
		this.updatePlayBtn();
	}

	private updatePlayBtn() {
		this.playBtn.textContent = this.playing ? "⏸︎" : "▶︎";
	}

	private changeSpeed(dir: 1 | -1) {
		const i = SPEEDS.indexOf(this.speed);
		const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? 3 : i) + dir))];
		this.setSpeed(next);
	}

	// Coloured track: green where a position was reported, hatched red where there was none
	private drawTrack() {
		const c = this.trackCanvas;
		const dpr = window.devicePixelRatio || 1;
		const w = Math.round(c.clientWidth * dpr);
		const h = Math.round(c.clientHeight * dpr);
		if (w === 0 || h === 0) return;
		c.width = w;
		c.height = h;
		const ctx = c.getContext("2d")!;
		ctx.fillStyle = "#2c2c2c";
		ctx.fillRect(0, 0, w, h);

		const f = this.frames;
		const span = this.tEnd - this.t0;
		if (f.length === 0) return;
		const x = (t: number) => (span > 0 ? ((t - this.t0) / span) * w : 0);
		const edge = (k: number) => (k <= 0 ? 0 : k >= f.length ? w : x((f[k - 1].t + f[k].t) / 2));

		const hatch = makeHatch(ctx, dpr);
		let runStart = 0;
		for (let k = 1; k <= f.length; k++) {
			if (k < f.length && !!f[k].p === !!f[runStart].p) continue;
			const x0 = edge(runStart);
			const x1 = f.length === 1 ? w : edge(k);
			ctx.fillStyle = f[runStart].p ? settings.get("accentColor") : hatch;
			ctx.fillRect(x0, 0, Math.max(1, x1 - x0), h);
			runStart = k;
		}
	}

	// keyboard actions
	private onKey(e: KeyboardEvent) {
		if (!this.isOpen || e.metaKey || e.ctrlKey || e.altKey) return;
		// A modal (e.g. the info page) is on top: its keys are not for the visualizer
		if (document.querySelector("dialog[open]")) return;
		const typing = isTypingTarget(e.target);
		const action = actionForKey(settings.get("vizKeys"), e.key);
		if (!action || (typing && action !== "exitCameraView")) return;
		e.preventDefault();
		// Keep Space from also clicking whatever button has focus
		(document.activeElement as HTMLElement | null)?.blur();

		switch (action) {
			case "playPause": this.togglePlay(); break;
			case "prevFrame": this.stepFrame(-frameStep()); break;
			case "nextFrame": this.stepFrame(frameStep()); break;
			case "toStart": this.seekFrame(0); break;
			case "toEnd": this.seekFrame(this.frames.length - 1); break;
			case "slower": this.changeSpeed(-1); break;
			case "faster": this.changeSpeed(1); break;
			case "fit": this.fit(); break;
			case "togglePanel": this.togglePanel(); break;
			case "exitCameraView": this.exitCameraView(); break;
		}
	}
}

// helpers

// Camera gizmos are context, not data: keep them faint so the trajectory stays the focus
const CAMERA_OPACITY = 0.45;
const CAMERA_LABEL_HEIGHT = 0.022;

function buildCameraGizmo(pose: CameraPose, name: string, color: number, lookAt: THREE.Vector3): CameraGizmo {
	const C = new THREE.Vector3(...pose.center);
	// Frustum depth scales with how far the camera is from the scene so it stays readable
	const depth = Math.max(C.distanceTo(lookAt) * 0.12, 1e-3);
	const corner = (u: number, v: number) =>
		new THREE.Vector3(...pixelRay(pose, u, v)).multiplyScalar(depth).add(C);
	const { imageW: W, imageH: H } = pose;
	const tl = corner(0, 0), tr = corner(W, 0), br = corner(W, H), bl = corner(0, H);
	// Small triangle on the image's top edge shows which way is up
	const up = new THREE.Vector3(...pose.down).negate().multiplyScalar(depth * 0.18);
	const tm = tl.clone().lerp(tr, 0.5).add(up);
	const pts = [C, tl, C, tr, C, br, C, bl, tl, tr, tr, br, br, bl, bl, tl, tl.clone().lerp(tr, 0.3), tm, tm, tl.clone().lerp(tr, 0.7)];

	const group = new THREE.Group();
	group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: CAMERA_OPACITY, depthWrite: false })));

	const marker = new THREE.Mesh(new THREE.SphereGeometry(depth * 0.08, 16, 12), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: CAMERA_OPACITY, depthWrite: false }));
	marker.position.copy(C);
	// Generous invisible hit area so the camera is easy to click
	const pick = new THREE.Mesh(new THREE.SphereGeometry(depth * 0.45, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
	pick.position.copy(C).add(new THREE.Vector3(...pose.forward).multiplyScalar(depth * 0.4));

	const label = makeLabel(`Camera ${name}`, `#${color.toString(16).padStart(6, "0")}`, CAMERA_LABEL_HEIGHT);
	label.material.opacity = CAMERA_OPACITY;
	label.position.copy(tm).add(up);
	group.add(marker, pick, label);
	return { name, pose, group, pick, marker };
}

// Text sprite that keeps a constant on-screen size
function makeLabel(text: string, color: string, height: number): THREE.Sprite {
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d")!;
	const fontPx = 48;
	ctx.font = `600 ${fontPx}px 'Google Sans', sans-serif`;
	canvas.width = Math.ceil(ctx.measureText(text).width) + 24;
	canvas.height = fontPx + 16;
	ctx.font = `600 ${fontPx}px 'Google Sans', sans-serif`;
	ctx.fillStyle = color;
	ctx.textBaseline = "middle";
	ctx.fillText(text, 12, canvas.height / 2);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, transparent: true }));
	sprite.scale.set((height * canvas.width) / canvas.height, height, 1);
	sprite.renderOrder = 10;
	return sprite;
}

function makeHatch(ctx: CanvasRenderingContext2D, dpr: number): CanvasPattern | string {
	const s = Math.round(6 * dpr);
	const tile = document.createElement("canvas");
	tile.width = tile.height = s;
	const t = tile.getContext("2d")!;
	t.fillStyle = "#262626";
	t.fillRect(0, 0, s, s);
	t.strokeStyle = "rgba(217, 74, 74, 0.75)";
	t.lineWidth = Math.max(1, dpr);
	t.beginPath();
	t.moveTo(0, s);
	t.lineTo(s, 0);
	t.moveTo(-s / 2, s / 2);
	t.lineTo(s / 2, -s / 2);
	t.moveTo(s / 2, s * 1.5);
	t.lineTo(s * 1.5, s / 2);
	t.stroke();
	return ctx.createPattern(tile, "repeat") ?? "#3a3a3a";
}

function clearGroup(group: THREE.Group) {
	group.traverse((obj) => {
		const o = obj as THREE.Mesh;
		// Sprites share one module-level geometry inside three.js: leave it alone
		if (!(obj instanceof THREE.Sprite)) o.geometry?.dispose();
		const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
		mats.forEach((m) => {
			(m as THREE.SpriteMaterial).map?.dispose();
			m.dispose();
		});
	});
	group.clear();
}

// 1, 2 or 5 ✕ 10^n, the first one >= raw
function niceStep(raw: number): number {
	if (!(raw > 0)) return 1;
	const p = 10 ** Math.floor(Math.log10(raw));
	const m = raw / p;
	return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

function formatStep(v: number): string {
	return Number(v.toPrecision(3)).toString();
}

// Number of sorted values <= k
function countAtMost(sorted: number[], k: number): number {
	let lo = 0, hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (sorted[mid] <= k) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

// Rotate unit direction a toward b by fraction k (handles opposite vectors)
function slerpDir(a: THREE.Vector3, b: THREE.Vector3, k: number): THREE.Vector3 {
	const ua = a.clone().normalize();
	const ub = b.clone().normalize();
	const q = new THREE.Quaternion().setFromUnitVectors(ua, ub);
	return ua.applyQuaternion(new THREE.Quaternion().slerp(q, k));
}
