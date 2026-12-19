/** Theme helpers for the stats feature: re-render JS-computed palettes on theme change. */
import { useEffect, useState } from "react";
import { onThemeChange } from "../../appearance/theme";
import type { ResolvedTheme } from "../../appearance/theme";
import { isDarkTheme } from "./format";

function currentTheme(): ResolvedTheme {
    return isDarkTheme() ? "dark" : "light";
}

/**
 * Subscribe to the resolved appearance theme. Cards whose SVG fills are
 * computed in JS (monthly/yearly calendar, gradients) call this and include
 * the returned value in their memo dependencies so colours update live.
 */
export function useStatsTheme(): ResolvedTheme {
    const [theme, setTheme] = useState<ResolvedTheme>(() => currentTheme());
    useEffect(() => {
        const sync = () => setTheme(currentTheme());
        sync();
        let unsubscribe: (() => void) | undefined;
        try {
            unsubscribe = onThemeChange(() => sync());
        } catch {
            /* appearance module unavailable (e.g. isolated preview) */
        }
        let observer: MutationObserver | undefined;
        if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
            observer = new MutationObserver(sync);
            observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        }
        return () => {
            unsubscribe?.();
            observer?.disconnect();
        };
    }, []);
    return theme;
}

