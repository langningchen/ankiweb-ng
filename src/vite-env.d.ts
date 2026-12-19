/// <reference types="vite/client" />

interface Window {
  /** Backend adapter registered by the Anki runtime (see src/app/backend.ts). */
  __ankiBackend?: import("@/app/backend").CollectionBackend;
  /** Optional hook used by the Anki runtime to hand control to the UI. */
  __ankiUi?: {
    navigate?: (screen: string, params?: Record<string, unknown>) => void;
    openDialog?: (dialog: string, params?: Record<string, unknown>) => void;
    refresh?: () => void;
    notify?: (text: string, tone?: string) => void;
    openWindow?: (kind: string, params?: Record<string, unknown>) => void;
  };
}
