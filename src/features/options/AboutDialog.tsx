import { useEffect, useRef, useState } from "react";
import { Button, CheckIcon, Dialog } from "../../ui";
import { getCoreVersion } from "./data";
import { ABOUT_AUTHORS } from "./aboutData";
import ankiLogo from "../../assets/anki-logo-thin.png";
import "./options.css";

export interface AboutDialogProps {
    open: boolean;
    onClose: () => void;
}

/** Interface version shown in the About box (matches the 26.11 reference UI). */
const UI_VERSION = "26.11";
/** Official 26.11 build hash, shown as "版本 26.11 (3bd44804)" in the reference About box. */
const UI_BUILD_HASH = "3bd44804";
const APP_NAME = "Anki Web NG";
const APP_VERSION = "0.1.0";

const ANKI_WEBSITE = "https://apps.ankiweb.net/";

/** Strip empty trailing parentheses from core version strings, e.g. "25.06 ()" -> "25.06". */
function normalizeCoreVersion(raw: string | null): string | null {
    if (raw == null) return null;
    const cleaned = raw.replace(/\s*\(\s*\)\s*$/g, "").trim();
    return cleaned || null;
}

/**
 * 26.11 About dialog (core/qt/aqt/about.py + core/qt/aqt/forms/about.ui +
 * core/ftl/qt/about.ftl). Layout: webview-like text column with the Anki logo,
 * lede/license/version lines, website link, contributor list from about.py,
 * thanks and copyright; footer has "Copy Debug Info" and "OK" (green check).
 */
export function AboutDialog({ open, onClose }: AboutDialogProps) {
    const [version, setVersion] = useState<string | null>(null);
    const [versionLoading, setVersionLoading] = useState(false);
    const [copied, setCopied] = useState<"idle" | "ok" | "error">("idle");
    const copyTimer = useRef<number | null>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setVersion(null);
        setVersionLoading(true);
        setCopied("idle");
        getCoreVersion()
            .then((v) => {
                if (!cancelled) setVersion(v);
            })
            .finally(() => {
                if (!cancelled) setVersionLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open]);

    useEffect(
        () => () => {
            if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
        },
        [],
    );

    const coreVersion = normalizeCoreVersion(version);
    const versionText = versionLoading ? "正在读取…" : coreVersion ? coreVersion : "不可用（Anki 核心尚未初始化）";

    // Mirrors aqt.utils.supportText(): version, environment and platform lines.
    const debugInfo = () => {
        const lines = [
            `Anki ${UI_VERSION} (${UI_BUILD_HASH}) (${APP_NAME} ${APP_VERSION})`,
            `Anki 核心版本：${coreVersion ?? "unknown"}`,
            `Platform: ${typeof navigator !== "undefined" ? navigator.userAgent : "unknown"}`,
            `Language: ${typeof navigator !== "undefined" ? navigator.language : "unknown"}`,
        ];
        return lines.join("\n");
    };

    const writeClipboard = async (text: string): Promise<boolean> => {
        try {
            if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch {
            /* fall through to execCommand */
        }
        try {
            const textarea = document.createElement("textarea");
            textarea.value = text;
            textarea.setAttribute("readonly", "");
            textarea.style.position = "fixed";
            textarea.style.top = "-1000px";
            textarea.style.opacity = "0";
            document.body.appendChild(textarea);
            textarea.select();
            const ok = document.execCommand("copy");
            document.body.removeChild(textarea);
            return ok;
        } catch {
            return false;
        }
    };

    const handleCopy = async () => {
        const ok = await writeClipboard(debugInfo());
        setCopied(ok ? "ok" : "error");
        if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied("idle"), 2500);
    };

    const contributors = ABOUT_AUTHORS.join(", ") + ", 等";

    const footer = (
        <div className="opts-footer opts-footer--about">
            <div className="opts-footer__left">
                {copied === "ok" ? (
                    <span className="opts-footer__status" role="status" data-testid="about-copy-status">
                        已复制到剪贴板
                    </span>
                ) : copied === "error" ? (
                    <span className="opts-footer__status opts-footer__status--error" role="status" data-testid="about-copy-status">
                        复制失败，请手动选择文本复制
                    </span>
                ) : null}
            </div>
            <div className="opts-footer__right">
                <Button size="sm" onClick={handleCopy} data-testid="about-copy-debug">
                    复制调试信息
                </Button>
                <Button
                    size="sm"
                    icon={<CheckIcon size={13} />}
                    className="opts-about__ok"
                    onClick={onClose}
                    data-testid="about-ok"
                >
                    确定
                </Button>
            </div>
        </div>
    );

    return (
        <Dialog
            open={open}
            title="关于 Anki"
            onClose={onClose}
            width="min(880px, 94vw)"
            height="min(760px, 90vh)"
            className="opts-dialog opts-dialog--about"
            bodyClassName="opts-dialog__body opts-about__body"
            footer={footer}
            testId="about-dialog"
            closeOnEsc
        >
            <div className="opts-about" data-testid="about-content">
                <div className="opts-about__logo-wrap">
                    <img src={ankiLogo} className="opts-about__logo" alt="Anki" draggable={false} />
                </div>
                <p className="opts-about__text">Anki® 是一个友好智能的开源免费学习系统。</p>
                <p className="opts-about__text">
                    Anki 依据「AGPL-3.0 许可协议」发布。更多信息请参看源代码中的协议文件。
                </p>
                <p className="opts-about__text opts-about__version">
                    版本 {UI_VERSION} ({UI_BUILD_HASH})
                    <br />
                    Anki 核心版本 <span data-testid="about-core-version">{versionText}</span>
                    <br />
                    运行环境：浏览器 / WebAssembly（纯前端，无需安装）
                </p>
                <p className="opts-about__text">
                    <a href={ANKI_WEBSITE} target="_blank" rel="noopener noreferrer">
                        访问官网
                    </a>
                </p>
                <p className="opts-about__text opts-about__authors-lead">
                    作者：Damien Elmes，补丁、翻译、测试和设计：
                </p>
                <p className="opts-about__text opts-about__contributors" data-testid="about-contributors">
                    {contributors}
                </p>
                <p className="opts-about__text">如果您作出了贡献但未在此表中列出，请联系我们。</p>
                <p className="opts-about__text">非常感谢所有提出建议、反馈错误和提供捐助的人。</p>
                <p className="opts-about__text opts-about__copyright">
                    版权所有 © Anki Software, LLC 及其贡献者
                </p>
            </div>
        </Dialog>
    );
}

export default AboutDialog;
