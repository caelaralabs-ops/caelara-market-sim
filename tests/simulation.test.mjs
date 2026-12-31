import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { betaSample, select, update } from '../src/bandit.mjs'
import { auditClaimGrounding, buildGraph } from '../src/claim-gate.mjs'
import { simulateLaunch } from '../src/launch.mjs'
import { makePersonas } from '../src/personas.mjs'
import { replayHtml } from '../src/replay-html.mjs'
import { scorecardMarkdown, scorecardSvg } from '../src/scorecard.mjs'
import { draw, spread } from '../src/simulator.mjs'

const read = (f) => readFileSync(new URL(`../examples/parcel/${f}`, import.meta.url), 'utf8'), docs = [{ path: 'README.md', text: read('README.md') }], brief = read('LAUNCH.md')
const result = await simulateLaunch({ brief, docs })
const rng = (seed) => { let i = 0; return () => draw(seed, i++, 5, 9) }

describe('simulation', () => {
  it('gives the same result for the same seed and another for another', async () => { expect(await simulateLaunch({ brief, docs })).toEqual(result); expect((await simulateLaunch({ brief, docs, seed: 2 })).score).not.toEqual(result.score) })
  it('has a fifth of adversarial skeptics', () => { const p = makePersonas(50); expect(p).toHaveLength(50); expect(p.filter((x) => x.segment === 'red_team').length).toBeGreaterThanOrEqual(10) })
  it('takes out what the docs do not back and adds only sentences they contain', () => {
    expect(result.verdict).toBe('blocked'); expect(result.evolved).not.toMatch(/40,000|revolutionary/)
    expect(auditClaimGrounding({ text: result.evolved, graph: buildGraph(docs) }).ok).toBe(true)
    for (const c of result.changes.filter((x) => x.kind === 'added')) expect(docs[0].text.replace(/\s+/g, ' ')).toContain(c.text)
  })
  it('both arms are the same until the rewrite, and the lift is measured against the control', () => {
    const h = result.settings.mutate_after; expect(result.curve.slice(0, h + 1)).toEqual(result.control.slice(0, h + 1)); expect(result.score.lift).toBeCloseTo(result.score.after - result.score.before, 2); expect(result.score.lift).toBeGreaterThan(0)
  })
  it('shows no lift when nothing changes', async () => { const r = await simulateLaunch({ brief: 'Parcel is a job queue for Node.', docs: [{ path: 'a.md', text: 'Parcel is a job queue for Node.' }] }); expect(r.changes).toEqual([]); expect(r.score.lift).toBe(0); expect(r.gaps.length).toBeGreaterThan(0) })
  it('nobody takes it up before they met it', () => { const x = result.replay; x.took.forEach((r, i) => { if (r) expect(x.met[i]).toBeLessThanOrEqual(r) }) })
  it('a model that fails falls back to the rules and that is reported', async () => { const r = await simulateLaunch({ brief, docs, ask: async () => { throw new Error('down') }, model: 'x' }); expect(r.settings.by_rules).toBe(100); expect(r.score).toEqual(result.score) })
  it('cleans what a model answers', async () => { const r = await simulateLaunch({ brief, docs, personas: 10, ask: async () => ({ objection: 'made-up', severity: 99, appeal: '7', effort: -4, share: null, quote: 'a\nb' }) }); expect(r.replay.personas[0].before).toEqual({ objection: 'none', severity: 0, appeal: 7, effort: 0, share: 0, quote: 'a b' }) })
  it('refuses sizes that make no sense', async () => { await expect(simulateLaunch({ brief, docs, personas: 5 })).rejects.toThrow(); await expect(simulateLaunch({ brief, docs, rounds: 3 })).rejects.toThrow(); await expect(simulateLaunch({ brief: ' ', docs })).rejects.toThrow() })
  it('more reach means more take-up', () => { const p = makePersonas(100), first = p.map(() => ({ severity: 2, appeal: 6, effort: 2, share: 3 })), n = (x) => { let s = 0; for (let i = 1; i < 20; i++) s += spread({ first, reach: { feed: x }, personas: p, seed: i }).took.filter(Boolean).length; return s }; expect(n(0.3)).toBeGreaterThan(n(0.05)) })
})
describe('bandit', () => {
  it('prefers the variant that did better, and still tries the other', () => {
    let arms = {}; for (let i = 0; i < 30; i++) arms = update(update(arms, 'a', i % 3 !== 0), 'b', i % 5 === 0)
    const r = rng(1), n = { a: 0, b: 0 }; for (let i = 0; i < 400; i++) n[select(arms, ['a', 'b'], r).variant]++
    expect(n.a).toBeGreaterThan(380); arms = { a: { alpha: 3, beta: 3 }, b: { alpha: 2, beta: 3 } }; let b = 0; for (let i = 0; i < 400; i++) if (select(arms, undefined, r).variant === 'b') b++; expect(b).toBeGreaterThan(60)
  })
  it('draws have the mean of the distribution', () => { const r = rng(3); let s = 0; for (let i = 0; i < 4000; i++) s += betaSample(8, 2, r); expect(s / 4000).toBeCloseTo(0.8, 1) })
  it('refuses counts below one', () => expect(() => select({ a: { alpha: 0, beta: 1 } })).toThrow())
})
describe('scorecard and replay', () => {
  const nasty = '"><script>alert(1)</script>'
  it('is 1200 by 630 and well formed', () => { const s = scorecardSvg(result, { title: nasty }); expect(s).toMatch(/width="1200" height="630"/); expect(s).not.toContain('<script'); expect(s).not.toMatch(/NaN|undefined/); expect(s).toContain('Not a forecast') })
  it('a pull request cannot put markup or mentions in the comment', () => { const m = scorecardMarkdown({ ...result, audit: { ...result.audit, claims: [{ sentence: '@octocat [x](https://evil.example) | <img src=x> `', status: 'number' }] } }); expect(m).toContain('\\<img src=x\\>'); expect(m).not.toMatch(/@octocat|https:|(?<!\\)<img|(?<!\\)\]\(/) })
  it('the replay holds text as data, not as markup', () => { const h = replayHtml({ title: nasty, runs: [{ name: nasty, result }] }); expect(h.match(/<script/g)).toHaveLength(2); expect(h).not.toMatch(/src=|https?:\/\/(?!www\.w3\.org)/) })
})
