# Measured-Token Circuit Breaker for Multi-Persona Deliberation

**Public prior art — defensive publication.** This repository discloses, with a dated public timestamp and an enabling clean-room reference implementation, a mixture-of-agents orchestration mechanism so that the technique remains free for everyone to use and **cannot be captured by a later patent**.

> **Mechanism in one sentence:** consult the top-N ranked personas concurrently under independent timeouts, then meter the **actual tokens the round already consumed** and — if over a configured budget — **deterministically skip the expensive synthesis stage and return the best answer you already paid for**, tagging every outcome with a distinct, auditable state.

## Why this exists

Mixture-of-agents (MoA), LLM-Blender, and AutoGen all fan out to several model calls and then run a **synthesis/fusion** step that is usually the most expensive call in the pipeline — and they run it **unconditionally**. The frameworks that *do* try to control cost either estimate tokens *before* the calls (blind to runaway completions and to which agents failed) or rate-limit at the request boundary (deny the whole request, discard work). 

This disclosure documents the missing middle: a control taken **after** the parallel round and **before** synthesis, driven by the round's **measured** token consumption, that cuts the synthesis stage while **preserving** the work already bought. It is published defensively to keep that step in the public domain.

## What's disclosed

- **`DEFENSIVE-PUBLICATION.md`** — the full ~5,000-word technical disclosure: mechanism, data model, worked example, prior-art delta, and prior-art claims (1 independent + 16 dependent/prose). Read this first.
- **`docs/FIGURES.md`** — five Mermaid diagrams (control flow, concurrent round, the measured-token cut, the degradation state machine, cost forensics).
- **`docs/PRIOR-ART.md`** — real references (MoA, LLM-Blender, AutoGen, Self-Consistency, the Circuit Breaker pattern, rate limiting), a delta table, and the honest novelty nub.
- **`docs/OPEN-SOURCE-APP.md`** — how the reference maps to a small open-source HTTP service and a Kubernetes/AKS deployment.
- **`src/`** — a clean-room, dependency-free, **offline-runnable** Node.js (ESM) reference. No provider SDK, no credentials, no network.

## The novelty, precisely

Everything individually is old — parallel fan-out, ranking, fusion, per-call timeouts, circuit breakers, audit logs. The **one novel combination** claimed as prior art is:

> summing the **actual provider-reported prompt+completion tokens** of a completed concurrent proposer round, comparing that measured integer against a configured budget, and on breach **skipping the synthesis stage and returning the highest-ranked already-produced answer**, with a distinct terminal state per outcome.

Ranking and relevance modeling are **expressly not claimed**.

## Run the reference (offline, ~2 seconds)

```bash
cd src
node example.js
```

You'll see all six terminal states exercised with a deterministic, scripted provider stub — no API key, no network:

- `synthesized` — happy path, two or more answers fused;
- `circuitBroken` — one runaway completion blows the budget → best single answer, synthesis skipped;
- `degradedSingle` — only one persona survived → returned without synthesis;
- `synthesisError` — synthesizer timed out → fall back to best single;
- `totalFailure` — everyone failed → structured failure;
- plus a **per-consultation timeout** where one slow persona is dropped and the round proceeds.

The single empirically-tuned production constant — the token budget that trips the breaker — is represented as a configurable default and marked **[WITHHELD — trade secret]**; the demo uses illustrative values.

## Files

| Path | What |
|---|---|
| `DEFENSIVE-PUBLICATION.md` | The dated disclosure + claims |
| `docs/FIGURES.md` | Mermaid diagrams |
| `docs/PRIOR-ART.md` | References + delta + novelty nub |
| `docs/OPEN-SOURCE-APP.md` | App + deployment sketch |
| `src/core.js` | Orchestrator, circuit breaker, degradation ladder |
| `src/stub-provider.js` | Injectable deterministic fake provider |
| `src/example.js` | Six offline scenarios |
| `src/schema.sql` | Audit-ledger schema |

## License

Dual-licensed: **AGPL-3.0-or-later OR commercial**.

- Use, study, modify, and redistribute freely under **AGPL-3.0-or-later**. Network use of a modified version obliges you to offer its source, per the AGPL.
- A **commercial license** (for use without AGPL obligations) is available from **Gus IT LLC** (Florida, USA). Contact: **gus@gusit.de**.

The disclosure itself is published as prior art; the license governs the reference code.

---

*Author: Gustavo Assuncao, PhD · Publisher: Gus IT LLC (Florida, USA) · Published 2026-07-03.*