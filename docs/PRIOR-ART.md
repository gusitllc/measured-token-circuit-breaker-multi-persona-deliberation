# Prior Art and Novelty Delta

This mechanism sits in a **high** prior-art density area — mixture-of-agents, LLM ensembling, and multi-agent conversation frameworks are all well documented. This document is therefore a **defensive publication**: its purpose is to establish dated public prior art over one narrow, specific step, not to assert broad rights.

## Real references

1. **Mixture-of-Agents (MoA)** — J. Wang, J. Wang, B. Athiwaratkun, C. Zhang, J. Zou, *Mixture-of-Agents Enhances Large Language Model Capabilities*, 2024. Layered proposers whose outputs are aggregated by an aggregator LLM. The aggregation ("synthesis") layer is a fixed, always-executed part of the architecture; there is no runtime, measured-cost gate that can skip it.

2. **LLM-Blender** — D. Jiang, X. Ren, B. Y. Lin, *LLM-Blender: Ensembling Large Language Models with Pairwise Ranking and Generative Fusion*, ACL 2023. A PairRanker ranks candidate generations and a GenFuser fuses the top ones. Ranking is present (as in our upstream ranker) and fusion is present (as in our synthesis), but fusion is unconditional and there is no consumed-token circuit breaker between ranking and fusion.

3. **AutoGen** — Q. Wu et al., *AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation Framework*, 2023. Multiple conversable agents exchange messages, frequently terminating with a summarizing agent. Termination and cost are governed by conversation-level limits (max turns, token limits per agent) rather than by a measured-token gate that, after a *parallel* round, deterministically skips a *synthesis* stage and returns the best already-paid-for single answer.

4. **Self-Consistency** — X. Wang et al., *Self-Consistency Improves Chain-of-Thought Reasoning in Language Models*, 2022. Samples multiple reasoning paths and marginalizes by majority vote. It fans out and aggregates, but the aggregation is a cheap vote, not a model call, and there is no cost-metering circuit breaker.

5. **The Circuit Breaker pattern** — M. Nygard, *Release It!*, 2007/2018. A fault-isolation pattern that trips on downstream failures to protect a caller. Here the pattern is **repurposed**: the trip signal is not a fault rate but a *measured token spend*, and the protected resource is not an unstable dependency but the *marginal cost of the next pipeline stage*.

6. **Token-bucket / quota rate limiting** — standard API cost controls. These bound aggregate throughput at the request boundary and deny the whole request on breach; they do not make an intra-pipeline, stage-selective, work-preserving decision.

## Delta table

| Property | MoA | LLM-Blender | AutoGen | Self-Consistency | Rate limiting | **This disclosure** |
|---|---|---|---|---|---|---|
| Parallel candidate round | yes | yes | partial | yes | n/a | yes |
| Aggregation/synthesis stage | always | always | often | cheap vote | n/a | **conditional** |
| Cost signal | none | none | turn/token caps | none | account window | **actual consumed tokens of the completed round** |
| Decision timing | — | — | per turn | — | pre-request | **after parallel round, before synthesis** |
| Overspend action | — | — | stop convo | — | deny request | **skip synthesis, keep best paid-for answer** |
| Distinct degradation states | no | no | no | no | no | **yes (5+1)** |

## The honest novelty nub

Fan-out is old. Ranking is old (LLM-Blender). Fusion/synthesis is old (MoA, LLM-Blender). Per-call timeouts are old. Circuit breakers are old (Nygard). Audit traces are old. The **specific combination that is novel** and is the only thing this document claims as prior art is:

> After a concurrent top-N proposer round completes, sum the **actual provider-reported prompt+completion tokens** the round consumed, compare that measured integer against a configured budget, and — on breach — **deterministically skip the synthesis stage and return the highest-ranked answer already produced**, tagging the outcome with a distinct terminal state.

No cited framework meters *consumed* tokens *mid-pipeline* to cut the *synthesis* stage while *preserving* the already-paid-for work. Pre-flight estimators decide before the spend and are blind to runaway completions and to which proposers failed; rate limiters deny the whole request and discard work; MoA/LLM-Blender always fuse. Ranking quality, relevance modeling, and synthesizer prompt design are **expressly not claimed** — they are upstream/orthogonal and themselves well-trodden.