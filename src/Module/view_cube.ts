import * as THREE from "three";
import { settings } from "../core/Settings";

// Radius of the rounded edges/corners, as a fraction of the cube's side
const BEVEL = 0.16;
const FLAT = 1 - 2 * BEVEL;
const INSET = 0.5 - BEVEL;

const BASE_COLOR = 0x4a4a4a;
// Hovered edges/corners use the accent color from Settings
const hoverColor = () => settings.get("accentColor");
const FACE_HOVER_TINT = 0x9fe8cf;

// Orientation cube drawn in its own small canvas, styled after CAD view cubes
export class ViewCube {
	private container: HTMLElement;
	private renderer: THREE.WebGLRenderer;
	private scene = new THREE.Scene();
	private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
	private pieces: THREE.Mesh[] = [];
	private raycaster = new THREE.Raycaster();
	private hovered: THREE.Mesh | null = null;
	private arrows: THREE.ArrowHelper[] = [];

	public onSelect: ((dir: THREE.Vector3) => void) | null = null;

	constructor(container: HTMLElement) {
		this.container = container;
		this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
		this.renderer.setPixelRatio(window.devicePixelRatio);
		container.appendChild(this.renderer.domElement);

		// Light follows the view so the bevels always read the same way
		this.scene.add(new THREE.AmbientLight(0xffffff, 2.2));
		const light = new THREE.DirectionalLight(0xffffff, 1.8);
		light.position.set(-1, 2, 3);
		this.camera.add(light);
		this.scene.add(this.camera);

		this.buildFaces();
		this.buildEdges();
		this.buildCorners();

		// Axis tripod from the front-left-bottom corner, same colours as the main scene
		const origin = new THREE.Vector3(-0.5, -0.5, -0.5);
		for (const dir of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) {
			const arrow = new THREE.ArrowHelper(new THREE.Vector3(...dir), origin, 1.25, 0xffffff, 0.18, 0.1);
			this.arrows.push(arrow);
			this.scene.add(arrow);
		}

		const canvas = this.renderer.domElement;
		canvas.addEventListener("pointermove", (e) => this.setHover(this.pieceAt(e)));
		canvas.addEventListener("pointerleave", () => this.setHover(null));
		canvas.addEventListener("click", (e) => {
			const piece = this.pieceAt(e);
			if (piece) this.onSelect?.((piece.userData.dir as THREE.Vector3).clone().normalize());
		});

		new ResizeObserver(() => this.resize()).observe(container);
	}

	public setAxisColors(colors: THREE.ColorRepresentation[]) {
		this.arrows.forEach((a, i) => a.setColor(colors[i]));
	}

	// 6 flat, labelled squares; each plane is oriented so its text reads upright
	private buildFaces() {
		const Z = new THREE.Vector3(0, 0, 1);
		const Y = new THREE.Vector3(0, 1, 0);
		const defs: [THREE.Vector3, THREE.Vector3, string][] = [
			[new THREE.Vector3(0, 0, 1), Y, "TOP"],
			[new THREE.Vector3(0, 0, -1), Y, "BOTTOM"],
			[new THREE.Vector3(0, -1, 0), Z, "FRONT"],
			[new THREE.Vector3(0, 1, 0), Z, "BACK"],
			[new THREE.Vector3(1, 0, 0), Z, "RIGHT"],
			[new THREE.Vector3(-1, 0, 0), Z, "LEFT"],
		];
		const plane = new THREE.PlaneGeometry(FLAT, FLAT);
		for (const [normal, up, label] of defs) {
			const mesh = new THREE.Mesh(plane, new THREE.MeshLambertMaterial({ map: faceTexture(label) }));
			const right = new THREE.Vector3().crossVectors(up, normal);
			mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
			mesh.position.copy(normal).multiplyScalar(0.5);
			this.addPiece(mesh, normal.clone(), true);
		}
	}

	// 12 quarter-cylinders along the cube's edges
	private buildEdges() {
		// Quarter of a cylinder around local Y, covering local +X/+Z
		const geo = new THREE.CylinderGeometry(BEVEL, BEVEL, FLAT, 8, 1, true, 0, Math.PI / 2);
		const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
		for (let along = 0; along < 3; along++) {
			const [a, b] = [0, 1, 2].filter((i) => i !== along);
			for (const sa of [-1, 1]) {
				for (const sb of [-1, 1]) {
					const X = axes[a].clone().multiplyScalar(sa);
					const Z = axes[b].clone().multiplyScalar(sb);
					const Y = new THREE.Vector3().crossVectors(Z, X);
					const mesh = new THREE.Mesh(geo, this.pieceMaterial());
					mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
					mesh.position.copy(X).add(Z).multiplyScalar(INSET);
					this.addPiece(mesh, X.clone().add(Z), false);
				}
			}
		}
	}

	// 8 eighth-spheres at the corners
	private buildCorners() {
		// Octant (+,+,+) of a sphere; mirrored into the others with a negative scale
		const geo = new THREE.SphereGeometry(BEVEL, 8, 6, Math.PI / 2, Math.PI / 2, 0, Math.PI / 2);
		for (const sx of [-1, 1]) {
			for (const sy of [-1, 1]) {
				for (const sz of [-1, 1]) {
					const mesh = new THREE.Mesh(geo, this.pieceMaterial());
					mesh.scale.set(sx, sy, sz);
					mesh.position.set(sx * INSET, sy * INSET, sz * INSET);
					this.addPiece(mesh, new THREE.Vector3(sx, sy, sz), false);
				}
			}
		}
	}

	private pieceMaterial() {
		return new THREE.MeshLambertMaterial({ color: BASE_COLOR });
	}

	private addPiece(mesh: THREE.Mesh, dir: THREE.Vector3, isFace: boolean) {
		mesh.userData = { dir, isFace };
		this.pieces.push(mesh);
		this.scene.add(mesh);
	}

	private resize() {
		const w = this.container.clientWidth;
		const h = this.container.clientHeight;
		if (w === 0 || h === 0) return;
		this.renderer.setSize(w, h);
		const a = w / h;
		const s = 1.15;
		this.camera.left = -s * a;
		this.camera.right = s * a;
		this.camera.top = s;
		this.camera.bottom = -s;
		this.camera.updateProjectionMatrix();
	}

	// Call once per frame with the main camera's orientation
	public render(mainQuaternion: THREE.Quaternion) {
		this.camera.quaternion.copy(mainQuaternion);
		this.camera.position.set(0, 0, 4).applyQuaternion(mainQuaternion);
		this.renderer.render(this.scene, this.camera);
	}

	private pieceAt(e: PointerEvent | MouseEvent): THREE.Mesh | null {
		const rect = this.renderer.domElement.getBoundingClientRect();
		const ndc = new THREE.Vector2(
			((e.clientX - rect.left) / rect.width) * 2 - 1,
			-((e.clientY - rect.top) / rect.height) * 2 + 1,
		);
		this.raycaster.setFromCamera(ndc, this.camera);
		const hit = this.raycaster.intersectObjects(this.pieces, false)[0];
		return (hit?.object as THREE.Mesh) ?? null;
	}

	private setHover(piece: THREE.Mesh | null) {
		if (piece === this.hovered) return;
		if (this.hovered) this.paint(this.hovered, false);
		this.hovered = piece;
		if (piece) this.paint(piece, true);
		this.renderer.domElement.style.cursor = piece ? "pointer" : "default";
	}

	private paint(piece: THREE.Mesh, hover: boolean) {
		const mat = piece.material as THREE.MeshLambertMaterial;
		if (piece.userData.isFace) mat.color.set(hover ? FACE_HOVER_TINT : 0xffffff);
		else mat.color.set(hover ? hoverColor() : BASE_COLOR);
	}
}

function faceTexture(label: string): THREE.CanvasTexture {
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d")!;

	ctx.fillStyle = "#4a4a4a";
	ctx.fillRect(0, 0, size, size);
	ctx.fillStyle = "#f0f0f0";
	ctx.font = `600 ${label.length > 5 ? 26 : 30}px 'Google Sans', sans-serif`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(label, size / 2, size / 2);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}
