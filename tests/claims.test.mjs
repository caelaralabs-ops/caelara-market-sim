import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { auditClaimGrounding, buildGraph, claimsOf, quantities } from '../src/claim-gate.mjs'
import { KnowledgeGraph, readDocs } from '../src/knowledge-graph.mjs'

const root = new URL('../examples/parcel/', import.meta.url), docs = [{ path: 'README.md', text: readFileSync(new URL('README.md', root), 'utf8') }], graph = buildGraph(docs)
const status = (text) => auditClaimGrounding({ text, graph }).claims[0]?.status

describe('claim gate', () => {
  it.each(['Parcel is a job queue for Node that stores its jobs in one SQLite file.', 'There is no server to run.', 'A laptop handled 4,000 jobs per second in our benchmark.', 'Job payloads are limited to 64 KB.', 'It does not work across several machines.', 'MIT licensed, and your jobs stay on your own disk.', 'It needs Node 22 or later.'])('accepts what the docs say: %s', (t) => expect(status(t)).toBe('grounded'))
  it.each([['It handles 40,000 jobs per second.', 'number'], ['Payloads can be 64 MB.', 'number'], ['It works across several machines.', 'contradicted'], ['It is the fastest job queue for Node.', 'absolute'], ['A zero latency job queue for Node.', 'absolute'], ['It has a web dashboard with alerts.', 'unsupported'], ['Jobs are encrypted at rest with AES.', 'unsupported']])('refuses %s', (t, s) => expect(status(t)).toBe(s))
  it('a denial counts only for its own clause', () => expect(status('It stores its jobs in one SQLite file.')).toBe('grounded'))
  it('leaves questions, code and headings alone', () => expect(claimsOf('# The fastest queue\n\nWho needs 90 servers?\n\n```\nnpm install 9000\n```\n')).toEqual([]))
  it('free prose stops only on figures, promises and contradictions', () => {
    const a = auditClaimGrounding({ text: 'Renames the helper in the settings module.\n\nNow 50% faster.', graph, strict: false })
    expect(a.claims.map((c) => c.status)).toEqual(['unsupported', 'number']); expect(a.refused).toHaveLength(1)
  })
  it('with no documentation nothing is grounded', () => expect(auditClaimGrounding({ text: 'It stores 5 jobs.', graph: buildGraph([]) }).ok).toBe(false))
  it('reads figures with their unit and skips issue numbers, dates and versions', () => expect(quantities('Fixes #12 on 2026-01-02 in v1.2.3: 1,500 jobs, 20%').map((q) => [q.n, q.unit])).toEqual([['1500', 'job'], ['20', '%']]))
})
describe('knowledge graph', () => {
  const kg = new KnowledgeGraph(docs)
  it('finds by words and brings the limits of the section along', () => { const hits = kg.search('payload size'); expect(hits[0].text).toMatch(/64 KB/); expect(kg.search('speed benchmark laptop')[0].text).toMatch(/4,000/) })
  it('is typed, and search text cannot break the query', () => { expect(kg.stats()).toMatchObject({ Document: 1, Code: 1 }); expect(() => kg.search('" OR 1=1 NEAR( *')).not.toThrow() })
  it('does not use the checked file as its own evidence', () => expect(readDocs(new URL('../examples/parcel', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), { exclude: ['LAUNCH.md'] }).map((d) => d.path)).toEqual(['README.md']))
})
