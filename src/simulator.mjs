// The simulation has two parts that never mix:
//   reactions   what one person makes of one text: from a language model, or from plain rules
//   spread      rounds of who meets it, who takes it up and who tells whom: arithmetic with a seed, no model
// A rewrite at half time is judged against a control: the same people and the same luck with the old text. The difference is the lift.
// Later rounds against earlier rounds alone would only show that time passed.
export const DEFAULT_MODEL = { rounds: 24, mutate_after: 12, base_rate: 0.35, social_proof: 0.05, share_rate: 0.3, share_rounds: 3, touches_to_reject: 4, reject_severity: 7, skeptic_drag: 0.9, neighbours: 6, rewire: 0.1 }
const CRITICS = 'red_team'
export const clamp = (x, hi = 10) => Math.min(hi, Math.max(0, Math.round(Number(x) || 0)))
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
export const quantile = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))] }

/** A number in [0, 1) that depends only on its arguments, so both arms meet the same luck. */
export function draw(a, b, c, d) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f) ^ Math.imul(d + 0x2545f491, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
/** Small-world acquaintances (Watts and Strogatz, 1998): a ring, then a share of the ties sent elsewhere. */
export function socialGraph(n, k, beta, seed) {
  const ties = Array.from({ length: n }, () => new Set())
  for (let i = 0; i < n; i++) for (let j = 1; j <= k / 2; j++) {
    let to = (i + j) % n
    if (to === i) continue
    if (draw(seed, i, j, 11) < beta) { const t = Math.floor(draw(seed, i, j, 12) * n); if (t !== i && !ties[i].has(t)) to = t }
    ties[i].add(to); ties[to].add(i)
  }
  return ties.map((x) => [...x])
}
/**
 * One run. first and second: reactions by person before and after the rewrite; without second the text never changes.
 * Returns per person the round they first met it, took it up, gave up on it (0 = never) and who told them (-1 = nobody).
 */
export function spread({ first, second = null, reach, seed = 1, model = DEFAULT_MODEL, personas }) {
  const n = personas.length, ties = socialGraph(n, model.neighbours, model.rewire, seed)
  const met = new Array(n).fill(0), by = new Array(n).fill(-1), took = new Array(n).fill(0), left = new Array(n).fill(0), touches = new Array(n).fill(0)
  for (let r = 1; r <= model.rounds; r++) {
    const late = second && r > model.mutate_after
    if (second && r === model.mutate_after + 1) for (let i = 0; i < n; i++) if (left[i] && second[i].severity <= first[i].severity - 2) { left[i] = 0; touches[i] = 0 }
    const now = [] // people reached in this round, by a channel or by somebody who has it
    for (let i = 0; i < n; i++) {
      if (took[i] || left[i]) continue
      let miss = 1
      for (const ch in reach) miss *= 1 - Math.min(0.95, reach[ch] * (personas[i].channels[ch] ?? 0))
      let from = -1
      if (draw(seed, i, r, 1) < 1 - miss) from = -2
      else for (const j of ties[i]) if (took[j] && r > took[j] && r <= took[j] + model.share_rounds && draw(seed, i * n + j, r, 2) < model.share_rate * ((late ? second : first)[j].share / 10)) { from = j; break }
      if (from === -1) continue
      if (!met[i]) { met[i] = r; if (from >= 0) by[i] = from }
      now.push(i)
    }
    const fresh = []
    for (const i of now) {
      const x = (late ? second : first)[i], friends = ties[i].length ? ties[i].filter((j) => took[j]).length / ties[i].length : 0, critics = ties[i].filter((j) => left[j] && personas[j].segment === CRITICS).length
      const p = (model.base_rate * (x.appeal / 10) * (1 - 0.9 * (x.severity / 10)) * (1 - 0.5 * (x.effort / 10)) + model.social_proof * friends) * model.skeptic_drag ** critics
      touches[i]++
      if (draw(seed, i, r, 3) < p) fresh.push(i)
      else if (touches[i] >= model.touches_to_reject && x.severity >= model.reject_severity) left[i] = r
    }
    for (const i of fresh) took[i] = r
  }
  return { met, by, took, left, ties }
}
const rate = (run, idx, from, to) => (idx.length ? idx.filter((i) => run.took[i] >= from && run.took[i] <= to).length / idx.length : 0)
/** People brought in per person who took it up early enough to have had time to tell others. */
export function kFactor(run, rounds) {
  const early = run.took.flatMap((r, i) => (r && r <= rounds - 10 ? [i] : [])), set = new Set(early)
  return early.length ? run.by.filter((from, i) => from >= 0 && run.took[i] && set.has(from)).length / early.length : 0
}
/** Many runs with and without the rewrite, on the same luck. Every share is of the group's size. */
export function compare({ first, second = first, reach, runs = 200, model = DEFAULT_MODEL, personas }) {
  const all = personas.map((_, i) => i), groups = { all, ...Object.fromEntries([...new Set(personas.map((p) => p.segment))].map((s) => [s, all.filter((i) => personas[i].segment === s)])) }
  const half = model.mutate_after, end = model.rounds, tables = Object.fromEntries(Object.keys(groups).map((g) => [g, { before: [], after: [], control: [], total: [], totalControl: [] }]))
  const k = [], curve = new Array(end + 1).fill(0), flat = new Array(end + 1).fill(0), metBy = personas.map(() => 0)
  for (let s = 1; s <= runs; s++) {
    const a = spread({ first, second, reach, seed: s, model, personas }), c = spread({ first, reach, seed: s, model, personas })
    for (const [g, idx] of Object.entries(groups)) {
      const t = tables[g]
      t.before.push(rate(a, idx, 1, half)); t.after.push(rate(a, idx, half + 1, end)); t.control.push(rate(c, idx, half + 1, end)); t.total.push(rate(a, idx, 1, end)); t.totalControl.push(rate(c, idx, 1, end))
    }
    k.push(kFactor(a, end))
    for (let r = 1; r <= end; r++) { curve[r] += rate(a, all, 1, r) / runs; flat[r] += rate(c, all, 1, r) / runs }
    a.met.forEach((r, i) => { if (r && r <= half) metBy[i] += 1 / runs })
  }
  const segments = Object.fromEntries(Object.entries(tables).map(([g, t]) => {
    const lift = t.after.map((x, i) => x - t.control[i])
    return [g, { before: mean(t.before), after: mean(t.after), control: mean(t.control), total: mean(t.total), totalControl: mean(t.totalControl), lift: mean(lift), liftLow: quantile(lift, 0.05), liftHigh: quantile(lift, 0.95), low: quantile(t.total, 0.05), high: quantile(t.total, 0.95) }]
  }))
  const heavy = (rs) => mean(rs.map((x) => (x.severity >= 6 ? 1 : 0)))
  return { runs, segments, k: mean(k), curve, flat, metBy, objectionRate: heavy(first), objectionRateAfter: heavy(second), effort: mean(first.map((x) => x.effort)), effortAfter: mean(second.map((x) => x.effort)) }
}
/** The critics' heaviest objections by half time, weighted by how likely each of them had met the text. */
export function topObjections(personas, reactions, metBy, { lens = null, limit = 3 } = {}) {
  const sum = new Map()
  personas.forEach((p, i) => { const x = reactions[i]; if (p.segment !== CRITICS || (lens && p.lens !== lens) || x.objection === 'none') return; const e = sum.get(x.objection) ?? { code: x.objection, weight: 0, people: 0, quotes: [] }; e.weight += x.severity * (metBy[i] ?? 1); e.people++; if (x.quote) e.quotes.push(x.quote); sum.set(x.objection, e) })
  return [...sum.values()].sort((a, b) => b.weight - a.weight).slice(0, limit)
}
