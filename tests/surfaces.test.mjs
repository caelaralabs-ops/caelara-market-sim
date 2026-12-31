import { afterAll, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { main, safeRead } from '../src/github-action.mjs'
import { ask, describe as show, detect } from '../src/llm-router.mjs'
import { makeHandler, serveHttp } from '../src/mcp-server.mjs'
import { newKey, publicJwk, signReceipt, verifyReceipt } from '../src/receipts.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), run = promisify(execFile), tmp = mkdtempSync(join(tmpdir(), 'market-sim-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
const NOW = Date.parse('2026-06-01T00:00:00Z')

describe('receipts', () => {
  it('verifies, and fails after any change', async () => {
    const key = await newKey({ now: NOW }), jwks = { keys: [publicJwk(key)] }, r = await signReceipt('claim_audit', { b: 1, a: [2] }, key, { now: NOW })
    expect(publicJwk(key).d).toBeUndefined(); expect(await verifyReceipt(r.token, jwks)).toMatchObject({ ok: true, hash: r.hash, claims: { kind: 'claim_audit', body: { a: [2], b: 1 } } })
    const [h, p, s] = r.token.split('.'), forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), kind: 'x' })).toString('base64url')
    expect((await verifyReceipt(`${h}.${forged}.${s}`, jwks)).ok).toBe(false); expect((await verifyReceipt(r.token, { keys: [publicJwk(await newKey())] })).ok).toBe(false); expect((await verifyReceipt('x', jwks)).ok).toBe(false)
  })
  it('respects the life of a key', async () => { const key = await newKey({ now: NOW }), r = await signReceipt('claim_audit', {}, key, { now: NOW }), pub = publicJwk(key); expect((await verifyReceipt(r.token, { keys: [{ ...pub, revoked: true }] })).ok).toBe(false); expect((await verifyReceipt(r.token, { keys: [{ ...pub, not_after: '2026-01-01T00:00:00Z' }] })).ok).toBe(false) })
})
describe('MCP server', () => {
  const handle = makeHandler({ root: join(root, 'examples/parcel') }), rpc = (method, params, id = 1) => handle({ jsonrpc: '2.0', id, method, params }), meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
  const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result
  it('serves clients that open with initialize', async () => { expect((await rpc('initialize', { protocolVersion: '2025-06-18' })).result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'market-sim' } }); expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull(); expect((await rpc('tools/list')).result.tools.map((t) => t.name)).toEqual(['simulate_launch', 'audit_claims', 'select_bandit_variant', 'verify_receipt']) })
  it('serves clients of the current revision', async () => { expect((await rpc('server/discover', { _meta: meta })).result).toMatchObject({ resultType: 'complete', supportedVersions: ['2026-07-28'], cacheScope: 'public' }); expect((await rpc('tools/list', { _meta: meta })).result.ttlMs).toBeGreaterThan(0); expect((await rpc('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } })).error.code).toBe(-32022) })
  it('runs all four tools', async () => {
    const sim = await call('simulate_launch', { brief: readFileSync(join(root, 'examples/parcel/LAUNCH.md'), 'utf8') }); expect(sim.structuredContent.verdict).toBe('blocked')
    const { token, jwks } = sim.structuredContent.receipt; expect((await call('verify_receipt', { token, jwks })).structuredContent.ok).toBe(true)
    expect((await call('audit_claims', { text: 'It handles 9 jobs.' })).structuredContent.ok).toBe(false); expect((await call('select_bandit_variant', { arms: { a: { alpha: 2, beta: 1 } } })).structuredContent.variant).toBe('a')
    expect((await call('audit_claims', {})).isError).toBe(true); expect((await rpc('tools/call', { name: 'toString' })).error.code).toBe(-32602)
  })
  it('over HTTP: checks headers and refuses other origins', async () => {
    const server = await serveHttp(handle, { port: 0 }), url = `http://127.0.0.1:${server.address().port}/mcp`, body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: meta } }), post = (headers) => fetch(url, { method: 'POST', body, headers })
    expect((await post({ 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' })).status).toBe(200); const bad = await post({ 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call' }); expect(bad.status).toBe(400); expect((await bad.json()).error.code).toBe(-32020)
    expect((await post({ origin: 'https://evil.example' })).status).toBe(403); expect((await fetch(url)).status).toBe(405); server.close()
  })
})
describe('model router', () => {
  const none = async () => { throw new Error('off') }
  it('finds nothing without a key or a local model, and never shows a key', async () => { expect(await detect({}, none)).toBeNull(); const r = await detect({ DEEPSEEK_API_KEY: 'k-secret' }, none); expect(JSON.stringify(show(r))).not.toContain('k-secret') })
  it('uses your own endpoint first and sends the key only there', async () => { const r = await detect({ MARKET_SIM_BASE_URL: 'https://gw.example/v1/', MARKET_SIM_API_KEY: 'k', MARKET_SIM_MODEL: 'm', DEEPSEEK_API_KEY: 'z' }, none); let seen; expect(await ask(r, { prompt: 'p', schema: {} }, async (u, o) => { seen = [u, o.headers.authorization]; return Response.json({ choices: [{ message: { content: '{"a":1}' } }] }) })).toEqual({ a: 1 }); expect(seen).toEqual(['https://gw.example/v1/chat/completions', 'Bearer k']) })
  it('uses free models at OpenRouter before paid keys, and the second when the first is gone or busy', async () => {
    const r = await detect({ OPENROUTER_API_KEY: 'or-secret', DEEPSEEK_API_KEY: 'z' }, none); let seen = []
    expect(r).toMatchObject({ name: 'openrouter', base: 'https://openrouter.ai/api/v1', fast: 'google/gemma-4-31b-it:free', judge: 'google/gemma-4-31b-it:free' })
    const first = (status) => async (u, o) => { const b = JSON.parse(o.body); seen.push([u, b.model, o.headers.authorization]); return b.model === 'openrouter/free' && status !== 500 ? Response.json({ choices: [{ message: { content: '{"a":1}' } }] }) : new Response('{}', { status }) }
    for (const status of [404, 429]) { seen = []; expect(await ask(r, { prompt: 'p', schema: {} }, first(status))).toEqual({ a: 1 }); expect(seen.map((x) => x[1])).toEqual(['google/gemma-4-31b-it:free', 'openrouter/free']) }
    expect(seen[0]).toEqual(['https://openrouter.ai/api/v1/chat/completions', 'google/gemma-4-31b-it:free', 'Bearer or-secret'])
    await expect(ask(r, { prompt: 'p', schema: {} }, first(500))).rejects.toThrow('openrouter')
    expect(await detect({ OPENROUTER_API_KEY: 'k', MARKET_SIM_MODEL: 'own/model' }, none)).toMatchObject({ fast: 'own/model', judge: 'own/model' })
    expect(await detect({ HF_TOKEN: 'k' }, none)).toBeNull()
  })
  it('prefers a local model over nothing', async () => expect(await detect({}, async (u) => Response.json(u.includes('11434') ? { models: [{ name: 'small', size: 1 }, { name: 'big', size: 9 }] } : {}))).toMatchObject({ name: 'ollama', fast: 'small', judge: 'big' }))
})
describe('GitHub Action', () => {
  const repo = join(tmp, 'repo'); mkdirSync(repo, { recursive: true }); writeFileSync(join(repo, 'README.md'), readFileSync(join(root, 'examples/parcel/README.md')))
  const go = async (body, extra = {}, comments = []) => { const ev = join(tmp, 'event.json'), out = join(tmp, 'out.txt'), sum = join(tmp, 'sum.md'), calls = []; writeFileSync(ev, JSON.stringify({ pull_request: { number: 7, body, head: { sha: 'abc' } } })); writeFileSync(out, ''); writeFileSync(sum, '')
    const code = await main({ env: { GITHUB_WORKSPACE: repo, GITHUB_EVENT_PATH: ev, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: sum, RUNNER_TEMP: tmp, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '5', GITHUB_SERVER_URL: 'https://github.com', GITHUB_API_URL: 'https://api.github.com', 'INPUT_GITHUB-TOKEN': 't-secret', ...extra }, log: (m) => calls.push(['log', m]), fetchImpl: async (u, o) => { calls.push([o.method, u, o.body]); return Response.json(o.method === 'GET' ? comments : {}) } })
    return { code, calls, out: readFileSync(out, 'utf8'), sum: readFileSync(sum, 'utf8') } }
  it('passes a grounded description and posts the scorecard', async () => { const r = await go('Parcel stores its jobs in one SQLite file. This change renames a helper.'); expect(r.code).toBe(0); expect(r.calls.find((c) => c[0] === 'POST')[1]).toBe('https://api.github.com/repos/o/r/issues/7/comments'); expect(r.out).toMatch(/verdict=grounded/); expect(r.sum).toContain('Signed receipt') })
  it('stops an invented figure, and updates its own comment', async () => { const r = await go('Now handles 90,000 jobs per second.', {}, [{ id: 3, body: '<!-- market-sim -->\nold', user: { type: 'Bot' } }]); expect(r.code).toBe(1); expect(r.calls.some((c) => c[0] === 'PATCH' && c[1].endsWith('/comments/3'))).toBe(true); expect(JSON.stringify(r)).not.toContain('t-secret') })
  it('has nothing to do without a text', async () => expect((await go('')).code).toBe(0))
  it('reads plain files of the repository only', () => { writeFileSync(join(tmp, 'secret.txt'), 's'); expect(safeRead(repo, '../secret.txt')).toBeNull(); expect(safeRead(repo, 'README.md')).toContain('Parcel'); let linked = true; try { symlinkSync(join(tmp, 'secret.txt'), join(repo, 'LINK.md')) } catch { linked = false } if (linked) expect(safeRead(repo, 'LINK.md')).toBeNull() })
})
describe('command line and package', () => {
  const cli = (...a) => run(process.execPath, [join(root, 'bin/cli.mjs'), ...a], { cwd: tmp })
  it('demo writes the report, and verify checks its receipt', async () => { await cli('demo', '--out', 'out'); for (const f of ['report.html', 'scorecard.svg', 'receipt.json', 'evolved.md', 'result.json', 'scorecard.md']) expect(existsSync(join(tmp, 'out', f))).toBe(true); expect((await cli('verify', join('out', 'receipt.json'))).stdout).toContain('"ok": true') }, 20_000)
  it('audit fails on claims the docs do not back', async () => { await expect(cli('audit', join(root, 'examples/parcel/LAUNCH.md'), '--docs', join(root, 'examples/parcel'))).rejects.toMatchObject({ code: 1 }) }, 20_000)
  it('speaks MCP on stdio', async () => { const p = run(process.execPath, [join(root, 'bin/cli.mjs'), 'mcp'], { cwd: join(root, 'examples/parcel') }); p.child.stdin.end('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n'); expect(JSON.parse((await p).stdout).result.tools).toHaveLength(4) }, 20_000)
  it('has no dependencies, an MIT licence and no copyleft text anywhere', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); expect(pkg.dependencies).toBeUndefined(); expect(pkg.license).toBe('MIT'); expect(readFileSync(join(root, 'LICENSE'), 'utf8')).toMatch(/^MIT License\s+Copyright \(c\) 2026 Caelara Labs LLC/)
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (['node_modules', '.git', 'tests', 'package-lock.json'].includes(e.name) ? [] : e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])); for (const f of walk(root)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bAGPL\b|GNU (?:Affero )?General Public/i)
  })
})
