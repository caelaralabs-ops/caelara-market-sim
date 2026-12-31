import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(mkdtempSync(join(tmpdir(), 'market-sim-space-')), 'space')
spawnSync(process.execPath, [join(root, 'space/build.mjs'), out])
const { handle } = await import(pathToFileURL(join(out, 'runner.mjs')).href), { verifyReceipt, newKey } = await import('../src/receipts.mjs')
const key = await newKey(), ask = { op: 'stress', text: 'It handles 40,000 jobs per second.', docs: 'In our benchmark a laptop handled 4,000 jobs per second. It keeps jobs in one file.', title: 'Parcel' }
afterEach(() => { vi.unstubAllGlobals(); delete process.env.HF_TOKEN })
describe('the Space', () => {
  it('is pushed complete, and its settings name the MCP tag and the licence', () => {
    expect(readdirSync(out).sort()).toEqual(['LICENSE', 'README.md', 'app.py', 'requirements.txt', 'runner.mjs', 'src'])
    const head = readFileSync(join(out, 'README.md'), 'utf8').split('---')[1]; expect(head).toMatch(/sdk: gradio/); expect(head).toMatch(/license: mit/); expect(head).toMatch(/- mcp-server/); expect(/short_description: (.+)/.exec(head)[1].length).toBeLessThanOrEqual(60)
  })
  it('without a token: the same result every time, a scorecard, and a receipt that verifies and holds no private key', async () => {
    const a = await handle(ask, key), b = await handle(ask, key)
    expect(a.settings.reactions).toBe('rules'); expect(a.score).toEqual(b.score); expect(a.claims[0].status).toBe('number'); expect(a.card).toMatch(/^<svg[^>]*width="1200" height="630"/)
    expect((await verifyReceipt(a.receipt.token, a.receipt.jwks)).ok).toBe(true); expect(JSON.stringify(a)).not.toContain(key.d)
  })
  it('with a token: every person is played by the model, or none is', async () => {
    process.env.HF_TOKEN = 'hf-secret'; let calls = 0
    const reply = { quote: 'Hm.', objection: 'unbacked', severity: 5, appeal: 3, effort: 4, share: 1, sentence: 'It keeps jobs in one file.' }
    vi.stubGlobal('fetch', async (_u, o) => { calls++; return JSON.parse(o.body).model.endsWith('27B') ? Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }) : new Response('{}', { status: 400 }) })
    const good = await handle(ask, key); expect(good.settings).toMatchObject({ reactions: 'Qwen/Qwen3.8-27B', by_rules: 0 }); expect(good.note).toBe('')
    calls = 0; vi.stubGlobal('fetch', async () => { calls++; return new Response('{}', { status: 402 }) })
    const none = await handle(ask, key); expect(none.settings.reactions).toBe('rules'); expect(none.note).toMatch(/fixed rules/); expect(calls).toBeLessThan(8); expect(JSON.stringify(none)).not.toContain('hf-secret')
  })
})
