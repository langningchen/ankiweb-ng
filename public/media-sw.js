/* Anki Web NG media service worker.
 *
 * Card templates reference media by bare filename (e.g. <img src="foo.png">).
 * The study/browse views rewrite those references to /collection.media/<name>;
 * this worker resolves them from the IndexedDB VFS for the active profile,
 * because the collection files live inside the browser database rather than
 * on a web server.
 */
const DB_NAME = "ankiweb-ng";
const MEDIA_PREFIX = "/collection.media/";

const MIME_TYPES = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    ico: "image/x-icon",
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    aac: "audio/aac",
    flac: "audio/flac",
    mp4: "video/mp4",
    webm: "video/webm",
    ogv: "video/ogg",
    pdf: "application/pdf",
    txt: "text/plain; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    json: "application/json; charset=utf-8",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
    latex: "image/svg+xml",
    svgz: "image/svg+xml",
};

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
});

function openDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
    });
}

function readMeta(db, key) {
    return new Promise((resolve) => {
        try {
            const tx = db.transaction("meta", "readonly");
            const req = tx.objectStore("meta").get(key);
            req.onsuccess = () => resolve(req.result ? req.result.value : undefined);
            req.onerror = () => resolve(undefined);
        } catch {
            resolve(undefined);
        }
    });
}

function readFile(db, path) {
    return new Promise((resolve) => {
        try {
            const tx = db.transaction("files", "readonly");
            const req = tx.objectStore("files").get(path);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data && typeof data === "object") {
        // Defensive fallback: old records may have been stored as plain objects.
        const keys = Object.keys(data).filter((k) => /^\d+$/.test(k));
        if (keys.length > 0) {
            const out = new Uint8Array(keys.length);
            for (const k of keys) out[Number(k)] = data[k] & 0xff;
            return out;
        }
    }
    return new Uint8Array(0);
}

function mimeTypeFor(name) {
    const idx = name.lastIndexOf(".");
    if (idx < 0) return "application/octet-stream";
    return MIME_TYPES[name.slice(idx + 1).toLowerCase()] || "application/octet-stream";
}

async function serveMedia(request) {
    const url = new URL(request.url);
    let name;
    try {
        name = decodeURIComponent(url.pathname.slice(MEDIA_PREFIX.length));
    } catch {
        return new Response("Bad media path", { status: 400 });
    }
    // Reject traversal or nested paths; media names are flat.
    if (!name || name.includes("/") || name.includes("\\") || name === "." || name === "..") {
        return new Response("Not found", { status: 404 });
    }
    let db;
    try {
        db = await openDatabase();
    } catch {
        return new Response("Storage unavailable", { status: 503 });
    }
    try {
        const profileId = (await readMeta(db, "lastProfileId")) || "default";
        const row = await readFile(db, `/anki/profiles/${profileId}/collection.media/${name}`);
        if (!row) return new Response("Media not found", { status: 404 });
        const bytes = toBytes(row.data);
        const headers = {
            "Content-Type": mimeTypeFor(name),
            "Content-Length": String(bytes.byteLength),
            "Cache-Control": "no-store",
        };
        // Basic Range support for audio/video elements.
        const range = request.headers.get("range");
        if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
            if (match) {
                let start = match[1] === "" ? null : Number(match[1]);
                let end = match[2] === "" ? null : Number(match[2]);
                if (start === null && end !== null) {
                    start = Math.max(0, bytes.byteLength - end);
                    end = bytes.byteLength - 1;
                } else {
                    if (start === null) start = 0;
                    if (end === null || end >= bytes.byteLength) end = bytes.byteLength - 1;
                }
                if (start > end || start >= bytes.byteLength) {
                    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${bytes.byteLength}` } });
                }
                const slice = bytes.slice(start, end + 1);
                return new Response(slice, {
                    status: 206,
                    headers: {
                        ...headers,
                        "Content-Length": String(slice.byteLength),
                        "Content-Range": `bytes ${start}-${end}/${bytes.byteLength}`,
                        "Accept-Ranges": "bytes",
                    },
                });
            }
        }
        headers["Accept-Ranges"] = "bytes";
        return new Response(request.method === "HEAD" ? null : bytes, { status: 200, headers });
    } finally {
        try {
            db.close();
        } catch {
            /* ignore */
        }
    }
}

self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;
    if (!url.pathname.startsWith(MEDIA_PREFIX)) return;
    if (event.request.method !== "GET" && event.request.method !== "HEAD") return;
    event.respondWith(serveMedia(event.request));
});
