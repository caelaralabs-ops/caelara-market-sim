// The claim gate: every checkable sentence in a launch text has to be backed by a sentence in the documentation it is checked against.
// Pure functions, no dependencies and no network, so the same file runs in Node, in a browser and in an edge worker.
//
// It compares words and numbers. It does not understand meaning: a pass says "the docs contain this", never "this is true".

const STOP = new Set('a an the and or but if so than then that this these those there here it its is are was were be been being am do does did done has have had having of to in on at by for from with without within into onto over under up down out off as about after before between during through per via you your yours we our ours us they them their he she his her i me my who whom which what when where why how all any both each few more most other some such own same too very just also only not no nor can cannot could will would shall should may might must let get gets got make makes made use uses used using new now yet still while again one two way ways thing things lot lots every need needs needed require requires required later currently simply'.split(' '))
const stem = (w) => (w.length > 4 ? w.replace(/(?:ies)$/, 'y').replace(/(?:ations?|ating|ated)$/, 'ate').replace(/(?:ing|edly|ed|ers?|es|ly|s)$/, '').replace(/([^aeiouls])\1$/, '$1').replace(/e$/, '') : w.replace(/s$/, ''))
export const words = (text) => (text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ’']/g, '').match(/[\p{L}][\p{L}\p{N}_+#]*/gu) ?? [])
export const tokens = (text) => [...new Set(words(text).filter((w) => w.length > 1 && !STOP.has(w)).map(stem).filter((w) => w.length > 1))]

/** Numbers with the word or sign that follows: "16 players" gives 16|player, "20%" gives 20|%. Issue numbers and dates are left out. */
export function quantities(text) {
  const clean = text.replace(/#\d+/g, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\bv?\d+\.\d+\.\d+\b/g, ' ')
  return [...clean.matchAll(/(?<![\p{L}\d.,])(\d[\d,]*(?:\.\d+)?)\s*(%|[x×](?![\p{L}\d])|[-\s]?\p{L}+)?/gu)].map((m) => {
    const unit = (m[2] ?? '').replace(/^[-\s]+/, '').toLowerCase()
    return { n: String(Number(m[1].replace(/,/g, ''))), unit: unit === '×' ? 'x' : unit === '%' ? '%' : STOP.has(unit) ? '' : stem(unit), raw: m[0].trim() }
  })
}
// Words that promise something absolute. They pass only when the documentation uses the same word.
export const ABSOLUTE = /\b(fastest|best|the first|the only|leading|guarantee[ds]?|always|never|unlimited|infinite(?:ly)?|instant(?:ly)?|unbreakable|unhackable|military[- ]grade|bank[- ]grade|enterprise[- ]grade|production[- ]ready|sub-?millisecond|real[- ]time|zero[- ](?:config(?:uration)?|setup|latency|downtime|trust|knowledge|cost|dependenc(?:y|ies))|100%|fully (?:secure|compliant|autonomous|automated)|certified|compliant|audited|patented|trusted by)\b/gi
export const HYPE = /\b(revolutionary|game[- ]?chang(?:er|ing)|next[- ]gen(?:eration)?|cutting[- ]edge|world[- ]class|best[- ]in[- ]class|seamless(?:ly)?|supercharge[ds]?|unleash|10x|magical?|disrupt(?:ive|ing)?|paradigm|blazing(?:ly)?|effortless(?:ly)?|state[- ]of[- ]the[- ]art|unprecedented)\b/gi
const NEG = /\b(?:not|no|never|none|cannot|without|neither|nor|unsupported|lacks?)\b|n['’]t\b/i
const LIMIT = /\b(?:not|cannot|never|only|except|unless|limit(?:s|ed|ation|ations)?|caveat|unsupported|experimental|requires?|must|does ?n['’]t|known issues?|at most|up to|beta)\b/i

/** A sentence by clause, each with its words and whether it denies something: "it keeps jobs in a file, so there is no server" denies only the server. */
const clausesOf = (s) => s.split(/[,;:()]|\s[-–]\s|\b(?:and|but|so|because|while|which|although)\b/i).map((c) => ({ words: tokens(c), negative: NEG.test(c) })).filter((c) => c.words.length)
// ------------------------------------------------------------------ reading documents
const inline = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]{0,400}>/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[*`~]+|(?<!\w)_+|_+(?!\w)/g, '').replace(/\s+/g, ' ').trim()
export const splitSentences = (s) => s.split(/(?<=[.!?])\s+(?=["'(\p{Lu}\d])/u).map((x) => x.trim()).filter(Boolean)
/** Markdown or plain text to pieces: { text, heading, code }. */
export function readText(md) {
  const out = []; let heading = '', fence = false, para = []
  const flush = () => { const t = inline(para.join(' ')); para = []; for (const s of splitSentences(t)) out.push({ text: s, heading, code: false }) }
  for (const raw of String(md).replace(/<!--[\s\S]*?-->/g, '').replace(/\r/g, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { flush(); fence = !fence; continue }
    if (fence) { const t = raw.trim(); if (t) out.push({ text: t.slice(0, 300), heading, code: true }); continue }
    const h = /^\s{0,3}#{1,6}\s+(.*)$/.exec(raw)
    if (h) { flush(); heading = inline(h[1]); continue }
    if (!raw.trim() || /^\s*[|:\-\s]+$/.test(raw)) { flush(); continue }
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(raw)) { flush(); para.push(raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')); continue }
    if (/^\s*\|/.test(raw)) { flush(); para.push(raw.replace(/^\s*\||\|\s*$/g, '').replace(/\s*\|\s*/g, ' : ')); flush(); continue }
    para.push(raw.replace(/^\s*>\s?/, ''))
  }
  flush()
  return out
}
/**
 * Documents to a typed graph. files: [{ path, text }].
 * Nodes: Document, Section, Fact, Caveat (a sentence that states a limit), Code. Edges: CONTAINS, STATES, LIMITS (a caveat to the facts of its section).
 */
export function buildGraph(files) {
  const nodes = [], edges = [], df = new Map()
  files.forEach((f, d) => {
    const doc = `d${d}`; nodes.push({ id: doc, type: 'Document', text: f.path, source: f.path })
    const sections = new Map(), facts = new Map(), caveats = []
    readText(f.text).forEach((p, i) => {
      let sec = sections.get(p.heading)
      if (!sec) { sec = `${doc}.s${sections.size}`; sections.set(p.heading, sec); nodes.push({ id: sec, type: 'Section', text: p.heading || f.path, source: f.path }); edges.push([doc, 'CONTAINS', sec]) }
      const own = tokens(p.text)
      if (!own.length && !quantities(p.text).length) return
      const type = p.code ? 'Code' : LIMIT.test(p.text) ? 'Caveat' : 'Fact', id = `${doc}.${i}`
      const node = { id, type, text: p.text, source: f.path, section: p.heading, tokens: own, context: tokens(p.heading), quantities: quantities(p.text), clauses: clausesOf(p.text) }
      nodes.push(node); edges.push([sec, 'STATES', id])
      if (type === 'Caveat') caveats.push([id, sec]); else if (type === 'Fact') facts.set(sec, [...(facts.get(sec) ?? []), id])
      for (const t of new Set([...own, ...node.context])) df.set(t, (df.get(t) ?? 0) + 1)
    })
    for (const [id, sec] of caveats) for (const fact of facts.get(sec) ?? []) edges.push([id, 'LIMITS', fact])
  })
  return { nodes, edges, df, evidence: nodes.filter((n) => n.tokens) }
}

// ------------------------------------------------------------------ the gate
export const COVERAGE = 0.6
/** Sentences of a text that claim something: no headings, questions, code or fragments of under two content words. */
export const claimsOf = (text) => readText(text).filter((p) => !p.code && !/\?\s*$/.test(p.text) && (tokens(p.text).length >= 2 || quantities(p.text).length)).map((p) => p.text)
/** The node whose clause says the opposite of a clause of the sentence, when no clause of the documentation agrees with it as well. */
function opposed(sentence, near, idf) {
  for (const c of clausesOf(sentence)) {
    if (c.words.length < 2) continue
    const total = c.words.reduce((s, t) => s + idf(t), 0); let same = 0, best = { score: 0, n: null }
    for (const { n } of near) for (const d of n.clauses) {
      const score = c.words.reduce((s, t) => s + (d.words.includes(t) ? idf(t) : 0), 0) / total
      if (d.negative === c.negative) same = Math.max(same, score); else if (score > best.score) best = { score, n }
    }
    if (best.score >= 0.7 && best.score > same + 0.1) return best.n
  }
  return null
}
/**
 * Checks each claim against the graph.
 * status: grounded, number (a figure the docs do not have), absolute (a promise the docs do not make), contradicted (the docs say the opposite), unsupported (too few of its words are in the docs).
 * strict: also refuse "unsupported". Without it those are only reported, which suits free prose such as a pull request description.
 */
export function auditClaimGrounding({ text, graph, strict = true }) {
  const N = Math.max(1, graph.evidence.length), idf = (t) => Math.log(1 + N / (1 + (graph.df.get(t) ?? 0)))
  const claims = claimsOf(text).map((sentence) => {
    const want = tokens(sentence), total = want.reduce((s, t) => s + idf(t), 0) || 1
    const scored = graph.evidence.map((n) => { const have = new Set([...n.tokens, ...n.context]); return { n, have, score: want.reduce((s, t) => s + (have.has(t) ? idf(t) : 0), 0) / total } }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score)
    const top = scored.slice(0, 3), seen = new Set(top.flatMap((x) => [...x.have])), missing = want.filter((t) => !seen.has(t))
    const coverage = 1 - missing.reduce((s, t) => s + idf(t), 0) / total
    const out = (status, reason) => ({ sentence, status, reason, coverage: Math.round(coverage * 100) / 100, evidence: top.filter((x) => x.score >= 0.2).map((x) => x.n.id) })
    const near = scored.slice(0, 12)
    const figures = quantities(sentence).filter((q) => !near.some(({ n }) => n.quantities.some((e) => e.n === q.n && (!q.unit || !e.unit || e.unit === q.unit))))
    if (figures.length) return out('number', `no figure "${figures[0].raw}" in the documentation`)
    const promise = [...sentence.matchAll(ABSOLUTE)].map((m) => m[0]).find((w) => !near.some(({ n }) => n.text.toLowerCase().includes(w.toLowerCase())))
    if (promise) return out('absolute', `the documentation does not say "${promise}"`)
    const against = near.length ? opposed(sentence, near, idf) : null
    if (against) return { ...out('contradicted', `the documentation says: "${against.text.slice(0, 160)}"`), evidence: [against.id] }
    if (coverage < COVERAGE) return out('unsupported', `not in the documentation: ${missing.slice(0, 4).join(', ')}`)
    return out('grounded', '')
  })
  const refused = claims.filter((c) => c.status !== 'grounded' && (strict || c.status !== 'unsupported'))
  return { ok: refused.length === 0, claims, refused, grounded: claims.filter((c) => c.status === 'grounded').length, hype: [...new Set([...String(text).matchAll(HYPE)].map((m) => m[0].toLowerCase()))] }
}
