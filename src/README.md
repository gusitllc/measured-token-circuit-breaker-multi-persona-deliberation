# Reference Implementation — Clean-Room, Illustrative Only

**Clean-room notice.** This directory is an independent, from-scratch illustration of the mechanism described in [`../DEFENSIVE-PUBLICATION.md`](../DEFENSIVE-PUBLICATION.md). It contains **no proprietary source**, **no provider SDK**, **no credentials**, and makes **no network calls**. It was written solely to make the disclosure enabling and reproducible. The single empirically-tuned production constant — the circuit-breaker token budget — is **not** reproduced here; it is a configurable default marked **[WITHHELD — trade secret]** in the disclosure, and the demo uses illustrative values.

## Run it

```bash
node example.js
```

Node 18+ (ESM). No install step — there are no dependencies. The run prints six scenarios and exits 0, exercising every terminal state.

## What it demonstrates

- **Concurrent top-N consultation** with an **independent per-consultation timeout** (`Promise.race`) that never throws — a failed or slow persona resolves to a zero-token record.
- **Measured-token metering**: the actual `promptTokens + completionTokens` reported per call are summed after the round.
- **The circuit breaker**: measured spend over the configured budget → synthesis is skipped and the best already-paid-for single answer is returned.
- **The degradation ladder**: `synthesized`, `circuitBroken`, `degradedSingle`, `synthesisError`, `totalFailure`, `badInput` — each a distinct trace state.
- **Injectability**: all model access is through a single injected `deps.runChatCompletion`; `stub-provider.js` is the offline adapter and is the only integration seam.

## Files

| File | Purpose |
|---|---|
| `core.js` | The orchestrator: `deliberate()`, `consultPersona()`, `synthesize()`, the `withDeadline` timeout, the breaker, the ladder, and `formatTraceForDisplay()`. Depends only on injected `deps`. |
| `stub-provider.js` | A deterministic, scriptable fake provider. Reports token counts the way a real bridge does (≈1 token / 4 chars); can simulate delay, failure, and runaway completions to exercise the breaker. |
| `example.js` | Six offline scenarios covering every terminal state, including a per-consultation timeout where one laggard is dropped and the round still completes. |
| `schema.sql` | The audit-ledger table (`ai.deliberation_traces`) with a partial index on `state='circuitBroken'` for cost forensics. |

## What is intentionally absent

Persona ranking, relevance modeling, real provider adapters, authentication, and the production token budget are **out of scope** — the disclosure does not claim ranking/relevance, and the provider is an injected seam by design. Wire a real `runChatCompletion` adapter to move from demo to service (see [`../docs/OPEN-SOURCE-APP.md`](../docs/OPEN-SOURCE-APP.md)).

Licensed AGPL-3.0-or-later OR commercial (Gus IT LLC, gus@gusit.de).