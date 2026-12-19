import { settings, wheelZoomFactor } from "./Settings";

export class PanZoom {
	private viewPort: HTMLElement;
	private container: HTMLElement;
	private content: HTMLVideoElement;
	private overlay: HTMLCanvasElement[];

	// Scale to keep overlay sharp
	public overlay_scale = 1;
    // Limit the total number of pixels in the overlay canvases to avoid hitting browser limits.
    private static readonly MAX_OVERLAY_PIXELS = isIOS()? 32000000: 64000000;
	private zoom = 1;
	private panX = 0;
	private panY = 0;
	// Crosshair marking: the view pans under a fixed centre crosshair instead of marking by click
	private touchMode = false;

	// pan state
	private isPanning = false;
	private panStartX = 0;
	private panStartY = 0;
	private panStartOffsetX = 0;
	private panStartOffsetY = 0;

	// Values are in [0,1] relative to video dimensions, or null if outside
	public normMousePos: { x: number; y: number } | null = null;

	// Callbacks
	public onLeftClick?: (pos: { x: number; y: number }) => void;
    public onMiddleClick?: (pos: { x: number; y: number }) => void;
	public onRightClick?: (pos: { x: number; y: number }) => void;
    public onMouseMove?: (pos: { x: number; y: number } | null) => void;
	public onViewChange?: () => void;

	constructor(viewPort: HTMLElement, container: HTMLElement, content: HTMLVideoElement, overlays: HTMLCanvasElement[]) {
		this.viewPort = viewPort;
		this.container = container;
		this.content = content;
		this.overlay = overlays;
		this.bindEvents();

        new ResizeObserver(() => {
            if (this.viewPort.clientWidth === 0 || this.viewPort.clientHeight === 0) return;
            // Refit on every resize: rotation, collapsing a marker panel, or the page first becoming visible
            this.clampPan();
            this.applyTransform();
        }).observe(this.viewPort);
	}

	public setTouchMode(on: boolean): void {
		this.touchMode = on;
		this.isPanning = false;
		this.clampPan();
		this.applyTransform();
	}

	// Viewport centre (the crosshair) in normalized video coordinates, or null if it is off the video
	public centerNorm(): { x: number; y: number } | null {
		const vp = this.viewPort.getBoundingClientRect();
		return this.toNorm({ clientX: vp.left + vp.width / 2, clientY: vp.top + vp.height / 2 });
	}

	public resetView(): void {
		this.zoom = 1;
		this.panX = 0;
		this.panY = 0;
		this.applyTransform();
	}

	private bindEvents(): void {
		// Pointer events cover mouse, pen and touch. iOS does not reliably send
		// mouse events for taps on a <video>, so mouse events alone break marking there.
		this.viewPort.addEventListener("pointerdown", (e) => {
			if (this.isUIElement(e.target)) return;
			if (e.pointerType === "touch") {
				this.onTouchDown(e);
				return;
			}

			const pos = this.toNorm(e);
			if (e.button === 0) {
				// In touch mode left-drag pans and clicks never mark
				if (this.touchMode) this.startPan(e);
				else if (pos) this.onLeftClick?.(pos);
			} else if (e.button === 1) {
				if (pos) this.onMiddleClick?.(pos);
			} else if (e.button === 2) {
				if (pos) this.onRightClick?.(pos);
				this.startPan(e);
			}
		});

		this.viewPort.addEventListener("pointermove", (e) => {
			if (e.pointerType === "touch") {
				this.onTouchMove(e);
				return;
			}

			if (this.isPanning) {
				this.panX = this.panStartOffsetX + (e.clientX - this.panStartX);
				this.panY = this.panStartOffsetY + (e.clientY - this.panStartY);
				this.clampPan();
				this.applyTransform();
			}

			// Track normalized cursor position (hover guides); in touch mode the guides follow the crosshair
			if (this.touchMode) return;
			if (this.isUIElement(e.target)) {
				this.normMousePos = null;
				this.onMouseMove?.(null);
				return;
			}
			this.normMousePos = this.toNorm(e);
			this.onMouseMove?.(this.normMousePos);
		});

		const onUp = (e: PointerEvent) => {
			if (e.pointerType === "touch") {
				this.onTouchUp(e);
				return;
			}
			if (this.isPanning && !(e.buttons & 3)) this.isPanning = false;
		};
		this.viewPort.addEventListener("pointerup", onUp);
		this.viewPort.addEventListener("pointercancel", onUp);

		this.viewPort.addEventListener("pointerleave", (e) => {
			if (e.pointerType === "touch" || this.touchMode) return;
			this.normMousePos = null;
			this.onMouseMove?.(null);
		});

		this.viewPort.addEventListener("contextmenu", (e) => {
			e.preventDefault();
		});

		// Scroll wheel / trackpad pinch: zoom toward cursor
		this.viewPort.addEventListener("wheel", (e) => {
			e.preventDefault();
			if (this.isUIElement(e.target)) return;
			const factor = wheelZoomFactor(e.deltaY);
			const newZoom = Math.min(Math.max(this.zoom * factor, 1), settings.get("maxVideoZoom"));
			const { x, y } = this.toCenterOffset(e.clientX, e.clientY);
			this.zoomAround(x, y, newZoom, this.zoom, this.panX, this.panY, x, y);
		}, { passive: false });
	}

	// Touch: tap marks, one finger drags when zoomed in, two fingers pinch-zoom and pan.
	private touches = new Map<number, { x: number; y: number }>();
	private tap: { id: number; x: number; y: number } | null = null;
	private gesture: {
		zoom: number; panX: number; panY: number;
		midX: number; midY: number; dist: number;
	} | null = null;
	private static readonly TAP_SLOP = 10; // px a finger may wander and still count as a tap

	private onTouchDown(e: PointerEvent): void {
		e.preventDefault();
		this.viewPort.setPointerCapture(e.pointerId);
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		this.tap = this.touches.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
		this.startGesture();
	}

	private onTouchMove(e: PointerEvent): void {
		if (!this.touches.has(e.pointerId)) return;
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.tap && Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) > PanZoom.TAP_SLOP) {
			this.tap = null;
		}
		if (this.tap || !this.gesture) return;

		const g = this.gesture;
		const { mid, dist } = this.touchCentroid();
		const newZoom = g.dist > 0
			? Math.min(Math.max(g.zoom * (dist / g.dist), 1), settings.get("maxVideoZoom"))
			: g.zoom;
		this.zoomAround(g.midX, g.midY, newZoom, g.zoom, g.panX, g.panY, mid.x, mid.y);
	}

	private onTouchUp(e: PointerEvent): void {
		if (!this.touches.delete(e.pointerId)) return;
		const tap = this.tap;
		this.tap = null;
		if (!this.touchMode && e.type === "pointerup" && tap && tap.id === e.pointerId && this.touches.size === 0) {
			const pos = this.toNorm(e);
			if (pos) this.onLeftClick?.(pos);
		}
		// Re-anchor so lifting one finger of a pinch doesn't make the view jump
		this.startGesture();
	}

	private startGesture(): void {
		if (this.touches.size === 0) {
			this.gesture = null;
			return;
		}
		const { mid, dist } = this.touchCentroid();
		this.gesture = { zoom: this.zoom, panX: this.panX, panY: this.panY, midX: mid.x, midY: mid.y, dist };
	}

	// Midpoint of the active touches (relative to viewport centre) and spread of the first two
	private touchCentroid(): { mid: { x: number; y: number }; dist: number } {
		const pts = [...this.touches.values()];
		const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
		const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
		const dist = pts.length >= 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
		return { mid: this.toCenterOffset(cx, cy), dist };
	}

	private toCenterOffset(clientX: number, clientY: number): { x: number; y: number } {
		const rect = this.viewPort.getBoundingClientRect();
		return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
	}

	// Keep the content point that was under (fromX, fromY) at zoom fromZoom / pan (fromPanX, fromPanY)
	// under (toX, toY) at newZoom. Offsets are relative to the viewport centre.
	private zoomAround(fromX: number, fromY: number, newZoom: number, fromZoom: number,
		fromPanX: number, fromPanY: number, toX: number, toY: number): void {
		const r = newZoom / fromZoom;
		this.panX = toX - r * (fromX - fromPanX);
		this.panY = toY - r * (fromY - fromPanY);
		this.zoom = newZoom;
		this.clampPan();
		this.applyTransform();
	}

	private startPan(e: PointerEvent): void {
		e.preventDefault();
		this.viewPort.setPointerCapture(e.pointerId);
		this.isPanning = true;
		this.panStartX = e.clientX;
		this.panStartY = e.clientY;
		this.panStartOffsetX = this.panX;
		this.panStartOffsetY = this.panY;
	}

    private isUIElement(target: EventTarget | null): boolean {
        if (!target || !(target instanceof Element)) return false;
        return !!target.closest('.player, .delete, button');
    }


	// Private — coordinate helpers
	private toNorm(e: { clientX: number; clientY: number }): { x: number; y: number } | null {
		const rect = this.container.getBoundingClientRect();
		const x = (e.clientX - rect.left) / rect.width;
		const y = (e.clientY - rect.top) / rect.height;
		if (x < 0 || x > 1 || y < 0 || y > 1) return null;
		return { x, y };
	}

	// Transform
	private clampPan(): void {
        const vpW = this.viewPort.clientWidth;
        const vpH = this.viewPort.clientHeight;
        let maxX = ((this.zoom - 1) / 2) * vpW;
        let maxY = ((this.zoom - 1) / 2) * vpH;
		if (this.touchMode) {
			// Let every video edge reach the centre so any point can go under the crosshair
			const { w, h } = this.fitSize(vpW, vpH);
			maxX = (w * this.zoom) / 2;
			maxY = (h * this.zoom) / 2;
		}
        this.panX = Math.min(Math.max(this.panX, -maxX), maxX);
        this.panY = Math.min(Math.max(this.panY, -maxY), maxY);
    }

    public fitCanvasToVideo(): void {
        const vw = this.content.videoWidth;
        const vh = this.content.videoHeight;
        if (!vw || !vh) return;
        this.overlay_scale = Math.sqrt(PanZoom.MAX_OVERLAY_PIXELS / (vw * vh));
		console.log(this.overlay_scale);
        for (const canvas of this.overlay) {
            canvas.width = Math.floor(vw * this.overlay_scale);
            canvas.height = Math.floor(vh * this.overlay_scale);
        }
    }

	private applyTransform(): void {
		const vpW = this.viewPort.clientWidth;
		const vpH = this.viewPort.clientHeight;

		// Hidden page: the ResizeObserver applies it once the viewport has a size
		if (vpW === 0 || vpH === 0) return;

		const fit = this.fitSize(vpW, vpH);
		const SIZE_ZOOM_CAP = 10;
		const sizeZoom = Math.min(this.zoom, SIZE_ZOOM_CAP);
		const scaleZoom = this.zoom / sizeZoom;

		const fitW = fit.w * sizeZoom;
		const fitH = fit.h * sizeZoom;

		this.container.style.width = `${fitW}px`;
		this.container.style.height = `${fitH}px`;
		this.content.style.width = `${fitW}px`;
		this.content.style.height = `${fitH}px`;

		for (const canvas of this.overlay) {
			canvas.style.width = `${fitW}px`;
			canvas.style.height = `${fitH}px`;
		}

		this.container.style.position = 'absolute';
		this.container.style.left = '50%';
		this.container.style.top = '50%';
		this.container.style.transform =
			`translate(calc(-50% + ${this.panX}px), calc(-50% + ${this.panY}px)) scale(${scaleZoom})`;
		this.onViewChange?.();
	}

	// Video size at zoom 1, fitted inside the viewport
	private fitSize(vpW: number, vpH: number): { w: number; h: number } {
		const vw = this.content.videoWidth || vpW;
		const vh = this.content.videoHeight || vpH;
		const fitScale = Math.min(vpW / vw, vpH / vh);
		return { w: vw * fitScale, h: vh * fitScale };
	}
}

function isIOS(): boolean {
	return /iPhone|iPad|iPod/.test(navigator.userAgent)
		|| (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
}