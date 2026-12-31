#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { auditClaimGrounding, buildGraph, readDocs } from '../src/knowledge-graph.mjs'
import { receiptBody, simulateLaunch } from '../src/launch.mjs'
import { ask, describe, detect } from '../src/llm-router.mjs'
import { makeHandler, serveHttp, serveStdio } from '../src/mcp-server.mjs'
import { newKey, publicJwk, sha256, signReceipt, verifyReceipt } from '../src/receipts.mjs'
import { replayHtml } from '../src/replay-html.mjs'
import { NOTE, pct, scorecardMarkdown, scorecardSvg } from '../src/scorecard.mjs'

const HELP = `market-sim: check launch claims against your docs and stress-test the text

  market-sim run <brief.md>      check, simulate, write the report    --docs <folder> --out <folder> --title <text>
                                                                      --personas 50 --rounds 24 --seed 1 --llm --check
  market-sim audit <brief.md>    only check the claims                --docs <folder>
  market-sim demo                run the example that comes with it   --out <folder>
  market-sim verify <receipt>    check a receipt.json                 --jwks <file or https address>
  market-sim keygen <file>       make a signing key, print the public part
  market-sim mcp                 start the MCP server on stdio        --http <port>

--llm lets a language model play the people: MARKET_SIM_BASE_URL, OPENROUTER_API_KEY, DEEPSEEK_API_KEY, OPENAI_API_KEY, Ollama or LM Studio.
MARKET_SIM_SIGNING_KEY: a key file made with keygen. Without it each run makes its own key.`
const options = { docs: { type: 'string' }, out: { type: 'string' }, title: { type: 'string' }, personas: { type: 'string', default: '50' }, rounds: { type: 'string', default: '24' }, seed: { type: 'string', default: '1' }, llm: { type: 'boolean' }, check: { type: 'boolean' }, jwks: { type: 'string' }, http: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
const loadKey = async () => (process.env.MARKET_SIM_SIGNING_KEY ? JSON.parse(readFileSync(process.env.MARKET_SIM_SIGNING_KEY, 'utf8')) : null)
async function main() {
  const { values: v, positionals: [cmd, file] } = parseArgs({ options, allowPositionals: true })
  if (cmd === 'mcp') { const handle = makeHandler({ key: await loadKey() }); if (!v.http) return serveStdio(handle); await serveHttp(handle, { port: Number(v.http) }); return console.error(`MCP server on http://127.0.0.1:${v.http}/mcp`) }
  if (cmd === 'keygen' && file) { const key = await newKey(); writeFileSync(file, JSON.stringify(key), { mode: 0o600, flag: 'wx' }); console.error(`Private key written to ${file}. Keep it out of the repository. Publish this key set:`); return console.log(JSON.stringify({ keys: [publicJwk(key)] }, null, 2)) }
  if (cmd === 'verify' && file) {
    const r = JSON.parse(readFileSync(file, 'utf8')), given = v.jwks ? JSON.parse(/^https:/.test(v.jwks) ? await (await fetch(v.jwks)).text() : readFileSync(v.jwks, 'utf8')) : null
    const out = await verifyReceipt(r.token, given ?? r.jwks); console.log(JSON.stringify(out, null, 2))
    if (out.ok && !given) console.error('Checked with the key inside the file itself: it was not changed, but that does not show who signed it. Pass --jwks for that.')
    process.exitCode = out.ok ? 0 : 1; return
  }
  const demo = cmd === 'demo'
  if (v.help || !(demo || (['run', 'audit'].includes(cmd) && file))) { console.log(HELP); process.exitCode = v.help || !cmd ? 0 : 1; return }
  const example = join(dirname(fileURLToPath(import.meta.url)), '..', 'examples', 'parcel'), path = demo ? join(example, 'LAUNCH.md') : file, folder = resolve(demo ? example : (v.docs ?? '.'))
  const brief = readFileSync(path, 'utf8'), docs = readDocs(folder, { exclude: [relative(folder, resolve(path))] })
  if (!docs.length) throw new Error(`no documentation found in ${folder}`)
  const audit = auditClaimGrounding({ text: brief, graph: buildGraph(docs) })
  for (const c of audit.claims) console.log(`${c.status === 'grounded' ? 'ok      ' : 'refused '} ${c.sentence}${c.reason ? `\n         ${c.reason}` : ''}`)
  if (cmd === 'audit') { process.exitCode = audit.ok ? 0 : 1; return }
  const router = v.llm ? await detect() : null
  if (v.llm && !router) throw new Error('no language model found: start Ollama or LM Studio, or set MARKET_SIM_BASE_URL and MARKET_SIM_MODEL')
  if (router) console.error(`Asking ${router.name} (${router.fast}), one call per person and text. This can take a few minutes.`)
  const model = router ? `${describe(router).provider} ${router.fast}` : null, call = router ? (q) => ask(router, q) : null
  const result = await simulateLaunch({ brief, docs, personas: Number(v.personas), rounds: Number(v.rounds), seed: Number(v.seed), ask: call, judge: call, model })
  const own = await loadKey(), key = own ?? (await newKey()), receipt = await signReceipt('simulation_run', await receiptBody(result, { brief, docs }, sha256), key)
  const out = resolve(v.out ?? 'market-sim-report'), title = v.title ?? (demo ? 'Parcel' : (/^#\s+(.+)$/m.exec(brief)?.[1] ?? 'Launch test')), write = (n, t) => writeFileSync(join(out, n), t)
  mkdirSync(out, { recursive: true })
  write('scorecard.svg', scorecardSvg(result, { title, hash: receipt.hash })); write('scorecard.md', `${scorecardMarkdown(result, { title, hash: receipt.hash })}\n`); write('result.json', JSON.stringify(result, null, 1)); write('evolved.md', `${result.evolved}\n`)
  write('receipt.json', JSON.stringify({ ...receipt, jwks: { keys: [publicJwk(key)] } }, null, 2)); write('report.html', replayHtml({ title: `${title}: launch stress test`, lead: NOTE, runs: [{ name: title, result }], receipt, extra: `<section><div class="w"><h2>Scorecard</h2>${scorecardSvg(result, { title, hash: receipt.hash }).replace('width="1200" height="630"', 'style="width:100%;height:auto"')}</div></section>` }))
  const s = result.score
  console.log(`\nTake-up ${pct(s.before, 1)} with the text as it is, ${pct(s.after, 1)} with the rewrite. Reactions by ${result.settings.reactions}.`)
  for (const o of result.objections) console.log(`skeptics: ${o.text}`)
  for (const g of result.gaps) console.log(`the docs have no answer to: ${g.objection}`)
  console.log(`${NOTE}\nReport: ${join(out, 'report.html')}\nReceipt: ${receipt.hash}`)
  if (v.check && result.verdict === 'blocked') process.exitCode = 1
}
main().catch((e) => { console.error(`market-sim: ${e.message}`); process.exitCode = 1 })
