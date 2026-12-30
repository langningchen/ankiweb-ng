// i18n AST toolkit: collects translatable UI strings and wraps them in __t(...)
// for the Vite plugin. Uses the TypeScript parser (already a devDependency), so
// no Babel is required.
import ts from "typescript";

/** Han characters (Chinese UI copy). Japanese kana-only strings are not wrapped. */
export const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

export function containsHan(text) {
    return typeof text === "string" && HAN_RE.test(text);
}

const NAMED_ENTITIES = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: "\u00a0",
    hellip: "\u2026",
    mdash: "\u2014",
    ndash: "\u2013",
    middot: "\u00b7",
    times: "\u00d7",
    laquo: "\u00ab",
    raquo: "\u00bb",
    copy: "\u00a9",
    reg: "\u00ae",
    trade: "\u2122",
    lsquo: "\u2018",
    rsquo: "\u2019",
    ldquo: "\u201c",
    rdquo: "\u201d",
};

/** Decode the HTML entities that can appear in JSX text / JSX string attributes. */
export function decodeEntities(text) {
    if (!text || text.indexOf("&") === -1) return text;
    return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
        if (body[0] === "#") {
            const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
            if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
                try {
                    return String.fromCodePoint(code);
                } catch {
                    return whole;
                }
            }
            return whole;
        }
        const named = NAMED_ENTITIES[body];
        return named !== undefined ? named : whole;
    });
}

/** Same whitespace normalisation as Babel's JSX text transform. */
export function cleanJsxText(raw) {
    const lines = raw.split(/\r\n|\n|\r/);
    let lastNonEmptyLine = 0;
    for (let i = 0; i < lines.length; i++) {
        if (/[^ \t]/.test(lines[i])) lastNonEmptyLine = i;
    }
    let str = "";
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const isFirstLine = i === 0;
        const isLastLine = i === lines.length - 1;
        const isLastNonEmptyLine = i === lastNonEmptyLine;
        let trimmed = line.replace(/\t/g, " ");
        if (!isFirstLine) trimmed = trimmed.replace(/^ +/, "");
        if (!isLastLine) trimmed = trimmed.replace(/ +$/, "");
        if (trimmed) {
            if (!isLastNonEmptyLine) trimmed += " ";
            str += trimmed;
        }
    }
    return str;
}

/* ---- JSX attributes that never contain user-visible copy ------------------ */
const SKIP_ATTRS = new Set([
    "className",
    "class",
    "id",
    "key",
    "href",
    "src",
    "srcSet",
    "value",
    "defaultValue",
    "name",
    "type",
    "role",
    "htmlFor",
    "for",
    "style",
    "target",
    "rel",
    "tabIndex",
    "inputMode",
    "autoComplete",
    "autoFocus",
    "autoCapitalize",
    "autoCorrect",
    "spellCheck",
    "enterKeyHint",
    "draggable",
    "method",
    "action",
    "encType",
    "form",
    "list",
    "size",
    "multiple",
    "accept",
    "capture",
    "color",
    "lang",
    "dir",
    "slot",
    "part",
    "is",
    "testId",
    "testid",
    "test-id",
    "aria-controls",
    "aria-labelledby",
    "aria-describedby",
    "aria-owns",
    "aria-activedescendant",
    "aria-haspopup",
    "aria-expanded",
    "aria-selected",
    "aria-checked",
    "aria-disabled",
    "aria-hidden",
    "aria-modal",
    "aria-live",
    "aria-atomic",
    "aria-orientation",
    "aria-valuemin",
    "aria-valuemax",
    "aria-valuenow",
    "aria-level",
    "aria-setsize",
    "aria-posinset",
    "aria-colcount",
    "aria-rowcount",
    "aria-colindex",
    "aria-rowindex",
    "aria-current",
    "aria-pressed",
    "aria-busy",
    "aria-invalid",
    "aria-required",
    "aria-multiselectable",
    "aria-sort",
    "aria-autocomplete",
    "aria-dropeffect",
    "aria-grabbed",
]);

function shouldSkipAttr(name) {
    return SKIP_ATTRS.has(name) || name.startsWith("data-") || name.startsWith("on");
}

const COMPARISON_OPS = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
]);

function scriptKindFor(fileName) {
    if (/\.(tsx)$/.test(fileName)) return ts.ScriptKind.TSX;
    if (/\.(jsx)$/.test(fileName)) return ts.ScriptKind.JSX;
    if (/\.(js|mjs|cjs)$/.test(fileName)) return ts.ScriptKind.JS;
    return ts.ScriptKind.TS;
}

function importSpecifierName(node) {
    if (ts.isIdentifier(node)) return node.text;
    return "";
}

/**
 * Analyse a TypeScript/TSX source file.
 * @returns {{ strings: Array<{kind: string, text: string}>, edits: Array<{start: number, end: number, text: string}> }}
 */
export function analyzeI18n(code, fileName, options = {}) {
    const fn = options.fn ?? "__t";
    const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, scriptKindFor(fileName));
    const strings = [];
    const edits = [];

    const wrap = (node) => {
        edits.push({ start: node.getStart(sf), end: node.getStart(sf), text: fn + "(" });
        edits.push({ start: node.end, end: node.end, text: ")" });
    };
    const wrapTemplate = (node) => {
        edits.push({ start: node.getStart(sf), end: node.getStart(sf), text: fn + "(" });
        edits.push({ start: node.end, end: node.end, text: ")" });
    };

    function visit(node, state) {
        if (!node || state.skip) return;
        const kind = node.kind;

        // Declarations whose text is never UI copy.
        if (
            kind === ts.SyntaxKind.ImportDeclaration ||
            kind === ts.SyntaxKind.ImportEqualsDeclaration ||
            kind === ts.SyntaxKind.ExportDeclaration ||
            kind === ts.SyntaxKind.TypeAliasDeclaration ||
            kind === ts.SyntaxKind.InterfaceDeclaration ||
            kind === ts.SyntaxKind.EnumDeclaration ||
            kind === ts.SyntaxKind.ModuleDeclaration
        ) {
            return;
        }
        if (typeof ts.isTypeNode === "function" && ts.isTypeNode(node)) return;
        if (node.modifiers && node.modifiers.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return;

        if (kind === ts.SyntaxKind.JsxAttribute) {
            const attrName = node.name.getText(sf);
            const init = node.initializer;
            if (init && ts.isStringLiteral(init)) {
                if (!shouldSkipAttr(attrName) && containsHan(init.text)) {
                    const decoded = decodeEntities(init.text);
                    const start = init.getStart(sf);
                    const end = init.end;
                    edits.push({ start, end, text: "{" + fn + "(" + JSON.stringify(decoded) + ")}" });
                    strings.push({ kind: "jsx-attr", text: decoded, attr: attrName });
                }
            } else if (init && ts.isJsxExpression(init)) {
                visit(init.expression, state);
            }
            return;
        }

        if (kind === ts.SyntaxKind.JsxText) {
            const raw = code.slice(node.pos, node.end);
            const cleaned = decodeEntities(cleanJsxText(raw));
            if (cleaned && containsHan(cleaned)) {
                edits.push({ start: node.pos, end: node.end, text: "{" + fn + "(" + JSON.stringify(cleaned) + ")}" });
                strings.push({ kind: "jsx-text", text: cleaned });
            }
            return;
        }

        if (kind === ts.SyntaxKind.StringLiteral || kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
            if (state.cmp) return;
            const text = node.text;
            if (containsHan(text)) {
                // Explicit __t("key", vars) first argument: collect it for the
                // dictionaries, but never wrap it a second time (double __t
                // strips placeholders before vars can be interpolated).
                if (!state.inExplicitT) wrap(node);
                strings.push({ kind: "string", text });
            }
            return;
        }

        if (kind === ts.SyntaxKind.TemplateExpression) {
            if (state.cmp) return;
            const raw = code.slice(node.getStart(sf), node.end);
            if (containsHan(raw)) {
                if (!state.inExplicitT) wrapTemplate(node);
                let pattern = node.head.text;
                for (let i = 0; i < node.templateSpans.length; i++) {
                    pattern += "{" + i + "}" + node.templateSpans[i].literal.text;
                }
                strings.push({ kind: "template", text: pattern });
            }
            // Nested expressions may contain further translatable strings.
            for (const span of node.templateSpans) visit(span.expression, state);
            return;
        }

        if (kind === ts.SyntaxKind.BinaryExpression) {
            const op = node.operatorToken.kind;
            const cmp = state.cmp || COMPARISON_OPS.has(op);
            const next = cmp === state.cmp ? state : { ...state, cmp };
            visit(node.left, next);
            visit(node.right, next);
            return;
        }

        if (kind === ts.SyntaxKind.SwitchStatement) {
            visit(node.expression, state);
            for (const clause of node.caseBlock.clauses) {
                if (ts.isCaseClause(clause)) {
                    visit(clause.expression, { ...state, cmp: true });
                    for (const stmt of clause.statements) visit(stmt, state);
                } else {
                    for (const stmt of clause.statements) visit(stmt, state);
                }
            }
            return;
        }

        if (kind === ts.SyntaxKind.PropertyAssignment || kind === ts.SyntaxKind.PropertyDeclaration) {
            if (node.modifiers && node.modifiers.some((m) => m.kind === ts.SyntaxKind.ComputedKeyword)) {
                // fallthrough to generic child walk (computed key is an expression)
            } else {
                visit(node.initializer, state);
                if (node.modifiers) for (const m of node.modifiers) if (m.kind === ts.SyntaxKind.Decorator) visit(m, state);
                return;
            }
        }

        if (kind === ts.SyntaxKind.ShorthandPropertyAssignment) {
            visit(node.initializer, state);
            return;
        }

        if (
            kind === ts.SyntaxKind.MethodDeclaration ||
            kind === ts.SyntaxKind.GetAccessor ||
            kind === ts.SyntaxKind.SetAccessor ||
            kind === ts.SyntaxKind.Constructor ||
            kind === ts.SyntaxKind.FunctionDeclaration ||
            kind === ts.SyntaxKind.FunctionExpression ||
            kind === ts.SyntaxKind.ArrowFunction
        ) {
            if (node.modifiers) for (const m of node.modifiers) if (m.kind === ts.SyntaxKind.Decorator) visit(m, state);
            if (node.typeParameters) return; // types are skipped anyway
            if (kind !== ts.SyntaxKind.ArrowFunction && kind !== ts.SyntaxKind.FunctionExpression) {
                // named declarations: skip the name
            }
            if (node.parameters) {
                for (const p of node.parameters) {
                    visit(p.initializer, state);
                    for (const m of p.modifiers ?? []) if (m.kind === ts.SyntaxKind.Decorator) visit(m, state);
                }
            }
            visit(node.body, state);
            return;
        }

        if (kind === ts.SyntaxKind.VariableDeclaration) {
            visit(node.initializer, state);
            return;
        }

        if (kind === ts.SyntaxKind.BindingElement) {
            visit(node.initializer, state);
            return;
        }

        if (kind === ts.SyntaxKind.PropertyAccessExpression) {
            visit(node.expression, state);
            return;
        }

        if (kind === ts.SyntaxKind.ElementAccessExpression) {
            visit(node.expression, state);
            visit(node.argumentExpression, { ...state, cmp: true });
            return;
        }

        if (kind === ts.SyntaxKind.CallExpression || kind === ts.SyntaxKind.NewExpression) {
            const callee = node.expression;
            const calleeText = callee.getText(sf);
            const isConsole = /^console\./.test(calleeText);
            const isRequire = ts.isIdentifier(callee) && callee.text === "require";
            const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
            const isImportMetaGlob = /import\.meta\.(glob|globEager|env|url|resolve)/.test(calleeText);
            const isStyleOrRegistryCall = /^(createRoot|registerServiceWorker|defineConfig)$/.test(calleeText);
            if (!isRequire && !isDynamicImport) visit(callee, state);
            if (isConsole || isRequire || isDynamicImport || isImportMetaGlob || isStyleOrRegistryCall) return;
            const argState = state.cmp ? { ...state, cmp: false } : state;
            const simpleCallee = ts.isIdentifier(callee) ? callee.text : "";
            const isExplicitT = simpleCallee === "__t" || simpleCallee === "__i18nT" || simpleCallee === fn;
            const args = node.arguments ?? [];
            for (let argIndex = 0; argIndex < args.length; argIndex += 1) {
                visit(args[argIndex], argIndex === 0 && isExplicitT ? { ...argState, inExplicitT: true } : argState);
            }
            return;
        }

        if (kind === ts.SyntaxKind.TaggedTemplateExpression) {
            visit(node.tag, state);
            return;
        }

        if (kind === ts.SyntaxKind.JsxExpression) {
            if (node.expression) visit(node.expression, state.cmp ? { ...state, cmp: false } : state);
            return;
        }

        if (
            kind === ts.SyntaxKind.JsxOpeningElement ||
            kind === ts.SyntaxKind.JsxSelfClosingElement ||
            kind === ts.SyntaxKind.JsxClosingElement
        ) {
            // tag name is an identifier; attributes are visited below
            if (kind !== ts.SyntaxKind.JsxClosingElement) {
                for (const attr of node.attributes.properties) visit(attr, state);
            }
            return;
        }

        if (kind === ts.SyntaxKind.JsxElement) {
            visit(node.openingElement, state);
            for (const child of node.children) visit(child, state);
            return;
        }

        if (kind === ts.SyntaxKind.JsxFragment) {
            for (const child of node.children) visit(child, state);
            return;
        }

        if (kind === ts.SyntaxKind.LabeledStatement) {
            visit(node.statement, state);
            return;
        }

        if (kind === ts.SyntaxKind.BreakStatement || kind === ts.SyntaxKind.ContinueStatement) return;

        if (kind === ts.SyntaxKind.ExpressionStatement && ts.isStringLiteral(node.expression) && node.expression.text === "use strict") {
            return;
        }

        ts.forEachChild(node, (child) => visit(child, state));
    }

    const rootState = { skip: false, cmp: false };
    for (const stmt of sf.statements) visit(stmt, rootState);

    // De-duplicate zero-length insertions that could collide, then sort.
    edits.sort((a, b) => a.start - b.start || a.end - b.end);
    return { strings, edits };
}

/**
 * Transform JS/TS source: wrap every translatable UI string/JSX text in __t(...)
 * and add the runtime import. Returns null when nothing changed.
 */
export function transformI18n(code, fileName, options = {}) {
    const moduleName = options.moduleName ?? "@/i18n/runtime";
    const { strings, edits } = analyzeI18n(code, fileName, options);
    if (strings.length === 0) return null;
    // Avoid double-wrapping files that already import our runtime or define __t.
    if (code.includes(moduleName)) return null;
    const fn = options.fn ?? "__t";
    const hasOwnT = new RegExp("\\b" + fn + "\\b").test(code);
    const localFn = hasOwnT ? "__i18nT" : fn;
    // Re-run analysis with the chosen local function name when aliasing is needed.
    let finalEdits = edits;
    if (hasOwnT) {
        finalEdits = analyzeI18n(code, fileName, { ...options, fn: localFn }).edits;
    }
    const header = hasOwnT ? `import { __t as ${localFn} } from "${moduleName}";\n` : `import { ${fn} } from "${moduleName}";\n`;
    let out = "";
    let cursor = 0;
    for (const edit of finalEdits) {
        if (edit.start < cursor) {
            // overlapping edit: skip (should not happen with the rules above)
            continue;
        }
        out += code.slice(cursor, edit.start) + edit.text;
        cursor = edit.end;
    }
    out += code.slice(cursor);
    return { code: header + out, count: strings.length };
}

/* ---- Area mapping for dictionaries / candidates --------------------------- */
export function areaForFile(relPath) {
    const p = relPath.replace(/\\/g, "/").replace(/^src\//, "");
    const m = /^features\/([a-z-]+)\//.exec(p);
    if (m) {
        const area = m[1];
        return ["editor", "browse", "study", "options", "stats", "transfer", "sync"].includes(area) ? area : "common";
    }
    if (p.startsWith("ui/") || p.startsWith("locales/") || p === "app/store.ts" || p.startsWith("app/mockBackend")) return "common";
    if (p.startsWith("app/") || p.startsWith("shell/")) return "shell";
    return "common";
}

/** Files that must never be processed by the transform/extractor. */
export function isExcludedFromI18n(relOrAbsPath) {
    const p = relOrAbsPath.replace(/\\/g, "/");
    if (/\/src\/(i18n|locales)\//.test(p)) return true;
    if (/\/src\/(core|runtime|workers)\//.test(p)) return true;
    if (/\.d\.ts$/.test(p)) return true;
    if (!/\.(ts|tsx)$/.test(p)) return true;
    return false;
}
