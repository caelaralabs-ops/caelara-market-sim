// One request on stdin, one JSON answer on stdout. app.py starts it once per request.
import { readFileSync } from 'node:fs'
import { auditClaimGrounding, ask, buildGraph, detect, newKey, publicJwk, receiptBody, scorecardSvg, sha256, signReceipt, simulateLaunch, verifyReceipt } from './src/index.mjs'

const MODEL_MS = Number(process.env.MARKET_SIM_MODEL_MS) || 90_000
const docsOf = (text) => (text?.trim() ? [{ path: 'your documentation', text }] : [])

/** With a model, or by rules. A run half played by a model and half by rules would compare two different crowds, so it is one or the other. */
async function play(options) {
  const router = process.env.HF_TOKEN ? await detect({ HF_TOKEN: process.env.HF_TOKEN, MARKET_SIM_MODEL: process.env.MARKET_SIM_MODEL }) : null
  if (router) {
    const until = Date.now() + MODEL_MS; let misses = 0, model = router.fast
    const call = async (q) => {
      if (misses > 4 || Date.now() > until) throw new Error('stopped')
      try { return await ask(router, q, (url, init) => { model = JSON.parse(init.body).model; return fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) }) } catch (e) { misses++; throw e }
    }
    const result = await simulateLaunch({ ...options, ask: call, model: router.fast })
    if (!result.settings.by_rules) { result.settings.reactions = model; return { result, note: '' } }
    return { result: await simulateLaunch(options), note: 'The language model did not answer in time, so fixed rules decided.' }
  }
  return { result: await simulateLaunch(options), note: '' }
}

export async function handle({ op, text = '', docs = '', title = '', receipt, jwks }, key) {
  if (op === 'keygen') { const k = await newKey(); return { private: k, public: publicJwk(k) } }
  if (op === 'verify') return verifyReceipt(receipt, jwks)
  if (!text.trim()) throw new Error('Paste a launch text first.')
  const list = docsOf(docs)
  if (op === 'audit') { const a = auditClaimGrounding({ text, graph: buildGraph(list) }); return { ok: a.ok, grounded: a.grounded, claims: a.claims.map(({ sentence, status, reason }) => ({ sentence, status, reason })) } }
  if (op !== 'stress') throw new Error('unknown request')
  const { result, note } = await play({ brief: text, docs: list, personas: 50, rounds: 24, seed: 1 })
  const signed = await signReceipt('simulation_run', await receiptBody(result, { brief: text, docs: list }, sha256), key, { issuer: 'caelaralabs-ops/market-sim' })
  const { audit, objections, changes, gaps, score, verdict, settings, evolved } = result
  return {
    verdict, note, settings, score, grounded: audit.grounded, claims: audit.claims.map(({ sentence, status, reason }) => ({ sentence, status, reason })), objections: objections.map(({ code, text, people }) => ({ code, text, people })), changes, gaps, evolved,
    receipt: { ...signed, jwks: { keys: [publicJwk(key)] } }, card: scorecardSvg(result, { title: title.trim() || 'Launch test', brand: 'CAELARA LABS · MARKET SIM', hash: signed.hash }),
  }
}

if (process.argv[1]?.endsWith('runner.mjs')) {
  try { console.log(JSON.stringify(await handle(JSON.parse(readFileSync(0, 'utf8')), process.env.MARKET_SIM_SIGNING_KEY_JSON ? JSON.parse(process.env.MARKET_SIM_SIGNING_KEY_JSON) : null))) } catch (e) { console.log(JSON.stringify({ error: e.message })) }
}
