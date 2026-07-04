# Figures

Diagrams for *Parallel Multi-Persona Deliberation with a Measured-Token Circuit Breaker and Degrade-to-Best-Single*. All figures are Mermaid source so they render in any Markdown viewer and remain diff-able.

## Figure 1 — End-to-end control flow

The whole mechanism on one page: input guard, top-N selection, the concurrent proposer round, the measured-token meter, the circuit-breaker predicate, and the degradation ladder. Note that the breaker predicate is evaluated **before** the count-of-valid-answers branch — an over-budget round is cut regardless of how many personas answered.

```mermaid
flowchart TD
  A["deliberate(userMessage, rankedPersonas, options, deps)"] --> B{"valid input?"}
  B -- no --> Z0["state = badInput · success:false · 0 tokens"]
  B -- yes --> C["top-N = rankedPersonas.slice(0, maxPersonas)"]
  C --> D["Round 1: Promise.all( consultPersona per persona )"]
  D --> E["measuredTokens = Σ actual(promptTokens + completionTokens)"]
  E --> F{"measuredTokens > budget?"}
  F -- yes --> G["circuitBroken · skip synthesis · return best already-paid-for single"]
  F -- no --> H{"# valid answers"}
  H -- 0 --> I["totalFailure · success:false"]
  H -- 1 --> J["degradedSingle · return survivor · no synthesis"]
  H -- ">=2" --> K["synthesize(valid)"]
  K --> L{"synthesis error?"}
  L -- yes --> M["synthesisError · return best single"]
  L -- no --> N["synthesized · return fused answer"]
```

## Figure 2 — Concurrent round with independent per-consultation deadlines

Each consultation races the model call against its own timer. A timeout resolves to a zero-token structured record, so `Promise.all` never short-circuits and the token ledger is always complete. The finance persona below is dropped by its own deadline while legal and ops complete normally.

```mermaid
sequenceDiagram
  participant O as Orchestrator
  participant P1 as consult(legal)
  participant P2 as consult(finance)
  participant P3 as consult(ops)
  participant B as runChatCompletion (injected)
  O->>P1: race(call, deadline t1)
  O->>P2: race(call, deadline t2)
  O->>P3: race(call, deadline t3)
  P1->>B: call
  P3->>B: call
  B-->>P1: {text, promptTokens, completionTokens}
  Note over P2: deadline fires before provider replies
  P2-->>O: {response:null, error:"timeout", tokens:0}
  B-->>P3: {text, promptTokens, completionTokens}
  P1-->>O: {response, tokens: pt+ct}
  P3-->>O: {response, tokens: pt+ct}
  O->>O: measuredTokens = Σ rows.tokens
```

## Figure 3 — The measured-token cut (novelty)

The narrow inventive step, isolated: the decision is taken *after* the actual token counts are known and *before* the synthesis call is issued. Contrast with pre-flight estimation, which must guess completion length before any call.

```mermaid
flowchart LR
  R["Round 1 complete · ACTUAL tokens known"] --> S["measuredTokens = Σ tokens"]
  S --> T{"measuredTokens > budget?"}
  T -- "yes" --> U["synthesis call NOT issued"] --> V["finalResponse = valid[0] · deliberated=false · circuitBroken"]
  T -- "no" --> W["proceed to synthesis / ladder"]
```

## Figure 4 — Degradation ladder as a state machine

Every round terminates in exactly one typed state. Only `totalFailure` and `badInput` are non-success; the three degraded states (`circuitBroken`, `degradedSingle`, `synthesisError`) all still return a real expert answer.

```mermaid
stateDiagram-v2
  [*] --> Round1
  Round1 --> circuitBroken: measured > budget
  Round1 --> totalFailure: 0 valid
  Round1 --> degradedSingle: exactly 1 valid
  Round1 --> synthesis: >= 2 valid
  synthesis --> synthesisError: synth failed/timed out
  synthesis --> synthesized: synth ok
  circuitBroken --> [*]
  totalFailure --> [*]
  degradedSingle --> [*]
  synthesisError --> [*]
  synthesized --> [*]
```

## Figure 5 — Audit ledger and cost forensics

The per-round trace is persisted and indexed by terminal state, turning the mechanism's own decisions into a queryable cost-forensics dataset.

```mermaid
flowchart TD
  T["trace {state, consultations[], measured_tokens, budget}"] --> DB["ai.deliberation_traces"]
  DB --> Q1["WHERE state='circuitBroken' → cost regressions"]
  DB --> Q2["per-persona tokens → identify token offenders"]
  DB --> Q3["state distribution → synthesizer vs proposer health"]
```

Together the figures show the same measured-token signal driving three things: the deterministic synthesis cut (Fig. 3), the choice of terminal state (Fig. 4), and the forensic record (Fig. 5) — all downstream of a single, always-completing concurrent round (Fig. 2) inside one bounded control flow (Fig. 1).