import { ReferenceObject } from "./core/ReferenceObject";
import { Point2D, Point3D } from "./core/Types";
import { VideoState } from "./core/VideoState";

import { dateFormat } from "./Module/helper";
import { updateStatus } from "./Module/workflow";
import { Upload } from "./Module/upload";
import { SyncEditor } from "./Module/sync";
import { ReferenceObjectDimension } from "./Module/reference_object_dimension";
import { ReferenceMarker } from "./Module/reference_marker";
import { TargetMarker } from "./Module/target_marker";
import { triangulateAll, resultTimes, resultRange } from "./core/Triangulation";
import { TableViewer } from "./Module/table_viewer";
import { Visualizer3D } from "./Module/visualizer";
import { InfoViewer } from "./Module/info";
import { SettingsViewer } from "./Module/settings";

const version = 1;

interface ExportedVideo {
	name: string;
	type: string;
	lastModified: number;
	dataUrl?: string;
}

interface ExportedState {
	frameTimestamps: number[];
	startFrame: number;
	endFrame: number;
	refCurrentTime: number;
    targetCurrentTime: number;
	referenceMarks: (Point2D | null)[];
	targetMarks: (Point2D | null)[];
}

interface APTrackerExport {
	version: number;
	exportedAt: string;
	hasVideoData: boolean;
	videos: ExportedVideo[];
	states: ExportedState[];
	referenceObject: ReferenceObject | null;
    result: (Point3D | null)[];
    isResultStale?: boolean;
}

class APTracker {
    public states: [VideoState, VideoState] = [new VideoState(), new VideoState()];
    public referenceObject: ReferenceObject | null = null;
    
    public upload = new Upload(this.states);
    public syncEditor = new SyncEditor(this.states);
    public refObjDim = new ReferenceObjectDimension();
    public referenceMarker = new ReferenceMarker(this.states);
    public targetMarker = new TargetMarker(this.states);
    public tableViewer = new TableViewer();
    public visualizer = new Visualizer3D();
    public info = new InfoViewer();
    public settingsViewer = new SettingsViewer(() => this.states.some((s) => s.hasVideo));
    public result: (Point3D | null)[] = [];
    // True when inputs changed after the current result was computed/imported
    private isResultStale = false;

    // Persistent, DOM-attached file input for importing. A detached input created per click
    // can be garbage-collected while the file dialog is open, so change never fires.
    private importInput: HTMLInputElement;
    private isImporting = false;

    constructor() {
        this.importInput = document.createElement("input");
        this.importInput.type = "file";
        this.importInput.accept = ".json,application/json";
        this.importInput.style.display = "none";
        document.body.appendChild(this.importInput);
        this.importInput.addEventListener("change", () => this.handleImportFile());

        document.getElementById("export")!.addEventListener("click", () => this.exportData());
        document.getElementById("import")!.addEventListener("click", () => this.importData());
        document.getElementById("calculate")!.addEventListener("click", () => this.calculateTriangulation());
        document.getElementById("table")!.addEventListener("click", () => this.viewTable());
        document.getElementById("visualize")!.addEventListener("click", () => this.visualize());

        this.states.forEach((state) => {
            state.addEventListener("onUpload", () => this.updateUploadStatus());
            state.addEventListener("timestampsChange", () => this.updateSyncStatus());
            state.addEventListener("trimChange", () => this.updateSyncStatus());
            state.addEventListener("referenceChange", () => this.updateRefMarkerStatus());
            state.addEventListener("targetChange", () => this.updateTargetMarkerStatus());
            state.addEventListener("onReset", () => this.updateAllStatus());
        });
    }

    private updateAllStatus() {
        this.updateUploadStatus();
        this.updateSyncStatus();
        this.updateRefMarkerStatus();
        this.updateTargetMarkerStatus()
    }

    private updateUploadStatus() {
        this.markResultStale();
        if (this.states[0].hasVideo && this.states[1].hasVideo) {
            updateStatus("Upload", "done");
        } else if (this.states[0].hasVideo || this.states[1].hasVideo) {
            updateStatus("Upload", "inprogress");
        } else {
            updateStatus("Upload", "");
        }
    }

    private updateSyncStatus() {
        this.markResultStale();
        if (this.states[0].hasTimestamps && this.states[1].hasTimestamps) {
            if (Math.abs(this.states[0].duration - this.states[1].duration) <= 0.05) {
                updateStatus("Sync", "done");
            } else {
                updateStatus("Sync", "inprogress");
            }
        } else {
            updateStatus("Sync", "");
        }
        
        this.updateTargetMarkerStatus();
    }

    public updateReferenceObject(width: number | null, length: number | null, height: number | null) {
        let nullCount = 0;
        if (Number.isNaN(width)) nullCount++;
        if (Number.isNaN(length)) nullCount++;
        if (Number.isNaN(height)) nullCount++;

        if (nullCount == 0) {
            this.referenceObject = new ReferenceObject(width!, length!, height!);
            updateStatus("RefDim", "done");
        } else {
            this.referenceObject = null;
            if (nullCount != 3) {
                updateStatus("RefDim", "inprogress");
            } else {
                updateStatus("RefDim", "");
            }
        }

        this.referenceMarker.updateBoxDimensions(width, length, height);
        this.markResultStale();
    }

    private updateRefMarkerStatus() {
        this.markResultStale();
        let markedCount = [0, 0];
        this.states.forEach((state, index) => {
            state.referenceMarks.forEach((corner) => {
                if (corner !== null) markedCount[index]++;
            });
        });

        if (markedCount[0] >= 6 && markedCount[1] >= 6) {
            updateStatus("RefMarks", "done");
        } else if (markedCount[0] > 0 || markedCount[1] > 0) {
            updateStatus("RefMarks", "inprogress");
        } else {
            updateStatus("RefMarks", "");
        }
    }

    private updateTargetMarkerStatus() {
        this.markResultStale();
        let markedFound = [false, false];
        this.states.forEach((state, index) => {
            for (const mark of state.targetMarks.slice(state.startFrame, state.endFrame + 1)) {
                if (mark !== null) {
                    markedFound[index] = true;
                    break;
                }
            }
        });

        if (markedFound[0] && markedFound[1]) {
            updateStatus("TargetMarks", "done");
        } else if (markedFound[0] || markedFound[1]) {
            updateStatus("TargetMarks", "inprogress");
        } else {
            updateStatus("TargetMarks", "");
        }
    }

    private updateCalculateMarkerStatus() {
        const calculateButton = document.getElementById("calculate");
        const viewTableButton = document.getElementById("table");
        const visualizeButton = document.getElementById("visualize");
        const hasResult = this.result.length > 0;

        let status = ""
        if (hasResult) {
            if (this.isResultStale) {
                status = "inprogress";
            } else {
                status = "done";
            }
        }
        updateStatus("Calculate", status);

        calculateButton?.classList.remove("inprogress", "done");
        if (status) calculateButton?.classList.add(status);
        // A stale result is still viewable, so only lock when there is no result at all
        viewTableButton?.classList.toggle("locked", !hasResult);
        visualizeButton?.classList.toggle("locked", !hasResult);
    }

    // Call whenever an input changes: an existing result no longer matches the inputs
    private markResultStale() {
        if (this.isImporting || this.result.length === 0 || this.isResultStale) return;
        this.isResultStale = true;
        this.updateCalculateMarkerStatus();
    }

    private async exportData(): Promise<void> {
        const videos: ExportedVideo[] = await Promise.all(
            this.states.map(async (state) => {
                const dataUrl = state.hasVideo
                    ? await this.fileToDataUrl(state.file).catch(() => null)
                    : null;
                return {
                    name: state.file.name,
                    type: state.file.type,
                    lastModified: state.file.lastModified,
                    ...(dataUrl ? { dataUrl } : {}),
                };
            })
        );

        const hasVideoData = videos.every((v) => v.dataUrl !== undefined);

        const payload: APTrackerExport = {
            version: version,
            exportedAt: new Date().toISOString(),
            hasVideoData,
            videos,
            states: this.states.map((s) => ({
                frameTimestamps: s.frameTimestamps,
                startFrame: s.startFrame,
                endFrame: s.endFrame,
                refCurrentTime: s.refCurrentTime,
                targetCurrentTime: s.targetCurrentTime,
                referenceMarks: s.referenceMarks,
                targetMarks: s.targetMarks,
            })),
            referenceObject: this.referenceObject,
            result: this.result,
            isResultStale: this.isResultStale,
        };

        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `APTracker_${dateFormat(new Date(), "YYYY-MM-DD_HH-mm-ss")}.json`;
        a.click();
        URL.revokeObjectURL(url);

        if (!hasVideoData && (this.states[0].hasVideo || this.states[1].hasVideo)) {
            alert(
                "Note: One or more videos exceeded 50 MB and were not embedded.\n" +
                "You will need to re-upload them after importing this file."
            );
        }
    }

    private importData(): void {
        if (this.isImporting) return;
        this.importInput.click();
    }

    private async handleImportFile(): Promise<void> {
        const input = this.importInput;
        const file = input.files?.[0];
        // Clear so choosing the same file again still fires `change`
        input.value = "";
        if (!file || this.isImporting) return;

        this.isImporting = true;
        try {
            const text = await file.text();
            const data: APTrackerExport = JSON.parse(text);

            if (data.version !== version) {
                alert("Incompatible export file version. Result may be incomplete or incorrect.");
            }

            // Start from a clean slate so the import replaces, not merges into, the current session
            this.upload.clear();
            this.states.forEach((state) => state.reset());
            this.result = [];
            this.isResultStale = false;
            this.updateCalculateMarkerStatus();

            // Restore video files into states
            if (data.hasVideoData && data.videos.length > 0) {
                const restoredFiles = data.videos.map((v) => this.dataUrlToFile(v.dataUrl!, v));
                restoredFiles.forEach((file, i) => {
                    this.states[i].updateVideo(file);
                });
            } else {
                alert("Session restored (no video data in file).\nPlease re-upload the original video files.");
            }

            // Restore per-state data
            data.states.forEach((saved, i) => {
                const state = this.states[i];
                if (!state) return;
                if (saved.frameTimestamps.length !== 0)state.updateTimestamps(saved.frameTimestamps);
                if (!Number.isNaN(saved.startFrame) && !Number.isNaN(saved.endFrame)) state.updateTrim(saved.startFrame, saved.endFrame);
                if (!Number.isNaN(saved.refCurrentTime)) state.refCurrentTime = saved.refCurrentTime;
                if (!Number.isNaN(saved.targetCurrentTime)) state.targetCurrentTime = saved.targetCurrentTime;

                let referenceMarksCount = 0;
                saved.referenceMarks.forEach((mark) => { if (mark !== null) referenceMarksCount++; });
                if (referenceMarksCount !== 0) saved.referenceMarks.forEach((mark, j) => state.updateReferenceMarks(j, mark));

                let targetMarksCount = 0;
                saved.targetMarks.forEach((mark) => { if (mark !== null) targetMarksCount++; })
                if (targetMarksCount !== 0) saved.targetMarks.forEach((mark, j) => state.updateTargetMarks(j, mark));
                
                state.dispatchEvent(new Event("onImport"));
            });

            // RefObjDim
            if (data.referenceObject !== null) {
                this.updateReferenceObject(data.referenceObject.width, data.referenceObject.length, data.referenceObject.height);
                this.refObjDim.imported(data.referenceObject.width, data.referenceObject.length, data.referenceObject.height);
            }

            if (data.result && data.result.length > 0) {
                this.result = data.result;
            }

            // Stale result
            this.isResultStale = this.result.length > 0 && data.isResultStale === true;
            this.updateCalculateMarkerStatus();
            this.updateAllStatus();

            console.log("Import successful");
        } catch (err) {
            alert("Failed to import: file is corrupted or not a valid APTracker export.");
            console.error(err);
        } finally {
            this.isImporting = false;
        }
    }

    // Helpers
    // Read a File as a base64 data URL. Returns null if the file is too large (>50 MB)
    private async fileToDataUrl(file: File): Promise<string | null> {
        const MAX_BYTES = 50 * 1024 * 1024; // 50 MB per video
        if (file.size > MAX_BYTES) return null;

        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });
    }

    // Reconstruct a File from a base64 data URL
    private dataUrlToFile(dataUrl: string, meta: ExportedVideo): File {
        const [header, base64] = dataUrl.split(",");
        const mime = header.match(/:(.*?);/)![1];
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new File([bytes], meta.name, {
            type: mime,
            lastModified: meta.lastModified,
        });
    }

    // Button Cluster
    private calculateTriangulation() {
        this.result = triangulateAll(this.states, this.referenceObject!);
        this.isResultStale = false;
        this.updateCalculateMarkerStatus();
    }

    private viewTable() {
        if (this.result.length === 0) return;
        const times = resultTimes(this.states);
        const rows = this.result.flatMap((p, i) =>
            p ? [{ t: times[i] ?? NaN, x: p.x, y: p.y, z: p.z }] : []
        );
        // Passing the result array lets the viewer keep hidden rows until the result changes
        this.tableViewer.open(rows, this.result);
    }

    private visualize() {
        if (this.result.length === 0) return;
        // Camera pos come from the current reference marks
        // Can differ from the ones the result was computed with
        const projections = this.states.map((state) => {
            if (!this.referenceObject) return null;
            try {
                return this.referenceObject.calculateProjectionMatrix(state.referenceMarks);
            } catch {
                return null;
            }
        });
        this.visualizer.open({
            result: this.result,
            times: resultTimes(this.states),
            range: resultRange(this.states),
            referenceObject: this.referenceObject,
            projections,
        });
    }
}


export let apTracker = new APTracker();

// iOS Safari only applies :active to a tapped button when a touch listener exists, so pressed button styles need this
document.addEventListener("touchstart", () => {}, { passive: true });

// Hover styles follow the last pointer used, not a media query: iPad reports (hover: none) even with a mouse,
// trackpad or hovering Apple Pencil, and touch browsers keep :hover on a tapped button until the next tap
const root = document.documentElement;
root.classList.toggle("hover-input", matchMedia("(hover: hover)").matches);
const updateHoverInput = (e: PointerEvent) => root.classList.toggle("hover-input", e.pointerType !== "touch");
document.addEventListener("pointerover", updateHoverInput, { capture: true, passive: true });
document.addEventListener("pointerdown", updateHoverInput, { capture: true, passive: true });
// Warning: Play Both don't sync on Safari
// Future feat: position error estimation (from interpolation and triangulation discrepancy)