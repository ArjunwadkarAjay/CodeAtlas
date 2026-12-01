/*
 * Cross-project linking: connect separately indexed services / packages.
 *
 *  - HTTP:     client calls (fetch, axios, requests, http.Get, RestTemplate…)
 *              → route definitions (Express, FastAPI/Flask, Django, Go, Spring,
 *              ASP.NET, Rails) in a *different* project            → http_calls
 *  - Queues:   producer topic → consumer topic in another project  → messages
 *  - Packages: manifest dependency on another project's package    → depends_on
 *              and unresolved imports of that package → imports into its files.
 *
 * A link is only created when exactly one candidate matches. Ambiguous
 * matches are recorded on the node (`ambiguousLinks`) but never drawn.
 */
import * as path from 'path';
import { resolveImport, type ReadSource } from './build.js';
import type { CodeAtlasIndex, Confidence, IndexEdge, IndexNode, LinkStats } from '../../shared/types.js';

// ------------------------------------------------------------ URL handling

/** Normalize a URL / route template to "/seg/{}/seg" (or null). */
export function normalizePath(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  s = s.replace(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+/i, ''); // Go 1.22 mux patterns: "POST /rates"
  s = s.replace(/^https?:\/\/[^/]*/i, '');                            // scheme + host
  s = s.replace(/\$\{[^}]*\}|\{\{[^}]*\}\}|\{[^}]*\}|<[^>]*>|%[sdv]|\(\?P<[^>]+>[^)]*\)|:[A-Za-z_]\w*\??|\*\*?/g, '{}');
  s = s.replace(/[?#].*$/, '');                                        // query / hash
  s = s.replace(/^\^|\$$/g, '');                                       // Django regex anchors
  s = s.replace(/^\{\}(?=\/)/, '');                                    // ${BASE_URL}/x → /x
  if (!s.startsWith('/')) {
    if (/^[\w{}-]+(\/|$)/.test(s)) s = '/' + s; else return null;      // Django "orders/<id>/"
  }
  s = s.replace(/\/{2,}/g, '/').replace(/\/$/, '');
  if (!s || s === '/') return null;
  const segs = s.split('/').slice(1);
  if (!segs.some((x) => x && x !== '{}')) return null;
  if (segs.some((x) => /\s/.test(x))) return null;
  return '/' + segs.join('/');
}

/** 2 = exact, 1 = matches through placeholders, 0 = no match. */
export function pathMatch(a: string, b: string): 0 | 1 | 2 {
  const A = a.split('/'), B = b.split('/');
  if (A.length !== B.length) return 0;
  let exact = true;
  for (let i = 0; i < A.length; i++) {
    if (A[i] === B[i]) continue;
    if (A[i] === '{}' || B[i] === '{}') { exact = false; continue; }
    return 0;
  }
  return exact ? 2 : 1;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

/** An HTTP route found in code. */
export interface FoundRoute { method: string | null; path: string; raw: string; handler: string | null }
/** An HTTP call found in code. */
export interface FoundCall { method: string | null; path: string; raw: string }

/** Route definitions on one source line. */
export function findRoutes(line: string, lang: string): FoundRoute[] {
  const out: FoundRoute[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  const push = (method: string | null, p: string, handler?: string | null) => {
    const n = normalizePath(p);
    if (!n) return;
    const k = (method || '').toUpperCase() + ' ' + n;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ method: method ? method.toUpperCase() : null, path: n, raw: p, handler: handler || null });
  };
  // Handler passed as the last argument: app.get('/x', auth, handler) / mux.HandleFunc("/x", RatesHandler)
  const handlerAfter = (idx: number): string | null => {
    const m2 = /^\s*,\s*(?:[\w.]+\s*,\s*)*([A-Za-z_][\w.]*)\s*\)/.exec(line.slice(idx));
    return m2 ? m2[1].split('.').pop() || null : null;
  };
  // Express / Koa / Fastify / Hono / gin / echo / chi: app.get('/x'  r.GET("/x"
  const reJs = /\b(?:app|router|server|api|routes?|fastify|r|e|g|v\d|group|mux|engine|srv)\.(get|post|put|patch|delete|all|head|options|GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete|Handle|HandleFunc|route)\s*\(\s*['"`]([^'"`]+)['"`]/g;
  while ((m = reJs.exec(line))) {
    const verb = m[1].toLowerCase();
    if (['handle', 'handlefunc', 'route', 'all'].includes(verb)) {
      const gm = /^(GET|POST|PUT|PATCH|DELETE)\s+/i.exec(m[2]);
      push(gm ? gm[1] : null, m[2], handlerAfter(reJs.lastIndex));
    } else push(verb, m[2], handlerAfter(reJs.lastIndex));
  }
  // Go net/http: http.HandleFunc("/x", h)
  const reGo = /\bhttp\.(?:HandleFunc|Handle)\(\s*"([^"]+)"/g;
  while ((m = reGo.exec(line))) {
    const gm = /^(GET|POST|PUT|PATCH|DELETE)\s+/i.exec(m[1]);
    push(gm ? gm[1] : null, m[1], handlerAfter(reGo.lastIndex));
  }
  // FastAPI / Flask / Sanic / aiohttp decorators: @app.get("/x")  @bp.route("/x", methods=["POST"])
  const rePy = /@\w+(?:\.\w+)?\.(get|post|put|patch|delete|route|api_route|websocket)\(\s*f?['"]([^'"]+)['"]([^)]*)/g;
  while ((m = rePy.exec(line))) {
    let method: string | null = METHODS.includes(m[1]) ? m[1] : null;
    const mm = /methods\s*=\s*\[\s*['"](\w+)['"]/.exec(m[3] || '');
    if (mm) method = mm[1];
    push(method, m[2]);
  }
  // Django urls.py: path("orders/<int:id>/", view)
  if (lang === 'python') {
    const reDj = /\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]\s*,\s*([\w.]+)/g;
    while ((m = reDj.exec(line))) push(null, m[1], m[2].split('.').pop());
  }
  // Spring / Micronaut: @GetMapping("/x")  @RequestMapping(value = "/x", method = RequestMethod.POST)
  const reSp = /@(Get|Post|Put|Patch|Delete|Request)Mapping\s*\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]+)"([^)]*)/g;
  while ((m = reSp.exec(line))) {
    let method: string | null = m[1] === 'Request' ? null : m[1];
    const mm = /RequestMethod\.(\w+)/.exec(m[3] || '');
    if (mm) method = mm[1];
    push(method, m[2]);
  }
  // ASP.NET: [HttpGet("x")] [Route("x")]
  const reCs = /\[(Http(Get|Post|Put|Patch|Delete)|Route)\(\s*"([^"]+)"/g;
  while ((m = reCs.exec(line))) push(m[2] || null, m[3]);
  // Rails routes.rb: get '/x', to: 'c#a'
  if (lang === 'ruby') {
    const reRb = /^\s*(get|post|put|patch|delete)\s+['"]([^'"]+)['"]/;
    if ((m = reRb.exec(line))) push(m[1], m[2]);
  }
  return out;
}

/** HTTP client calls on one source line. */
export function findClientCalls(line: string): FoundCall[] {
  const out: FoundCall[] = [];
  let m: RegExpExecArray | null;
  const methodOnLine = (): string | null => { const mm = /method\s*[:=]\s*['"](\w+)['"]/i.exec(line); return mm ? mm[1].toUpperCase() : null; };
  const seen = new Set<string>();
  const push = (method: string | null, p: string) => {
    const n = normalizePath(p);
    if (!n) return;
    const k = `${(method || '').toUpperCase()} ${n}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ method: method ? method.toUpperCase() : null, path: n, raw: p });
  };
  // fetch("/x") / fetch(`${base}/x`, { method: "POST" })
  const reFetch = /\bfetch\(\s*(['"`])([^'"`]+)\1/g;
  while ((m = reFetch.exec(line))) push(methodOnLine() || 'GET', m[2]);
  // axios.get / http.get (Angular) / ky.post / got.put / $http.get / superagent / requests / httpx / aiohttp session
  const reVerb = /\b(?:axios|http|this\.http|httpClient|client|api|ky|got|request|requests|httpx|session|\$http|superagent|apiClient|instance)\.(get|post|put|patch|delete|head)\(\s*f?(['"`])([^'"`]+)\2/gi;
  while ((m = reVerb.exec(line))) push(m[1], m[3]);
  // axios({ url: "/x", method: "post" })
  const reUrl = /\burl\s*:\s*(['"`])([^'"`]+)\1/g;
  while ((m = reUrl.exec(line))) push(methodOnLine(), m[2]);
  // Go: http.Get("url"), http.Post("url", ...), http.NewRequest("POST", "url", ...)
  const reGo = /\bhttp\.(Get|Post|Head)\(\s*"([^"]+)"/g;
  while ((m = reGo.exec(line))) push(m[1], m[2]);
  const reGoReq = /\bNewRequest(?:WithContext)?\([^"]*"(\w+)"\s*,\s*"([^"]+)"/g;
  while ((m = reGoReq.exec(line))) push(m[1], m[2]);
  // Java RestTemplate / WebClient
  const reJava = /\b(getForObject|getForEntity|postForObject|postForEntity|put|delete|exchange)\(\s*"([^"]+)"/g;
  while ((m = reJava.exec(line))) {
    const v = m[1];
    push(/^get/.test(v) ? 'GET' : /^post/.test(v) ? 'POST' : v === 'put' ? 'PUT' : v === 'delete' ? 'DELETE' : null, m[2]);
  }
  const reWeb = /\.uri\(\s*"([^"]+)"/g;
  while ((m = reWeb.exec(line))) push(null, m[1]);
  return out;
}

// ------------------------------------------------------------ queues

const TOPIC_STOP = new Set(['click', 'change', 'data', 'error', 'message', 'close', 'open', 'end', 'connect', 'connection', 'ready', 'load', 'input',
  'submit', 'exit', 'finish', 'drain', 'timeout', 'request', 'response', 'disconnect', 'resize', 'keydown', 'keyup', 'mount', 'update']);

/** Find message topics a line produces. */
export function findProduces(line: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  const re = /\b(publish|produce|sendMessage|send_message|basic_publish|xadd|lpush|rpush|sendToQueue|emit)\s*\(\s*(?:\{\s*topic\s*:\s*)?['"`]([\w.:\-/]{3,})['"`]/gi;
  while ((m = re.exec(line))) out.push(m[2]);
  const reK = /\b(?:send|produce|publish)\s*\(\s*\{[^}]*\btopic\s*:\s*['"`]([\w.:\-/]{3,})['"`]/g;
  while ((m = reK.exec(line))) out.push(m[1]);
  const reTpl = /\b(?:kafkaTemplate|template|producer)\.send\(\s*"([\w.:\-/]{3,})"/g;
  while ((m = reTpl.exec(line))) out.push(m[1]);
  return [...new Set(out)].filter((t) => !TOPIC_STOP.has(t.toLowerCase()));
}

/** Find message topics a line consumes and the handler. */
export function findConsumes(line: string): { topic: string; handler: string | null }[] {
  const out = new Map<string, string | null>();
  let m: RegExpExecArray | null;
  const re = /\b(subscribe|consume|basic_consume|xread|listen|on|process|handle|addListener)\s*\(\s*(?:\{\s*topics?\s*:\s*\[?\s*)?['"`]([\w.:\-/]{3,})['"`]/gi;
  while ((m = re.exec(line))) {
    const h = /^\s*,\s*([A-Za-z_][\w.]*)\s*\)/.exec(line.slice(re.lastIndex));
    if (!out.has(m[2])) out.set(m[2], h ? h[1].split('.').pop() || null : null);
  }
  const reAnn = /@(KafkaListener|RabbitListener|SqsListener|JmsListener|StreamListener|EventPattern|MessagePattern)\s*\(\s*(?:(?:topics|queues|destination|value)\s*=\s*)?\{?\s*['"]([\w.:\-/]{3,})['"]/g;
  while ((m = reAnn.exec(line))) if (!out.has(m[2])) out.set(m[2], null);
  return [...out].filter(([t]) => !TOPIC_STOP.has(t.toLowerCase())).map(([topic, handler]) => ({ topic, handler }));
}

// ------------------------------------------------------------ manifests

export interface Manifest { name: string | null; deps: string[]; nameKey: string | null; depKeys: string[] }

/** Normalize a package name for comparison. */
const normPkg = (s: string) => String(s).toLowerCase().replace(/_/g, '-');

/** Package name + dependency names declared by a manifest. */
export function readManifest(file: string, text: string): Manifest {
  const base = path.basename(file);
  let name: string | null = null;
  const deps: string[] = [];
  try {
    if (base === 'package.json') {
      const j = JSON.parse(text) as { name?: string; dependencies?: object; devDependencies?: object; peerDependencies?: object };
      name = j.name || null;
      deps.push(...Object.keys(Object.assign({}, j.dependencies, j.devDependencies, j.peerDependencies)));
    } else if (base === 'go.mod') {
      const m = /^module\s+(\S+)/m.exec(text);
      name = m ? m[1] : null;
      const re = /^\s*(?:require\s+)?([\w.\-/]+\.[\w.\-/]+)\s+v[\w.\-+]+/gm;
      let r: RegExpExecArray | null;
      while ((r = re.exec(text))) if (r[1] !== name) deps.push(r[1]);
    } else if (base === 'pyproject.toml') {
      const m = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(text);
      name = m ? m[1] : null;
      const block = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(text);
      if (block) for (const d of block[1].match(/["']([A-Za-z0-9_.\-]+)/g) || []) deps.push(d.slice(1));
    } else if (base === 'requirements.txt') {
      for (const l of text.split('\n')) { const m = /^\s*([A-Za-z0-9_.\-]+)/.exec(l); if (m && !l.trim().startsWith('#')) deps.push(m[1]); }
    } else if (base === 'Cargo.toml') {
      const m = /\[package\][^[]*?name\s*=\s*"([^"]+)"/.exec(text);
      name = m ? m[1] : null;
      const block = /\[dependencies\]([^[]*)/.exec(text);
      if (block) for (const l of block[1].split('\n')) { const d = /^\s*([\w-]+)\s*=/.exec(l); if (d) deps.push(d[1]); }
    } else if (base === 'pom.xml') {
      const m = /<artifactId>([^<]+)<\/artifactId>/.exec(text.replace(/<parent>[\s\S]*?<\/parent>/, ''));
      name = m ? m[1] : null;
      const re = /<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>/g;
      let r: RegExpExecArray | null;
      while ((r = re.exec(text))) deps.push(r[1]);
    }
  } catch { /* malformed manifest */ }
  return { name, deps, nameKey: name ? normPkg(name) : null, depKeys: deps.map(normPkg) };
}

// ------------------------------------------------------------ main entry

interface Site { unit: string; file: string; line: number; symbol: string }

/**
 * Link projects inside an index (mutates it).
 * Units are the "repository" and "package" nodes (separately built projects).
 */
export function linkProjects(index: CodeAtlasIndex, readSource: ReadSource): LinkStats {
  const nodes = new Map<string, IndexNode>(index.nodes.map((n) => [n.id, n]));
  const unitKinds = new Set(['repository', 'package']);
  const units = index.nodes.filter((n) => unitKinds.has(n.kind));
  const stats: LinkStats = { units: units.length, http: 0, httpAmbiguous: 0, messages: 0, messagesAmbiguous: 0, packages: 0, imports: 0, routes: 0, clientCalls: 0 };
  if (units.length < 2) return stats;
  const unitIds = new Set(units.map((u) => u.id));

  const unitCache = new Map<string, string | null>();
  const unitOf = (id: string): string | null => {
    const cached = unitCache.get(id);
    if (cached !== undefined) return cached;
    let cur = nodes.get(id);
    let found: string | null = null;
    while (cur) {
      if (unitIds.has(cur.id)) { found = cur.id; break; }
      cur = cur.parent ? nodes.get(cur.parent) : undefined;
    }
    unitCache.set(id, found);
    return found;
  };

  // Symbols per file, for "which symbol encloses line N" lookups.
  const symsByFile = new Map<string, IndexNode[]>();
  const byName = new Map<string, IndexNode[]>();
  for (const n of index.nodes) {
    if (n.kind === 'dir' || n.kind === 'file' || unitKinds.has(n.kind) || !n.path || !n.line) continue;
    if (!symsByFile.has(n.path)) symsByFile.set(n.path, []);
    symsByFile.get(n.path)!.push(n);
    if (!byName.has(n.name)) byName.set(n.name, []);
    byName.get(n.name)!.push(n);
  }
  const enclosing = (file: string, line: number, lookahead: number): string => {
    const list = symsByFile.get(file) || [];
    let best: IndexNode | null = null;
    const span = (s: IndexNode) => (s.endLine || s.line || 0) - (s.line || 0);
    for (const s of list) {
      const end = s.endLine || s.line || 0;
      if ((s.line || 0) <= line && end >= line && (!best || span(s) < span(best))) best = s;
    }
    if (!best && lookahead) {
      // decorators sit just above the definition they decorate
      for (const s of list) if ((s.line || 0) > line && (s.line || 0) <= line + lookahead && (!best || (s.line || 0) < (best.line || 0))) best = s;
    }
    return best ? best.id : file;
  };
  // A handler identifier: same file first, then a unique symbol in the same unit.
  const handlerSymbol = (name: string | null, file: string, unit: string): string | null => {
    if (!name) return null;
    const cands = byName.get(name) || [];
    const same = cands.filter((s) => s.path === file);
    if (same.length === 1) return same[0].id;
    const inUnit = cands.filter((s) => unitOf(s.id) === unit);
    return inUnit.length === 1 ? inUnit[0].id : null;
  };

  const edgeByKey = new Map<string, IndexEdge>(index.edges.map((e) => [e.from + '\u0000' + e.to + '\u0000' + e.relation, e]));
  const addEdge = (from: string, to: string, relation: string, extra: Partial<IndexEdge> & { confidence: Confidence }) => {
    if (from === to) return;
    const k = from + '\u0000' + to + '\u0000' + relation;
    const prev = edgeByKey.get(k);
    if (prev) { prev.count = (prev.count || 1) + 1; return; }
    const e: IndexEdge = Object.assign({ from, to, relation, count: 1, crossProject: true }, extra);
    edgeByKey.set(k, e);
    index.edges.push(e);
  };
  const noteAmbiguous = (id: string, relation: string, detail: string, candidates: string[]) => {
    const n = nodes.get(id);
    if (n) (n.ambiguousLinks = n.ambiguousLinks || []).push({ relation, detail, candidates });
  };

  // ---- scan sources
  const routes: (FoundRoute & Site)[] = [];
  const calls: (FoundCall & Site)[] = [];
  const produces: ({ topic: string } & Site)[] = [];
  const consumes: ({ topic: string } & Site)[] = [];
  // Rule-based sites (rules/links/*.yml via ast-grep scan) for languages with link rules;
  // the regex detectors below only run for other languages.
  const RULE_COVERED = /\.(m?[jt]sx?|cjs|py|go|java)$/;
  const haveSites = Array.isArray(index.sites);
  for (const s of index.sites || []) {
    const fileNode = nodes.get(s.file);
    if (!fileNode || fileNode.test) continue;
    const unit = unitOf(s.file);
    if (!unit) continue;
    const at = { unit, file: s.file, line: s.line };
    if (s.role === 'route' || s.role === 'client') {
      const p = normalizePath(s.path);
      if (!p) continue;
      if (s.role === 'route') routes.push({ method: s.method || null, path: p, raw: s.path || '', handler: s.handler || null, ...at, symbol: handlerSymbol(s.handler || null, s.file, unit) || enclosing(s.file, s.line, 4) });
      else calls.push({ method: s.method || null, path: p, raw: s.path || '', ...at, symbol: enclosing(s.file, s.line, 0) });
    } else if (s.topic) {
      if (s.role === 'producer') produces.push({ topic: s.topic, ...at, symbol: enclosing(s.file, s.line, 0) });
      else consumes.push({ topic: s.topic, ...at, symbol: handlerSymbol(s.handler || null, s.file, unit) || enclosing(s.file, s.line, 4) });
    }
  }
  for (const f of index.nodes) {
    if (f.kind !== 'file' || f.test || !f.path) continue;
    if (haveSites && RULE_COVERED.test(f.path)) continue;
    const unit = unitOf(f.id);
    if (!unit) continue;
    let text: string | null = null;
    try { text = readSource(f.path); } catch { text = null; }
    if (!text || text.length > 2 * 1024 * 1024) continue;
    const lang = /\.py$/.test(f.path) ? 'python' : /\.rb$/.test(f.path) ? 'ruby' : 'other';
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 2000 || /^\s*(\/\/|#|\*|--)/.test(line)) continue;
      const at = { unit, file: f.path, line: i + 1 };
      for (const r of findRoutes(line, lang)) routes.push({ ...r, ...at, symbol: handlerSymbol(r.handler, f.path, unit) || enclosing(f.path, i + 1, 4) });
      for (const c of findClientCalls(line)) calls.push({ ...c, ...at, symbol: enclosing(f.path, i + 1, 0) });
      for (const t of findProduces(line)) produces.push({ topic: t, ...at, symbol: enclosing(f.path, i + 1, 0) });
      for (const c of findConsumes(line)) consumes.push({ topic: c.topic, ...at, symbol: handlerSymbol(c.handler, f.path, unit) || enclosing(f.path, i + 1, 4) });
    }
  }
  stats.routes = routes.length;
  stats.clientCalls = calls.length;
  for (const r of routes) {
    const n = nodes.get(r.symbol);
    if (n) (n.routes = n.routes || []).push({ method: r.method, path: r.path, line: r.line });
  }

  // ---- HTTP: client → route in another unit
  const methodOk = (a: string | null, b: string | null) => !a || !b || a === b;
  for (const c of calls) {
    const findCands = (p: string) => {
      let best = 0;
      let list: (FoundRoute & Site)[] = [];
      for (const r of routes) {
        if (r.unit === c.unit || !methodOk(c.method, r.method)) continue;
        const score = pathMatch(p, r.path);
        if (!score) continue;
        if (score > best) { best = score; list = [r]; } else if (score === best) list.push(r);
      }
      return list;
    };
    let cands = findCands(c.path);
    // Gateway prefixes (/api, /v1, /svc-name): retry without the first segment.
    if (!cands.length && c.path.split('/').length > 2) cands = findCands('/' + c.path.split('/').slice(2).join('/'));
    const targets = [...new Set(cands.map((r) => r.symbol))];
    if (targets.length === 1) {
      const r = cands[0];
      addEdge(c.symbol, r.symbol, 'http_calls', {
        confidence: c.method && r.method && pathMatch(c.path, r.path) === 2 ? 'typed' : 'unique',
        resolution: 'http', line: c.line, detail: `${c.method || r.method || 'ANY'} ${r.path}`,
      });
      stats.http++;
    } else if (targets.length > 1) {
      stats.httpAmbiguous++;
      noteAmbiguous(c.symbol, 'http_calls', `${c.method || ''} ${c.path}`.trim(), targets.slice(0, 8));
    }
  }

  // ---- Queues: producer → consumer in another unit
  for (const p of produces) {
    const targets = [...new Set(consumes.filter((c) => c.topic === p.topic && c.unit !== p.unit).map((c) => c.symbol))];
    if (targets.length === 1) {
      addEdge(p.symbol, targets[0], 'messages', { confidence: 'unique', resolution: 'topic', line: p.line, detail: p.topic });
      stats.messages++;
    } else if (targets.length > 1) {
      stats.messagesAmbiguous++;
      noteAmbiguous(p.symbol, 'messages', p.topic, targets.slice(0, 8));
    }
  }

  // ---- Packages: manifest deps between units, and imports of another unit's package
  const manifestFiles = ['package.json', 'go.mod', 'pyproject.toml', 'Cargo.toml', 'pom.xml', 'requirements.txt'];
  const unitManifest = new Map<string, { nameKey: string | null; depKeys: string[] }>();
  for (const u of units) {
    const dir = u.path || u.id;
    const merged = { name: null as string | null, nameKey: null as string | null, depKeys: [] as string[] };
    for (const mf of manifestFiles) {
      let text: string | null = null;
      try { text = readSource(`${dir}/${mf}`); } catch { text = null; }
      if (!text) continue;
      const m = readManifest(mf, text);
      if (!merged.name && m.name) { merged.name = m.name; merged.nameKey = m.nameKey; }
      merged.depKeys.push(...m.depKeys);
    }
    unitManifest.set(u.id, merged);
    if (merged.name) u.packageName = merged.name;
  }
  const byPkg = new Map<string, string | null>();
  for (const [uid, m] of unitManifest) {
    if (!m.nameKey) continue;
    byPkg.set(m.nameKey, byPkg.has(m.nameKey) ? null : uid); // two units claim the same name → ambiguous
  }
  for (const [uid, m] of unitManifest) {
    for (const dep of new Set(m.depKeys)) {
      const target = byPkg.get(dep);
      if (target && target !== uid) { addEdge(uid, target, 'depends_on', { confidence: 'typed', resolution: 'manifest', detail: dep }); stats.packages++; }
    }
  }

  // Unresolved imports that name another unit's package.
  const filesByUnit = new Map<string, Set<string>>();
  for (const f of index.nodes) {
    if (f.kind !== 'file') continue;
    const u = unitOf(f.id);
    if (!u) continue;
    if (!filesByUnit.has(u)) filesByUnit.set(u, new Set());
    filesByUnit.get(u)!.add(f.id);
  }
  for (const f of index.nodes) {
    if (f.kind !== 'file' || !f.unresolvedImports) continue;
    const u = unitOf(f.id);
    for (const spec of f.unresolvedImports) {
      const key = normPkg(spec);
      let target: { pkg: string; uid: string } | null = null;
      for (const [pkg, uid] of byPkg) {
        if (!uid || uid === u) continue;
        if (key === pkg || key.startsWith(pkg + '/') || key.startsWith(pkg + '.')) {
          if (!target || pkg.length > target.pkg.length) target = { pkg, uid };
        }
      }
      if (!target) continue;
      const rest = String(spec).slice(target.pkg.length).replace(/^[/.]/, '');
      const unitNode = nodes.get(target.uid)!;
      const unitDir = unitNode.path || unitNode.id;
      const files = filesByUnit.get(target.uid) || new Set<string>();
      let file: string | null = null;
      if (rest) {
        const rel = rest.includes('/') || !/\./.test(rest) ? rest : rest.replace(/\./g, '/');
        const entry = `${unitDir}/__entry__`;
        file = resolveImport('./' + rel, entry, files, new Map()) || resolveImport('./src/' + rel, entry, files, new Map()) || resolveImport(rel, entry, files, new Map());
      }
      addEdge(f.id, file || target.uid, 'imports', { confidence: file ? 'typed' : 'unique', resolution: 'package', detail: spec });
      stats.imports++;
    }
  }

  return stats;
}
