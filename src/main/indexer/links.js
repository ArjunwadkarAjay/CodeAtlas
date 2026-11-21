'use strict';
/*
 * Cross-project linking: connect separately indexed services / packages.
 *
 *  - HTTP:   client calls (fetch, axios, requests, http.Get, RestTemplate…)
 *            → route definitions (Express, FastAPI/Flask, Django, Go, Spring,
 *            ASP.NET, Rails) in a *different* project            → http_calls
 *  - Queues: producer topic → consumer topic in another project  → messages
 *  - Packages: manifest dependency on another project's package  → depends_on
 *            and unresolved imports of that package → imports into its files.
 *
 * A link is only created when exactly one candidate matches. Ambiguous
 * matches are recorded on the node (`ambiguousLinks`) but never drawn.
 */
const path = require('path');
const { resolveImport } = require('./build.js');

// ------------------------------------------------------------ URL handling

/** Normalize a URL / route template to "/seg/{}/seg" (or null). */
function normalizePath(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  // Go 1.22 mux patterns: "POST /rates"
  s = s.replace(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+/i, '');
  s = s.replace(/^https?:\/\/[^/]*/i, '');                       // scheme + host
  s = s.replace(/\$\{[^}]*\}|\{\{[^}]*\}\}|\{[^}]*\}|<[^>]*>|%[sdv]|\(\?P<[^>]+>[^)]*\)|:[A-Za-z_]\w*\??|\*\*?/g, '{}');
  s = s.replace(/[?#].*$/, '');                                   // query / hash
  s = s.replace(/^\^|\$$/g, '');                                  // Django regex anchors
  s = s.replace(/^\{\}(?=\/)/, '');                               // ${BASE_URL}/x → /x
  if (!s.startsWith('/')) {
    if (/^[\w{}-]+(\/|$)/.test(s)) s = '/' + s; else return null;  // Django "orders/<id>/"
  }
  s = s.replace(/\/{2,}/g, '/').replace(/\/$/, '');
  if (!s || s === '/' ) return null;
  const segs = s.split('/').slice(1);
  if (!segs.some((x) => x && x !== '{}')) return null;
  if (segs.some((x) => /\s/.test(x))) return null;
  return '/' + segs.join('/');
}

function pathMatch(a, b) {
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

/** Route definitions on one source line. */
function findRoutes(line, lang) {
  const out = [];
  let m;
  const seen = new Set();
  const push = (method, p, handler) => {
    const n = normalizePath(p);
    if (!n) return;
    const k = (method || '').toUpperCase() + ' ' + n;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ method: method ? method.toUpperCase() : null, path: n, raw: p, handler: handler || null });
  };
  // Handler passed as the last argument: app.get('/x', auth, handler) / mux.HandleFunc("/x", RatesHandler)
  const handlerAfter = (idx) => {
    const rest = line.slice(idx);
    const m2 = /^\s*,\s*(?:[\w.]+\s*,\s*)*([A-Za-z_][\w.]*)\s*\)/.exec(rest);
    return m2 ? m2[1].split('.').pop() : null;
  };
  // Express / Koa / Fastify / Hono / gin / echo / chi: app.get('/x'  r.GET("/x"
  const reJs = /\b(?:app|router|server|api|routes?|fastify|r|e|g|v\d|group|mux|engine|srv)\.(get|post|put|patch|delete|all|head|options|GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete|Handle|HandleFunc|route)\s*\(\s*['"`]([^'"`]+)['"`]/g;
  while ((m = reJs.exec(line))) {
    const verb = m[1].toLowerCase();
    if (verb === 'handle' || verb === 'handlefunc' || verb === 'route' || verb === 'all') {
      const gm = /^(GET|POST|PUT|PATCH|DELETE)\s+/i.exec(m[2]);
      push(gm ? gm[1] : null, m[2], handlerAfter(reJs.lastIndex));
    } else push(verb, m[2], handlerAfter(reJs.lastIndex));
  }
  // Go net/http: http.HandleFunc("/x", h)
  const reGo = /\bhttp\.(?:HandleFunc|Handle)\(\s*"([^"]+)"/g;
  while ((m = reGo.exec(line))) { const gm = /^(GET|POST|PUT|PATCH|DELETE)\s+/i.exec(m[1]); push(gm ? gm[1] : null, m[1], handlerAfter(reGo.lastIndex)); }
  // FastAPI / Flask / Sanic / aiohttp decorators: @app.get("/x")  @bp.route("/x", methods=["POST"])
  const rePy = /@\w+(?:\.\w+)?\.(get|post|put|patch|delete|route|api_route|websocket)\(\s*f?['"]([^'"]+)['"]([^)]*)/g;
  while ((m = rePy.exec(line))) {
    let method = METHODS.includes(m[1]) ? m[1] : null;
    const mm = /methods\s*=\s*\[\s*['"](\w+)['"]/.exec(m[3] || '');
    if (mm) method = mm[1];
    push(method, m[2]);
  }
  // Django urls.py: path("orders/<int:id>/", view)
  if (lang === 'python') {
    const reDj = /\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]\s*,/g;
    while ((m = reDj.exec(line))) push(null, m[1]);
  }
  // Spring / JAX-RS / Micronaut: @GetMapping("/x")  @RequestMapping(value = "/x", method = RequestMethod.POST)  @Path("/x")
  const reSp = /@(Get|Post|Put|Patch|Delete|Request)Mapping\s*\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]+)"([^)]*)/g;
  while ((m = reSp.exec(line))) {
    let method = m[1] === 'Request' ? null : m[1];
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
function findClientCalls(line) {
  const out = [];
  let m;
  const methodOnLine = () => { const mm = /method\s*[:=]\s*['"](\w+)['"]/i.exec(line); return mm ? mm[1].toUpperCase() : null; };
  const push = (method, p) => { const n = normalizePath(p); if (n) out.push({ method: method ? method.toUpperCase() : null, path: n, raw: p }); };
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
  while ((m = reJava.exec(line))) push(/^get/.test(m[1]) ? 'GET' : /^post/.test(m[1]) ? 'POST' : m[1] === 'put' ? 'PUT' : m[1] === 'delete' ? 'DELETE' : null, m[2]);
  const reWeb = /\.uri\(\s*"([^"]+)"/g;
  while ((m = reWeb.exec(line))) push(null, m[1]);
  return out;
}

// ------------------------------------------------------------ queues

const TOPIC_STOP = new Set(['click', 'change', 'data', 'error', 'message', 'close', 'open', 'end', 'connect', 'connection', 'ready', 'load', 'input', 'submit', 'exit', 'finish', 'drain', 'timeout', 'request', 'response', 'disconnect', 'resize', 'keydown', 'keyup', 'mount', 'update']);

function findProduces(line) {
  const out = [];
  let m;
  const re = /\b(publish|produce|sendMessage|send_message|basic_publish|xadd|lpush|rpush|sendToQueue|emit)\s*\(\s*(?:\{\s*topic\s*:\s*)?['"`]([\w.:\-/]{3,})['"`]/gi;
  while ((m = re.exec(line))) out.push(m[2]);
  const reK = /\b(?:send|produce|publish)\s*\(\s*\{[^}]*\btopic\s*:\s*['"`]([\w.:\-/]{3,})['"`]/g;
  while ((m = reK.exec(line))) out.push(m[1]);
  const reTpl = /\b(?:kafkaTemplate|template|producer)\.send\(\s*"([\w.:\-/]{3,})"/g;
  while ((m = reTpl.exec(line))) out.push(m[1]);
  return [...new Set(out)].filter((t) => !TOPIC_STOP.has(t.toLowerCase()));
}

function findConsumes(line) {
  const out = new Map();
  let m;
  const re = /\b(subscribe|consume|basic_consume|xread|listen|on|process|handle|addListener)\s*\(\s*(?:\{\s*topics?\s*:\s*\[?\s*)?['"`]([\w.:\-/]{3,})['"`]/gi;
  while ((m = re.exec(line))) {
    const h = /^\s*,\s*([A-Za-z_][\w.]*)\s*\)/.exec(line.slice(re.lastIndex));
    if (!out.has(m[2])) out.set(m[2], h ? h[1].split('.').pop() : null);
  }
  const reAnn = /@(KafkaListener|RabbitListener|SqsListener|JmsListener|StreamListener|EventPattern|MessagePattern)\s*\(\s*(?:(?:topics|queues|destination|value)\s*=\s*)?\{?\s*['"]([\w.:\-/]{3,})['"]/g;
  while ((m = reAnn.exec(line))) if (!out.has(m[2])) out.set(m[2], null);
  return [...out].filter(([t]) => !TOPIC_STOP.has(t.toLowerCase())).map(([topic, handler]) => ({ topic, handler }));
}

// ------------------------------------------------------------ manifests

/** Package name + dependency names declared by a manifest. */
function readManifest(file, text) {
  const base = path.basename(file);
  const res = { name: null, deps: [] };
  try {
    if (base === 'package.json') {
      const j = JSON.parse(text);
      res.name = j.name || null;
      res.deps = Object.keys(Object.assign({}, j.dependencies, j.devDependencies, j.peerDependencies));
    } else if (base === 'go.mod') {
      const m = /^module\s+(\S+)/m.exec(text);
      res.name = m ? m[1] : null;
      const re = /^\s*(?:require\s+)?([\w.\-/]+\.[\w.\-/]+)\s+v[\w.\-+]+/gm;
      let r;
      while ((r = re.exec(text))) if (r[1] !== res.name) res.deps.push(r[1]);
    } else if (base === 'pyproject.toml') {
      const m = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(text);
      res.name = m ? m[1] : null;
      const block = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(text);
      if (block) for (const d of block[1].match(/["']([A-Za-z0-9_.\-]+)/g) || []) res.deps.push(d.slice(1));
    } else if (base === 'requirements.txt') {
      for (const l of text.split('\n')) { const m = /^\s*([A-Za-z0-9_.\-]+)/.exec(l); if (m && !l.trim().startsWith('#')) res.deps.push(m[1]); }
    } else if (base === 'Cargo.toml') {
      const m = /\[package\][^[]*?name\s*=\s*"([^"]+)"/.exec(text);
      res.name = m ? m[1] : null;
      const block = /\[dependencies\]([^[]*)/.exec(text);
      if (block) for (const l of block[1].split('\n')) { const d = /^\s*([\w\-]+)\s*=/.exec(l); if (d) res.deps.push(d[1]); }
    } else if (base === 'pom.xml') {
      const m = /<artifactId>([^<]+)<\/artifactId>/.exec(text.replace(/<parent>[\s\S]*?<\/parent>/, ''));
      res.name = m ? m[1] : null;
      const re = /<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>/g;
      let r;
      while ((r = re.exec(text))) res.deps.push(r[1]);
    }
  } catch (_) { /* malformed manifest */ }
  const norm = (s) => String(s).toLowerCase().replace(/_/g, '-');
  return { name: res.name, deps: res.deps, nameKey: res.name ? norm(res.name) : null, depKeys: res.deps.map(norm) };
}

// ------------------------------------------------------------ main entry

/**
 * Link projects inside an index (mutates it).
 * @param {object} index codeatlas.index/v1 (merged)
 * @param {(relPath:string)=>string|null} readSource
 * @param {{units?: {id:string, manifests:string[]}[]}} [opts] project units; default = repository/package nodes
 */
function linkProjects(index, readSource, opts) {
  const nodes = new Map(index.nodes.map((n) => [n.id, n]));
  const unitKinds = new Set(['repository', 'package']);
  const units = (opts && opts.units) || index.nodes.filter((n) => unitKinds.has(n.kind)).map((n) => ({ id: n.id }));
  const stats = { units: units.length, http: 0, httpAmbiguous: 0, messages: 0, messagesAmbiguous: 0, packages: 0, imports: 0, routes: 0, clientCalls: 0 };
  if (units.length < 2) return stats;
  const unitIds = new Set(units.map((u) => u.id));

  const unitCache = new Map();
  const unitOf = (id) => {
    if (unitCache.has(id)) return unitCache.get(id);
    let cur = nodes.get(id);
    let found = null;
    while (cur) {
      if (unitIds.has(cur.id)) { found = cur.id; break; }
      cur = cur.parent ? nodes.get(cur.parent) : null;
    }
    unitCache.set(id, found);
    return found;
  };

  // Symbols per file, for "which symbol encloses line N" lookups.
  const symsByFile = new Map();
  for (const n of index.nodes) {
    if (n.kind === 'dir' || n.kind === 'file' || unitKinds.has(n.kind) || !n.path || !n.line) continue;
    if (!symsByFile.has(n.path)) symsByFile.set(n.path, []);
    symsByFile.get(n.path).push(n);
  }
  const enclosing = (file, line, lookahead) => {
    const list = symsByFile.get(file) || [];
    let best = null;
    for (const s of list) {
      const end = s.endLine || s.line;
      if (s.line <= line && end >= line && (!best || (end - s.line) < ((best.endLine || best.line) - best.line))) best = s;
    }
    if (!best && lookahead) {
      // decorators sit just above the definition they decorate
      for (const s of list) if (s.line > line && s.line <= line + lookahead && (!best || s.line < best.line)) best = s;
    }
    return best ? best.id : file;
  };

  // Resolve a handler identifier: same file first, then a unique symbol in the same unit.
  const byNameInUnit = new Map();
  for (const [file, list] of symsByFile) {
    for (const s of list) {
      const key = s.name;
      if (!byNameInUnit.has(key)) byNameInUnit.set(key, []);
      byNameInUnit.get(key).push(s);
    }
  }
  const handlerSymbol = (name, file, unit) => {
    if (!name) return null;
    const cands = byNameInUnit.get(name) || [];
    const same = cands.filter((s) => s.path === file);
    if (same.length === 1) return same[0].id;
    const inUnit = cands.filter((s) => unitOf(s.id) === unit);
    return inUnit.length === 1 ? inUnit[0].id : null;
  };

  const edgeKeys = new Set(index.edges.map((e) => e.from + '\u0000' + e.to + '\u0000' + e.relation));
  const addEdge = (from, to, relation, extra) => {
    const k = from + '\u0000' + to + '\u0000' + relation;
    if (from === to || edgeKeys.has(k)) {
      const e = index.edges.find((x) => x.from === from && x.to === to && x.relation === relation);
      if (e) e.count = (e.count || 1) + 1;
      return;
    }
    edgeKeys.add(k);
    index.edges.push(Object.assign({ from, to, relation, count: 1, crossProject: true }, extra));
  };
  const noteAmbiguous = (id, entry) => {
    const n = nodes.get(id);
    if (!n) return;
    (n.ambiguousLinks = n.ambiguousLinks || []).push(entry);
  };

  // ---- scan sources
  const routes = [];   // {unit, method, path, symbol, file, line}
  const calls = [];
  const produces = [];
  const consumes = [];
  for (const f of index.nodes) {
    if (f.kind !== 'file' || f.test) continue;
    const unit = unitOf(f.id);
    if (!unit) continue;
    let text = null;
    try { text = readSource(f.path); } catch (_) { text = null; }
    if (!text || text.length > 2 * 1024 * 1024) continue;
    const lang = /\.py$/.test(f.path) ? 'python' : /\.rb$/.test(f.path) ? 'ruby' : 'other';
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 2000) continue;
      if (/^\s*(\/\/|#|\*|--)/.test(line)) continue;
      for (const r of findRoutes(line, lang)) routes.push(Object.assign(r, { unit, file: f.path, line: i + 1, symbol: handlerSymbol(r.handler, f.path, unit) || enclosing(f.path, i + 1, 4) }));
      for (const c of findClientCalls(line)) calls.push(Object.assign(c, { unit, file: f.path, line: i + 1, symbol: enclosing(f.path, i + 1, 0) }));
      for (const t of findProduces(line)) produces.push({ topic: t, unit, file: f.path, line: i + 1, symbol: enclosing(f.path, i + 1, 0) });
      for (const c of findConsumes(line)) consumes.push({ topic: c.topic, unit, file: f.path, line: i + 1, symbol: handlerSymbol(c.handler, f.path, unit) || enclosing(f.path, i + 1, 4) });
    }
  }
  stats.routes = routes.length;
  stats.clientCalls = calls.length;
  for (const r of routes) {
    const n = nodes.get(r.symbol);
    if (n) (n.routes = n.routes || []).push({ method: r.method, path: r.path, line: r.line });
  }

  // ---- HTTP: client → route in another unit
  const methodOk = (a, b) => !a || !b || a === b;
  for (const c of calls) {
    const findCands = (p) => {
      let best = 0;
      let list = [];
      for (const r of routes) {
        if (r.unit === c.unit) continue;
        if (!methodOk(c.method, r.method)) continue;
        const score = pathMatch(p, r.path);
        if (!score) continue;
        if (score > best) { best = score; list = [r]; } else if (score === best) list.push(r);
      }
      return list;
    };
    let cands = findCands(c.path);
    // Gateway prefixes (/api, /v1, /svc-name): retry without the first segment.
    if (!cands.length && c.path.split('/').length > 2) cands = findCands('/' + c.path.split('/').slice(2).join('/'));
    // Several definitions on the same handler (e.g. both decorators) collapse to one.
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
      noteAmbiguous(c.symbol, { relation: 'http_calls', detail: `${c.method || ''} ${c.path}`.trim(), candidates: targets.slice(0, 8) });
    }
  }

  // ---- Queues: producer → consumer in another unit
  for (const p of produces) {
    const cands = consumes.filter((c) => c.topic === p.topic && c.unit !== p.unit);
    const targets = [...new Set(cands.map((c) => c.symbol))];
    if (targets.length === 1) {
      addEdge(p.symbol, targets[0], 'messages', { confidence: 'unique', resolution: 'topic', line: p.line, detail: p.topic });
      stats.messages++;
    } else if (targets.length > 1) {
      stats.messagesAmbiguous++;
      noteAmbiguous(p.symbol, { relation: 'messages', detail: p.topic, candidates: targets.slice(0, 8) });
    }
  }

  // ---- Packages: manifest deps between units, and imports of another unit's package
  const manifestFiles = ['package.json', 'go.mod', 'pyproject.toml', 'Cargo.toml', 'pom.xml', 'requirements.txt'];
  const unitManifest = new Map();
  for (const u of units) {
    const n = nodes.get(u.id);
    const dir = n ? n.path || n.id : u.id;
    const merged = { name: null, nameKey: null, depKeys: [] };
    for (const mf of manifestFiles) {
      let text = null;
      try { text = readSource(dir + '/' + mf); } catch (_) { text = null; }
      if (!text) continue;
      const m = readManifest(mf, text);
      if (!merged.name && m.name) { merged.name = m.name; merged.nameKey = m.nameKey; }
      merged.depKeys.push(...m.depKeys);
    }
    // Python projects are often imported by their top-level package dir name.
    unitManifest.set(u.id, merged);
    if (n && merged.name) n.packageName = merged.name;
  }
  const byPkg = new Map();
  for (const [uid, m] of unitManifest) {
    if (!m.nameKey) continue;
    if (byPkg.has(m.nameKey)) byPkg.set(m.nameKey, null); // two units claim the same name → ambiguous
    else byPkg.set(m.nameKey, uid);
  }
  for (const [uid, m] of unitManifest) {
    for (const dep of new Set(m.depKeys)) {
      const target = byPkg.get(dep);
      if (target && target !== uid) { addEdge(uid, target, 'depends_on', { confidence: 'typed', resolution: 'manifest', detail: dep }); stats.packages++; }
    }
  }

  // Unresolved imports that name another unit's package.
  const filesByUnit = new Map();
  for (const f of index.nodes) {
    if (f.kind !== 'file') continue;
    const u = unitOf(f.id);
    if (!u) continue;
    if (!filesByUnit.has(u)) filesByUnit.set(u, new Set());
    filesByUnit.get(u).add(f.id);
  }
  for (const f of index.nodes) {
    if (f.kind !== 'file' || !f.unresolvedImports) continue;
    const u = unitOf(f.id);
    for (const spec of f.unresolvedImports) {
      const key = String(spec).toLowerCase().replace(/_/g, '-');
      let target = null, rest = '';
      for (const [pkg, uid] of byPkg) {
        if (!uid || uid === u) continue;
        if (key === pkg || key.startsWith(pkg + '/') || key.startsWith(pkg + '.')) {
          if (!target || pkg.length > target.pkg.length) target = { pkg, uid };
        }
      }
      if (!target) continue;
      rest = String(spec).slice(target.pkg.length).replace(/^[/.]/, '');
      const unitNode = nodes.get(target.uid);
      const unitDir = unitNode.path || unitNode.id;
      const files = filesByUnit.get(target.uid) || new Set();
      let file = null;
      if (rest) {
        const rel = rest.includes('/') || !/\./.test(rest) ? rest : rest.replace(/\./g, '/');
        file = resolveImport('./' + rel, unitDir + '/__entry__', files, new Map()) ||
               resolveImport('./src/' + rel, unitDir + '/__entry__', files, new Map()) ||
               resolveImport(rel, unitDir + '/__entry__', files, new Map());
      }
      addEdge(f.id, file || target.uid, 'imports', { confidence: file ? 'typed' : 'unique', resolution: 'package', detail: spec });
      stats.imports++;
    }
  }

  return stats;
}

module.exports = { linkProjects, normalizePath, findRoutes, findClientCalls, findProduces, findConsumes, readManifest, pathMatch };
