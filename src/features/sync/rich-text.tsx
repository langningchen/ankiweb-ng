/**
 * Safe renderer for server_message HTML.
 *
 * Desktop Anki shows server_message with showText(..., type="rich"), i.e. a
 * small subset of HTML (b/i/a/p/br...). We never inject raw HTML: the string is
 * parsed with DOMParser and converted to React nodes, keeping only a whitelist
 * of formatting tags. Unknown tags are unwrapped to their text, dangerous links
 * are dropped, and if parsing is unavailable/fails the message is shown as
 * plain text. This prevents XSS while still supporting simple rich messages.
 */
import { createElement, type ReactNode } from "react";

const ALLOWED_TAGS = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "p",
  "br",
  "div",
  "span",
  "ul",
  "ol",
  "li",
  "a",
  "code",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "blockquote",
]);

const SAFE_HREF = /^(https?:|mailto:)/i;

function sanitizeHref(raw: string | null): string | null {
  if (!raw) return null;
  const href = raw.trim();
  if (!SAFE_HREF.test(href)) return null;
  return href;
}

function convertNode(node: Node, key: string): ReactNode {
  if (node.nodeType === 3) {
    // Text node.
    return node.nodeValue ?? "";
  }
  if (node.nodeType !== 1) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const children: ReactNode[] = [];
  let index = 0;
  for (const child of Array.from(el.childNodes)) {
    children.push(convertNode(child, key + "-" + index));
    index += 1;
  }
  if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object" || tag === "embed") {
    // Drop the content entirely.
    return null;
  }
  if (!ALLOWED_TAGS.has(tag)) {
    // Unwrap unknown tags: keep their (sanitized) children.
    return createElement("span", { key, className: "sync-rich-text__unknown" }, ...children);
  }
  if (tag === "br") return createElement("br", { key });
  if (tag === "a") {
    const href = sanitizeHref(el.getAttribute("href"));
    if (!href) {
      return createElement("span", { key }, ...children);
    }
    return createElement(
      "a",
      { key, href, target: "_blank", rel: "noopener noreferrer" },
      ...children,
    );
  }
  const props: Record<string, unknown> = { key };
  if (tag === "ul" || tag === "ol" || tag === "p" || tag === "blockquote" || tag === "pre" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
    // Class used by sync.css for spacing.
    props.className = "sync-rich-text__block";
  }
  return createElement(tag, props, ...children);
}

function looksLikeHtml(text: string): boolean {
  return /<\/?[a-z][a-z0-9]*(\s[^>]*)?\/?>/i.test(text);
}

export interface RichTextViewProps {
  /** Raw string from the server (HTML or plain text). */
  text: string;
  className?: string;
}

/** Render a server message safely (basic HTML whitelist, plain-text fallback). */
export function RichTextView({ text, className }: RichTextViewProps) {
  const source = typeof text === "string" ? text : String(text ?? "");
  if (!source.trim()) return null;
  let parsed: Document | null = null;
  if (looksLikeHtml(source) && typeof DOMParser !== "undefined") {
    try {
      parsed = new DOMParser().parseFromString(source, "text/html");
    } catch {
      parsed = null;
    }
  }
  let content: ReactNode;
  if (parsed && parsed.body) {
    try {
      const nodes: ReactNode[] = [];
      let index = 0;
      for (const child of Array.from(parsed.body.childNodes)) {
        nodes.push(convertNode(child, "n" + index));
        index += 1;
      }
      content = nodes;
    } catch {
      content = source;
    }
  } else {
    content = source;
  }
  return (
    <div className={className ? "sync-rich-text " + className : "sync-rich-text"} data-testid="sync-rich-text">
      {content}
    </div>
  );
}
