import { anki } from "@/core";

/** Profile id of the currently open profile, or null when none is open. */
export function currentSyncProfileId(): string | null {
  try {
    const id = anki.getState().profileId;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}
