import { fitTrend, type TrendType } from "../core/Trendline";
import { dateFormat } from "./helper";
import { settings, wheelZoomFactor } from "../core/Settings";

export type ResultRow = { t: number; x: number; y: number; z: number };
type Axis = keyof ResultRow;

export class TableViewer {
	private root = document.getElementById("TableViewer") as HTMLDivElement;
	private tbody = document.querySelector("#result-table tbody") as HTMLTableSectionElement;
	private count = document.getElementById("table-viewer-count") as HTMLParagraphElement;
	private xSelect = document.getElementById("plot-x-axis") as HTMLSelectElement;
	private ySelect = document.getElementById("plot-y-axis") as HTMLSelectElement;
	private plotArea = document.getElementById("plot-area") as HTMLDivElement;
	private canvas = document.getElementById("result-plot") as HTMLCanvasElement;
	private trendSelect = document.getElementById("trend-type") as HTMLSelectElement;
	private orderSelect = document.getElementById("trend-order") as HTMLSelectElement;
	private orderGroup = document.getElementById("trend-order-group") as HTMLLabelElement;
	private trendInfo = document.getElementById("trend-info") as HTMLDivElement;
	private posGroup = document.getElementById("trend-pos-group") as HTMLDivElement;
	private posPicker = document.getElementById("trend-pos-picker") as HTMLDivElement;

	private rows: ResultRow[] = [];
	// Row indices the user clicked to hide from the plot
	private hidden = new Set<number>();
	private hovered: number | null = null;
	// The result the hidden set belongs to; a new result starts with nothing hidden
	private source: unknown = null;
	private trendVisible = true;
	// Screen positions of the points drawn in the last render, for hit-testing
	private drawnPoints: { px: number; py: number; i: number }[] = [];
	// Visible window as fractions [0..1] of the full (origin-anchored) range; zoom/pan move it
	private view = { x0: 0, x1: 1, y0: 0, y1: 1 };
	private plotRect = { left: 0, top: 0, w: 0, h: 0 };
	private pan: { startX: number; startY: number; view: { x0: number; x1: number; y0: number; y1: number } } | null = null;
	private static readonly MAX_ZOOM = 20;

	constructor() {
		document.getElementById("close-table-viewer")!.addEventListener("click", () => this.close());
		this.xSelect.addEventListener("change", () => this.resetView());
		this.ySelect.addEventListener("change", () => this.resetView());
		this.trendSelect.addEventListener("change", () => {
			this.orderGroup.classList.toggle("is-hidden", this.trendSelect.value !== "polynomial");
			this.posGroup.classList.toggle("is-hidden", this.trendSelect.value === "none");
			this.renderPlot();
		});
		// Move the equation box to one of 9 anchor positions
		this.posPicker.addEventListener("click", (e) => {
			const btn = (e.target as HTMLElement).closest("button");
			if (!btn) return;
			this.posPicker.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
			this.trendInfo.dataset.v = btn.dataset.v;
			this.trendInfo.dataset.h = btn.dataset.h;
		});
		// Click the equation to hide/show the trendline on the graph
		this.trendInfo.addEventListener("click", () => {
			this.trendVisible = !this.trendVisible;
			this.trendInfo.classList.toggle("trend-off", !this.trendVisible);
			this.renderPlot();
		});
		this.orderSelect.addEventListener("change", () => this.renderPlot());
		document.getElementById("export-csv")!.addEventListener("click", () => this.exportCsv());
		this.tbody.addEventListener("mouseover", (e) => this.setHovered(this.rowIndexOf(e)));
		this.tbody.addEventListener("mouseleave", () => this.setHovered(null));
		this.tbody.addEventListener("click", (e) => {
			const index = this.rowIndexOf(e);
			if (index !== null) this.toggleHidden(index);
		});
		// Points on the graph mirror the table rows: hover enlarges, click hides
		this.canvas.addEventListener("mousemove", (e) => {
			if (!this.pan) this.setHovered(this.pointAt(e), true);
		});
		this.bindZoomPan();
		// The plot reads the accent color from CSS when it draws
		settings.watch(["accentColor"], () => this.renderPlot(), false);
		this.canvas.addEventListener("mouseleave", () => {
			if (!this.pan) this.setHovered(null);
		});
		this.canvas.addEventListener("click", (e) => {
			const index = this.pointAt(e);
			if (index === null) return;
			this.toggleHidden(index);
			// The clicked point is gone; pick up whatever is under the cursor now
			this.setHovered(this.pointAt(e), true);
		});
		new ResizeObserver(() => {
			if (this.root.classList.contains("active")) this.renderPlot();
		}).observe(this.plotArea);
	}

	public open(rows: ResultRow[], source: unknown) {
		if (source !== this.source || rows.length !== this.rows.length) {
			this.hidden.clear();
			this.view = { x0: 0, x1: 1, y0: 0, y1: 1 };
		}
		this.source = source;
		this.rows = rows;
		this.hovered = null;
		this.root.classList.add("active");
		this.renderTable();
		this.renderPlot();
	}

	public close() {
		this.root.classList.remove("active");
	}

	// Exports every row (hidden or not), at full precision
	private exportCsv() {
		const cell = (v: number) => (Number.isFinite(v) ? String(v) : "");
		const lines = ["t,x,y,z", ...this.rows.map((r) => [r.t, r.x, r.y, r.z].map(cell).join(","))];
		const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `APTracker_result_${dateFormat(new Date(), "YYYY-MM-DD_HH-mm-ss")}.csv`;
		a.click();
		URL.revokeObjectURL(url);
	}

	private rowIndexOf(e: Event): number | null {
		const tr = (e.target as HTMLElement).closest("tr");
		return tr && this.tbody.contains(tr) ? tr.sectionRowIndex : null;
	}

	public resetView() {
		this.view = { x0: 0, x1: 1, y0: 0, y1: 1 };
		this.renderPlot();
	}

	// Same controls as the marker viewports: wheel zooms toward the cursor, right-drag pans
	private bindZoomPan() {
		this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
		this.canvas.addEventListener("dblclick", () => this.resetView());

		this.canvas.addEventListener("wheel", (e) => {
			e.preventDefault();
			const { left, top, w, h } = this.plotRect;
			if (w <= 0 || h <= 0) return;
			const rect = this.canvas.getBoundingClientRect();
			// Cursor position as a fraction of the plot area (y measured from the bottom)
			const fx = Math.min(Math.max((e.clientX - rect.left - left) / w, 0), 1);
			const fy = Math.min(Math.max(1 - (e.clientY - rect.top - top) / h, 0), 1);

			const v = this.view;
			const span = v.x1 - v.x0;
			const factor = wheelZoomFactor(e.deltaY);
			const newSpan = Math.min(Math.max(span / factor, 1 / TableViewer.MAX_ZOOM), 1);
			const ratio = newSpan / span;
			const ax = v.x0 + fx * span;
			const ay = v.y0 + fy * (v.y1 - v.y0);
			this.view = clampView({
				x0: ax - (ax - v.x0) * ratio,
				x1: ax - (ax - v.x0) * ratio + newSpan,
				y0: ay - (ay - v.y0) * ratio,
				y1: ay - (ay - v.y0) * ratio + newSpan,
			});
			this.renderPlot();
		}, { passive: false });

		this.canvas.addEventListener("mousedown", (e) => {
			if (e.button !== 2) return;
			e.preventDefault();
			this.pan = { startX: e.clientX, startY: e.clientY, view: { ...this.view } };
			this.setHovered(null);
			this.canvas.style.cursor = "grabbing";
		});

		window.addEventListener("mousemove", (e) => {
			if (!this.pan) return;
			const { w, h } = this.plotRect;
			const start = this.pan.view;
			const dx = ((e.clientX - this.pan.startX) / w) * (start.x1 - start.x0);
			const dy = ((e.clientY - this.pan.startY) / h) * (start.y1 - start.y0);
			this.view = clampView({ x0: start.x0 - dx, x1: start.x1 - dx, y0: start.y0 + dy, y1: start.y1 + dy });
			this.renderPlot();
		});

		window.addEventListener("mouseup", (e) => {
			if (e.button !== 2 || !this.pan) return;
			this.pan = null;
			this.canvas.style.cursor = "";
		});
	}

	private setHovered(index: number | null, fromPlot = false) {
		this.canvas.style.cursor = fromPlot && index !== null ? "pointer" : "";
		if (index === this.hovered) return;
		if (this.hovered !== null) this.tbody.rows[this.hovered]?.classList.remove("hovered");
		this.hovered = index;
		if (index !== null) {
			const row = this.tbody.rows[index];
			row?.classList.add("hovered");
			if (fromPlot) row?.scrollIntoView({ block: "nearest" });
		}
		this.renderPlot();
	}

	private toggleHidden(index: number) {
		if (!this.hidden.delete(index)) this.hidden.add(index);
		this.tbody.rows[index].classList.toggle("hidden-row", this.hidden.has(index));
		this.updateCount();
		this.renderPlot();
	}

	// Row index of the drawn point nearest the cursor, within a small radius
	private pointAt(e: MouseEvent): number | null {
		const rect = this.canvas.getBoundingClientRect();
		const mx = e.clientX - rect.left;
		const my = e.clientY - rect.top;
		let best: number | null = null;
		let bestDist = 8 ** 2;
		for (const { px, py, i } of this.drawnPoints) {
			const d = (px - mx) ** 2 + (py - my) ** 2;
			if (d <= bestDist) {
				bestDist = d;
				best = i;
			}
		}
		return best;
	}

	private updateCount() {
		const total = this.rows.length;
		const hidden = this.hidden.size;
		this.count.textContent = `${total} point${total === 1 ? "" : "s"}` + (hidden ? ` · ${hidden} hidden` : "");
	}

	private renderTable() {
		const fmt = (v: number, digits: number) => (Number.isFinite(v) ? v.toFixed(digits) : "–");
		const fragment = document.createDocumentFragment();
		for (const [index, row] of this.rows.entries()) {
			const tr = document.createElement("tr");
			tr.classList.toggle("hidden-row", this.hidden.has(index));
			for (const [value, digits] of [[row.t, 3], [row.x, 2], [row.y, 2], [row.z, 2]]) {
				const td = document.createElement("td");
				td.textContent = fmt(value, digits);
				tr.appendChild(td);
			}
			fragment.appendChild(tr);
		}
		this.tbody.replaceChildren(fragment);
		this.updateCount();
	}

	private renderPlot() {
		const xKey = this.xSelect.value as Axis;
		const yKey = this.ySelect.value as Axis;
		const points = this.rows
			.map((r, i) => [r[xKey], r[yKey], i] as const)
			.filter(([x, y, i]) => !this.hidden.has(i) && Number.isFinite(x) && Number.isFinite(y));

		const width = this.plotArea.clientWidth;
		const height = this.plotArea.clientHeight;
		const dpr = window.devicePixelRatio || 1;
		this.canvas.width = Math.round(width * dpr);
		this.canvas.height = Math.round(height * dpr);
		const ctx = this.canvas.getContext("2d")!;
		this.drawnPoints = [];
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, width, height);

		this.plotArea.classList.toggle("empty", points.length === 0);
		this.trendInfo.classList.add("is-hidden");
		if (points.length === 0 || width === 0 || height === 0) return;

		const css = getComputedStyle(document.documentElement);
		const gridColor = css.getPropertyValue("--border-color").trim();
		const labelColor = css.getPropertyValue("--text2-color").trim();
		const seriesColor = css.getPropertyValue("--accent2-color").trim();
		const trendColor = css.getPropertyValue("--warning-color").trim();
		const font = `12px 'Google Sans', sans-serif`;

		const margin = { top: 20, right: 25, bottom: 50, left: 70 };
		const plotW = width - margin.left - margin.right;
		const plotH = height - margin.top - margin.bottom;
		if (plotW <= 0 || plotH <= 0) return;

		this.plotRect = { left: margin.left, top: margin.top, w: plotW, h: plotH };
		const xFull = originRange(points.map((p) => p[0]));
		const yFull = originRange(points.map((p) => p[1]));
		const lerp = ([a, b]: [number, number], f: number) => a + (b - a) * f;
		const xRange: [number, number] = [lerp(xFull, this.view.x0), lerp(xFull, this.view.x1)];
		const yRange: [number, number] = [lerp(yFull, this.view.y0), lerp(yFull, this.view.y1)];
		const sx = (v: number) => margin.left + ((v - xRange[0]) / (xRange[1] - xRange[0])) * plotW;
		const sy = (v: number) => margin.top + plotH - ((v - yRange[0]) / (yRange[1] - yRange[0])) * plotH;

		// Grid + ticks
		ctx.font = font;
		ctx.lineWidth = 1;
		ctx.strokeStyle = gridColor;
		ctx.fillStyle = labelColor;

		ctx.textAlign = "center";
		ctx.textBaseline = "top";
		for (const v of niceTicks(xRange[0], xRange[1], Math.max(2, Math.floor(plotW / 90)))) {
			const x = Math.round(sx(v)) + 0.5;
			ctx.beginPath();
			ctx.moveTo(x, margin.top);
			ctx.lineTo(x, margin.top + plotH);
			ctx.stroke();
			ctx.fillText(formatTick(v), x, margin.top + plotH + 8);
		}

		ctx.textAlign = "right";
		ctx.textBaseline = "middle";
		for (const v of niceTicks(yRange[0], yRange[1], Math.max(2, Math.floor(plotH / 60)))) {
			const y = Math.round(sy(v)) + 0.5;
			ctx.beginPath();
			ctx.moveTo(margin.left, y);
			ctx.lineTo(margin.left + plotW, y);
			ctx.stroke();
			ctx.fillText(formatTick(v), margin.left - 8, y);
		}

		// Axis labels
		ctx.textAlign = "center";
		ctx.textBaseline = "bottom";
		ctx.fillText(axisLabel(xKey), margin.left + plotW / 2, height - 8);
		ctx.save();
		ctx.translate(16, margin.top + plotH / 2);
		ctx.rotate(-Math.PI / 2);
		ctx.textBaseline = "middle";
		ctx.fillText(axisLabel(yKey), 0, 0);
		ctx.restore();

		// Series (row order, so x-vs-y shows the trajectory)
		ctx.save();
		ctx.beginPath();
		ctx.rect(margin.left, margin.top, plotW, plotH);
		ctx.clip();

		ctx.strokeStyle = seriesColor;
		ctx.lineWidth = 1.5;
		ctx.lineJoin = "round";
		ctx.beginPath();
		points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(sx(x), sy(y)) : ctx.lineTo(sx(x), sy(y))));
		ctx.stroke();

		// Trendline, fitted to the visible points
		const trendType = this.trendSelect.value as TrendType;
		if (trendType !== "none") {
			const trend = fitTrend(
				trendType,
				Number(this.orderSelect.value),
				points.map((p) => p[0]),
				points.map((p) => p[1]),
				xKey,
				yKey,
			);
			this.trendInfo.classList.remove("is-hidden");
			const [eqEl, r2El] = this.trendInfo.querySelectorAll("p");
			if (typeof trend === "string") {
				eqEl.textContent = trend;
				r2El.textContent = "";
			} else {
				eqEl.textContent = trend.equation;
				r2El.textContent = `R² = ${trend.r2.toFixed(4)}`;
			}
			if (typeof trend !== "string" && this.trendVisible) {
				ctx.strokeStyle = trendColor;
				ctx.lineWidth = 2;
				ctx.setLineDash([6, 4]);
				ctx.beginPath();
				let drawing = false;
				const steps = Math.max(100, Math.round(plotW));
				for (let s = 0; s <= steps; s++) {
					const x = xRange[0] + ((xRange[1] - xRange[0]) * s) / steps;
					const y = trend.predict(x);
					if (!Number.isFinite(y)) {
						drawing = false;
						continue;
					}
					// Clamp far off-screen values so huge numbers don't break the path
					const py = Math.max(-1e4, Math.min(1e4, sy(y)));
					if (drawing) ctx.lineTo(sx(x), py);
					else ctx.moveTo(sx(x), py);
					drawing = true;
				}
				ctx.stroke();
				ctx.setLineDash([]);
			}
		}

		ctx.fillStyle = seriesColor;
		for (const [x, y] of points) {
			ctx.beginPath();
			ctx.arc(sx(x), sy(y), 2.5, 0, Math.PI * 2);
			ctx.fill();
		}

		// Enlarge the hovered point (from the table row or the graph)
		// Only points inside the (zoomed) plot area can be hovered/clicked
		this.drawnPoints = points
			.map(([x, y, i]) => ({ px: sx(x), py: sy(y), i }))
			.filter(({ px, py }) => px >= margin.left && px <= margin.left + plotW && py >= margin.top && py <= margin.top + plotH);
		const hoveredPoint = points.find(([, , i]) => i === this.hovered);
		if (hoveredPoint) {
			const [x, y] = hoveredPoint;
			ctx.beginPath();
			ctx.arc(sx(x), sy(y), 7, 0, Math.PI * 2);
			ctx.fill();
			ctx.lineWidth = 2;
			ctx.strokeStyle = labelColor;
			ctx.stroke();
		}
		ctx.restore();
	}
}

function axisLabel(key: Axis): string {
	return key === "t" ? "t (s)" : key;
}

// Full range always includes 0, so the plot starts at the origin; padding only on the data side(s)
function originRange(values: number[]): [number, number] {
	const lo = Math.min(0, ...values);
	const hi = Math.max(0, ...values);
	if (lo === hi) return [0, 1];
	const pad = (hi - lo) * 0.05;
	return [lo < 0 ? lo - pad : 0, hi > 0 ? hi + pad : 0];
}

// Keep the zoom window inside the full range
function clampView(v: { x0: number; x1: number; y0: number; y1: number }) {
	const fit = (a: number, b: number): [number, number] => {
		const span = b - a;
		const start = Math.min(Math.max(a, 0), 1 - span);
		return [start, start + span];
	};
	const [x0, x1] = fit(v.x0, v.x1);
	const [y0, y1] = fit(v.y0, v.y1);
	return { x0, x1, y0, y1 };
}

function niceTicks(min: number, max: number, target: number): number[] {
	const rawStep = (max - min) / target;
	const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
	const residual = rawStep / magnitude;
	const step = (residual > 5 ? 10 : residual > 2 ? 5 : residual > 1 ? 2 : 1) * magnitude;
	const ticks: number[] = [];
	for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
		ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
	}
	return ticks;
}

function formatTick(v: number): string {
	if (v === 0) return "0";
	const abs = Math.abs(v);
	if (abs >= 1e5 || abs < 1e-3) return v.toExponential(1);
	return parseFloat(v.toPrecision(6)).toString();
}
