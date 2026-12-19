/**
 * Preview helpers for the editor (添加/编辑当前/卡片模板 preview iframes).
 *
 * The preview iframe is a sandboxed srcdoc document, so:
 *  - relative media references are rewritten to /collection.media/<name>
 *    (served by the media service worker registered in core/bootstrap.ts);
 *  - [sound:file] markers become Anki's replay buttons, whose clicks are
 *    forwarded to the parent window via postMessage (the parent owns the audio
 *    playback, so replay works under the iframe sandbox);
 *  - the parent plays a card side's sounds with HTMLAudioElement (replay button
 *    and, best-effort, when a side is first shown).
 *
 * Kept independent from core/ts runtime injection (MathJax / image occlusion)
 * and from study/cardHtml so both can evolve separately.
 */

import { resolveMediaUrl, STR } from "./helpers";

export { resolveMediaUrl };

const SOUND_TAG_RE = /\[sound:([^\]]+)\]/g;

function escapeAttr(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Ordered [sound:] names contained in a rendered card side. */
export function extractSounds(html: string): string[] {
    const out: string[] = [];
    if (!html) return out;
    for (const match of html.matchAll(SOUND_TAG_RE)) {
        const name = match[1]?.trim();
        if (name && !out.includes(name)) out.push(name);
    }
    return out;
}

const REPLAY_CSS =
    "<style>" +
    ".replay-button{text-decoration:none;display:inline-flex;vertical-align:middle;margin:3px;}" +
    ".replay-button svg{width:40px;height:40px;}" +
    ".replay-button svg circle{fill:#fff;stroke:#414141;}" +
    ".replay-button svg path{fill:#414141;}" +
    ".soundLink{cursor:pointer;}" +
    "</style>";

function playButtonHtml(name: string): string {
    return (
        '<a class="replay-button soundLink" href="#" data-sound="' +
        escapeAttr(name) +
        '" draggable="false" role="button" aria-label="' + STR.replayAudio + '">' +
        '<svg class="playImage" viewBox="0 0 64 64" version="1.1"><circle cx="32" cy="32" r="29"></circle>' +
        '<path d="M56.502,32.301l-37.502,20.101l0.329,-40.804l37.173,20.703Z"></path></svg></a>'
    );
}

const SOUND_BRIDGE_SCRIPT =
    "<script>(function(){" +
    "function send(name){if(!name)return;try{window.parent.postMessage({source:'anki-editor-preview',type:'sound',name:name},'*')}catch(e){}}" +
    "document.addEventListener('click',function(ev){" +
    "var t=ev.target;var a=t&&t.closest?t.closest('.replay-button,.soundLink'):null;" +
    "if(!a)return;ev.preventDefault();send(a.getAttribute('data-sound'));" +
    "},true);" +
    "})();</script>";

/**
 * Prepare rendered card HTML for an editor preview iframe:
 * resolves media URLs, renders replay buttons for [sound:] tags and adds a
 * tiny click bridge that forwards replay clicks to the parent window.
 */
export function preparePreviewHtml(html: string): string {
    let out = String(html ?? "");
    if (!out) return out;
    out = out.replace(SOUND_TAG_RE, (_m, rawName: string) => {
        const name = String(rawName ?? "").trim();
        return name ? playButtonHtml(name) : "";
    });
    out = out.replace(
        /(<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi,
        (match, prefix: string, quote: string, src: string) => {
            const resolved = resolveMediaUrl(src);
            return resolved === src ? match : prefix + quote + resolved + quote;
        },
    );
    return out + REPLAY_CSS + SOUND_BRIDGE_SCRIPT;
}

/* ---- Parent-window audio playback ---------------------------------------- */

let currentAudio: HTMLAudioElement | null = null;
let playToken = 0;

function stopAudioElement(): void {
    if (!currentAudio) return;
    try {
        currentAudio.onended = null;
        currentAudio.onerror = null;
        currentAudio.pause();
    } catch {
        /* ignore */
    }
    currentAudio = null;
}

/** Stop any audio started by the preview helpers. */
export function stopMediaSounds(): void {
    playToken += 1;
    stopAudioElement();
}

/**
 * Play a list of media files in order (Anki's av_player behaviour). Errors and
 * autoplay rejections are swallowed; the next file is attempted either way.
 */
export function playMediaSounds(names: string[]): void {
    const token = ++playToken;
    stopAudioElement();
    const list = names.map((n) => String(n ?? "").trim()).filter(Boolean);
    if (list.length === 0) return;
    let index = 0;
    const next = () => {
        if (token !== playToken || index >= list.length) return;
        const name = list[index++];
        let el: HTMLAudioElement;
        try {
            el = new Audio(resolveMediaUrl(name));
        } catch {
            next();
            return;
        }
        currentAudio = el;
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            if (currentAudio === el) currentAudio = null;
            if (token === playToken) next();
        };
        el.onended = finish;
        el.onerror = finish;
        try {
            const p = el.play();
            if (p && typeof p.catch === "function") p.catch(finish);
        } catch {
            finish();
        }
    };
    next();
}

/** Play a single named sound (used for replay-button clicks from the iframe). */
export function playMediaSound(name: string): void {
    playMediaSounds([name]);
}

/** True when a window MessageEvent is an editor-preview sound request. */
export function previewSoundFromEvent(ev: MessageEvent): string | null {
    const data = ev.data as { source?: unknown; type?: unknown; name?: unknown } | null;
    if (!data || typeof data !== "object") return null;
    if (data.source !== "anki-editor-preview" || data.type !== "sound") return null;
    const name = typeof data.name === "string" ? data.name.trim() : "";
    return name || null;
}
