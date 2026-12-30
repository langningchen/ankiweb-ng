/**
 * Plugins feature (browser JS plugins).
 *
 * Host wiring:
 *   import { initPlugins, AddonsDialog } from "@/features/plugins";
 *   - call `void initPlugins()` once after the app mounts;
 *   - render <AddonsDialog open onClose={...} /> for the "addons" dialog kind;
 *   - emit host events through `window.ankiWebPlugins?.emit(name, payload)`
 *     (or `emitPluginEvent`).
 * See docs/PLUGINS.md for the full guide.
 */
export { AddonsDialog } from "./AddonsDialog";
export type { AddonsDialogProps } from "./AddonsDialog";
export { PluginCatalogPanel } from "./PluginCatalogPanel";
export type { PluginCatalogPanelProps } from "./PluginCatalogPanel";
export { PluginSettingsDialog } from "./PluginSettingsDialog";
export { BUILTIN_PLUGINS, builtinPluginUrl, isBuiltinPluginInstalled } from "./catalog";
export type { BuiltinPluginEntry } from "./catalog";
export {
    MAX_PLUGIN_BYTES,
    PLUGIN_API_VERSION,
    PLUGIN_EVENTS,
    PLUGINS_STORAGE_KEY,
    PluginError,
    __resetPluginRuntimeForTests,
    __setPluginModuleLoader,
    __setPluginRpcReadyTimeoutForTests,
    deletePlugin,
    emitPluginEvent,
    getPluginCardCss,
    getPluginCardScripts,
    runPluginCardScripts,
    getPluginError,
    getPluginErrors,
    checkForPluginUpdates,
    getPlugins,
    getPluginToolsMenuGroups,
    hasPluginSettings,
    initPlugins,
    installPluginFromFile,
    installPluginFromUrl,
    installPluginSource,
    isPluginLoaded,
    mountPluginSettings,
    isPluginsInitialized,
    onPluginEvent,
    openPluginSettings,
    reloadPlugin,
    setPluginEnabled,
    subscribePlugins,
} from "./runtime";
export type {
    AnkiCoreLike,
    AnkiPluginApi,
    AnkiWebPluginsBridge,
    InstallSourceOptions,
    PluginErrorCode,
    PluginErrorInfo,
    PluginEventHandler,
    PluginFileLike,
    PluginMenuGroup,
    PluginMenuItem,
    PluginManifest,
    PluginModuleLoader,
    PluginModuleShape,
    PluginRecord,
    PluginSettingsContext,
    PluginSettingsOpener,
    PluginSettingsRenderer,
    PluginSetupFn,
    PluginUpdateResult,
    PluginTone,
} from "./runtime";
