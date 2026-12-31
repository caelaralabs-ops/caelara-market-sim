// The GitHub Action: checks the claims of a launch text or a pull request description against the repository's own documentation.
// The pull request is untrusted: its text is never run, only files inside the workspace are read (no links), and it is escaped before it is posted.
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ask, describe, detect } from './llm-router.mjs'
import { readDocs } from './knowledge-graph.mjs'
import { receiptBody, simulateLaunch } from './launch.mjs'
import { newKey, publicJwk, sha256, signReceipt } from './receipts.mjs'
import { scorecardMarkdown, scorecardSvg } from './scorecard.mjs'

const MARK = '<!-- market-sim -->'
/** A plain file inside the workspace, or null. A link could point at the runner's own files. */
export function safeRead(root, path) {
  const full = resolve(root, path)
  try { if (!lstatSync(full).isFile()) return null } catch { return null }
  const rel = relative(realpathSync(root), realpathSync(full))
  return rel.startsWith('..') || isAbsolute(rel) ? null : readFileSync(full, 'utf8')
}
const count = (v, name, lo, hi) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} must be a whole number from ${lo} to ${hi}`); return n }
export async function main({ env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const input = (n, d = '') => (env[`INPUT_${n.toUpperCase()}`] ?? '').trim() || d, root = env.GITHUB_WORKSPACE || process.cwd()
  const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {}, pr = event.pull_request ?? null
  let path = input('brief'), brief = path ? safeRead(root, path) : null
  if (path && brief === null) throw new Error(`brief is not a readable file in the repository: ${path}`)
  if (!path) { brief = safeRead(root, 'LAUNCH.md'); if (brief !== null) path = 'LAUNCH.md'; else brief = pr?.body ?? '' }
  if (!brief.trim()) { log('::notice::market-sim: no LAUNCH.md and no pull request description, so there is nothing to check'); return 0 }
  const docs = readDocs(resolve(root, input('docs', '.')), { exclude: path ? [relative(resolve(root, input('docs', '.')), resolve(root, path))] : [] })
  if (!docs.length) throw new Error('no documentation found to check against')
  const router = input('llm') === 'true' ? await detect(env) : null, strict = path ? input('strict', 'true') !== 'false' : input('strict') === 'true' // a description is free prose: only figures, promises and contradictions stop it
  const result = await simulateLaunch({ brief, docs, strict, personas: count(input('personas', '50'), 'personas', 10, 500), rounds: count(input('rounds', '24'), 'rounds', 12, 100), ask: router ? (q) => ask(router, q) : null, judge: router ? (q) => ask(router, q) : null, model: router ? `${describe(router).provider} ${router.fast}` : null })
  let own = null
  if (input('signing-key')) { try { own = JSON.parse(input('signing-key')) } catch { throw new Error('signing-key is not a JWK in JSON (make one with: market-sim keygen)') } }
  const key = own ?? (await newKey()), receipt = await signReceipt('simulation_run', { ...(await receiptBody(result, { brief, docs }, sha256)), repository: env.GITHUB_REPOSITORY, commit: pr?.head?.sha ?? env.GITHUB_SHA }, key)
  const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : ''
  const text = scorecardMarkdown(result, { title: path || 'Pull request description', hash: receipt.hash, runUrl, keyNote: own ? '' : 'Signed with a key made for this run: it shows the result was not changed, not who made it.' })
  const dir = join(env.RUNNER_TEMP || root, 'market-sim'); mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify({ ...receipt, jwks: { keys: [publicJwk(key)] } }, null, 2)); writeFileSync(join(dir, 'result.json'), JSON.stringify(result)); writeFileSync(join(dir, 'scorecard.svg'), scorecardSvg(result, { title: env.GITHUB_REPOSITORY?.split('/')[1] ?? 'Launch test', hash: receipt.hash }))
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n\n<details><summary>Signed receipt</summary>\n\n\`\`\`\n${receipt.token}\n\`\`\`\n\nKey set: \`${JSON.stringify({ keys: [publicJwk(key)] })}\`\n</details>\n`)
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `verdict=${result.verdict}\nlift=${result.score.lift}\nreceipt-hash=${receipt.hash}\nresults=${dir}\n`)
  const token = input('github-token')
  if (pr && token && input('comment', 'true') !== 'false') {
    const api = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/issues`, call = async (url, method, body) => { const r = await fetchImpl(url, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'market-sim' }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`GitHub answered ${r.status}`); return r.json() }
    try {
      const mine = (await call(`${api}/${pr.number}/comments?per_page=100`, 'GET')).find((c) => c.body?.startsWith(MARK) && c.user?.type === 'Bot'), body = { body: `${MARK}\n${text}` }
      await (mine ? call(`${api}/comments/${mine.id}`, 'PATCH', body) : call(`${api}/${pr.number}/comments`, 'POST', body))
    } catch (e) { log(`::warning::market-sim could not comment (${e.message}). It needs "pull-requests: write", which a pull request from a fork does not get. The result is in the job summary.`) }
  }
  log(`${result.audit.grounded} of ${result.audit.claims.length} claims grounded, receipt ${receipt.hash}`)
  if (result.verdict === 'blocked' && input('fail-on-ungrounded', 'true') !== 'false') { log(`::error::market-sim: ${result.audit.refused} claim(s) are not backed by the documentation. See the job summary.`); return 1 }
  return 0
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => { process.exitCode = c }, (e) => { console.log(`::error::market-sim: ${e.message.replace(/[\r\n%]/g, ' ')}`); process.exitCode = 1 })
