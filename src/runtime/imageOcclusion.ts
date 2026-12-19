/**
 * Image Occlusion browser runtime loader / document helpers.
 *
 * The actual review runtime is a self-contained classic script at
 * /io-runtime.js (public/io-runtime.js, ported from Anki's
 * core/ts/routes/image-occlusion/review.ts + shapes/*), because it must also
 * run inside sandboxed preview iframes (srcdoc) where the parent's modules are
 * not available. It installs window.anki.imageOcclusion = { setup, drawShape,
 * Ellipse, Polygon, Rectangle, Shape, Text } without clobbering other
 * window.anki properties.
 *
 * Main-page cards are inserted with dangerouslySetInnerHTML, which does not
 * execute the template's inline <script>anki.imageOcclusion.setup()</script>;
 * ReviewerView therefore calls setupImageOcclusionFor(host) after rendering.
 */

const IO_RUNTIME_URL = "/io-runtime.js";

export interface ImageOcclusionSetupOptions {
    onWillDrawShapes?: (data: unknown, context: CanvasRenderingContext2D) => unknown;
    onDidDrawShapes?: (data: unknown, context: CanvasRenderingContext2D) => void;
}

export interface ImageOcclusionAPI {
    setup: (options?: ImageOcclusionSetupOptions) => Promise<void>;
    drawShape: (params: unknown) => void;
    Ellipse: unknown;
    Polygon: unknown;
    Rectangle: unknown;
    Shape: unknown;
    Text: unknown;
}

interface AnkiGlobal {
    imageOcclusion?: ImageOcclusionAPI;
    setupImageCloze?: (options?: ImageOcclusionSetupOptions) => Promise<void>;
    [key: string]: unknown;
}

function ankiWindow(): { anki?: AnkiGlobal } | undefined {
    if (typeof window === "undefined") return undefined;
    return window as unknown as { anki?: AnkiGlobal };
}

function hasRealRuntime(api: ImageOcclusionAPI | undefined): api is ImageOcclusionAPI {
    return !!api && typeof api.setup === "function" && typeof (api as { Rectangle?: unknown }).Rectangle === "function";
}

export function isImageOcclusionCard(input: string | HTMLElement | null | undefined): boolean {
    if (!input) return false;
    if (typeof input === "string") {
        return /image-occlusion|anki\.imageOcclusion/i.test(input);
    }
    return !!input.querySelector("#image-occlusion-container, #image-occlusion-canvas");
}

/**
 * Head markup for preview documents: synchronously load /io-runtime.js before
 * card HTML (whose inline script calls anki.imageOcclusion.setup()) is parsed.
 * Only injected when the card HTML actually uses the IO template/runtime.
 */
export function imageOcclusionDocumentHead(html: string): string {
    if (!isImageOcclusionCard(html)) return "";
    return `<script src="${IO_RUNTIME_URL}"></script>`;
}

let loadPromise: Promise<ImageOcclusionAPI> | null = null;

/** Lazily load /io-runtime.js once (shared across concurrent callers). */
export function ensureImageOcclusionRuntime(): Promise<ImageOcclusionAPI> {
    const win = ankiWindow();
    if (!win || typeof document === "undefined") {
        return Promise.reject(new Error("Image Occlusion runtime requires a browser environment"));
    }
    if (hasRealRuntime(win.anki?.imageOcclusion)) {
        return Promise.resolve(win.anki!.imageOcclusion!);
    }
    if (loadPromise) return loadPromise;
    loadPromise = new Promise<ImageOcclusionAPI>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = IO_RUNTIME_URL;
        script.async = true;
        script.dataset.ankiImageOcclusion = "1";
        script.addEventListener("load", () => {
            const api = win.anki?.imageOcclusion;
            if (!hasRealRuntime(api)) {
                loadPromise = null;
                reject(new Error("Image Occlusion runtime script loaded without installing anki.imageOcclusion"));
                return;
            }
            resolve(api);
        });
        script.addEventListener("error", () => {
            script.remove();
            loadPromise = null;
            reject(new Error(`Failed to load ${IO_RUNTIME_URL}`));
        });
        (document.head || document.documentElement).appendChild(script);
    });
    return loadPromise;
}

/**
 * Prepare window.anki for the main page and start loading the runtime in the
 * background. Another window.anki property set by a future template is kept.
 */
export function installImageOcclusionRuntime(): void {
    const win = ankiWindow();
    if (!win) return;
    win.anki = win.anki || {};
    if (!win.anki.imageOcclusion) {
        // Placeholder so callers that run before the script finishes still work.
        // io-runtime.js replaces it with the real API (including shape classes).
        const pending: Partial<ImageOcclusionAPI> = {
            setup: (options) => ensureImageOcclusionRuntime().then((api) => api.setup(options)),
            drawShape: ((params: unknown) =>
                void ensureImageOcclusionRuntime().then((api) => api.drawShape(params))) as ImageOcclusionAPI["drawShape"],
        };
        win.anki.imageOcclusion = pending as ImageOcclusionAPI;
    }
    if (!win.anki.setupImageCloze) {
        win.anki.setupImageCloze = (options) => ensureImageOcclusionRuntime().then((api) => api.setup(options));
    }
    void ensureImageOcclusionRuntime().catch((err) => {
        console.warn("[image-occlusion] failed to load runtime:", err);
    });
}

/**
 * Set up the Image Occlusion canvas for the rendered card inside root. Safe to
 * call for non-IO cards (returns immediately). Errors are reported in the
 * template's #err element when present instead of throwing.
 */
export async function setupImageOcclusionFor(root?: HTMLElement | null): Promise<void> {
    if (root && !isImageOcclusionCard(root)) return;
    try {
        const api = await ensureImageOcclusionRuntime();
        await api.setup();
    } catch (err) {
        console.warn("[image-occlusion] setup failed:", err);
        const errEl = root?.querySelector<HTMLElement>("#err");
        if (errEl && !errEl.textContent) {
            errEl.textContent = err instanceof Error ? err.message : String(err);
        }
    }
}
