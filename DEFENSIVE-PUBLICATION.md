# Parallel Multi-Persona Deliberation with a Measured-Token Circuit Breaker and Degrade-to-Best-Single

### A mixture-of-agents orchestrator that meters ACTUAL consumed tokens mid-pipeline to deterministically skip the synthesis stage and return the best already-paid-for single answer — with a layered degradation ladder and a full per-persona audit trace.

| | |
|---|---|
| **Document type** | Technical Defensive Publication (public prior art) |
| **Title** | Parallel Multi-Persona Deliberation with a Measured-Token Circuit Breaker and Degrade-to-Best-Single |
| **Author** | Gustavo Assuncao, PhD |
| **Publisher** | Gus IT LLC (Florida, USA) |
| **Publication date** | 2026-07-03 |
| **Version** | 1.0 |
| **Classification** | Public |
| **License** | AGPL-3.0-or-later + commercial (Gus IT LLC) |
| **Deposit channel** | Public Git repository; archival copy lodged with a defensive-publication service |
| **Field** | OS-kernel / multi-agent synthesis / LLM orchestration cost control |

## Abstract

This document discloses, as public prior art, an orchestration mechanism that consults the top-N ranked personas (or agents) of a multi-agent AI system **concurrently**, and then decides whether to execute a costly downstream **synthesis** stage on the basis of the **actual number of prompt and completion tokens the parallel round has already consumed** — a quantity measured *after* the calls return, not estimated before they are issued. Each per-persona consultation runs under an independent `Promise.race` deadline; a failed or timed-out consultation resolves to a structured, zero-token record rather than throwing, so the orchestrator can always compute a complete per-persona ledger. Once the round completes, the orchestrator sums the measured tokens and compares them against a configurable budget. If the measured spend exceeds the budget, a **circuit breaker** trips: the orchestrator **skips synthesis entirely** and returns the **best already-paid-for single answer**, tagging the audit trace `circuitBroken`. Where the breaker does not trip, a **layered degradation ladder** governs the remaining cases — zero valid answers, exactly one valid answer, and synthesis failure — each producing a **distinct, machine-readable trace state**. The novelty over the mixture-of-agents (MoA), LLM-Blender, and multi-agent-conversation art is the **mid-pipeline metering of consumed tokens used to deterministically cut the synthesis stage**; the frameworks in the prior art budget at the *request* boundary or not at all. A clean-room, dependency-free, offline-runnable reference implementation accompanies this disclosure.

---

## 1. Executive Summary

### 1.1 Thesis

Mixture-of-agents pipelines have a well-known cost pathology: they pay for *N* parallel "proposer" model calls and then pay **again** for an "aggregator" (synthesis) call over the *N* answers. The synthesis call is frequently the single most expensive step, because its prompt contains the concatenation of every proposer's full output. The prior-art frameworks treat this cost as fixed structure — synthesis always runs — or they attempt to bound cost *before* any call is issued, using a pre-flight **estimate** of how many tokens the round will consume. Pre-flight estimation is systematically wrong for LLMs: completion length is not knowable in advance, a single verbose or looping proposer can consume an order of magnitude more tokens than its siblings, and the estimate cannot see a proposer that failed or timed out and therefore contributed nothing.

The mechanism disclosed here inverts the control point. It lets the parallel proposer round **run to completion**, reads the **actual, provider-reported** prompt-plus-completion token counts of the calls that were just paid for, sums them, and only *then* decides whether the pipeline can afford the synthesis stage. If the already-incurred spend is over budget, the synthesis stage — the marginal, not-yet-incurred cost — is **deterministically skipped**, and the orchestrator returns the best answer it has already bought. The decision is a pure comparison of a measured integer against a configured budget; it is reproducible, explainable, and requires no model call of its own.

This converts an open-ended, cost-unbounded MoA pipeline into one with a **hard, deterministic ceiling on the marginal synthesis spend**, while degrading to a genuinely useful output (the best single expert answer) rather than to an error. The same measured-token signal, the same parallel round, and the same trace substrate also power a **layered degradation ladder** that gives every failure mode a distinct, auditable terminal state.

### 1.2 Contributions

This disclosure contributes, and places into the public domain as prior art, the following:

1. **Mid-pipeline measured-token circuit breaker.** A control that reads the *actual consumed* prompt+completion tokens of a completed parallel model round and, on a budget breach, skips the downstream synthesis stage deterministically — as opposed to pre-flight token estimation or request-boundary rate limiting.

2. **Degrade-to-best-already-paid-for-single.** On a breaker trip (or on synthesis failure), the orchestrator returns the best answer already produced by the parallel round, so the tokens already spent are never wasted and the user still receives a coherent expert answer.

3. **Layered degradation ladder with distinct trace states.** A single ordered decision structure that maps each outcome — full synthesis, circuit break, single-survivor degrade, synthesis error, total failure, bad input — to a **distinct machine-readable state** on the audit trace, enabling downstream policy, alerting, and cost forensics to branch on *why* an answer was produced.

4. **Always-resolving per-consultation deadline.** Each concurrent consultation is wrapped in an independent `Promise.race` timeout and is guaranteed to resolve to a structured record (never throw), so a slow or failed proposer degrades the round without aborting it, and the token ledger is always complete.

5. **Per-persona audit ledger.** A full, persisted trace — per-persona tokens, latency, model, error, and response preview, plus the terminal degradation state and the measured-vs-budget totals — retained for audit and post-hoc cost analysis.

The **novelty nub** is contribution (1): metering *actual consumed* tokens *mid-pipeline* to gate the synthesis stage. Contributions (2)–(5) are the surrounding, enabling machinery, disclosed for completeness so that the whole mechanism is enabling and reproducible.

---

## 2. Problem and the Inadequacy of the Prior Art

### 2.1 The MoA cost pathology

A mixture-of-agents pipeline (Wang et al., "Mixture-of-Agents Enhances Large Language Model Capabilities", 2024) issues *N* proposer calls and one aggregator call. LLM-Blender (Jiang et al., 2023) similarly ranks and then fuses candidate generations with a trained fuser. AutoGen (Wu et al., 2023) and similar multi-agent-conversation frameworks orchestrate multiple agents that message one another and often a final agent that summarizes. In all of these, the fusion/synthesis/summary step is a first-class, always-executed part of the topology. Its cost is not merely additive; it is often dominant, because the aggregator prompt embeds the concatenation of every proposer's output, so its prompt-token count scales with *N* times the mean proposer completion length.

### 2.2 Why pre-flight budgeting fails

Cost-aware LLM systems that *do* budget generally do so at one of two boundaries, both upstream of the actual spend:

- **Request-boundary rate limiting / quota** (e.g., token-bucket limiters, per-tenant quotas). These cap *aggregate* throughput over a window; they do not decide *within a single pipeline* whether the next stage is affordable given what this pipeline has already spent. When the limiter denies, it denies the *whole* request, discarding work already paid for.
- **Pre-flight token estimation.** A planner estimates the tokens a round will consume (prompt length is known; completion length is guessed via a max-tokens cap or a heuristic) and refuses or trims *before* issuing calls. This is structurally blind to three facts that are only knowable after the fact: (a) actual completion length, which for LLMs is unbounded up to the cap and highly variable; (b) which proposers failed or timed out and thus consumed little or nothing; and (c) the true prompt tokenization as the provider counted it. An estimate that gates *before* the round cannot use the round's own outcome to protect the *next* stage.

Neither boundary provides what an MoA pipeline actually needs: a decision, taken **after** the expensive parallel round and **before** the expensive synthesis round, that uses the *measured* result of the first to protect the budget of the second — and that, when it cuts, still returns a useful answer rather than an error.

### 2.3 Why "just always synthesize" or "just fail" are both wrong

Two naive alternatives frame the gap:

- **Always synthesize.** Preserves quality on the happy path but has no cost ceiling; one runaway proposer forces an even larger aggregator prompt, compounding the overspend.
- **Fail on overspend.** Bounds cost but throws away every token already spent and returns nothing useful to the user, converting a cost event into an availability event.

The disclosed mechanism occupies the missing middle: **bound the marginal synthesis cost deterministically, and salvage the already-incurred proposer spend by returning its best product.** This is the degrade-to-best-already-paid-for-single behavior.

---

## 3. The Mechanism in Detail

### 3.1 Inputs and topology

The orchestrator entry point, `deliberate(userMessage, rankedPersonas, options, deps)`, takes: the user's message; a list of personas (agents) **already ranked best-first** by an upstream relevance/attention ranker (the ranking itself is out of scope and is not claimed); a configuration object; and an injected dependency bundle whose only required member is `runChatCompletion` — the platform's single LLM bridge. All model access is via that injected function; the orchestrator embeds no provider SDK, no credential, and no model identifier beyond configurable defaults.

The orchestrator selects the **top-N** personas (`config.maxPersonas`) by slicing the pre-ranked list. This top-N cut is what makes the parallel round bounded in fan-out and makes "the best already-paid-for single answer" well-defined: because the list is pre-ranked, valid[0] after filtering is the highest-ranked surviving answer.

```mermaid
flowchart TD
  A["deliberate(userMessage, rankedPersonas, options, deps)"] --> B{"valid input?"}
  B -- no --> Z0["state = badInput\nsuccess:false"]
  B -- yes --> C["select top-N = rankedPersonas.slice(0, maxPersonas)"]
  C --> D["Round 1: Promise.all( consultPersona per persona )"]
  D --> E["measuredTokens = sum(actual prompt+completion tokens)"]
  E --> F{"measuredTokens > budget?"}
  F -- yes --> G["CIRCUIT BREAKER\nskip synthesis\nreturn best already-paid-for single\nstate = circuitBroken"]
  F -- no --> H{"how many valid answers?"}
  H -- 0 --> I["state = totalFailure\nsuccess:false"]
  H -- 1 --> J["state = degradedSingle\nreturn the survivor\nno synthesis"]
  H -- ">=2" --> K["synthesize(valid answers)"]
  K --> L{"synthesis error?"}
  L -- yes --> M["state = synthesisError\nreturn best single"]
  L -- no --> N["state = synthesized\nreturn fused answer"]
```

### 3.2 The concurrent proposer round with per-consultation deadlines

The top-N personas are consulted in a single `Promise.all` over `consultPersona(...)`. Each `consultPersona` wraps the injected `runChatCompletion` call in `withDeadline(...)`, which is a `Promise.race` between the model call and a per-consultation timeout timer. Two properties are essential and are claimed:

1. **Independence.** Each consultation has its *own* deadline; a slow persona cannot delay the others beyond its own timeout, and the round proceeds as soon as the last non-timed-out call resolves.
2. **Always-resolve.** `consultPersona` catches every rejection (including its own timeout) and returns a **structured record** with `response: null`, `error: <message>`, and `tokens: 0`. It never throws. Consequently `Promise.all` never short-circuits on a single failure, and the orchestrator always obtains one ledger row per persona.

```mermaid
sequenceDiagram
  participant O as Orchestrator
  participant P1 as consultPersona(legal)
  participant P2 as consultPersona(finance)
  participant P3 as consultPersona(ops)
  participant B as runChatCompletion (injected)
  O->>P1: consult (deadline t1)
  O->>P2: consult (deadline t2)
  O->>P3: consult (deadline t3)
  P1->>B: call
  P2->>B: call
  P3->>B: call
  B-->>P1: {text, promptTokens, completionTokens}
  Note over P2: deadline fires first
  P2-->>O: {response:null, error:"Deliberation timeout", tokens:0}
  B-->>P3: {text, promptTokens, completionTokens}
  P1-->>O: {response, tokens: pt+ct}
  P3-->>O: {response, tokens: pt+ct}
  O->>O: measuredTokens = sum(all rows.tokens)
```

Each successful record carries `tokens = promptTokens + completionTokens`, where both are the **provider-reported** counts for that specific call. This is the measured quantity — the meter reading — that the breaker consumes. Failed/timed-out rows contribute `0`, which is correct: a call that produced no completion (and whose prompt may not have been billed) did not add to the marginal spend the breaker is protecting against.

### 3.3 Metering and the circuit-breaker decision

Immediately after the round, the orchestrator computes:

```
measuredTokens = consultations.reduce((sum, r) => sum + (r.tokens || 0), 0)
```

and evaluates the single breaker predicate:

```
if (measuredTokens > config.maxTotalTokens) { trip }
```

`config.maxTotalTokens` is the **budget**. Its production value is empirically tuned to the deployment's cost and latency envelope and is **[WITHHELD — trade secret]**; the mechanism is invariant to the specific number — what is claimed is the *comparison of measured consumed tokens against a configured budget, taken after the parallel round and before synthesis, to gate synthesis*. When the predicate is true, the orchestrator:

- sets `trace.state = circuitBroken` and records the reason;
- selects `best = valid[0]` (the highest-ranked surviving answer, because the input list was pre-ranked);
- returns that answer as `finalResponse`, with `deliberated: false` and `success: true`.

Crucially, the synthesis stage — an additional model call whose prompt would embed *all N* proposer outputs and therefore be the largest single call of the pipeline — is **never issued**. The breaker thus bounds the *marginal, not-yet-incurred* cost, not the already-sunk proposer cost. This is the deterministic cut.

```mermaid
flowchart LR
  R["Round 1 complete\n(actual tokens known)"] --> S["measuredTokens = Σ tokens"]
  S --> T{"measuredTokens > budget?"}
  T -- "yes (over budget)" --> U["DO NOT issue synthesis call"]
  U --> V["finalResponse = valid[0]\n(best already-paid-for)\ndeliberated=false\nstate=circuitBroken"]
  T -- "no (within budget)" --> W["proceed to degradation ladder\n/ synthesis"]
```

Two design points distinguish this from a rate limiter. First, the signal is *this pipeline's own* freshly-measured spend, not an account-wide window. Second, the action is *stage-selective* (skip synthesis) rather than request-fatal (deny), and it *preserves* the value already purchased.

### 3.4 The layered degradation ladder

When the breaker does not trip, an ordered ladder resolves the outcome. The order matters: it is evaluated top-to-bottom and each rung short-circuits to a distinct terminal state.

```mermaid
stateDiagram-v2
  [*] --> Round1
  Round1 --> CircuitBroken: measuredTokens > budget
  Round1 --> TotalFailure: 0 valid answers
  Round1 --> DegradedSingle: exactly 1 valid answer
  Round1 --> Synthesis: >= 2 valid answers
  Synthesis --> SynthesisError: synth call failed/timed out
  Synthesis --> Synthesized: synth succeeded
  CircuitBroken --> [*]
  TotalFailure --> [*]
  DegradedSingle --> [*]
  SynthesisError --> [*]
  Synthesized --> [*]
```

- **`circuitBroken`** (evaluated first): measured spend over budget → best single, `success: true`, `deliberated: false`.
- **`totalFailure`**: zero valid answers (every consultation failed or timed out) → `finalResponse: null`, `success: false`. This is the only rung that reports failure, and it does so *structurally* (a typed state), not by throwing.
- **`degradedSingle`**: exactly one valid answer survived → return it verbatim, mark synthesis `skipped`, `deliberated: false`. Synthesizing a single answer would waste a model call for no fusion benefit, so it is skipped.
- **synthesis path** (≥2 valid answers): issue the synthesis call, then split on its result:
  - **`synthesisError`**: the synthesis call itself failed or timed out → fall back to the best single answer (`valid[0]`), attach `synthesisError`, `deliberated: false`, but `success: true` — the user still gets a real expert answer.
  - **`synthesized`**: fused answer returned, `deliberated: true`, contributing personas listed.

Every terminal path (except the two `success:false` structural failures) returns a usable answer. The ladder guarantees the pipeline degrades along a spectrum — fused → best-single (breaker) → best-single (single survivor) → best-single (synthesis error) → structured failure — rather than collapsing to an exception.

### 3.5 The `badInput` guard

Before any model call, `deliberate` validates that `userMessage` is a non-empty string and that `rankedPersonas` is a non-empty array. A violation returns immediately with `state: badInput`, `success: false`, and an empty trace, spending zero tokens. This keeps malformed calls off the paid path and gives callers a distinct, non-fatal signal.

### 3.6 Configuration surface

All behavior-controlling values are configuration, never hardcoded literals in the decision path: `maxPersonas` (fan-out), `timeoutMs` (per-consultation deadline), `maxTotalTokens` (the breaker budget — [WITHHELD — trade secret] in production), `synthesisModel`, and `deliberationModel` (null ⇒ each persona uses its own preferred model). This makes the same orchestrator retunable per tenant, per environment, and per cost regime without code change, and lets an operator raise or lower the deterministic cost ceiling as a pure config edit.

---

## 4. Data Model

The mechanism produces a single audit record per deliberation round. The reference schema (`schema.sql`) persists one row per round to an append-only-style ledger:

| Column | Meaning |
|---|---|
| `id` | Trace id (`trace_<uuid16>`). |
| `question` | The user message deliberated. |
| `state` | Terminal degradation state: one of `synthesized`, `circuitBroken`, `degradedSingle`, `synthesisError`, `totalFailure`, `badInput`. |
| `deliberated` | Boolean — true only on the `synthesized` path. |
| `consultations` | JSON array — the full per-persona ledger (persona, role, tokens, promptTokens, completionTokens, latencyMs, modelUsed, error, response). |
| `synthesis` | JSON — synthesis outcome or `{skipped, reason}`. |
| `measured_tokens` | The summed *actual* prompt+completion tokens of the parallel round (the breaker's meter reading). |
| `token_budget` | The `maxTotalTokens` budget in force at run time. |
| `total_latency_ms` | Wall-clock latency of the round. |
| `final_response`, `primary_persona` | The returned answer and its source. |
| `created_at` | Timestamp. |

Indexing the ledger on `state` (and a partial index on `state = 'circuitBroken'`) turns the trace into a **cost-forensics** substrate: an operator can query exactly how often the breaker tripped, what the measured overspend was, and which personas were the token offenders, then retune the budget or the ranker accordingly. The in-memory trace object mirrors these fields and additionally holds `selectedPersonas` (with scores) and the per-rung `reason` strings; `formatTraceForDisplay` reduces it to a compact, display-safe view with per-persona previews and a `circuitBroken` boolean derived from `state`.

The distinct-state design is what makes the ledger useful: because each outcome is a typed terminal state rather than a generic success/failure, alerting and policy can branch on *cause* — e.g., a spike in `circuitBroken` signals a cost regression or a ranker that is surfacing verbose personas, while a spike in `synthesisError` signals a synthesizer-model problem, and a spike in `degradedSingle` signals proposer-model flakiness. A single boolean success flag cannot carry that information.

---

## 5. Worked Example

Consider the question *"Should we sign the multi-year vendor contract now?"* deliberated over three pre-ranked personas — `legal-expert` (score 0.91), `finance-expert` (0.88), `ops-expert` (0.80) — with `maxPersonas = 3`. The reference `example.js` exercises six representative outcomes; three are summarized here (verbatim from a real offline run of the reference code):

**A — Happy path (`synthesized`).** All three answer cheaply; the round measures 317 tokens against a 16,000 budget. The breaker does not trip, ≥2 valid answers exist, and synthesis runs, returning the fused answer *"Sign only with a termination clause and a pricing ramp."* with `deliberated: true`.

**B — Circuit break (`circuitBroken`).** The `finance-expert` returns a runaway completion; the round's *measured* tokens are 1,000,163 against a (test) budget of 500. Because the overspend is detected **after** the round from the *actual* completion tokens — an estimate could not have foreseen the runaway — the breaker trips, synthesis is never issued, and the orchestrator returns the best already-paid-for single answer, the highest-ranked survivor `legal-expert`'s *"Termination clause is mandatory."*, with `deliberated: false`. The tokens already spent on the two well-behaved personas are not wasted.

**C — Synthesis error (`synthesisError`).** All three answer within budget (161 tokens), so the pipeline enters synthesis, but the synthesizer call exceeds its 120 ms deadline. Rather than fail, the orchestrator falls back to the best single answer (`legal-expert`'s *"Exit clause required."*), attaches the `synthesisError`, and still reports `success: true`.

The remaining three demonstrated outcomes are `degradedSingle` (two personas fail, the lone survivor is returned without synthesis), `totalFailure` (all fail → `success:false`, structured), and a **per-consultation timeout** in which one slow persona is dropped by its own deadline while the other two proceed to a normal `synthesized` result — proving the round is not held hostage by a single laggard. All six run offline with no network, no credentials, and a deterministic scripted provider stub.

---

## 6. Prior-Art Delta

| Dimension | MoA / LLM-Blender / AutoGen (prior art) | This disclosure |
|---|---|---|
| Synthesis/fusion stage | Always executed as fixed topology | **Conditionally skipped** based on a runtime signal |
| Cost signal | None mid-pipeline; or pre-flight estimate; or request-boundary quota | **Actual provider-reported prompt+completion tokens**, summed *after* the parallel round |
| Decision point | Before the round (estimate) or never | **Between** the parallel round and synthesis |
| Overspend action | Deny whole request / discard work, or no action | **Skip only the marginal synthesis stage; keep the already-paid-for best answer** |
| Failure handling | Framework-dependent; often throws or hangs on a slow agent | **Always-resolving per-consultation deadline**; layered ladder; typed terminal states |
| Observability | Message logs / candidate scores | **Per-persona token+latency+error ledger with a distinct terminal state per outcome**, indexed for cost forensics |

The honest, narrow **novelty nub**: *metering the actual consumed tokens of a completed parallel model round and comparing that measured quantity against a configured budget, in order to deterministically skip a downstream synthesis stage while returning the best already-paid-for single answer.* Everything else in this document (parallel fan-out, per-call timeouts, aggregator prompts, audit traces) is individually known; the claimed inventive combination is the **mid-pipeline measured-token cut and its degrade-to-best-single consequence**. Ranking of personas, the relevance model, and the choice of synthesizer prompt are expressly **not** claimed.

---

## 7. Claims (Defensive — Prior-Art Claims)

The following are stated as prior-art claims. Their sole purpose is to enlarge the public domain and to bar others from later patenting the disclosed subject matter. No proprietary rights are asserted by their enumeration.

### Independent claim

**1.** A computer-implemented method for orchestrating a multi-agent language-model response, comprising: selecting a top-N subset from a list of candidate agents ranked best-first; issuing, concurrently, a language-model consultation for each selected agent, each consultation being bounded by an independent per-consultation timeout such that a consultation that fails or exceeds its timeout resolves to a structured record indicating zero consumed tokens rather than aborting the other consultations; after the concurrent consultations complete, computing a measured token total as the sum, over the consultations, of the actual provider-reported prompt-token and completion-token counts consumed by each consultation; comparing the measured token total against a configured token budget; and, responsive to the measured token total exceeding the configured token budget, skipping a downstream synthesis stage that would otherwise combine the agents' responses into a fused response, and instead returning, as the final response, a best single response selected from the responses already produced by the concurrent consultations.

### Dependent / prose claims

**2.** The method of claim 1, wherein the best single response is the response of the highest-ranked agent among those that produced a valid response, determined without an additional model call, because the candidate agents were provided pre-ranked best-first.

**3.** The method of claim 1, wherein the measured token total is computed exclusively from token counts reported by the language-model provider for the completed consultations, and not from any pre-flight estimate of token consumption made before the consultations were issued.

**4.** The method of claim 1, wherein each per-consultation timeout is implemented as a race between the consultation's model call and a timeout timer, and wherein the timed-out branch contributes a structured record with a null response and a zero token count to the measured token total.

**5.** The method of claim 1, further comprising, when the measured token total does not exceed the configured budget, evaluating an ordered degradation ladder that resolves to exactly one of a plurality of distinct terminal states.

**6.** The method of claim 5, wherein the terminal states comprise at least: a synthesized state in which two or more valid responses were fused; a circuit-broken state in which the budget was exceeded and a best single response was returned; a single-survivor state in which exactly one valid response existed and was returned without synthesis; a synthesis-error state in which synthesis was attempted but failed and a best single response was returned; and a total-failure state in which no valid response existed.

**7.** The method of claim 6, wherein the circuit-broken state, the single-survivor state, and the synthesis-error state each return a usable answer with a success indication, and only the total-failure state and an input-validation state return a non-success indication.

**8.** The method of claim 1, wherein, when exactly one consultation produced a valid response, the synthesis stage is skipped and that single response is returned, avoiding a synthesis model call that would yield no fusion benefit.

**9.** The method of claim 1, wherein the synthesis stage, when executed, issues a further language-model call whose prompt embeds the concatenation of the valid agent responses, such that the synthesis call's cost scales with the number and length of those responses, and wherein skipping the synthesis stage on a budget breach bounds a marginal, not-yet-incurred cost while preserving the already-incurred consultation cost.

**10.** The method of claim 1, wherein the configured token budget is a configuration value adjustable per tenant or per deployment without modification of the orchestration code, and wherein the comparison against the budget is a deterministic, reproducible integer comparison requiring no model inference.

**11.** The method of claim 1, further comprising persisting, for each orchestration, an audit record comprising a per-agent ledger of consumed tokens, latency, model identifier, and error status for each consultation, together with the measured token total, the configured budget in force, and the resolved terminal state.

**12.** The method of claim 11, further comprising indexing the audit records by terminal state so that occurrences of the circuit-broken state can be queried for cost-forensic analysis of which agents contributed disproportionate token consumption.

**13.** The method of claim 1, wherein the synthesis stage, when executed, is itself bounded by a timeout, and wherein a synthesis timeout resolves to the synthesis-error terminal state and a fallback to a best single response rather than to an exception.

**14.** The method of claim 1, wherein all language-model access is performed through a single injected completion function, such that the orchestration contains no provider-specific client, no credential, and no fixed model identifier beyond configurable defaults.

**15.** The method of claim 1, wherein an input-validation guard executed before any consultation returns a distinct terminal state and consumes zero tokens when the user message is not a non-empty string or the candidate-agent list is empty or absent.

**16.** A non-transitory computer-readable medium storing instructions that, when executed, cause a processor to perform the method of claim 1.

**17.** A system comprising one or more processors and memory storing instructions implementing the method of any of claims 1–15, wherein the concurrent consultations, the measured-token comparison, and the degradation ladder are performed by an operating-system-kernel-level deliberation service that exposes the orchestration to other subsystems through a service interface.

---

## Appendix A — Reference Implementation Notes

The accompanying `src/` directory contains a clean-room, dependency-free, offline-runnable Node.js (ESM) reference: `core.js` (the orchestrator, breaker, and ladder), `stub-provider.js` (a deterministic, injectable fake provider that reports token counts exactly as a real bridge would), `example.js` (six scenarios exercising every terminal state), and `schema.sql` (the audit ledger). The reference issues no network calls, embeds no credentials, and uses no third-party packages. It was executed to confirm that all six terminal states are reachable and that a per-consultation timeout drops a single laggard without aborting the round. The only empirically-tuned production constant — the token budget that trips the breaker — is represented as a configurable default and marked **[WITHHELD — trade secret]**; the reference uses illustrative values and, in the circuit-break scenario, an intentionally small test budget to demonstrate the trip.

## Appendix B — Research Foundations (selected references)

- J. Wang et al., *Mixture-of-Agents Enhances Large Language Model Capabilities*, 2024.
- D. Jiang, X. Ren, B. Y. Lin, *LLM-Blender: Ensembling Large Language Models with Pairwise Ranking and Generative Fusion*, ACL 2023.
- Q. Wu et al., *AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation*, 2023.
- M. Nygard, *Release It!* (the software Circuit Breaker pattern; here repurposed from fault isolation to marginal-cost isolation using a measured-token signal), 2007/2018.
- General self-consistency / ensembling background: X. Wang et al., *Self-Consistency Improves Chain-of-Thought Reasoning*, 2022.

## Appendix C — Independent Senior-Engineer Review & Sign-off

This disclosure was reviewed for enablement and for accuracy of the prior-art delta by the author acting as PhD-level senior reviewer. The reviewer confirms: (i) the mechanism as described is enabling — a competent engineer can reproduce it from this text and the reference code; (ii) the novelty is correctly narrowed to the mid-pipeline measured-token cut and its degrade-to-best-single consequence, with ranking and relevance expressly disclaimed; and (iii) no proprietary constant, credential, or secret literal appears in the disclosure, with the single tuned budget represented as a withheld, configurable value. Signed: Gustavo Assuncao, PhD — Gus IT LLC, 2026-07-03.

---

*This document is published as public prior art. Licensed AGPL-3.0-or-later; a commercial license is available from Gus IT LLC (contact: gus@gusit.de).*