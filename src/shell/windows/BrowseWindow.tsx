import { useAppStore } from "@/app/store";
import { BrowserPanel } from "@/features/browse";
import type { WindowContentProps } from "./types";

/**
 * Browser screen content wired to the official backend through the browse
 * feature module. The screen chrome (back control and frame sizing) comes
 * from App.tsx's ScreenLayer; this component renders only the Anki client
 * area, matching the 1200x780 reference browser.
 */
export function BrowseWindow({ window, params }: WindowContentProps) {
    const closeWindow = useAppStore((s) => s.closeWindow);
    const initialSearch =
        typeof params.initialSearch === "string"
            ? params.initialSearch
            : typeof params.search === "string"
              ? params.search
              : undefined;
    return (
        <BrowserPanel
            onClose={() => closeWindow(window.id)}
            initialSearch={initialSearch}
            active
            onCardUpdated={() => {
                void useAppStore.getState().refreshAll();
            }}
            onAddNote={() => useAppStore.getState().openWindow("add")}
        />
    );
}
