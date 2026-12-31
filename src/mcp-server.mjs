// The MCP server: four tools over stdio (the default) or HTTP on this computer.
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { select } from './bandit.mjs'
import { auditClaimGrounding, buildGraph } from './claim-gate.mjs'
import { readDocs } from './knowledge-graph.mjs'
import { receiptBody, simulateLaunch } from './launch.mjs'
import { newKey, publicJwk, sha256, signReceipt, verifyReceipt } from './receipts.mjs'
import { createHandler, handleHttp } from './rpc.mjs'

const DOCS = { type: 'array', maxItems: 100, description: 'Documentation to check against. Without it the server reads README and docs/ of the folder it was started in.', items: { type: 'object', required: ['path', 'text'], properties: { path: { type: 'string' }, text: { type: 'string' } } } }
export function makeTools({ root = process.cwd(), key = null } = {}) {
  let signer = key
  // the checked text itself is no evidence, also when it lies in the folder as a file
  const docsOf = (a, checked) => (Array.isArray(a.docs) && a.docs.length ? a.docs.map((d) => ({ path: String(d.path), text: String(d.text) })) : readDocs(root)).filter((d) => d.text.trim() !== String(checked).trim())
  return {
    simulate_launch: {
      description: 'Stress-test a launch text on made-up people, a fifth of them adversarial skeptics. Checks each claim against the documentation, answers the skeptics from the documentation at half time and measures the lift against an unchanged control. Synthetic: not a forecast.',
      inputSchema: { type: 'object', required: ['brief'], properties: { brief: { type: 'string', maxLength: 20_000 }, docs: DOCS, personas: { type: 'integer', minimum: 10, maximum: 500, default: 50 }, rounds: { type: 'integer', minimum: 12, maximum: 100, default: 24 }, seed: { type: 'integer', default: 1 } } },
      run: async (a) => {
        const docs = docsOf(a, a.brief), result = await simulateLaunch({ brief: a.brief, docs, personas: a.personas ?? 50, rounds: a.rounds ?? 24, seed: a.seed ?? 1 }), { replay: _r, ...rest } = result
        signer ??= await newKey()
        const receipt = await signReceipt('simulation_run', await receiptBody(result, { brief: a.brief, docs }, sha256), signer)
        return { ...rest, receipt: { ...receipt, jwks: { keys: [publicJwk(signer)] } } }
      },
    },
    audit_claims: {
      description: 'Check each claim of a text against the documentation. Returns the claims it cannot back: figures, absolute promises, contradictions and statements the docs do not contain. Compares words and numbers, not meaning.',
      inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 20_000 }, docs: DOCS, strict: { type: 'boolean', default: true } } },
      run: async (a) => auditClaimGrounding({ text: a.text, graph: buildGraph(docsOf(a, a.text)), strict: a.strict !== false }),
    },
    select_bandit_variant: {
      description: 'Choose which message variant to show next by Thompson sampling. arms: for each variant, alpha = 1 + successes and beta = 1 + failures.',
      inputSchema: { type: 'object', required: ['arms'], properties: { arms: { type: 'object', additionalProperties: { type: 'object', required: ['alpha', 'beta'], properties: { alpha: { type: 'number', minimum: 1 }, beta: { type: 'number', minimum: 1 } } } } } },
      run: async (a) => select(a.arms),
    },
    verify_receipt: {
      description: 'Check a signed receipt (compact JWS, Ed25519) against the key set its signer publishes.',
      inputSchema: { type: 'object', required: ['token', 'jwks'], properties: { token: { type: 'string', maxLength: 50_000 }, jwks: { type: 'object', required: ['keys'], properties: { keys: { type: 'array' } } } } },
      run: async (a) => verifyReceipt(a.token, a.jwks),
    },
  }
}
export const makeHandler = (opts) => createHandler({ name: 'market-sim', version: '0.1.0', instructions: 'Use audit_claims before publishing a text and simulate_launch to see which objections it leaves open.', tools: makeTools(opts) })
export async function serveStdio(handle = makeHandler(), { input = process.stdin, output = process.stdout } = {}) {
  for await (const line of createInterface({ input })) {
    if (!line.trim()) continue
    let msg; try { msg = JSON.parse(line) } catch { output.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}\n'); continue }
    const out = await handle(msg); if (out) output.write(`${JSON.stringify(out)}\n`)
  }
}
/** HTTP on the loopback address only. A web page of another origin is refused, so a site you visit cannot call it. */
export function serveHttp(handle = makeHandler(), { port = 8787, host = '127.0.0.1' } = {}) {
  const server = createServer((req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body ? JSON.stringify(body) : '') }
    const local = (u) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname) } catch { return false } }
    if ((req.headers.origin && !local(req.headers.origin)) || !local(`http://${req.headers.host}`)) return send(403, { error: 'origin not allowed' })
    if (req.url !== '/mcp') return send(404, { error: 'the endpoint is /mcp' })
    if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return send(405, { error: 'POST only' }) }
    const chunks = []; let size = 0
    req.on('data', (c) => { size += c.length; if (size > 2_000_000) { send(413, { error: 'too large' }); req.destroy() } else chunks.push(c) })
    req.on('end', async () => { if (res.headersSent) return; const r = await handleHttp(handle, Buffer.concat(chunks).toString('utf8'), req.headers); send(r.status, r.body) })
  })
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, host, () => ok(server)) })
}
