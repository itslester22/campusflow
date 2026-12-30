# Proposal scheduling implementation

Source: `Chapter123_PROPOSAL.pdf`, pp. 17–26 (model/solver), 27–30 (270-instance experiment), 32–33 (statistical treatment). This implements the scheduling algorithms, not the alternative weighted/other approaches discussed in related literature. Statistical hypothesis tests belong to research analysis, not event scheduling.

## App workflow

Management/System → **Event scheduling** now presents a month-based event checklist and one **Find a schedule** action. The server generates alternatives automatically, preserving each selected event's day, venue and duration. It tries 30-minute start increments within the visible search hours (default 7 AM–9 PM), also retaining the original start if it fits. Matching-venue bookings on those dates are fetched again on the server and fixed when unselected. If the current times already work, they are preserved. The result shows current versus suggested times; algorithm metrics and export are collapsed under Technical details. Saved suggestions retain old proposals too. Both algorithms execute on the authenticated server and inputs, source snapshots and measured results are saved in the private `schedulingPlans` collection. Existing calendar, registration and attendance records are deliberately untouched. Review and use the existing event editor to publish approved changes; there is no automatic publish step.

The assistant checks only the authorized event catalog (organization + global for officers, all events for Super Admin). It does not claim campus-wide venue availability for an organization officer. It models venue conflicts only; equipment/participant availability is not inferred. Fixed bookings may extend beyond search hours; the allowed hours constrain movable candidate domains, not those existing reservations. Invalid or relevant multi-day bookings must be corrected rather than silently ignored. Limit: 20 selected events, 40 total relevant events. The original explicit-domain solve endpoint remains compatible with prior tests and research tools, but its manual tuple editor is no longer the everyday UI.

Organization admins and officers with `editEvent` may plan with their organization and global events. Global reservations are reconstructed and locked by the server. Only the Super Admin can classify a proposal event as college council or central; classification is a planning input, not a new user permission or an assertion of OSAS approval. Organization and global access are rechecked on every API request. Plan retrieval is owner-only. Client Firestore writes/reads remain default-denied; authenticated server endpoints are the only access path.

## Exact model and boundaries

- Variables: included existing events. Domains: explicitly supplied single-day `(date, start, end, venue, exclusive-resource set)` options, maximum 120/event, 40 events/plan.
- Unary constraints: complete interval within supplied academic hours. Those hours are not an official imported institutional timetable.
- Binary constraints: half-open intervals `[start,end)` may not overlap at the same normalized venue or using the same normalized exclusive resource. Touching end/start boundaries are legal. Matching ignores case, leading/trailing and repeated whitespace.
- Required reservations are fixed first. Then governance tiers 1, 2, 3 are solved in order. Each complete higher-tier assignment is frozen before lower-tier search. This is an explicit operationalization of the paper's strict override rule. Higher-tier reservations can be specified to make a comparison use exactly the same commitments. Failure at a lower tier is **relative to fixed higher-tier choices**, not a proof that every possible higher-tier arrangement fails. LCV measures impact inside the current tier; it cannot trade away higher-tier priority.
- Multi-day events must first be split into daily events. Only included events are checked: not undisclosed bookings, meetings, attendance sessions, participant conflicts, building aliases, venue capacities, consumable quantities or official academic calendars. Resource names must represent actual exclusive units. Proposals are not certified campus-wide approvals.
- Standard chronological search uses input order within each governance tier and candidate order. Heuristic search uses MRV, LCV and initial/after-assignment AC-3; domains are copied for correct rollback. Both share exactly the same constraints and hard hierarchy.
- A search budget stops runaway work. `limit` is unknown feasibility, never unsatisfiable. App budget: 1.5 seconds and 100,000 explored nodes per solver. A larger offline budget is configurable.

## Metrics

`nodes`: consistent partial assignments attempted. `backtracks`: such assignments removed after a failed subtree (not after interruption). `checks`: binary compatibility evaluations, including heuristics. `pruned`: values removed during unary/hierarchy filtering and AC-3 over the whole search, including branches later restored; it is not unique domain reduction. `elapsedMs`: high-resolution wall time within the solver (excluding input validation/network/database). `cpuMs`: process CPU used around the solver call, including input validation; server concurrency can add noise. Do not treat hosted app timings as controlled experimental results.

Paper node-reduction metric: `100 * (baseline nodes - heuristic nodes) / baseline nodes`; undefined for zero baseline or incomplete comparisons, and can be negative. It measures the combined heuristics, not an isolated causal effect of AC-3 alone.

## Reproducible experimental harness

1. `npm test` validates known satisfiable/unsatisfiable cases, hierarchy, domain restoration, MRV/LCV/AC-3 and exhaustive small-case agreement.
2. `npm run benchmark:scheduling` generates 30 unique seeded instances in each of 9 conditions (270 instances), running both algorithms on the same instance. Outputs: timestamped `output/scheduling/.../instances.json`, `results.json` and `results.csv`. Nothing is written to Firebase.
3. Initial factor definition: 4/6/8 events compete for 2 venues × 4 one-hour slots. Conflict manipulation: approximately 25/50/75% of events share one exclusive resource; actual proportions are exported. Upper-tier assignments are reserved identically for fair comparison. Domain ordering and reservations vary with seed. These are explicit initial experimental parameters, not institutionally validated low/medium/high thresholds; confirm them with the adviser/OSAS and scale further if needed.
4. Environment variables: `SCHEDULE_SEED` (default 20261009), `SCHEDULE_REPETITIONS` (1–10; default 1), `SCHEDULE_MAX_MS` (1–60000; default 1500). Repetitions are repeated measurements, NOT additional independent instances. Order is counterbalanced and warm-up observations excluded. Hardware/Node/OS/budgets are recorded. Raw timeouts remain in exports; correct errors/rerun affected instances rather than silently dropping them.
5. Before official research trials, use the paper's isolated controlled machine, settle factor definitions, preserve input files and record methodology changes. A development smoke run is not the completed thesis study.

The paper also specifies SciPy Shapiro–Wilk checks; paired t-test/Wilcoxon for H1; Pearson/Spearman for H2; independent t-test/Mann–Whitney for H3; descriptive statistics, weighted Likert means and Cronbach alpha. These require actual valid research observations/questionnaires and assumption checks. They must not be substituted with fabricated app statistics. Use `scripts/analyze-scheduling.py` for the paired experiment measurements; stakeholder H3/reliability remain dependent on a reviewed questionnaire and collected responses.

## Code map

- `shared/scheduling.ts`: pure custom CSP solver and validator used by the app and harness.
- `api/scheduling.ts`: authenticated catalog, solve, persistence, retrieval; no calendar mutation.
- `src/features/scheduling/`: shared responsive planning UI.
- `tests/scheduling.test.ts`: correctness cases and exhaustive reference comparison.
- `ALGORITHMS_EXPLAINED.txt`: short plain-language defense guide.
