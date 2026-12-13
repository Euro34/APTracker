import { Matrix, determinant, inverse } from "ml-matrix";

type Vec3 = [number, number, number];

// Pose of a real camera recovered from its 3x4 projection matrix (world units, z-up world)
export interface CameraPose {
	center: Vec3;   // optical centre in world coordinates
	right: Vec3;    // image +x direction (r1)
	down: Vec3;     // image +y direction (r2, image rows grow downward)
	forward: Vec3;  // optical axis (r3)
	fx: number;     // focal lengths in normalized image units (fraction of width / height)
	fy: number;
	cx: number;     // principal point in normalized image units
	cy: number;
	imageW: number;
	imageH: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const cross = (a: Vec3, b: Vec3): Vec3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];

export function poseFromProjection(P: Matrix): CameraPose | null {
	try {
		const M = P.subMatrix(0, 2, 0, 2);
		const p4 = P.getColumn(3);
		const m3Len = Math.hypot(M.get(2, 0), M.get(2, 1), M.get(2, 2));
		if (!(m3Len > 0)) return null;

		const Mn = M.clone().div(m3Len);
		const p4n = p4.map((v) => v / m3Len);
		const s = Math.sign(determinant(Mn)) || 1;

		const row = (i: number): Vec3 => [Mn.get(i, 0) * s, Mn.get(i, 1) * s, Mn.get(i, 2) * s];
		const m1 = row(0), m2 = row(1), r3 = row(2);

		const cy = dot(m2, r3);
		const fyR2 = sub(m2, scale(r3, cy));
		const fy = norm(fyR2);
		const r2 = scale(fyR2, 1 / fy);
		const r1 = cross(r2, r3);
		const cx = dot(m1, r3);
		const fx = norm(sub(sub(m1, scale(r3, cx)), scale(r2, dot(m1, r2))));

		// Camera centre
		const Cm = inverse(Mn).mmul(Matrix.columnVector(p4n)).mul(-1);
		const center: Vec3 = [Cm.get(0, 0), Cm.get(1, 0), Cm.get(2, 0)];

		const values = [...center, fx, fy, cx, cy, ...r1, ...r2, ...r3];
		if (!values.every(Number.isFinite) || fx <= 0 || fy <= 0) return null;

		return {
			center,
			right: r1,
			down: r2,
			forward: r3,
			fx, fy, cx, cy,
			imageW: 1,
			imageH: 1,
		};
	} catch {
		return null;
	}
}

// World-space direction of the ray through image pixel (u, v)
export function pixelRay(pose: CameraPose, u: number, v: number): Vec3 {
	const a = (u - pose.cx) / pose.fx;
	const b = (v - pose.cy) / pose.fy;
	return [
		pose.forward[0] + a * pose.right[0] + b * pose.down[0],
		pose.forward[1] + a * pose.right[1] + b * pose.down[1],
		pose.forward[2] + a * pose.right[2] + b * pose.down[2],
	];
}
