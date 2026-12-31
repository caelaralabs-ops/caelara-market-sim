// Finds a language model without configuration. Order: your own endpoint, a key you already have, a model on this computer.
//   MARKET_SIM_BASE_URL (with MARKET_SIM_API_KEY if it needs one)   any OpenAI-compatible endpoint, including a gateway
//   DEEPSEEK_API_KEY, OPENAI_API_KEY, HF_TOKEN                       the hosted service (HF_TOKEN: Hugging Face's router)
//   Ollama on 127.0.0.1:11434, LM Studio on 127.0.0.1:1234            nothing leaves your computer
// MARKET_SIM_MODEL and MARKET_SIM_JUDGE_MODEL choose the models. Keys are read from the environment, sent only to their own service and never printed.
const LOCAL = [['ollama', 'http://127.0.0.1:11434'], ['lmstudio', 'http://127.0.0.1:1234']]
// Hugging Face's router: the second model is asked when no provider there serves the first (true of it on 2026-12-31).
const HF_MODELS = ['Qwen/Qwen3.8-Flash-Next', 'Qwen/Qwen3.8-27B']
export async function detect(env = process.env, fetchImpl = fetch) {
  const pick = (fast, judge = fast) => ({ fast: env.MARKET_SIM_MODEL || fast, judge: env.MARKET_SIM_JUDGE_MODEL || env.MARKET_SIM_MODEL || judge })
  if (env.MARKET_SIM_BASE_URL) {
    const base = env.MARKET_SIM_BASE_URL.replace(/\/+$/, '')
    if (!env.MARKET_SIM_MODEL) throw new Error('MARKET_SIM_BASE_URL needs MARKET_SIM_MODEL')
    return { kind: 'openai', name: new URL(base).host, base, key: env.MARKET_SIM_API_KEY, ...pick() }
  }
  if (env.DEEPSEEK_API_KEY) return { kind: 'openai', name: 'deepseek', base: 'https://api.deepseek.com/v1', key: env.DEEPSEEK_API_KEY, ...pick('deepseek-chat', 'deepseek-reasoner') }
  if (env.OPENAI_API_KEY && env.MARKET_SIM_MODEL) return { kind: 'openai', name: 'openai', base: 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, ...pick() }
  if (env.HF_TOKEN) return { kind: 'openai', name: 'huggingface', base: 'https://router.huggingface.co/v1', key: env.HF_TOKEN, ...pick(HF_MODELS[0]), backup: HF_MODELS[1] }
  for (const [name, base] of LOCAL) {
    try {
      const j = await (await fetchImpl(name === 'ollama' ? `${base}/api/tags` : `${base}/v1/models`, { signal: AbortSignal.timeout(2500) })).json()
      const models = (j.models ?? j.data ?? []).slice().sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).map((m) => m.name ?? m.id)
      if (models.length) return { kind: name === 'ollama' ? 'ollama' : 'openai', name, base: name === 'ollama' ? base : `${base}/v1`, ...pick(models.at(-1), models[0]) }
    } catch { /* not running */ }
  }
  return null
}
/** What may be shown or logged about a router: never the key. */
export const describe = (r) => (r ? { provider: r.name, fast: r.fast, judge: r.judge } : null)
/** Asks for JSON that fits the schema and returns it parsed. tier: fast (many short answers) or judge (few, thought through). */
export async function ask(router, { tier = 'fast', prompt, schema, seed = 1, temperature = 0.7, maxTokens = 220 }, fetchImpl = fetch) {
  const judge = tier === 'judge', model = router[tier]
  if (router.kind === 'ollama') {
    const send = async (think) => {
      const r = await fetchImpl(`${router.base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(240_000), body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false, think, format: schema, keep_alive: '10m', options: { seed, temperature, num_ctx: judge ? 6144 : 4096, num_predict: think ? 3000 : maxTokens } }) })
      if (!r.ok) throw new Error(`${router.name} answered ${r.status}`)
      return JSON.parse((await r.json()).message.content)
    }
    if (!judge) return send(false)
    try { return await send(true) } catch { return send(false) } // not every model can think first, and one that does may run out of room
  }
  const send = (model) => fetchImpl(`${router.base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(router.key ? { authorization: `Bearer ${router.key}` } : {}) }, signal: AbortSignal.timeout(120_000), body: JSON.stringify({ model, temperature, ...(/qwen3\.8/i.test(model) ? { chat_template_kwargs: { enable_thinking: false } } : {}), response_format: { type: 'json_object' }, messages: [{ role: 'user', content: `${prompt}\n\nAnswer with one JSON object that fits this schema: ${JSON.stringify(schema)}` }] }) })
  let r = await send(model)
  if ((r.status === 400 || r.status === 404) && router.backup && router.backup !== model) r = await send(router.backup)
  if (!r.ok) throw new Error(`${router.name} answered ${r.status}`)
  return JSON.parse((await r.json()).choices[0].message.content)
}
