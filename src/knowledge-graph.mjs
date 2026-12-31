// A small knowledge graph over documentation, with hybrid search: SQLite FTS5 (BM25) and trigram similarity, joined by reciprocal rank.
// Needs Node 22.13 or later for node:sqlite. The claim gate itself (claim-gate.mjs) needs none of this.
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { auditClaimGrounding, buildGraph, tokens } from './claim-gate.mjs'

export { auditClaimGrounding, buildGraph }
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', 'coverage', '.next'])
/** README, docs/ and other Markdown of a folder, largest folders skipped. exclude: paths that are being checked and so cannot be their own evidence. */
export function readDocs(root, { exclude = [], limit = 200, maxBytes = 400_000 } = {}) {
  const out = [], bar = new Set(exclude.map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '')))
  const walk = (dir, depth) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (out.length >= limit) return
      const p = join(dir, e.name), rel = relative(root, p).split(sep).join('/')
      if (e.isDirectory()) { if (depth < 5 && !SKIP.has(e.name) && !e.name.startsWith('.')) walk(p, depth + 1) } else if (e.isFile() && /\.(md|mdx|markdown|rst|txt)$/i.test(e.name) && !/^(license|changelog)/i.test(e.name) && !bar.has(rel) && statSync(p).size <= maxBytes) out.push({ path: rel, text: readFileSync(p, 'utf8') })
    }
  }
  walk(root, 0)
  return out
}
const grams = (s) => { const t = ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `, g = new Set(); for (let i = 0; i < t.length - 2; i++) g.add(t.slice(i, i + 3)); return g }
const dice = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return (2 * n) / (a.size + b.size || 1) }

export class KnowledgeGraph {
  constructor(files) {
    Object.assign(this, buildGraph(files))
    this.byId = new Map(this.nodes.map((n) => [n.id, n]))
    this.db = new DatabaseSync(':memory:')
    this.db.exec("CREATE VIRTUAL TABLE chunks_fts USING fts5(id UNINDEXED, text, section, tokenize = 'porter unicode61')")
    const add = this.db.prepare('INSERT INTO chunks_fts(id, text, section) VALUES (?,?,?)')
    for (const n of this.evidence) { add.run(n.id, n.text, n.section); n.grams = grams(n.text) }
  }
  node(id) { return this.byId.get(id) ?? null }
  neighbours(id, rel = null) { return this.edges.filter(([a, r, b]) => (a === id || b === id) && (!rel || r === rel)).map(([a, r, b]) => ({ rel: r, node: this.node(a === id ? b : a) })) }
  /** Best matches first; each fact brings the caveats of its section along. */
  search(query, { limit = 5, caveats = true } = {}) {
    const terms = tokens(query), rank = new Map(), add = (ids) => ids.forEach((id, i) => rank.set(id, (rank.get(id) ?? 0) + 1 / (60 + i)))
    if (terms.length) add(this.db.prepare('SELECT id FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts, 0, 1, 0.5) LIMIT 30').all(terms.map((t) => `"${t}"*`).join(' OR ')).map((r) => r.id))
    const q = grams(query)
    add(this.evidence.map((n) => [n.id, dice(q, n.grams)]).filter(([, s]) => s > 0.08).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([id]) => id))
    const hits = [...rank].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, score]) => ({ ...this.node(id), score, via: 'text' })), seen = new Set(hits.map((h) => h.id))
    if (caveats) for (const h of [...hits]) for (const { node } of this.neighbours(h.id, 'LIMITS')) if (node.type === 'Caveat' && !seen.has(node.id) && hits.length < limit + 3) { seen.add(node.id); hits.push({ ...node, score: 0, via: `caveat of ${h.id}` }) }
    return hits.map(({ grams: _g, ...n }) => n)
  }
  audit(text, opts = {}) { return auditClaimGrounding({ text, graph: this, ...opts }) }
  stats() { return this.nodes.reduce((o, n) => ({ ...o, [n.type]: (o[n.type] ?? 0) + 1 }), { edges: this.edges.length }) }
}
