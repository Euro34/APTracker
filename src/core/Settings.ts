// User preferences, saved in localStorage and applied live through change events

export const VIZ_ACTIONS = {
	playPause: "Play / pause",
	prevFrame: "Previous frame",
	nextFrame: "Next frame",
	toStart: "Jump to first frame",
	toEnd: "Jump to last frame",
	slower: "Slower playback",
	faster: "Faster playback",
	fit: "Fit view",
	togglePanel: "Show / hide side panel",
	exitCameraView: "Leave camera view",
} as const;
export type VizAction = keyof typeof VIZ_ACTIONS;

export const TARGET_ACTIONS = {
	playPause: "Play / pause",
	prevFrame: "Previous frame",
	nextFrame: "Next frame",
	deleteMark: "Delete mark on this frame",
	autoTrack: "Auto track this frame",
	toggleAutoForward: "Toggle auto forwarding",
	mark: "Mark at the crosshair (touch mode)",
	switchCamera: "Switch camera A / B",
} as const;
export type TargetAction = keyof typeof TARGET_ACTIONS;

export const REF_ACTIONS = {
	playPause: "Play / pause",
	prevFrame: "Previous frame",
	nextFrame: "Next frame",
	deleteMark: "Delete mark of the selected corner",
	prevCorner: "Previous corner",
	nextCorner: "Next corner",
	corner1: "Select Bottom · Front · Left",
	corner2: "Select Bottom · Front · Right",
	corner3: "Select Bottom · Back · Left",
	corner4: "Select Bottom · Back · Right",
	corner5: "Select Top · Front · Left",
	corner6: "Select Top · Front · Right",
	corner7: "Select Top · Back · Left",
	corner8: "Select Top · Back · Right",
	mark: "Mark at the crosshair (touch mode)",
	switchCamera: "Switch camera A / B",
} as const;
export type RefAction = keyof typeof REF_ACTIONS;

export const SYNC_ACTIONS = {
	playPause: "Play / pause both",
	prevFrame: "Previous frame (both)",
	nextFrame: "Next frame (both)",
	toStart: "Jump to trim start (both)",
	toEnd: "Jump to trim end (both)",
	toggleLink: "Link / unlink trims",
	matchDuration: "Match duration",
} as const;
export type SyncAction = keyof typeof SYNC_ACTIONS;

// Each action can have up to this many keys
export const MAX_KEYS_PER_ACTION = 2;

export type KeyMap<A extends string> = Record<A, string[]>;

export interface SettingsData {
	// General
	warnOnLeave: boolean;
	reduceMotion: boolean;

	// Appearance
	accentColor: string;
	vizBackground: string;
	diagramBackground: string;
	gridColor: string;
	axisXColor: string;
	axisYColor: string;
	axisZColor: string;
	referenceColor: string;
	cameraAColor: string;
	cameraBColor: string;
	targetMarkColor: string;
	markSize: number;

	// Controls
	videoZoomSensitivity: number;
	invertZoom: boolean;
	maxVideoZoom: number;
	orbitRotateSpeed: number;
	orbitZoomSpeed: number;
	orbitPanSpeed: number;
	orbitDamping: boolean;
	frameStep: number;
	touchMode: boolean;

	// Keyboard
	vizKeys: KeyMap<VizAction>;
	targetKeys: KeyMap<TargetAction>;
	refKeys: KeyMap<RefAction>;
	syncKeys: KeyMap<SyncAction>;

	// 3D Visualizer
	vizDefaultSpeed: number;
	vizDefaultFov: number;
	vizShowHud: boolean;
	vizShowViewCube: boolean;
	vizInterpolateDefault: boolean;
}

export type SettingKey = keyof SettingsData;

export const DEFAULT_SETTINGS: SettingsData = {
	warnOnLeave: true,
	reduceMotion: false,

	accentColor: "#3bbb8e",
	vizBackground: "#171717",
	diagramBackground: "#1a1a2e",
	gridColor: "#2a2a2a",
	axisXColor: "#ff4444",
	axisYColor: "#44ff44",
	axisZColor: "#4488ff",
	referenceColor: "#4fc3f7",
	cameraAColor: "#9acbff",
	cameraBColor: "#f0a35e",
	targetMarkColor: "#fafafa",
	markSize: 3.5,

	videoZoomSensitivity: 1,
	invertZoom: false,
	maxVideoZoom: 20,
	orbitRotateSpeed: 1,
	orbitZoomSpeed: 1,
	orbitPanSpeed: 1,
	orbitDamping: true,
	frameStep: 1,
	touchMode: false,

	vizKeys: {
		playPause: [" "],
		prevFrame: ["ArrowLeft"],
		nextFrame: ["ArrowRight"],
		toStart: ["["],
		toEnd: ["]"],
		slower: [","],
		faster: ["."],
		fit: ["f"],
		togglePanel: ["p"],
		exitCameraView: ["Escape"],
	},
	targetKeys: {
		playPause: [" "],
		prevFrame: ["ArrowLeft"],
		nextFrame: ["ArrowRight"],
		deleteMark: ["Delete", "Backspace"],
		autoTrack: ["t"],
		toggleAutoForward: ["a"],
		mark: ["Enter"],
		switchCamera: ["Tab"],
	},
	refKeys: {
		playPause: [" "],
		prevFrame: ["ArrowLeft"],
		nextFrame: ["ArrowRight"],
		deleteMark: ["Delete", "Backspace"],
		prevCorner: ["ArrowUp"],
		nextCorner: ["ArrowDown"],
		corner1: ["1"],
		corner2: ["2"],
		corner3: ["3"],
		corner4: ["4"],
		corner5: ["5"],
		corner6: ["6"],
		corner7: ["7"],
		corner8: ["8"],
		mark: ["Enter"],
		switchCamera: ["Tab"],
	},
	syncKeys: {
		playPause: [" "],
		prevFrame: ["ArrowLeft"],
		nextFrame: ["ArrowRight"],
		toStart: ["["],
		toEnd: ["]"],
		toggleLink: ["l"],
		matchDuration: ["m"],
	},

	vizDefaultSpeed: 1,
	vizDefaultFov: 45,
	vizShowHud: true,
	vizShowViewCube: true,
	vizInterpolateDefault: true,
};

const STORAGE_KEY = "aptracker.settings.v1";

type Listener = () => void;

class SettingsStore {
	private data: SettingsData;
	private listeners = new Map<Listener, SettingKey[] | null>();

	constructor() {
		this.data = this.load();
	}

	public get<K extends SettingKey>(key: K): SettingsData[K] {
		return this.data[key];
	}

	public set<K extends SettingKey>(key: K, value: SettingsData[K]) {
		if (JSON.stringify(this.data[key]) === JSON.stringify(value)) return;
		this.data[key] = clone(value);
		this.save();
		this.emit([key]);
	}

	// Reset the given keys (all when omitted) to their defaults
	public reset(keys?: SettingKey[]) {
		const list = keys ?? (Object.keys(DEFAULT_SETTINGS) as SettingKey[]);
		for (const k of list) (this.data as any)[k] = clone(DEFAULT_SETTINGS[k]);
		this.save();
		this.emit(list);
	}

	public isDefault(key: SettingKey): boolean {
		return JSON.stringify(this.data[key]) === JSON.stringify(DEFAULT_SETTINGS[key]);
	}

	// Run `fn` now and whenever one of `keys` changes (any key when null). Returns an unsubscribe function
	public watch(keys: SettingKey[] | null, fn: Listener, immediate = true): () => void {
		this.listeners.set(fn, keys);
		if (immediate) fn();
		return () => this.listeners.delete(fn);
	}

	private emit(changed: SettingKey[]) {
		for (const [fn, keys] of this.listeners) {
			if (keys === null || keys.some((k) => changed.includes(k))) fn();
		}
	}

	private load(): SettingsData {
		const data = clone(DEFAULT_SETTINGS);
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			if (!raw) return data;
			const saved = JSON.parse(raw) as Partial<SettingsData>;
			for (const k of Object.keys(DEFAULT_SETTINGS) as SettingKey[]) {
				const v = saved[k];
				if (v === undefined || typeof v !== typeof DEFAULT_SETTINGS[k]) continue;
				if (k === "vizKeys" || k === "targetKeys" || k === "refKeys" || k === "syncKeys") {
					// Keep defaults for actions added since the settings were saved
					const merged: Record<string, string[]> = { ...(DEFAULT_SETTINGS[k] as Record<string, string[]>) };
					for (const [action, keys] of Object.entries(v as Record<string, unknown>)) {
						if (action in merged && Array.isArray(keys)) merged[action] = keys.filter((x) => typeof x === "string");
					}
					(data as any)[k] = merged;
				} else {
					(data as any)[k] = v;
				}
			}
		} catch {
			// Corrupt or unavailable storage: fall back to defaults
		}
		return data;
	}

	private save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
		} catch {
			// Private mode / quota: settings still apply for this session
		}
	}
}

function clone<T>(v: T): T {
	return typeof v === "object" && v !== null ? JSON.parse(JSON.stringify(v)) : v;
}

export const settings = new SettingsStore();

// Page-wide CSS variables. Registered here, at load, so they update before any module's
// own listener runs (modules like the plot read these variables when they redraw)
{
	const root = document.documentElement;
	settings.watch(["accentColor"], () => {
		const c = settings.get("accentColor");
		root.style.setProperty("--accent2-color", c);
		root.style.setProperty("--accent3-color", rgba(c, 0.31));
	});
	settings.watch(["axisXColor", "axisYColor", "axisZColor"], () => {
		root.style.setProperty("--axis-x-color", settings.get("axisXColor"));
		root.style.setProperty("--axis-y-color", settings.get("axisYColor"));
		root.style.setProperty("--axis-z-color", settings.get("axisZColor"));
	});
	settings.watch(["reduceMotion"], () => {
		root.classList.toggle("reduce-motion", settings.get("reduceMotion"));
	});
}

// Keys

// Letters match regardless of Shift / Caps Lock
export function normalizeKey(key: string): string {
	return key.length === 1 ? key.toLowerCase() : key;
}

const KEY_LABELS: Record<string, string> = {
	" ": "Space",
	ArrowLeft: "←",
	ArrowRight: "→",
	ArrowUp: "↑",
	ArrowDown: "↓",
	Escape: "Esc",
	Backspace: "Backspace",
	Delete: "Del",
	Enter: "Enter",
	Tab: "Tab",
	PageUp: "Page Up",
	PageDown: "Page Down",
};

export function keyLabel(key: string): string {
	if (KEY_LABELS[key]) return KEY_LABELS[key];
	return key.length === 1 ? key.toUpperCase() : key;
}

// First action bound to the key, if any
export function actionForKey<A extends string>(map: KeyMap<A>, key: string): A | undefined {
	const k = normalizeKey(key);
	return (Object.keys(map) as A[]).find((a) => map[a].some((b) => normalizeKey(b) === k));
}

// Should a page-level shortcut handler ignore this event?
export function isTypingTarget(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el || !el.tagName) return false;
	return el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.isContentEditable;
}

// Colors

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m ? parseInt(m[1], 16) : 0;
	return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgba(hex: string, alpha: number): string {
	const { r, g, b } = hexToRgb(hex);
	return `rgba(${r},${g},${b},${alpha})`;
}

// Zoom multiplier for one wheel event, honouring sensitivity and inversion settings
export function wheelZoomFactor(deltaY: number): number {
	const sign = settings.get("invertZoom") ? -1 : 1;
	return Math.max(0.2, 1 - (sign * deltaY * settings.get("videoZoomSensitivity")) / 1000);
}

// Orbit sensitivity for the small reference object diagrams
export function applyOrbitSpeeds(controls: { rotateSpeed: number; zoomSpeed: number; panSpeed: number }) {
	controls.rotateSpeed = settings.get("orbitRotateSpeed");
	controls.zoomSpeed = settings.get("orbitZoomSpeed");
	controls.panSpeed = settings.get("orbitPanSpeed");
}

// Settings that change how the reference object diagrams look or respond
export const DIAGRAM_KEYS: SettingKey[] = ["diagramBackground", "referenceColor", "axisXColor", "axisYColor", "axisZColor", "orbitRotateSpeed", "orbitZoomSpeed", "orbitPanSpeed"];

export function axisColors(): [string, string, string] {
	return [settings.get("axisXColor"), settings.get("axisYColor"), settings.get("axisZColor")];
}
