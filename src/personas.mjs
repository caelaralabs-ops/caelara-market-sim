// Made-up people for a launch test, the same ones for the same seed. No real person, handle or company is in here.
// Also the objections they can raise, with the words that show a text or a document speaks to one.
import { draw } from './simulator.mjs'

export const OBJECTIONS = {
  proof: { text: 'Nothing here shows me that it works.', re: /\b(tests?|tested|benchmarks?|measured|verif(?:y|ied|iable)|examples?|demo|reproduc\w+|case stud\w+)\b/i },
  setup: { text: 'I cannot tell how much work it is to set up.', re: /\b(install|npx|npm|pip|brew|docker|quick ?start|one command|get(?:ting)? started|no (?:sign-?up|account|config\w*|server|install\w*))\b/i },
  lock_in: { text: 'I would depend on you, and I see no way out.', re: /\b(open[- ]source|MIT|Apache|BSD|licen[cs]e|self-?host\w*|export|own (?:server|data)|fork|standard formats?)\b/i },
  security: { text: 'I do not know what it can reach or what happens when it goes wrong.', re: /\b(permissions?|scoped?|sandbox\w*|sign(?:ed|ature)|encrypt\w*|secrets?|tokens?|vulnerab\w+|threat|read-only|auth\w*)\b/i },
  privacy: { text: 'It does not say what data leaves my machine.', re: /\b(privacy|telemetry|stores?|stored|collects?|personal data|local(?:ly)?|leaves? your|offline|retention)\b/i },
  limits: { text: 'It names no limits, so I expect to find them myself.', re: /\b(limits?|limitations?|does not|cannot|only|known issues?|not supported|caveats?|at most|up to|experimental|beta)\b/i },
  compatibility: { text: 'I cannot tell whether it fits what we already run.', re: /\b(node|python|deno|bun|browsers?|linux|macos|windows|versions?|works with|supports?|compatib\w+|integrat\w+|requires?)\b/i },
  performance: { text: 'I want to know what it adds in time and load.', re: /\b(\d[\d.,]*\s?(?:ms|s|seconds?|MB|KB|GB|req\/s|rps)|latency|overhead|throughput|benchmarks?)\b/i },
  maintenance: { text: 'Who keeps this alive in a year?', re: /\b(maintain\w*|release[sd]?|changelog|support\w*|roadmap|contribut\w+|semver|security polic\w+)\b/i },
  audience: { text: 'I cannot see that this is meant for somebody like me.', re: /\b(for (?:teams|developers|engineers|maintainers|people|companies|studios|anyone|designers|founders)|built for|made for|if you|helps you|lets you)\b/i },
  hype: { text: 'It sounds like marketing, so I stop reading.', re: null },
  unbacked: { text: 'It claims something its own documentation does not say.', re: null },
}
const SEGMENTS = {
  builder: { share: 0.4, label: 'Hands-on builders', channels: { feed: 0.6, repo: 0.8, community: 0.6 }, roles: ['engineer who tries new tools on Friday afternoons', 'open-source maintainer with a full inbox', 'full-stack developer at a small startup', 'data engineer who automates everything twice', 'student who builds in public'], worry: { setup: 0.7, compatibility: 0.55, limits: 0.4, maintenance: 0.45, proof: 0.4, performance: 0.35 } },
  lead: { share: 0.25, label: 'Team leads', channels: { feed: 0.5, repo: 0.4, community: 0.35 }, roles: ['engineering manager with two open positions', 'platform lead who says no more often than yes', 'product lead with a launch next month', 'head of a five-person studio'], worry: { maintenance: 0.65, lock_in: 0.6, setup: 0.5, audience: 0.5, proof: 0.5, compatibility: 0.45 } },
  reviewer: { share: 0.15, label: 'Security and compliance reviewers', channels: { feed: 0.25, repo: 0.5, community: 0.2 }, roles: ['security engineer who reads the permissions first', 'compliance officer who has to file the answer', 'privacy lead at a health company'], worry: { security: 0.8, privacy: 0.75, limits: 0.5, maintenance: 0.45, proof: 0.45 } },
  red_team: { share: 0.2, label: 'Adversarial skeptics', channels: { feed: 0.6, repo: 0.7, community: 0.7 }, roles: ['principal engineer known for blunt design reviews', 'consultant who gets paid to find the catch', 'maintainer who closes promotional pull requests on sight', 'researcher who takes vendor claims apart'], worry: { proof: 0.85, limits: 0.8, lock_in: 0.7, performance: 0.65, security: 0.7, maintenance: 0.6 } },
}
export const LABELS = Object.fromEntries(Object.entries(SEGMENTS).map(([k, v]) => [k, v.label]))
export const REACH = { feed: 0.14, repo: 0.12, community: 0.08 }
const TEMPER = [['curious and quick to try things', 0.25], ['practical and short of time', 0.5], ['sceptical, and polite about it', 0.7], ['tired of being sold to', 0.85]]
/** n people: 40% builders, 25% leads, 15% reviewers and the rest skeptics, mixed so that everybody knows some of each. */
export function makePersonas(n = 50, seed = 1) {
  if (!(Number.isInteger(n) && n >= 10 && n <= 500)) throw new Error('personas must be a whole number from 10 to 500')
  const keys = Object.keys(SEGMENTS), count = keys.map((k) => Math.floor(SEGMENTS[k].share * n)); count[3] += n - count.reduce((a, b) => a + b, 0)
  let at = 0
  const near = (x, d) => Math.round(Math.min(1, Math.max(0, x + (draw(seed, at++, 1, 31) * 2 - 1) * d)) * 100) / 100
  const people = keys.flatMap((segment, s) => Array.from({ length: count[s] }, (_, i) => {
    const d = SEGMENTS[segment], [temper, sk] = segment === 'red_team' ? ['adversarial: looks for the weakest claim and says so', 0.95] : TEMPER[Math.floor(draw(seed, s, i, 32) * 4)]
    return { id: `${segment}-${String(i + 1).padStart(2, '0')}`, segment, role: d.roles[i % d.roles.length], temper, skepticism: near(sk, 0.08), influence: near(segment === 'red_team' ? 0.7 : 0.5, 0.3), channels: Object.fromEntries(Object.entries(d.channels).map(([c, v]) => [c, near(v, 0.2)])), worries: Object.fromEntries(Object.entries(d.worry).map(([c, v]) => [c, near(v, 0.25)])) }
  }))
  return people.map((p, i) => [draw(seed, i, 2, 33), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p)
}
