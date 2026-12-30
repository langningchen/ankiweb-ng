import { useAppStore } from "@/app/store";
import { PluginCatalogPanel } from "@/features/plugins";
import type { WindowContentProps } from "./types";

/**
 * Get Add-ons browser window (/?popup=1 route /plugin-catalog?popup=1):
 * independent browser window showing the Anki Web NG plugin catalog.
 */
export function PluginCatalogWindow({ window }: WindowContentProps) {
    const closeWindow = useAppStore((s) => s.closeWindow);
    return <PluginCatalogPanel onClose={() => closeWindow(window.id)} />;
}
