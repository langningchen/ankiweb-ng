#!/usr/bin/env node
// Generates src/core/proto/bundle.generated.ts and src/core/proto/services.generated.ts
// from the official Anki proto files in core/proto/anki and the RPC index.
// Usage: node scripts/gen-core.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import protobuf from 'protobufjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROTO_ROOT = path.join(ROOT, 'core', 'proto');
const PROTO_ANKI = path.join(PROTO_ROOT, 'anki');
const OUT_DIR = path.join(ROOT, 'src', 'core', 'proto');
const RPC_JSON = path.join(ROOT, 'core', 'rpc-services.json');
const DOC_FALLBACK = path.join(ROOT, 'docs', 'rpc-index.from-generated.json');

function toPascal(name) {
  if (name.includes('_')) return name.split('_').filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  return name[0].toUpperCase() + name.slice(1);
}
function canonicalKey(name) {
  return name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}
function normalizeServiceName(name) {
  return name.startsWith('Backend') ? name.slice('Backend'.length) : name;
}

// ---------- 1. Load protos and emit type bundle ----------
const root = new protobuf.Root();
root.resolvePath = (origin, target) => {
  if (path.isAbsolute(target)) return target;
  const p = path.join(PROTO_ROOT, target);
  if (fs.existsSync(p)) return p;
  return path.join(ROOT, 'node_modules', target);
};
const protoFiles = fs.readdirSync(PROTO_ANKI).filter((f) => f.endsWith('.proto')).sort().map((f) => path.join(PROTO_ANKI, f));
root.loadSync(protoFiles);
root.resolveAll();
const bundle = root.toJSON();

// Collect service method input/output types from protobufjs descriptors.
function collectProtoServices() {
  const map = new Map();
  const walk = (ns) => {
    for (const child of ns.nestedArray || []) {
      if (child instanceof protobuf.Service) {
        const methods = new Map();
        for (const m of child.methodsArray) {
          const input = m.resolvedRequestType ? m.resolvedRequestType.fullName.replace(/^\./, '') : '';
          const output = m.resolvedResponseType ? m.resolvedResponseType.fullName.replace(/^\./, '') : '';
          methods.set(m.name, { input, output });
        }
        map.set(child.name, { fullName: child.fullName.replace(/^\./, ''), methods });
      }
      if (child.nestedArray) walk(child);
    }
  };
  walk(root);
  return map;
}
const protoServices = collectProtoServices();
function typesFor(serviceName, methodName) {
  for (const key of [serviceName, 'Backend' + serviceName]) {
    const svc = protoServices.get(key);
    if (!svc) continue;
    let m = svc.methods.get(methodName);
    if (!m) {
      for (const [name, info] of svc.methods) {
        if (canonicalKey(name) === canonicalKey(methodName)) { m = info; break; }
      }
    }
    if (m) return m;
  }
  return { input: '', output: '' };
}

// ---------- 2. Parse .proto files for service declaration order (fallback) ----------
function parseProtoServices() {
  const files = fs.readdirSync(PROTO_ANKI).filter((f) => f.endsWith('.proto')).sort();
  const out = [];
  for (const file of files) {
    let text = fs.readFileSync(path.join(PROTO_ANKI, file), 'utf8');
    text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const svcs = [];
    const re = /service\s+(\w+)\s*\{([\s\S]*?)\}/g;
    let m;
    while ((m = re.exec(text))) {
      const methods = [];
      const mre = /rpc\s+(\w+)\s*\(/g;
      let mm;
      while ((mm = mre.exec(m[2]))) methods.push(mm[1]);
      svcs.push({ name: m[1], methods });
    }
    out.push({ file, services: svcs });
  }
  return out;
}

// Build the merged backend service view per official proto_gen get_services() rules.
function protoFallback(serviceOrder) {
  const parsed = parseProtoServices();
  const raw = [];
  for (const { file, services } of parsed) {
    const backend = services.find((s) => s.name.startsWith('Backend'));
    const base = services.find((s) => !s.name.startsWith('Backend'));
    if (!backend) continue;
    const baseName = backend.name.slice('Backend'.length);
    if (baseName === 'FrontendService') continue;
    const trait = backend.methods.map((name, i) => ({ name: toPascal(name), index: i }));
    const traitKeys = new Set(backend.methods.map(canonicalKey));
    const delegating = [];
    if (base) {
      base.methods.forEach((name, i) => {
        if (!traitKeys.has(canonicalKey(name))) delegating.push({ name: toPascal(name), index: i + backend.methods.length });
      });
    }
    raw.push({ file, baseName, traitCount: backend.methods.length, methods: [...trait, ...delegating] });
  }
  let ordered = raw;
  if (serviceOrder) {
    const order = new Map(serviceOrder.map((n, i) => [canonicalKey(n), i]));
    ordered = [...raw].sort((a, b) => (order.get(canonicalKey(a.baseName)) ?? 999) - (order.get(canonicalKey(b.baseName)) ?? 999));
  }
  return ordered.map((svc, i) => ({ name: svc.baseName, index: 2 * i + 1, methods: svc.methods }));
}

// ---------- 3. Load RPC index: core/rpc-services.json > docs fallback > proto fallback ----------
function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
function normalizeRpcList(list) {
  return list.map((s, si) => ({
    name: normalizeServiceName(String(s.name)),
    index: typeof s.index === 'number' ? s.index : si,
    methods: (s.methods || []).map((m, mi) => {
      if (typeof m === 'string') return { name: toPascal(m), index: mi };
      return { name: toPascal(String(m.name)), index: typeof m.index === 'number' ? m.index : mi };
    }),
  }));
}
const rpcJson = readJson(RPC_JSON);
const docJson = readJson(DOC_FALLBACK);
let source = 'proto-fallback';
let base = null;
if (rpcJson && Array.isArray(rpcJson.services || rpcJson)) {
  base = normalizeRpcList(rpcJson.services || rpcJson);
  source = 'core/rpc-services.json';
} else if (docJson && Array.isArray(docJson.services || docJson)) {
  base = normalizeRpcList(docJson.services || docJson);
  source = 'docs/rpc-index.from-generated.json';
}
let fallback = protoFallback(base ? base.map((s) => s.name) : null);
if (!base) base = fallback;

// Merge: keep base indices/order, add methods/services known to protos but missing from base.
const warnings = [];
const merged = base.map((s) => ({ name: s.name, index: s.index, methods: s.methods.map((m) => ({ ...m })) }));
function findService(name) {
  const key = canonicalKey(name);
  return merged.find((s) => canonicalKey(s.name) === key || canonicalKey(normalizeServiceName(s.name)) === key);
}
for (const fbSvc of fallback) {
  const target = findService(fbSvc.name);
  if (!target) { warnings.push('service missing from ' + source + ', added from proto: ' + fbSvc.name); merged.push({ name: fbSvc.name, index: fbSvc.index, methods: fbSvc.methods.map((m) => ({ ...m })) }); continue; }
  if (target.index !== fbSvc.index) warnings.push('index mismatch for ' + target.name + ': ' + source + '=' + target.index + ' proto-fallback=' + fbSvc.index + ' (using ' + source + ')');
  for (const fbMethod of fbSvc.methods) {
    const existing = target.methods.find((m) => canonicalKey(m.name) === canonicalKey(fbMethod.name));
    if (!existing) { target.methods.push({ ...fbMethod }); warnings.push('method ' + target.name + '.' + fbMethod.name + ' missing from ' + source + ', added from proto at index ' + fbMethod.index); }
  }
}
for (const svc of merged) {
  for (const m of svc.methods) {
    const t = typesFor(svc.name, m.name);
    m.input = t.input;
    m.output = t.output;
    if (!t.input || !t.output) warnings.push('no proto request/response type found for ' + svc.name + '.' + m.name);
  }
  svc.methods.sort((a, b) => a.index - b.index);
}
merged.sort((a, b) => a.index - b.index);

// ---------- 4. Emit generated TypeScript ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const bundlePath = path.join(OUT_DIR, 'bundle.generated.ts');
const bundleSrc = [
  '// AUTO-GENERATED by scripts/gen-core.mjs from core/proto/anki/*.proto. Do not edit by hand.',
  '// Run `node scripts/gen-core.mjs` to regenerate.',
  'const PROTO_BUNDLE: Record<string, unknown> = ' + JSON.stringify(bundle) + ';',
  'export default PROTO_BUNDLE;',
  '',
].join('\n');
fs.writeFileSync(bundlePath, bundleSrc);

function tsService(s) {
  const methods = s.methods.map((m) => '{ name: ' + JSON.stringify(m.name) + ', index: ' + m.index + ', input: ' + JSON.stringify(m.input || '') + ', output: ' + JSON.stringify(m.output || '') + ' }').join(', ');
  return '  { name: ' + JSON.stringify(s.name) + ', index: ' + s.index + ', methods: [' + methods + '] },';
}
const servicesSrc = [
  '// AUTO-GENERATED by scripts/gen-core.mjs. Do not edit by hand.',
  '// Service/method indices are the numeric ids used by the wasm ABI anki_rpc(service, method).',
  'export interface RpcMethodInfo {',
  '  /** Canonical proto rpc name in PascalCase, e.g. "DeckTree". */',
  '  name: string;',
  '  index: number;',
  '  /** Fully qualified protobuf request type, e.g. "anki.decks.DeckTreeRequest". */',
  '  input: string;',
  '  /** Fully qualified protobuf response type, e.g. "anki.decks.DeckTreeNode". */',
  '  output: string;',
  '}',
  'export interface RpcServiceInfo {',
  '  name: string;',
  '  index: number;',
  '  methods: RpcMethodInfo[];',
  '}',
  'export const RPC_SOURCE = ' + JSON.stringify(source) + ';',
  'export const RPC_SERVICES: RpcServiceInfo[] = [',
  ...merged.map(tsService),
  '];',
  '',
].join('\n');
fs.writeFileSync(path.join(OUT_DIR, 'services.generated.ts'), servicesSrc);

console.log('gen-core: source=' + source + ', services=' + merged.length + ', methods=' + merged.reduce((n, s) => n + s.methods.length, 0));
console.log('gen-core: bundle bytes=' + bundleSrc.length + ' -> ' + path.relative(ROOT, bundlePath));
for (const w of warnings) console.warn('gen-core WARN: ' + w);
