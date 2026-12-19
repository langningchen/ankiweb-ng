import { normalizeTargetBase } from "./endpoint.ts";
import type { MediaSyncProgress } from "./types.ts";

/** Format an epoch-ms timestamp as local "YYYY-MM-DD HH:mm:ss"; "尚未同步" when unset. */
export function formatSyncTime(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "尚未同步";
  const date = typeof value === "number" ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return "尚未同步";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    " " +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes()) +
    ":" +
    pad(date.getSeconds())
  );
}

/**
 * True when the target sync server is AnkiWeb. Desktop Anki hardcodes
 * "AnkiWeb" in sync progress/conflict strings; we keep that exact copy for
 * AnkiWeb targets and use "同步服务器" for self-hosted targets.
 */
export function isAnkiWebTarget(targetUrl: string | null | undefined): boolean {
  const base = normalizeTargetBase(targetUrl);
  try {
    const host = new URL(base).hostname.toLowerCase();
    return host === "ankiweb.net" || host.endsWith(".ankiweb.net");
  } catch {
    return false;
  }
}

/** Full-sync progress text (sync-uploading-to-ankiweb / sync-downloading-from-ankiweb). */
export function syncUploadingText(targetUrl: string | null | undefined): string {
  return isAnkiWebTarget(targetUrl) ? "正在上传到 AnkiWeb…" : "正在上传到同步服务器…";
}

export function syncDownloadingText(targetUrl: string | null | undefined): string {
  return isAnkiWebTarget(targetUrl) ? "正在从 AnkiWeb 下载…" : "正在从同步服务器下载…";
}

/** Full-sync conflict button labels (sync-upload-to-ankiweb / sync-download-from-ankiweb). */
export function syncUploadLabel(targetUrl: string | null | undefined): string {
  return isAnkiWebTarget(targetUrl) ? "上传到 AnkiWeb" : "上传到同步服务器";
}

export function syncDownloadLabel(targetUrl: string | null | undefined): string {
  return isAnkiWebTarget(targetUrl) ? "从 AnkiWeb 下载" : "从同步服务器下载";
}

export interface SyncConflictTexts {
  intro: string;
  downloadItem: string;
  uploadItem: string;
  footer: string;
}

/**
 * Full-sync conflict explanation, following the official zh-CN
 * sync-conflict-explanation2 wording ("AnkiWeb" for AnkiWeb targets).
 */
export function syncConflictTexts(targetUrl: string | null | undefined): SyncConflictTexts {
  if (isAnkiWebTarget(targetUrl)) {
    return {
      intro: "此设备上的牌组与 AnkiWeb 有冲突。您必须选择保留其中一个版本：",
      downloadItem: "使用 AnkiWeb 上的版本替换此设备的牌组，您会失去自上次同步以来在此设备作出的任何更改。",
      uploadItem: "使用此设备的牌组覆盖 AnkiWeb 上的版本，并删除 AnkiWeb 上的任何更改。",
      footer: "冲突解决后，同步将照常进行。",
    };
  }
  return {
    intro: "此设备上的牌组与同步服务器有冲突。您必须选择保留其中一个版本：",
    downloadItem: "使用同步服务器上的版本替换此设备的牌组，您会失去自上次同步以来在此设备作出的任何更改。",
    uploadItem: "使用此设备的牌组覆盖同步服务器上的版本，并删除同步服务器上的任何更改。",
    footer: "冲突解决后，同步将照常进行。",
  };
}
/** Strip Unicode bidi isolates that the core wraps numbers in (U+2066..U+2069). */
function stripBidi(value: string): string {
  return value.replace(/[\u2066\u2067\u2068\u2069]/g, "").trim();
}

/**
 * Format the core's localized media progress strings for the progress line:
 * checked, added, removed joined with "；" (e.g. "已检查：3；已新增：1↑ 0↓").
 */
export function formatMediaProgressText(progress: MediaSyncProgress | null | undefined): string {
  if (!progress) return "";
  const parts = [progress.checked, progress.added, progress.removed]
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map(stripBidi);
  return parts.length > 0 ? parts.join("；") : "";
}

/**
 * Format media progress the way the desktop MediaSyncDialog log does:
 * "{added}, {removed}, {checked}" (core strings are already localized labels).
 */
export function formatMediaLogProgress(progress: MediaSyncProgress | null | undefined): string {
  if (!progress) return "";
  const parts = [progress.added, progress.removed, progress.checked]
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map(stripBidi);
  return parts.length > 0 ? parts.join("；") : "";
}

/** Official zh-CN sync-confirm-empty-download, with the 同步服务器 variant for self-hosted targets. */
export function syncConfirmDownloadText(targetUrl: string | null | undefined): string {
  return isAnkiWebTarget(targetUrl)
    ? "本地集合为空，是否立即从 AnkiWeb 下载？"
    : "本地集合为空，是否立即从同步服务器下载？";
}

/** Official zh-CN sync-confirm-empty-upload, with the 同步服务器 variant for self-hosted targets. */
export function syncConfirmUploadText(targetUrl: string | null | undefined): string {
  return isAnkiWebTarget(targetUrl)
    ? "AnkiWeb 的集合没有卡片。是否要用本地集合替换 AnkiWeb 的集合？"
    : "同步服务器的集合没有卡片。是否要用本地集合替换同步服务器的集合？";
}
