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
    getPlugins,
    hasPluginSettings,
    initPlugins,
    installPluginFromFile,
    installPluginFromUrl,
    installPluginSource,
    isPluginLoaded,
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
    PluginManifest,
    PluginModuleLoader,
    PluginModuleShape,
    PluginRecord,
    PluginSettingsOpener,
    PluginSetupFn,
    PluginTone,
} from "./runtime";
