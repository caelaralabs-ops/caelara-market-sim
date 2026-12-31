// Thompson sampling: which variant to show next, given how each did so far. alpha - 1 counts successes, beta - 1 counts failures.
const normal = (rng) => { let u; do u = rng(); while (u <= 0); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng()) }
function gamma(k, rng) { // Marsaglia and Tsang, 2000. k is at least 1 here, because of the prior.
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d)
  for (;;) { const x = normal(rng), v = (1 + c * x) ** 3; if (v > 0 && Math.log(rng() || 1e-12) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v }
}
export const betaSample = (a, b, rng = Math.random) => { const x = gamma(a, rng); return x / (x + gamma(b, rng)) }
const arm = (arms, id) => (arms instanceof Map ? arms.get(id) : arms?.[id]) ?? { alpha: 1, beta: 1 }
/** One draw per variant, highest first. A variant nobody has tried starts at (1, 1). */
export const rank = (ids, arms, rng = Math.random) => ids.map((id) => ({ id, draw: betaSample(arm(arms, id).alpha, arm(arms, id).beta, rng) })).sort((a, b) => b.draw - a.draw).map((x) => x.id)
export const update = (arms, id, won) => { const a = arm(arms, id); return { ...arms, [id]: { alpha: a.alpha + (won ? 1 : 0), beta: a.beta + (won ? 0 : 1) } } }
export function select(arms, ids = Object.keys(arms), rng = Math.random) {
  if (!ids.length) throw new Error('no variants to choose from')
  for (const id of ids) { const a = arm(arms, id); if (!(a.alpha >= 1 && a.beta >= 1 && Number.isFinite(a.alpha + a.beta))) throw new Error(`alpha and beta must be 1 or more: ${id}`) }
  return { variant: rank(ids, arms, rng)[0], means: Object.fromEntries(ids.map((id) => { const a = arm(arms, id); return [id, Math.round((a.alpha / (a.alpha + a.beta)) * 1000) / 1000] })) }
}
