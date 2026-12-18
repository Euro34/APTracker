import {
	settings,
	DEFAULT_SETTINGS,
	VIZ_ACTIONS,
	TARGET_ACTIONS,
	REF_ACTIONS,
	SYNC_ACTIONS,
	MAX_KEYS_PER_ACTION,
	keyLabel,
	normalizeKey,
	type SettingKey,
	type KeyMap,
} from "../core/Settings";

type ColorKey = { [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends string ? K : never }[SettingKey];
type BoolKey = { [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends boolean ? K : never }[SettingKey];
type NumKey = { [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends number ? K : never }[SettingKey];
type KeysKey = "vizKeys" | "targetKeys" | "refKeys" | "syncKeys";

type Row =
	| { kind: "color"; key: ColorKey; label: string; desc?: string }
	| { kind: "toggle"; key: BoolKey; label: string; desc?: string }
	| { kind: "range"; key: NumKey; label: string; desc?: string; min: number; max: number; step: number; format: (v: number) => string }
	| { kind: "select"; key: NumKey; label: string; desc?: string; options: [number, string][] }
	| { kind: "keys"; key: KeysKey; actions: Record<string, string> };

interface Section {
	title: string;
	desc?: string;
	rows: Row[];
}

interface Category {
	id: string;
	title: string;
	desc: string;
	sections: Section[];
}

const times = (v: number) => `${Number(v.toFixed(2))}×`;

const CATEGORIES: Category[] = [
	{
		id: "general",
		title: "General",
		desc: "Behaviour of the app as a whole.",
		sections: [
			{
				title: "Session",
				rows: [
					{ kind: "toggle", key: "warnOnLeave", label: "Warn before leaving", desc: "Ask for confirmation when closing or reloading the page while videos are loaded. Unsaved work is lost on reload. *Not supported on some devices." },
				],
			},
			{
				title: "Accessibility",
				rows: [
					{ kind: "toggle", key: "reduceMotion", label: "Reduce motion", desc: "Turn off animated transitions, including the 3D camera fly-to animation." },
				],
			},
		],
	},
	{
		id: "appearance",
		title: "Appearance",
		desc: "Colors and sizes used across the app and the 3D views.",
		sections: [
			{
				title: "Interface",
				rows: [
					{ kind: "color", key: "accentColor", label: "Accent color", desc: "Highlights, active toggles, progress bars and the visualizer timeline." },
				],
			},
			{
				title: "3D scenes",
				rows: [
					{ kind: "color", key: "vizBackground", label: "3D Visualizer background" },
					{ kind: "color", key: "diagramBackground", label: "Diagram background", desc: "Reference object diagrams in step 3 and the Reference Object Marker." },
					{ kind: "color", key: "gridColor", label: "Grid color", desc: "Floor grid in the 3D Visualizer." },
					{ kind: "color", key: "referenceColor", label: "Reference object color" },
					{ kind: "color", key: "cameraAColor", label: "Camera A color" },
					{ kind: "color", key: "cameraBColor", label: "Camera B color" },
				],
			},
			{
				title: "Axes",
				desc: "Used by every 3D view, the view cube and the reference box guide lines.",
				rows: [
					{ kind: "color", key: "axisXColor", label: "X axis (width)" },
					{ kind: "color", key: "axisYColor", label: "Y axis (length)" },
					{ kind: "color", key: "axisZColor", label: "Z axis (height)" },
				],
			},
			{
				title: "Marks",
				rows: [
					{ kind: "color", key: "targetMarkColor", label: "Target mark color", desc: "Fill color of target marks in the Target Marker." },
					{ kind: "range", key: "markSize", label: "Mark size", desc: "Dot radius in the Reference Object Marker and Target Marker.", min: 1.5, max: 10, step: 0.5, format: (v) => `${v} px` },
				],
			},
		],
	},
	{
		id: "controls",
		title: "Controls",
		desc: "Mouse sensitivity and stepping.",
		sections: [
			{
				title: "Video viewports & plot",
				desc: "Reference Object Marker, Target Marker and the Table Viewer plot.",
				rows: [
					{ kind: "range", key: "videoZoomSensitivity", label: "Scroll zoom sensitivity", min: 0.2, max: 3, step: 0.1, format: times },
					{ kind: "toggle", key: "invertZoom", label: "Invert scroll zoom", desc: "Scroll up to zoom out instead of in." },
					{ kind: "range", key: "maxVideoZoom", label: "Maximum video zoom", min: 5, max: 50, step: 1, format: (v) => `${v}×` },
					{ kind: "toggle", key: "touchMode", label: "Touch mode (crosshair marking)", desc: "Marker pages: drag to move the video under a fixed crosshair, then press Mark. Taps and clicks no longer mark." },
				],
			},
			{
				title: "3D navigation",
				desc: "3D Visualizer and reference object diagrams.",
				rows: [
					{ kind: "range", key: "orbitRotateSpeed", label: "Orbit sensitivity", min: 0.1, max: 3, step: 0.1, format: times },
					{ kind: "range", key: "orbitZoomSpeed", label: "Zoom sensitivity", min: 0.1, max: 3, step: 0.1, format: times },
					{ kind: "range", key: "orbitPanSpeed", label: "Pan sensitivity", min: 0.1, max: 3, step: 0.1, format: times },
					{ kind: "toggle", key: "orbitDamping", label: "Smooth camera (inertia)", desc: "Keep the camera gliding briefly after you release the mouse." },
				],
			},
			{
				title: "Stepping",
				rows: [
					{ kind: "range", key: "frameStep", label: "Frame step", desc: "Frames moved by the previous / next frame buttons and keys in the Reference Object Marker, Target Marker and 3D Visualizer.", min: 1, max: 30, step: 1, format: (v) => `${v} frame${v === 1 ? "" : "s"}` },
				],
			},
		],
	},
	{
		id: "keyboard",
		title: "Keyboard",
		desc: "Click a key to change it, then press the new key. Esc cancels. Each action can have up to two keys. Shortcuts are ignored while typing in a text field and while Cmd, Ctrl or Alt is held.",
		sections: [
			{ title: "Sync Editor", rows: [{ kind: "keys", key: "syncKeys", actions: SYNC_ACTIONS }] },
			{ title: "Reference Object Marker", rows: [{ kind: "keys", key: "refKeys", actions: REF_ACTIONS }] },
			{ title: "Target Marker", rows: [{ kind: "keys", key: "targetKeys", actions: TARGET_ACTIONS }] },
			{ title: "3D Visualizer", rows: [{ kind: "keys", key: "vizKeys", actions: VIZ_ACTIONS }] },
		],
	},
	{
		id: "visualizer",
		title: "3D Visualizer",
		desc: "Defaults used when the 3D Visualizer opens a new result.",
		sections: [
			{
				title: "Playback",
				rows: [
					{ kind: "select", key: "vizDefaultSpeed", label: "Default playback speed", options: [[0.1, "0.1×"], [0.25, "0.25×"], [0.5, "0.5×"], [1, "1×"], [2, "2×"], [4, "4×"]] },
					{ kind: "toggle", key: "vizInterpolateDefault", label: "Interpolate gaps by default", desc: "Off: show the last known position while no position is available." },
				],
			},
			{
				title: "View",
				rows: [
					{ kind: "range", key: "vizDefaultFov", label: "Default field of view", min: 15, max: 120, step: 1, format: (v) => `${v}°` },
					{ kind: "toggle", key: "vizShowHud", label: "Show position readout", desc: "The t / x / y / z / speed box." },
					{ kind: "toggle", key: "vizShowViewCube", label: "Show view cube" },
				],
			},
		],
	},
];

export class SettingsViewer {
	private dialog = document.getElementById("SettingsViewer") as HTMLDialogElement;
	private nav = this.dialog.querySelector(".settings-nav") as HTMLElement;
	private body = this.dialog.querySelector(".settings-body") as HTMLDivElement;
	private current = CATEGORIES[0].id;
	// Refreshers for the rows on screen, re-run when any setting changes
	private refreshers: (() => void)[] = [];
	private capture: { cancel: () => void } | null = null;

	// hasWork: whether leaving the page would lose something (used by "Warn before leaving")
	constructor(hasWork: () => boolean) {
		document.getElementById("setting")!.addEventListener("click", () => this.open());
		document.querySelectorAll<HTMLButtonElement>("[data-settings-category]").forEach((btn) => {
			btn.addEventListener("click", () => this.open(btn.dataset.settingsCategory));
		});
		document.getElementById("close-settings")!.addEventListener("click", () => this.dialog.close());
		document.getElementById("reset-all-settings")!.addEventListener("click", () => {
			if (confirm("Reset every setting to its default?")) settings.reset();
		});
		this.dialog.addEventListener("click", (e) => {
			if (e.target === this.dialog) this.dialog.close();
		});
		// Esc while recording a key cancels the recording, not the dialog
		this.dialog.addEventListener("cancel", (e) => {
			if (this.capture) e.preventDefault();
		});
		this.dialog.addEventListener("close", () => this.capture?.cancel());

		this.buildNav();
		settings.watch(null, () => this.refreshers.forEach((r) => r()), false);
		applyGlobalSettings(hasWork);
	}

	public open(category?: string) {
		if (category && CATEGORIES.some((c) => c.id === category)) this.current = category;
		this.render();
		if (!this.dialog.open) this.dialog.showModal();
	}

	private buildNav() {
		this.nav.replaceChildren(...CATEGORIES.map((c) => {
			const btn = el("button", "settings-nav-item", c.title);
			btn.dataset.id = c.id;
			btn.addEventListener("click", () => {
				this.current = c.id;
				this.render();
			});
			return btn;
		}));
	}

	private render() {
		this.capture?.cancel();
		this.refreshers = [];
		this.nav.querySelectorAll<HTMLButtonElement>(".settings-nav-item").forEach((b) => {
			b.classList.toggle("active", b.dataset.id === this.current);
		});

		const cat = CATEGORIES.find((c) => c.id === this.current)!;
		const frag = document.createDocumentFragment();
		const head = el("div", "settings-cat-head");
		head.append(el("h3", "", cat.title), el("p", "settings-cat-desc", cat.desc));
		frag.append(head);

		for (const section of cat.sections) {
			const sec = el("section", "settings-section");
			sec.append(el("h4", "settings-section-title", section.title));
			if (section.desc) sec.append(el("p", "settings-section-desc", section.desc));
			const list = el("div", "settings-rows");
			section.rows.forEach((row) => list.append(this.renderRow(row)));
			sec.append(list);
			frag.append(sec);
		}

		const keys = cat.sections.flatMap((s) => s.rows.map((r) => r.key)) as SettingKey[];
		const footer = el("div", "settings-cat-footer");
		const reset = el("button", "settings-reset-cat", `Reset ${cat.title} to defaults`);
		reset.addEventListener("click", () => settings.reset(keys));
		footer.append(reset);
		frag.append(footer);

		this.body.replaceChildren(frag);
		this.body.scrollTop = 0;
	}

	private renderRow(row: Row): HTMLElement {
		if (row.kind === "keys") return this.renderKeyTable(row.key, row.actions);

		const wrap = el("div", "settings-row");
		const text = el("div", "settings-row-text");
		const label = el("label", "settings-row-label", row.label);
		const id = `setting-${row.key}`;
		label.htmlFor = id;
		text.append(label);
		if (row.desc) text.append(el("p", "settings-row-desc", row.desc));

		const control = el("div", "settings-row-control");
		const resetBtn = el("button", "settings-row-reset", "↺");
		resetBtn.title = "Reset to default";
		resetBtn.addEventListener("click", () => settings.reset([row.key]));

		let refresh: () => void;
		if (row.kind === "color") {
			const input = el("input");
			input.type = "color";
			input.id = id;
			input.addEventListener("input", () => settings.set(row.key, input.value));
			const hex = el("span", "settings-color-hex");
			control.append(hex, input);
			refresh = () => {
				input.value = settings.get(row.key);
				hex.textContent = input.value.toUpperCase();
			};
		} else if (row.kind === "toggle") {
			const input = el("input");
			input.type = "checkbox";
			input.id = id;
			input.className = "settings-switch";
			input.addEventListener("change", () => settings.set(row.key, input.checked));
			control.append(input);
			refresh = () => { input.checked = settings.get(row.key); };
		} else if (row.kind === "range") {
			const input = el("input");
			input.type = "range";
			input.id = id;
			input.min = String(row.min);
			input.max = String(row.max);
			input.step = String(row.step);
			const value = el("span", "settings-range-value");
			input.addEventListener("input", () => settings.set(row.key, Number(input.value)));
			control.append(input, value);
			refresh = () => {
				const v = settings.get(row.key);
				input.value = String(v);
				value.textContent = row.format(v);
			};
		} else {
			const select = el("select");
			select.id = id;
			row.options.forEach(([v, l]) => {
				const o = el("option", "", l);
				o.value = String(v);
				select.append(o);
			});
			select.addEventListener("change", () => settings.set(row.key, Number(select.value)));
			control.append(select);
			refresh = () => { select.value = String(settings.get(row.key)); };
		}
		control.append(resetBtn);

		const fullRefresh = () => {
			refresh();
			resetBtn.classList.toggle("hidden", settings.isDefault(row.key));
		};
		fullRefresh();
		this.refreshers.push(fullRefresh);

		wrap.append(text, control);
		return wrap;
	}

	private renderKeyTable(mapKey: KeysKey, actions: Record<string, string>): HTMLElement {
		const table = el("div", "settings-keys");
		const notice = el("p", "settings-keys-notice");

		for (const [action, label] of Object.entries(actions)) {
			const row = el("div", "settings-key-row");
			const name = el("span", "settings-key-action", label);
			const chips = el("div", "settings-key-chips");
			const resetBtn = el("button", "settings-row-reset", "↺");
			resetBtn.title = "Reset to default";
			resetBtn.addEventListener("click", () => {
				const map = this.keyMap(mapKey);
				map[action] = [...(DEFAULT_SETTINGS[mapKey] as Record<string, string[]>)[action]];
				// A default key may now be taken by another action: free it there
				for (const k of map[action]) this.stealKey(map, action, k, actions, notice);
				settings.set(mapKey, map as any);
			});

			const refresh = () => {
				const keys = this.keyMap(mapKey)[action];
				chips.replaceChildren();
				keys.forEach((k, i) => {
					const chip = el("span", "settings-key-chip");
					const btn = el("button", "settings-key", keyLabel(k));
					btn.title = "Click, then press a new key";
					btn.addEventListener("click", () => this.recordKey(btn, mapKey, action, i, actions, notice));
					const remove = el("button", "settings-key-remove", "×");
					remove.title = "Remove this key";
					remove.addEventListener("click", () => {
						const map = this.keyMap(mapKey);
						map[action].splice(i, 1);
						settings.set(mapKey, map as any);
					});
					chip.append(btn, remove);
					chips.append(chip);
				});
				if (keys.length < MAX_KEYS_PER_ACTION) {
					const add = el("button", "settings-key settings-key-add", keys.length === 0 ? "+ Set key" : "+");
					add.title = "Add a key";
					add.addEventListener("click", () => this.recordKey(add, mapKey, action, keys.length, actions, notice));
					chips.append(add);
				}
				const isDefault = JSON.stringify(keys) === JSON.stringify((DEFAULT_SETTINGS[mapKey] as Record<string, string[]>)[action]);
				resetBtn.classList.toggle("hidden", isDefault);
				row.classList.toggle("unbound", keys.length === 0);
			};
			refresh();
			this.refreshers.push(refresh);

			row.append(name, chips, resetBtn);
			table.append(row);
		}
		table.append(notice);
		return table;
	}

	private keyMap(mapKey: KeysKey): Record<string, string[]> {
		return JSON.parse(JSON.stringify(settings.get(mapKey))) as KeyMap<string>;
	}

	// Remove `key` from every other action in the map, reporting it in `notice`
	private stealKey(map: Record<string, string[]>, owner: string, key: string, actions: Record<string, string>, notice: HTMLElement) {
		const k = normalizeKey(key);
		for (const [a, keys] of Object.entries(map)) {
			if (a === owner) continue;
			const before = keys.length;
			map[a] = keys.filter((x) => normalizeKey(x) !== k);
			if (map[a].length !== before) {
				notice.textContent = `${keyLabel(key)} was removed from “${actions[a]}”.`;
			}
		}
	}

	private recordKey(btn: HTMLButtonElement, mapKey: KeysKey, action: string, index: number, actions: Record<string, string>, notice: HTMLElement) {
		this.capture?.cancel();
		notice.textContent = "";
		const original = btn.textContent;
		btn.classList.add("recording");
		btn.textContent = "Press a key…";

		const onKey = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();
			if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"].includes(e.key)) return;
			if (e.key === "Escape") {
				stop();
				btn.textContent = original;
				return;
			}
			const key = normalizeKey(e.key);
			const map = this.keyMap(mapKey);
			const keys = map[action];
			const dup = keys.findIndex((x, i) => i !== index && normalizeKey(x) === key);
			if (index < keys.length) keys[index] = key;
			else keys.push(key);
			if (dup >= 0) keys.splice(dup, 1);
			this.stealKey(map, action, key, actions, notice);
			stop();
			settings.set(mapKey, map as any);
			this.refreshers.forEach((r) => r());
		};
		const onDown = (e: PointerEvent) => {
			// Restore in place (no rebuild) so the click still reaches what was pressed
			if (e.target !== btn) {
				stop();
				btn.textContent = original;
			}
		};
		const stop = () => {
			window.removeEventListener("keydown", onKey, true);
			window.removeEventListener("pointerdown", onDown, true);
			btn.classList.remove("recording");
			this.capture = null;
		};
		window.addEventListener("keydown", onKey, true);
		window.addEventListener("pointerdown", onDown, true);
		this.capture = { cancel: () => { stop(); btn.textContent = original; } };
	}
}

// Settings that apply to the page as a whole rather than one module
// (CSS variables are applied by the store itself, see Settings.ts)
function applyGlobalSettings(hasWork: () => boolean) {
	window.addEventListener("beforeunload", (e) => {
		if (!settings.get("warnOnLeave") || !hasWork()) return;
		e.preventDefault();
		e.returnValue = "";
	});
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}
