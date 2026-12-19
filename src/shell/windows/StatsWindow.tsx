import { useAppStore } from "@/app/store";
import { StatsPanel } from "@/features/stats";
import type { WindowContentProps } from "./types";

/**
 * Statistics screen wired to StatsService through the stats feature module.
 * The shell renders it inside a full-viewport `.screen-frame` (100vw x 100vh in
 * its own browser window; viewport minus the 34px web back bar in the in-page
 * fallback); this component only supplies the client area and has no window
 * chrome of its own. Layout follows the official GraphsPage breakpoints.
 */
export function StatsWindow({ window, params }: WindowContentProps) {
    const closeWindow = useAppStore((s) => s.closeWindow);
    const initialSearch = typeof params.search === "string" ? params.search : "deck:current";
    const initialDays = typeof params.days === "number" ? params.days : 365;
    return (
        <StatsPanel
            onClose={() => closeWindow(window.id)}
            initialSearch={initialSearch}
            initialDays={initialDays}
            onDeckChange={() => {
                void useAppStore.getState().refreshAll();
            }}
            onSearch={(query) => {
                useAppStore.getState().openWindow("browse", { search: query });
            }}
        />
    );
}
