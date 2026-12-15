import type { Token, Tokens } from "marked";

const REPO_URL = "https://github.com/euro34/APTracker";

// everything before the first ## heading (title, intro, links). Can't collide with a slug
const INTRO = "@intro";

// Sections of README.md that the in-app info page leaves out.
// Use the heading's GitHub anchor (the part after # in a link to it), or INTRO.
// A section runs from its heading up to the next heading of the same or higher level,
// so hiding a "##" section also hides every "###" under it.
// Links to a hidden section open the GitHub README instead.
const HIDDEN_SECTIONS: string[] = [
	"contents",
	"running-locally",
	"how-it-works-the-math",
];

// README headings shown as plain text styled like an h3, and left out of the sidebar.
const NOT_HEADINGS = new Set<string>([
	"everything-runs-locally-in-the-browser-videos-are-never-uploaded-to-a-server",
]);

// Which README section each info button opens
const BUTTON_SECTIONS: Record<string, string | (() => string)> = {
	"info": () => firstUnfinishedStep().section,
	"info-sync-editor": "step-2-sync-and-trim",
	"info-referenceMarker": "step-4-mark-reference-corners",
	"info-targetMarker": "step-5-mark-the-target-object",
	"info-visualizer": "keyboard-shortcuts-3d-visualizer",
};

// Workflow step id (index.html) -> README section
const STEP_SECTIONS: [stepId: string, section: string][] = [
	["Upload", "step-1-upload-videos"],
	["Sync", "step-2-sync-and-trim"],
	["RefDim", "step-3-reference-object-dimensions"],
	["RefMarks", "step-4-mark-reference-corners"],
	["TargetMarks", "step-5-mark-the-target-object"],
	["Calculate", "step-6-calculate-and-review"],
];
const RECORD_STEP = { section: "step-0-record-the-videos", label: "Step 0: Record the videos" };

// First workflow step not done (step 0 before anything is started, the last step once all are done),
// with a short label for the main info button's tooltip
function firstUnfinishedStep(): { section: string; label: string } {
	const steps = STEP_SECTIONS.map(([id, section]) => ({
		section,
		el: document.querySelector<HTMLElement>(`.workflow .step#${id}`),
	}));
	const started = steps.some(({ el }) => el?.classList.contains("done") || el?.classList.contains("inprogress"));
	if (!started) return RECORD_STEP;
	const index = steps.findIndex(({ el }) => !el?.classList.contains("done"));
	const { section, el } = steps[index === -1 ? steps.length - 1 : index];
	const num = el?.querySelector(".step-num")?.textContent?.trim();
	const title = el?.querySelector(".step-title")?.textContent?.trim();
	return { section, label: num && title ? `Step ${num}: ${title}` : "Information" };
}

// Plain text of inline tokens (drops **, `, \ escapes, link syntax)
function plainText(tokens: Token[] | undefined, fallback: string): string {
	if (!tokens) return fallback;
	return tokens.map((t) => ("tokens" in t && t.tokens ? plainText(t.tokens, "") : "text" in t ? t.text : "")).join("");
}

// GitHub-style heading anchor
function slugify(text: string): string {
	return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

// Headings listed in the sidebar
const TOC_SELECTOR = "h1, h2, h3";
// Gap kept above a heading scrolled to the top
const SCROLL_GAP = 16;

// Where the reader is, as a heading + distance below it, so it survives reflow (resize, font load)
type ScrollMemory = { id: string | null; offset: number };

export class InfoViewer {
	private dialog = document.getElementById("InfoViewer") as HTMLDialogElement;
	private body = this.dialog.querySelector(".info-body") as HTMLDivElement;
	private content = this.dialog.querySelector(".info-content") as HTMLDivElement;
	private toc = this.dialog.querySelector(".info-toc") as HTMLElement;
	private tocToggle = document.getElementById("toggle-info-toc") as HTMLButtonElement;

	private loading: Promise<void> | null = null;
	private headings: HTMLElement[] = [];
	private tocLinks = new Map<string, HTMLAnchorElement>();
	private activeId: string | null = null;

	// Memory (until reload): reopening for the same section restores the reading position
	private lastSection: string | null = null;
	private memory: ScrollMemory = { id: null, offset: 0 };

	constructor() {
		for (const [buttonId, section] of Object.entries(BUTTON_SECTIONS)) {
			document.getElementById(buttonId)?.addEventListener("click", () => {
				this.open(typeof section === "function" ? section() : section);
			});
		}
		// The main info button's tooltip names the step it will open, refreshed whenever it may show
		const infoButton = document.getElementById("info");
		const refreshInfoTitle = () => infoButton && (infoButton.title = `Help: ${firstUnfinishedStep().label}`);
		infoButton?.addEventListener("pointerenter", refreshInfoTitle);
		infoButton?.addEventListener("focus", refreshInfoTitle);
		refreshInfoTitle();
		document.getElementById("close-info")!.addEventListener("click", () => this.dialog.close());
		this.tocToggle.addEventListener("click", () => this.setTocOpen(!this.dialog.classList.contains("toc-open")));
		// The frame fills the dialog, so a click that targets the dialog itself is on the backdrop
		this.dialog.addEventListener("click", (e) => {
			if (e.target === this.dialog) this.dialog.close();
		});
		this.dialog.addEventListener("close", () => this.setTocOpen(false));
		// Tapping the page behind the drawer closes it
		this.body.addEventListener("click", () => this.setTocOpen(false));
		// Record the position while open: once closed, the hidden dialog reports scrollTop 0
		this.body.addEventListener("scroll", () => this.onScroll(), { passive: true });
	}

	public async open(section: string) {
		if (!this.dialog.open) this.dialog.showModal();
		this.loading ??= this.load();
		await this.loading;
		if (!this.dialog.open) return;

		if (section === this.lastSection) {
			this.restore(this.memory);
		} else {
			this.lastSection = section;
			this.scrollToId(section);
		}
		this.onScroll();
	}

	private onScroll() {
		const top = this.body.scrollTop;
		// Last heading at or above the top of the view
		let current: HTMLElement | null = null;
		for (const h of this.headings) {
			if (h.offsetTop - SCROLL_GAP <= top + 1) current = h;
			else break;
		}
		this.memory = current
			? { id: current.id, offset: top - current.offsetTop }
			: { id: null, offset: top };
		this.setActive(current?.id ?? this.headings[0]?.id ?? null);
	}

	private restore({ id, offset }: ScrollMemory) {
		const anchor = id ? this.findId(id) : null;
		this.body.scrollTop = (anchor?.offsetTop ?? 0) + offset;
	}

	private scrollToId(id: string) {
		const target = this.findId(id);
		if (!target) {
			if (import.meta.env.DEV) console.warn(`Info: no README section "${id}"`);
			this.body.scrollTop = 0;
			return;
		}
		this.body.scrollTop = target.offsetTop - SCROLL_GAP;
	}

	private findId(id: string) {
		return this.content.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
	}

	// Highlight the current section in the sidebar and keep it in view there
	private setActive(id: string | null) {
		if (id === this.activeId) return;
		if (this.activeId) this.tocLinks.get(this.activeId)?.classList.remove("active");
		this.activeId = id;
		const link = id ? this.tocLinks.get(id) : undefined;
		if (!link) return;
		link.classList.add("active");
		// Scroll the sidebar only (scrollIntoView would also move the body)
		const { offsetTop, offsetHeight } = link;
		if (offsetTop < this.toc.scrollTop) this.toc.scrollTop = offsetTop - 8;
		else if (offsetTop + offsetHeight > this.toc.scrollTop + this.toc.clientHeight) {
			this.toc.scrollTop = offsetTop + offsetHeight - this.toc.clientHeight + 8;
		}
	}

	// Narrow screens show the sidebar as a drawer
	private setTocOpen(open: boolean) {
		this.dialog.classList.toggle("toc-open", open);
		this.tocToggle.setAttribute("aria-expanded", String(open));
	}

	private buildToc() {
		const list = document.createElement("ul");
		this.content.querySelectorAll<HTMLElement>(TOC_SELECTOR).forEach((h) => {
			const a = document.createElement("a");
			a.href = `#${h.id}`;
			a.textContent = h.textContent;
			a.className = `toc-${h.tagName.toLowerCase()}`;
			a.addEventListener("click", (e) => {
				e.preventDefault();
				this.scrollToId(h.id);
				this.setTocOpen(false);
			});
			const li = document.createElement("li");
			li.append(a);
			list.append(li);
			this.tocLinks.set(h.id, a);
		});
		this.toc.replaceChildren(list);
	}

	private async load() {
		const [{ default: readme }, { Marked }] = await Promise.all([
			import("../../README.md?raw"),
			import("marked"),
		]);
		const marked = new Marked({ gfm: true });

		const ids = new WeakMap<Token, string>();
		const tokens = this.filterSections(marked.lexer(readme), ids);

		marked.use({
			renderer: {
				heading(token: Tokens.Heading) {
					const id = ids.get(token) ?? slugify(plainText(token.tokens, token.text));
					if (NOT_HEADINGS.has(id)) {
						return `<p class="info-heading-text">${this.parser.parseInline(token.tokens)}</p>\n`;
					}
					return `<h${token.depth} id="${id}">${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
				},
			},
		});

		this.content.innerHTML = marked.parser(tokens);
		this.rewriteLinks();
		this.headings = [...this.content.querySelectorAll<HTMLElement>(TOC_SELECTOR)];
		this.buildToc();
	}

	// Drops the hidden sections and gives every heading its GitHub anchor
	private filterSections(tokens: Token[], ids: WeakMap<Token, string>): Token[] {
		const hidden = new Set(HIDDEN_SECTIONS);
		const seen = new Map<string, number>();
		const matched = new Set<string>();
		let inIntro = hidden.has(INTRO);
		let hideDepth: number | null = null;

		const kept: Token[] = [];
		for (const token of tokens) {
			if (token.type === "space") continue;
			if (token.type === "heading") {
				const heading = token as Tokens.Heading;
				// Number duplicates over the whole README, like GitHub does
				const base = slugify(plainText(heading.tokens, heading.text));
				const count = seen.get(base) ?? 0;
				seen.set(base, count + 1);
				const id = count === 0 ? base : `${base}-${count}`;
				ids.set(token, id);

				if (heading.depth === 2) inIntro = false;
				if (hideDepth !== null && heading.depth <= hideDepth) hideDepth = null;
				if (hideDepth === null && hidden.has(id)) hideDepth = heading.depth;
				if (hidden.has(id)) matched.add(id);
			}
			if (inIntro || hideDepth !== null) continue;
			kept.push(token);
		}

		if (import.meta.env.DEV) {
			for (const id of hidden) {
				if (id !== INTRO && !matched.has(id)) console.warn(`Info: HIDDEN_SECTIONS has "${id}" but README has no such heading`);
			}
		}

		// Removed sections leave their "---" separators behind: drop doubled, leading and trailing ones
		return kept.filter((t, i) => t.type !== "hr" || (i > 0 && i < kept.length - 1 && kept[i + 1].type !== "hr"));
	}

	private rewriteLinks() {
		this.content.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
			const href = a.getAttribute("href")!;
			if (href.startsWith("#")) {
				const id = decodeURIComponent(href.slice(1));
				if (this.content.querySelector(`[id="${CSS.escape(id)}"]`)) {
					a.addEventListener("click", (e) => {
						e.preventDefault();
						this.scrollToId(id);
					});
					return;
				}
				// Section isn't shown in the app (e.g. the math): open it on GitHub
				a.href = `${REPO_URL}${href}`;
			} else if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) {
				// Repo-relative path (src/..., LICENSE)
				a.href = `${REPO_URL}/blob/main/${href.replace(/^\.?\//, "")}`;
			}
			a.target = "_blank";
			a.rel = "noopener";
		});
	}
}
