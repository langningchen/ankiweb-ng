import { useEffect, useState } from "react";
import { useAppStore } from "@/app/store";
import { BrowserPanel } from "@/features/browse";
import type { WindowContentProps } from "./types";

/**
 * Browser screen content wired to the official backend through the browse
 * feature module. The screen chrome (back control and frame sizing) comes
 * from App.tsx's ScreenLayer; this component renders only the Anki client
 * area, matching the 1200x780 reference browser.
 */
export function BrowseWindow({ window: windowInstance, params }: WindowContentProps) {
    const closeWindow = useAppStore((s) => s.closeWindow);
    const baseSearch =
        typeof params.initialSearch === "string"
            ? params.initialSearch
            : typeof params.search === "string"
              ? params.search
              : undefined;
    // Popup Browse windows receive updated search parameters from the main window
    // through postMessage so an already-open browser re-runs the new search.
    const [forwardedSearch, setForwardedSearch] = useState<string | undefined>(undefined);
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== window.location.origin) return;
            const data = event.data as
                | { type?: string; kind?: string; params?: { initialSearch?: unknown; search?: unknown } }
                | null;
            if (!data || data.type !== "ankiweb-ng:open-window" || data.kind !== "browse") return;
            const next =
                typeof data.params?.initialSearch === "string"
                    ? data.params.initialSearch
                    : typeof data.params?.search === "string"
                      ? data.params.search
                      : undefined;
            if (next !== undefined) setForwardedSearch(next);
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, []);
    const initialSearch = forwardedSearch ?? baseSearch;
    return (
        <BrowserPanel
            onClose={() => closeWindow(windowInstance.id)}
            initialSearch={initialSearch}
            active
            onCardUpdated={() => {
                void useAppStore.getState().refreshAll();
            }}
            onAddNote={() => useAppStore.getState().openWindow("add")}
        />
    );
}
