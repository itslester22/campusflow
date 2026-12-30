// Standalone controlled-run harness. Not connected to Firebase; writes only research outputs.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cpus, platform, release } from 'node:os'
import ts from 'typescript'

// Compile the exact shared app solver in memory (no separate benchmark algorithm).
const source = readFileSync(new URL('../shared/scheduling.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { solveSchedule, validSolution } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
const seed = Number(process.env.SCHEDULE_SEED || 20261009) >>> 0
const repetitions = Number(process.env.SCHEDULE_REPETITIONS || 1)
const maxMs = Number(process.env.SCHEDULE_MAX_MS || 1500)
if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 10 || !Number.isFinite(maxMs) || maxMs < 1 || maxMs > 60000) throw new Error('Use 1–10 repetitions and a 1–60000 ms search limit.')
function random(seed) { let state = seed >>> 0; return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296 } }
function shuffle(items, rng) { const result = items.slice(); for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [result[i], result[j]] = [result[j], result[i]] } return result }
function instance(count, proportion, instanceSeed) {
  const rng = random(instanceSeed || 1)
  const slots = Array.from({ length: 8 }, (_, i) => ({ date: '2026-10-09', start: 480 + Math.floor(i / 2) * 60, end: 540 + Math.floor(i / 2) * 60, venue: `Venue ${i % 2 + 1}`, resources: [] }))
  const sharing = Math.round(count * proportion)
  const indices = new Set(shuffle(Array.from({ length: count }, (_, i) => i), rng).slice(0, sharing))
  const events = Array.from({ length: count }, (_, i) => ({ id: `event-${i}`, title: `Synthetic event ${i + 1}`, level: i === 0 ? 1 : i === 1 ? 2 : 3, domain: shuffle(slots, rng).map((s) => ({ ...s, resources: indices.has(i) ? ['shared-equipment'] : [] })) }))
  // Reserve upper tiers identically for a paired comparison; skip venue clashes.
  events[0].fixed = events[0].domain[0]
  events[1].fixed = events[1].domain.find((s) => s.start !== events[0].fixed.start)
  return { problem: { academicStart: 480, academicEnd: 720, events }, sharing }
}
const rows = [], instances = []
// Warm both implementations on the same input; these runs are not observations.
const warm = instance(4, .25, seed).problem
for (let i = 0; i < 5; i++) for (const a of ['chronological', 'heuristic']) solveSchedule(warm, a)
for (const [densityIndex, count] of [4, 6, 8].entries()) for (const [conflictIndex, proportion] of [.25, .5, .75].entries()) {
  for (let trial = 0; trial < 30; trial++) {
    const id = `${densityIndex}-${conflictIndex}-${trial}`
    const instanceSeed = (seed + densityIndex * 10000 + conflictIndex * 100 + trial) >>> 0
    const { problem, sharing } = instance(count, proportion, instanceSeed)
    instances.push({ id, seed: instanceSeed, problem })
    for (let repeat = 0; repeat < repetitions; repeat++) {
      const pair = []
      // Counterbalance ordering to reduce warm-cache / first-run bias.
      for (const algorithm of (trial + repeat) % 2 ? ['heuristic', 'chronological'] : ['chronological', 'heuristic']) {
        const cpu = process.cpuUsage()
        const result = solveSchedule(problem, algorithm, { maxMs, maxNodes: 1_000_000 })
        const used = process.cpuUsage(cpu)
        const correct = result.status === 'solved' ? validSolution(problem, result) : null
        if (correct === false) throw new Error(`Invalid solution: ${id}, ${algorithm}`)
        const row = { id, repeat, seed: instanceSeed, density: ['low', 'medium', 'high'][densityIndex], eventCount: count, densityRatio: count / 8, conflict: ['low', 'medium', 'high'][conflictIndex], sharingProportion: sharing / count, algorithm, status: result.status, elapsedMs: result.metrics.elapsedMs, cpuMs: (used.user + used.system) / 1000, nodes: result.metrics.nodes, backtracks: result.metrics.backtracks, checks: result.metrics.checks, pruned: result.metrics.pruned, validSolution: correct }
        rows.push(row); pair.push(row)
      }
      if (pair.every((r) => r.status !== 'limit') && pair[0].status !== pair[1].status) throw new Error(`Feasibility disagreement on fixed upper-tier input ${id}`)
    }
  }
  console.log(`Completed ${['low', 'medium', 'high'][densityIndex]} density / ${['low', 'medium', 'high'][conflictIndex]} conflict`)
}
const directory = join('output', 'scheduling', new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(directory, { recursive: true })
writeFileSync(join(directory, 'instances.json'), JSON.stringify(instances, null, 2))
writeFileSync(join(directory, 'results.json'), JSON.stringify({ metadata: { seed, repetitions, maxMs, node: process.version, platform: platform(), osRelease: release(), cpu: cpus()[0]?.model, recordedAt: new Date().toISOString(), note: 'Generated experimental data; not historical campus records or stakeholder validation. Official inference requires a controlled machine and approved factors.' }, rows }, null, 2))
const columns = Object.keys(rows[0])
writeFileSync(join(directory, 'results.csv'), [columns.join(','), ...rows.map((r) => columns.map((k) => r[k] ?? '').join(','))].join('\n'))
console.log(`${instances.length} unique instances, ${rows.length} algorithm runs; ${rows.filter((r) => r.status === 'limit').length} inconclusive. Saved to ${directory}`)
