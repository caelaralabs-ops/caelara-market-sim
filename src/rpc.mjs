// The Model Context Protocol part that a tools-only server needs, over any transport. Serves the current revision, in which each request
// carries its version, and the older ones that open with "initialize".
export const MODERN = ['2026-07-28'], LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26']
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion'
/** tools: { name: { description, inputSchema, readOnly?, run(args) } }. Returns a function from one JSON-RPC message to its answer, or null for a notification. */
export function createHandler({ name, version, instructions = '', tools }) {
  const serverInfo = { name, version }, list = Object.entries(tools).map(([n, t]) => ({ name: n, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.readOnly !== false } }))
  return async function handle(msg) {
    const id = msg?.id, fail = (code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } })
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid Request')
    if (id === undefined) return null
    const asked = msg.params?._meta?.[VERSION_KEY], modern = asked !== undefined
    if (modern && !MODERN.includes(asked)) return fail(-32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: String(asked) })
    const ok = (r) => ({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...r, _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo } } : r }), cache = modern ? { ttlMs: 3_600_000, cacheScope: 'public' } : {}
    switch (msg.method) {
      case 'server/discover': return modern ? ok({ supportedVersions: MODERN, capabilities: { tools: {} }, instructions, ...cache }) : fail(-32601, 'Method not found')
      case 'initialize': return ok({ protocolVersion: LEGACY.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo, instructions })
      case 'ping': return ok({})
      case 'tools/list': return ok({ tools: list, ...cache })
      case 'tools/call': {
        const tool = Object.hasOwn(tools, msg.params?.name ?? '') ? tools[msg.params.name] : null
        if (!tool) return fail(-32602, `Unknown tool: ${String(msg.params?.name).slice(0, 80)}`)
        const args = msg.params.arguments ?? {}, missing = (tool.inputSchema.required ?? []).filter((k) => args[k] === undefined)
        try {
          if (missing.length) throw new Error(`missing: ${missing.join(', ')}`)
          const out = await tool.run(args)
          return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out })
        } catch (e) { return ok({ content: [{ type: 'text', text: e.message }], isError: true }) }
      }
      default: return fail(-32601, 'Method not found')
    }
  }
}
/** The rules of the HTTP transport around a handler: body to { status, body }. headers: lower-case names. */
export async function handleHttp(handle, body, headers) {
  let msg
  try { msg = JSON.parse(body) } catch { return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } } } }
  const asked = msg?.params?._meta?.[VERSION_KEY], bad = (m) => ({ status: 400, body: { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32020, message: `Header mismatch: ${m}` } } })
  if (asked !== undefined && MODERN.includes(asked)) {
    if (headers['mcp-protocol-version'] !== asked) return bad('MCP-Protocol-Version')
    if (headers['mcp-method'] !== msg.method) return bad('Mcp-Method')
    if (msg.method === 'tools/call' && headers['mcp-name'] !== msg.params.name) return bad('Mcp-Name')
  }
  const out = await handle(msg)
  if (!out) return { status: 202, body: null }
  return { status: out.error ? (out.error.code === -32601 && asked !== undefined ? 404 : [-32022, -32600].includes(out.error.code) ? 400 : 200) : 200, body: out }
}
