/**
 * Progressive Web App install support.
 *
 * Chrome/Edge fire `beforeinstallprompt` once the manifest + service worker
 * make the app installable; we keep that event and replay its prompt from the
 * Help → Install App… menu item. Other browsers (Safari/iOS/Firefox) do not
 * implement the event; the menu action falls back to instructions.
 */

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type PwaInstallOutcome = "accepted" | "dismissed" | "unavailable";

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;

export function initPwaInstall(): void {
    if (initialized || typeof window === "undefined") return;
    initialized = true;
    window.addEventListener("beforeinstallprompt", (event) => {
        // Suppress the browser's automatic mini-banner; the user triggers it
        // from our own Install App menu item instead.
        event.preventDefault();
        deferredPrompt = event as BeforeInstallPromptEvent;
    });
    window.addEventListener("appinstalled", () => {
        deferredPrompt = null;
    });
}

/** True when the app is already running as an installed standalone app. */
export function isInstalledPwa(): boolean {
    if (typeof window === "undefined") return false;
    try {
        if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    } catch {
        /* ignore */
    }
    return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function canPromptPwaInstall(): boolean {
    return deferredPrompt !== null;
}

export async function promptPwaInstall(): Promise<PwaInstallOutcome> {
    const event = deferredPrompt;
    if (!event) return "unavailable";
    // A beforeinstallprompt event can only be used once.
    deferredPrompt = null;
    try {
        await event.prompt();
        const choice = await event.userChoice;
        return choice.outcome === "accepted" ? "accepted" : "dismissed";
    } catch {
        return "unavailable";
    }
}
