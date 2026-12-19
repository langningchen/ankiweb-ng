import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Dialog } from "@/ui";
import type { CardRenderResult } from "./data";
import { buildCardDocument, errorMessage } from "./data";
import { STR } from "./helpers";
import { PreviewEyeIcon } from "./icons";
import {
    extractSounds,
    playMediaSound,
    playMediaSounds,
    preparePreviewHtml,
    previewSoundFromEvent,
    stopMediaSounds,
} from "./preview";

export interface CardPreviewDialogProps {
    open: boolean;
    notetypeName?: string;
    templates: Array<{ name: string }>;
    /** Card ordinal to preview (defaults to 0). */
    initialOrd?: number;
    /** Renders the question/answer for the given card ordinal. */
    renderCard: (ord: number) => Promise<CardRenderResult>;
    onClose: () => void;
    testId?: string;
}

/**
 * 预览 — Anki's Preview window (aqt/browser/previewer.py):
 * card iframe on top, bottom bar 重播音频 (R) | 仅背面 (B) | < (←) | > (→/Enter).
 * Front -> > shows answer; with 仅背面 only the answer side is shown.
 * Sounds in the rendered card side are played in this window; clicking the
 * replay icons inside the sandboxed iframe is forwarded via postMessage.
 */
export function CardPreviewDialog(props: CardPreviewDialogProps) {
    if (!props.open) return null;
    return <CardPreviewDialogInner {...props} />;
}

function CardPreviewDialogInner({
    initialOrd = 0,
    renderCard,
    onClose,
    testId = "card-preview-dialog",
}: CardPreviewDialogProps) {
    const [ord] = useState(initialOrd);
    const [result, setResult] = useState<CardRenderResult | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [side, setSide] = useState<"question" | "answer">("question");
    const [backOnly, setBackOnly] = useState(false);
    const [nightMode, setNightMode] = useState(() => {
        try {
            return document.documentElement.dataset.theme === "dark";
        } catch {
            return false;
        }
    });
    const seqRef = useRef(0);

    // Preview follows the app theme (previewer uses theme_manager.night_mode).
    useEffect(() => {
        try {
            const observer = new MutationObserver(() => {
                setNightMode(document.documentElement.dataset.theme === "dark");
            });
            observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
            return () => observer.disconnect();
        } catch {
            return undefined;
        }
    }, []);

    const load = useCallback(
        async (targetOrd: number) => {
            const seq = ++seqRef.current;
            setLoading(true);
            setError(null);
            try {
                const rendered = await renderCard(targetOrd);
                if (seqRef.current !== seq) return;
                setResult(rendered);
            } catch (err) {
                if (seqRef.current !== seq) return;
                setResult(null);
                setError(errorMessage(err));
            } finally {
                if (seqRef.current === seq) setLoading(false);
            }
        },
        [renderCard],
    );

    useEffect(() => {
        void load(ord);
        return () => {
            seqRef.current++;
        };
    }, [load, ord]);

    useEffect(() => () => stopMediaSounds(), []);

    const activeSide: "question" | "answer" = backOnly ? "answer" : side;
    const activeHtml = result ? (activeSide === "question" ? result.questionHtml : result.answerHtml) : "";
    const soundNames = useMemo(() => extractSounds(activeHtml), [activeHtml]);

    // Replay sounds when a side is shown (best effort; browsers may block autoplay).
    useEffect(() => {
        stopMediaSounds();
        if (!result) return;
        playMediaSounds(extractSounds(activeHtml));
        return () => stopMediaSounds();
    }, [result, activeSide, activeHtml]);

    // Replay clicks from the sandboxed iframe arrive via postMessage.
    useEffect(() => {
        const onMessage = (ev: MessageEvent) => {
            const name = previewSoundFromEvent(ev);
            if (name) playMediaSound(name);
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, []);

    const replay = useCallback(() => {
        playMediaSounds(soundNames);
    }, [soundNames]);

    // previewer.py shortcuts: R replay, B back-side-only, Left/Right/Enter sides.
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            if (target) {
                const tag = target.tagName;
                if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
            }
            if (document.querySelectorAll(".ui-dialog-layer").length > 1) return;
            if (e.key === "r" || e.key === "R") {
                e.preventDefault();
                replay();
            } else if (e.key === "b" || e.key === "B") {
                e.preventDefault();
                setBackOnly((prev) => {
                    const next = !prev;
                    if (!next) setSide("question");
                    return next;
                });
            } else if (e.key === "ArrowRight" || e.key === "Enter") {
                if (backOnly || side === "answer") return;
                e.preventDefault();
                setSide("answer");
            } else if (e.key === "ArrowLeft") {
                if (backOnly || side === "question") return;
                e.preventDefault();
                setSide("question");
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [backOnly, replay, side]);

    const preparedDoc = useMemo(() => {
        if (!result) return "";
        return buildCardDocument(preparePreviewHtml(activeHtml), {
            css: result.css,
            ord,
            side: activeSide,
            nightMode,
        });
    }, [result, activeHtml, ord, activeSide, nightMode]);

    return (
        <Dialog
            open
            title={STR.preview}
            onClose={onClose}
            width="min(1000px, 92vw)"
            height="min(820px, 90vh)"
            className="ed-dialog ed-preview-dialog"
            bodyClassName="ed-preview-dialog__body"
            testId={testId}
        >
            <div className="ed-previewer" data-testid="card-previewer">
                <div className="ed-previewer__card">
                    {error ? (
                        <div className="ed-banner ed-banner--error" role="alert" data-testid="card-preview-error">
                            {error}
                        </div>
                    ) : null}
                    {loading && !result ? <div className="ed-preview__loading">正在渲染…</div> : null}
                    {result ? (
                        <iframe
                            key={`${ord}-${activeSide}`}
                            title={activeSide === "question" ? STR.frontPreview : STR.backPreview}
                            className="ed-previewer__frame"
                            sandbox="allow-scripts allow-same-origin"
                            srcDoc={preparedDoc}
                            data-testid="card-preview-frame"
                            data-side={activeSide}
                        />
                    ) : null}
                </div>
                <div className="ed-previewer__bar">
                    <Button
                        size="sm"
                        className="ed-previewer__replay"
                        onClick={replay}
                        disabled={!result}
                        title="R"
                        aria-keyshortcuts="R"
                        data-sound-count={soundNames.length}
                        data-testid="card-preview-replay"
                    >
                        {STR.replayAudio}
                    </Button>
                    <Checkbox
                        label={STR.backSideOnly}
                        checked={backOnly}
                        onChange={(e) => {
                            setBackOnly(e.target.checked);
                            if (!e.target.checked) setSide("question");
                        }}
                        data-testid="card-preview-back-only"
                    />
                    <span className="ed-previewer__spacer" />
                    <Button
                        size="sm"
                        className="ed-previewer__nav"
                        onClick={() => setSide("question")}
                        disabled={backOnly || activeSide === "question"}
                        aria-label="上一面 (←)"
                        title="←"
                        aria-keyshortcuts="ArrowLeft"
                        data-testid="card-preview-prev"
                    >
                        {"<"}
                    </Button>
                    <Button
                        size="sm"
                        variant={activeSide === "question" && !backOnly ? "primary" : undefined}
                        className="ed-previewer__nav"
                        onClick={() => setSide("answer")}
                        disabled={backOnly || activeSide === "answer"}
                        aria-label="下一面 (→)"
                        title="→ / Enter"
                        aria-keyshortcuts="ArrowRight Enter"
                        data-testid="card-preview-next"
                    >
                        {">"}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}

/** Small helper button used by parent windows to trigger a preview. */
export function PreviewButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
    return (
        <Button size="sm" icon={<PreviewEyeIcon size={14} />} onClick={onClick} disabled={disabled}>
            {STR.preview}
        </Button>
    );
}
