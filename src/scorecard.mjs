// The result as a picture (1200 x 630 SVG) and as Markdown for a pull request. Everything that comes from outside is escaped here.
export const xml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const pct = (x, digits = 0) => `${(100 * x).toFixed(digits)}%`
const points = (x, digits = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(100 * x).toFixed(digits)} points`
const cut = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t }
const SANS = "Inter, 'Segoe UI', system-ui, -apple-system, Roboto, Arial, sans-serif", MONO = "ui-monospace, 'SF Mono', 'Cascadia Mono', Consolas, monospace"
export const NOTE = 'Synthetic test with made-up people. Not a forecast and not an endorsement.'

/** result: what simulateLaunch returns. brand: small line at the top left. */
export function scorecardSvg(result, { title = 'Launch test', brand = 'MARKET SIM', hash = '', accent = '#18E0D0' } = {}) {
  const { score, audit, settings, objections, curve, control } = result, n = settings.rounds, ok = result.verdict === 'grounded'
  const X = 640, Y = 176, W = 488, H = 224, top = Math.max(0.05, ...curve, ...control) * 1.12
  const at = (r, v) => `${(X + (W * r) / n).toFixed(1)},${(Y + H - (H * v) / top).toFixed(1)}`, line = (a) => a.map((v, r) => at(r, v)).join(' ')
  const half = X + (W * settings.mutate_after) / n, endY = (v) => Y + H - (H * v) / top
  const above = Math.min(endY(curve[n]), endY(control[n])) - 12, below = Math.min(Y + H - 10, Math.max(...[curve, control].flatMap((c) => c.slice(Math.floor(n * 0.7)).map(endY))) + 24) // clear of both lines over the width of the words
  const stat = (x, label, value, sub) => `<text x="${x}" y="474" class="m" font-size="15" letter-spacing="1.5">${label}</text><text x="${x}" y="516" class="i" font-size="36" font-weight="650">${xml(value)}</text><text x="${x}" y="542" class="s" font-size="16">${xml(sub)}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${xml(`${title}: ${audit.grounded} of ${audit.claims.length} claims grounded, take-up ${pct(score.before, 1)} before and ${pct(score.after, 1)} after the rewrite`)}">
<style>text{font-family:${SANS}}.i{fill:#F5F7FA}.s{fill:#A7B3C2}.m{fill:#94A3B8;font-family:${MONO}}</style>
<rect width="1200" height="630" fill="#06080C"/><rect x="24.5" y="24.5" width="1151" height="581" rx="14" fill="#0B0F17" stroke="#1C2736"/>
<rect x="24" y="24" width="1152" height="3" rx="1.5" fill="${xml(accent)}"/>
<text x="72" y="88" class="m" font-size="17" letter-spacing="4">${xml(cut(brand, 40))}</text>
<text x="72" y="150" class="i" font-size="40" font-weight="650">${xml(cut(title, 24))}</text>
<g transform="translate(72 196)">${ok ? `<circle cx="17" cy="17" r="16" fill="none" stroke="${xml(accent)}" stroke-width="2.5"/><path d="M10 17l5 5 9-10" fill="none" stroke="${xml(accent)}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : '<circle cx="17" cy="17" r="16" fill="none" stroke="#F2B84B" stroke-width="2.5"/><path d="M17 9v10M17 24.5v.5" fill="none" stroke="#F2B84B" stroke-width="3" stroke-linecap="round"/>'}
<text x="48" y="26" class="i" font-size="27" font-weight="600">${audit.grounded} of ${audit.claims.length} claims grounded</text></g>
<text x="72" y="262" class="s" font-size="20">${ok ? 'Each one is in the documentation.' : `${audit.refused} not backed by the documentation.`}</text>
<text x="72" y="330" class="m" font-size="15" letter-spacing="1.5">WHAT THE SKEPTICS SAID</text>
${(objections.length ? objections.slice(0, 2) : [{ text: 'No objection was left open.' }]).map((o, i) => `<text x="72" y="${364 + i * 32}" class="i" font-size="20">${xml(cut(o.text, 52))}</text>`).join('')}
<text x="${X}" y="150" class="m" font-size="15" letter-spacing="1.5">TOOK IT UP, BY ROUND</text>
<path d="M${X} ${Y + H}H${X + W}" stroke="#2A3646"/><path d="M${half} ${Y}V${Y + H}" stroke="#2A3646" stroke-dasharray="4 5"/><text x="${half + 8}" y="${Y + 14}" class="s" font-size="15">rewrite</text>
<polyline points="${line(control)}" fill="none" stroke="#7C8A9C" stroke-width="2.5" stroke-dasharray="7 6"/><polyline points="${line(curve)}" fill="none" stroke="${xml(accent)}" stroke-width="3.5" stroke-linejoin="round"/>
<text x="${X + W}" y="${above.toFixed(1)}" text-anchor="end" class="i" font-size="17" font-weight="600">rewritten ${pct(curve[n], 1)}</text><text x="${X + W}" y="${below.toFixed(1)}" text-anchor="end" class="s" font-size="17">unchanged ${pct(control[n], 1)}</text>
<path d="M72 438H1128" stroke="#1C2736"/>
${stat(72, 'TAKE-UP', `${pct(score.before, 1)} → ${pct(score.after, 1)}`, 'unchanged text, rewritten text')}${stat(420, 'LIFT', points(score.lift), `90% of runs: ${(100 * score.lift_low).toFixed(1)} to ${(100 * score.lift_high).toFixed(1)}`)}${stat(780, 'PEOPLE AND ROUNDS', `${settings.personas} × ${n}`, `reactions: ${cut(settings.reactions, 26)}`)}
<text x="72" y="582" class="s" font-size="14">${xml(NOTE)}</text>${hash ? `<text x="1128" y="582" text-anchor="end" class="m" font-size="14">receipt ${xml(hash.slice(0, 16))}</text>` : ''}
</svg>`
}

// Text from a pull request goes into a comment: no markup, no mentions, no links, one line.
export const md = (s) => cut(String(s ?? ''), 220).replace(/[\\`*_{}[\]()#+!|<>~]/g, '\\$&').replace(/@/g, '@\u200b').replace(/https?:\/\//gi, '')
const STATUS = { number: 'figure not in the docs', absolute: 'promise not in the docs', contradicted: 'the docs say the opposite', unsupported: 'not in the docs' }
export function scorecardMarkdown(result, { title = 'Launch test', hash = '', runUrl = '', keyNote = '' } = {}) {
  const { score, audit, settings } = result, noted = audit.claims.filter((c) => c.status !== 'grounded')
  return [`### ${result.verdict === 'grounded' ? '✅' : '⛔'} ${md(title)}: ${audit.grounded} of ${audit.claims.length} claims grounded in the docs`, '',
    noted.length ? `| Claim | Finding |\n|---|---|\n${noted.slice(0, 12).map((c) => `| ${md(c.sentence)} | ${STATUS[c.status]}${settings.strict || c.status !== 'unsupported' ? '' : ' (note only)'} |`).join('\n')}${noted.length > 12 ? `\n\n…and ${noted.length - 12} more.` : ''}\n` : '',
    `| Stress test | |\n|---|---|\n| People and rounds | ${settings.personas} × ${settings.rounds}, reactions by ${md(settings.reactions)} |\n| Take-up, text as it is | ${pct(score.before, 1)} |\n| Take-up, rewritten at half time | ${pct(score.after, 1)} (${points(score.lift)}, 90% of runs ${(100 * score.lift_low).toFixed(1)} to ${(100 * score.lift_high).toFixed(1)}) |`, '',
    result.objections.length ? `**Skeptics said:** ${result.objections.map((o) => md(o.text)).join(' · ')}` : '',
    result.gaps.length ? `**The docs have no answer to:** ${result.gaps.map((g) => md(g.objection)).join(' · ')}` : '', '',
    `<sub>${NOTE}${hash ? ` Receipt \`${hash.slice(0, 32)}\`${runUrl ? ` ([run](${runUrl}))` : ''}.` : ''}${keyNote ? ` ${keyNote}` : ''}</sub>`].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n')
}
