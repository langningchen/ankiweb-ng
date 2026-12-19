/**
 * MathJax (CHTML, offline) runtime used by the reviewer and card previews.
 *
 * Resources live under /mathjax (copied from the Anki 26.11 reference package:
 * _aqt/data/web/js/vendor/mathjax, MathJax 3.2.2, Apache-2.0; see
 * public/mathjax/NOTICE and public/mathjax/LICENSE). The configuration mirrors
 * core/ts/mathjax/index.ts so \( ... \) and \[ ... \] render like desktop Anki.
 *
 * - ensureMathJax(): lazily loads /mathjax/tex-chtml-full.js once, handling
 *   concurrent callers and failures.
 * - typesetMathJax(root): typesets a rendered DOM subtree, serialized so rapid
 *   card flips cannot race inside MathJax. Never throws; failures are logged.
 * - The document helpers are used by preview HTML builders (iframe srcdoc),
 *   where the runtime must live in the iframe's own window.
 */

const MATHJAX_BASE_PATH = "/mathjax";
const MATHJAX_SCRIPT_URL = `${MATHJAX_BASE_PATH}/tex-chtml-full.js`;

export interface MathJaxGlobal {
    version?: string;
    startup?: { promise?: Promise<void> };
    typesetPromise?: (elements?: HTMLElement[]) => Promise<void>;
    typesetClear?: () => void;
    [key: string]: unknown;
}

type WindowWithMathJax = Window & { MathJax?: MathJaxGlobal };

const MATH_DETECT_RE = /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/;

/** True when a string/DOM subtree contains MathJax delimiters or already-rendered math. */
export function containsMathJax(input: string | HTMLElement | null | undefined): boolean {
    if (!input) return false;
    if (typeof input === "string") return MATH_DETECT_RE.test(input);
    if (MATH_DETECT_RE.test(input.textContent ?? "")) return true;
    return !!input.querySelector("mjx-container, .MathJax, script[type^='math/tex']");
}

export function mathJaxConfig(): Record<string, unknown> {
    const packages = ["noerrors", "mathtools"];
    return {
        tex: {
            displayMath: [["\\[", "\\]"]],
            processEscapes: false,
            processEnvironments: false,
            processRefs: false,
            packages: {
                "[+]": packages,
                "[-]": ["textmacros"],
            },
        },
        loader: {
            load: packages.map((value) => `[tex]/${value}`),
            paths: { mathjax: MATHJAX_BASE_PATH },
        },
        startup: { typeset: false },
    };
}

/**
 * Head markup for preview documents (iframe srcdoc): config + MathJax script,
 * only when the document's HTML actually contains TeX delimiters. Loaded
 * synchronously so the auto-typeset script at the end of <body> sees it.
 */
export function mathJaxDocumentHead(html: string): string {
    if (!containsMathJax(html)) return "";
    const config = JSON.stringify(mathJaxConfig()).replace(/</g, "\\u003c");
    return (
        `<script>window.MathJax=${config};</script>` +
        `<script src="${MATHJAX_SCRIPT_URL}"></script>`
    );
}

/** End-of-body script for preview documents: waits for MathJax startup, then typesets the body. */
export function mathJaxDocumentAutoTypesetScript(): string {
    return [
        "<script>",
        "(function () {",
        "  function run() {",
        "    var MJ = window.MathJax;",
        "    if (!MJ || !MJ.startup || !MJ.startup.promise || !MJ.typesetPromise) return;",
        "    Promise.resolve(MJ.startup.promise).then(function () {",
        "      try { if (typeof MJ.typesetClear === 'function') MJ.typesetClear(); } catch (e) {}",
        "      return MJ.typesetPromise([document.body]);",
        "    }).catch(function (err) {",
        "      if (window.console && console.warn) console.warn('[mathjax] typeset failed', err);",
        "    });",
        "  }",
        "  if (document.readyState === 'loading') {",
        "    document.addEventListener('DOMContentLoaded', run, { once: true });",
        "  } else {",
        "    run();",
        "  }",
        "})();",
        "</script>",
    ].join("\n");
}

function jaxWindow(): WindowWithMathJax | undefined {
    return typeof window === "undefined" ? undefined : (window as unknown as WindowWithMathJax);
}

function hasLoadedMathJax(mj: MathJaxGlobal | undefined): boolean {
    return !!mj && typeof mj.typesetPromise === "function" && !!mj.startup;
}

let loadPromise: Promise<MathJaxGlobal> | null = null;

function waitForStartup(mj: MathJaxGlobal): Promise<MathJaxGlobal> {
    const startup = mj.startup?.promise;
    if (!startup) return Promise.resolve(mj);
    return Promise.resolve(startup).then(
        () => mj,
        (err) => {
            console.warn("[mathjax] startup failed:", err);
            throw err;
        },
    );
}

/** Lazily load the offline MathJax bundle once. Concurrent callers share one promise. */
export function ensureMathJax(): Promise<MathJaxGlobal> {
    const win = jaxWindow();
    if (!win || typeof document === "undefined") {
        return Promise.reject(new Error("MathJax requires a browser environment"));
    }
    const existing = win.MathJax;
    if (existing && hasLoadedMathJax(existing)) {
        return waitForStartup(existing);
    }
    if (loadPromise) return loadPromise;
    // A config-only window.MathJax may remain after a failed load; keep/replace it.
    if (!existing || typeof existing.version !== "string") {
        win.MathJax = mathJaxConfig() as MathJaxGlobal;
    }
    loadPromise = new Promise<MathJaxGlobal>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = MATHJAX_SCRIPT_URL;
        script.async = true;
        script.dataset.ankiMathjax = "1";
        script.addEventListener("load", () => {
            const mj = win.MathJax;
            if (!mj || !hasLoadedMathJax(mj)) {
                loadPromise = null;
                reject(new Error("MathJax loaded without an initialised startup object"));
                return;
            }
            waitForStartup(mj).then(resolve, (err) => {
                loadPromise = null;
                reject(err);
            });
        });
        script.addEventListener("error", () => {
            script.remove();
            loadPromise = null;
            reject(new Error(`Failed to load ${MATHJAX_SCRIPT_URL}`));
        });
        (document.head || document.documentElement).appendChild(script);
    });
    return loadPromise;
}

let typesetQueue: Promise<void> = Promise.resolve();

/**
 * Typeset math inside root. Skips roots without math (no network / no work),
 * waits for the lazy MathJax load, and runs typesets serially to avoid races
 * when the reviewer flips or switches cards quickly.
 */
export function typesetMathJax(root: HTMLElement | null | undefined): Promise<void> {
    if (!root || !root.isConnected) return Promise.resolve();
    if (!containsMathJax(root)) return Promise.resolve();
    const run = async (): Promise<void> => {
        if (!root.isConnected) return;
        try {
            const mj = await ensureMathJax();
            if (!root.isConnected) return;
            try {
                mj.typesetClear?.();
            } catch (err) {
                console.warn("[mathjax] typesetClear failed:", err);
            }
            if (!mj.typesetPromise) return;
            await mj.typesetPromise([root]);
        } catch (err) {
            console.warn("[mathjax] typeset failed:", err);
        }
    };
    typesetQueue = typesetQueue.then(run, run);
    return typesetQueue;
}
