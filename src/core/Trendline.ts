import { Matrix, solve } from "ml-matrix";

export type TrendType = "none" | "linear" | "polynomial" | "exponential" | "logarithmic" | "power";

export interface Trend {
	predict: (x: number) => number;
	equation: string;
	r2: number;
}

// Least-squares polynomial fit; returns coefficients c0..cn (y = c0 + c1 x + ... + cn x^n)
function polyfit(xs: number[], ys: number[], order: number): number[] {
	const A = new Matrix(xs.map((x) => Array.from({ length: order + 1 }, (_, k) => x ** k)));
	const b = Matrix.columnVector(ys);
	return solve(A, b).getColumn(0);
}

function polyval(c: number[], x: number): number {
	let y = 0;
	for (let k = c.length - 1; k >= 0; k--) y = y * x + c[k];
	return y;
}

function rSquared(actual: number[], predicted: number[]): number {
	const mean = actual.reduce((s, v) => s + v, 0) / actual.length;
	let ssRes = 0, ssTot = 0;
	actual.forEach((v, i) => {
		ssRes += (v - predicted[i]) ** 2;
		ssTot += (v - mean) ** 2;
	});
	return ssTot === 0 ? 1 : 1 - ssRes / ssTot;
}

function fmt(v: number): string {
	const abs = Math.abs(v);
	if (abs !== 0 && (abs >= 1e5 || abs < 1e-3)) return v.toExponential(3);
	return parseFloat(v.toPrecision(4)).toString();
}

const SUPERSCRIPT: Record<string, string> = { "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶" };

// Joins "a", "+ b", "- c" so negative coefficients read naturally
function joinTerms(terms: { coef: number; suffix: string }[]): string {
	return terms
		.map(({ coef, suffix }, i) => {
			const magnitude = fmt(Math.abs(coef));
			const body = (magnitude === "1" && suffix ? "" : magnitude) + suffix;
			if (i === 0) return (coef < 0 ? "-" : "") + body;
			return (coef < 0 ? " - " : " + ") + body;
		})
		.join("");
}

export function fitTrend(type: TrendType, order: number, xs: number[], ys: number[], xName: string, yName: string): Trend | string {
	const n = xs.length;
	const needed = type === "polynomial" ? order + 1 : 2;
	if (n < needed) return `Need at least ${needed} points`;
	if (new Set(xs).size < needed) return `Need at least ${needed} distinct ${xName} values`;

	switch (type) {
		case "linear":
		case "polynomial": {
			const deg = type === "linear" ? 1 : order;
			const c = polyfit(xs, ys, deg);
			const terms = [];
			for (let k = deg; k >= 0; k--) {
				const suffix = k === 0 ? "" : k === 1 ? xName : xName + SUPERSCRIPT[k];
				terms.push({ coef: c[k], suffix });
			}
			const predict = (x: number) => polyval(c, x);
			return { predict, equation: `${yName} = ${joinTerms(terms)}`, r2: rSquared(ys, xs.map(predict)) };
		}
		case "exponential": {
			if (ys.some((y) => y <= 0)) return `Exponential fit needs ${yName} > 0`;
			const lnY = ys.map(Math.log);
			const [lnA, b] = polyfit(xs, lnY, 1);
			const a = Math.exp(lnA);
			const predict = (x: number) => a * Math.exp(b * x);
			return {
				predict,
				equation: `${yName} = ${fmt(a)}e^(${fmt(b)}${xName})`,
				r2: rSquared(lnY, xs.map((x) => lnA + b * x)),
			};
		}
		case "logarithmic": {
			if (xs.some((x) => x <= 0)) return `Logarithmic fit needs ${xName} > 0`;
			const lnX = xs.map(Math.log);
			const [b, a] = polyfit(lnX, ys, 1);
			const predict = (x: number) => a * Math.log(x) + b;
			return {
				predict,
				equation: `${yName} = ${joinTerms([{ coef: a, suffix: `ln(${xName})` }, { coef: b, suffix: "" }])}`,
				r2: rSquared(ys, lnX.map((lx) => a * lx + b)),
			};
		}
		case "power": {
			if (xs.some((x) => x <= 0) || ys.some((y) => y <= 0)) return `Power fit needs ${xName} > 0 and ${yName} > 0`;
			const lnX = xs.map(Math.log);
			const lnY = ys.map(Math.log);
			const [lnA, b] = polyfit(lnX, lnY, 1);
			const a = Math.exp(lnA);
			const predict = (x: number) => a * x ** b;
			return {
				predict,
				equation: `${yName} = ${fmt(a)}${xName}^${fmt(b)}`,
				r2: rSquared(lnY, lnX.map((lx) => lnA + b * lx)),
			};
		}
		default:
			return "No trendline";
	}
}
