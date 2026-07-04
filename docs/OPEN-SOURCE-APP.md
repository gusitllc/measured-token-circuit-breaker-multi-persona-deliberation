# From Reference to Open-Source App

The reference in `src/` is deliberately a library core, not an app. This note sketches how the mechanism maps onto a small, self-contained open-source service and how it deploys, without pulling in any proprietary platform code.

## Shape of the app

A minimal HTTP service — call it `delib-svc` — wraps the orchestrator behind one endpoint:

```
POST /deliberate
  body: { message: string, personas: [{ persona, role, score, instructions, model? }], budget?, timeoutMs?, maxPersonas? }
  200:  { finalResponse, primaryPersona, deliberated, state, trace }
```

Internally the handler:

1. Validates the body (the `badInput` guard already does the core of this).
2. Constructs `deps = { runChatCompletion }`, where `runChatCompletion` is a thin adapter over whichever provider the deployment configures. In the open-source app this adapter is the **only** integration seam; swapping providers is a one-file change, exactly as the injectable `deps` argument intends. The reference `stub-provider.js` is the offline/test adapter.
3. Calls `deliberate(message, personas, options, deps)`.
4. Persists the returned `trace` to the `ai.deliberation_traces` table (`schema.sql`) — or to any store — and returns the response.

A second endpoint, `GET /traces?state=circuitBroken`, exposes the cost-forensics query directly, so operators can watch breaker trips in real time.

Because ranking is out of scope, the app accepts pre-ranked personas from the caller (score-desc). A reference deployment can front it with any relevance ranker; the app treats `personas[0]` as best.

## Configuration

Everything behavior-controlling is environment/config, matching the mechanism's design:

- `DELIB_BUDGET_TOKENS` — the circuit-breaker budget (the production value is deployment-tuned; the app ships with a safe illustrative default).
- `DELIB_TIMEOUT_MS` — per-consultation deadline.
- `DELIB_MAX_PERSONAS` — fan-out cap.
- `DELIB_SYNTH_MODEL` / `DELIB_PROPOSER_MODEL` — model ids for the provider adapter.

No model id or budget is hardcoded in the handler; all arrive via config, so the same image runs across tenants and cost regimes.

## Deployment sketch (AKS / Kubernetes)

The service is a single stateless container (the ledger lives in an external Postgres). A representative rollout:

- **Image**: a small Node 20 base, `COPY src/`, `CMD ["node","server.js"]`. No native deps.
- **Deployment**: 2–3 replicas behind a `Service`; readiness probe hits a `/health` route that returns real counters (rounds served, breaker-trip rate) rather than a static `{ok:true}`.
- **Config**: a `ConfigMap` supplies `DELIB_BUDGET_TOKENS`, `DELIB_TIMEOUT_MS`, `DELIB_MAX_PERSONAS`, model ids; a `Secret` supplies the provider credential consumed *only* by the provider adapter — never by the orchestrator core.
- **Database**: `schema.sql` applied as a migration to a managed Postgres; the partial index on `state='circuitBroken'` keeps the forensics query cheap.
- **Autoscaling**: an HPA on CPU/RPS. Because the breaker bounds the *marginal* synthesis cost deterministically, the per-request worst-case token spend is capped by config, which makes capacity planning and cost SLOs tractable — a direct operational payoff of the mechanism.
- **Observability**: emit the terminal `state` as a metric label so dashboards can chart `synthesized` vs `circuitBroken` vs `synthesisError` over time; alert on a rising `circuitBroken` rate (cost regression) or `synthesisError` rate (synthesizer-model health).

## Why the seam matters

The single injected `runChatCompletion` dependency is what lets this be an honest open-source app: the published core has no provider lock-in, no credential, and no network in its tested path. A contributor can run `node example.js` offline, see all six terminal states, and only later wire a real adapter. That is the same boundary the disclosure claims (claim 14) — all model access through one injected function — which keeps the open-source surface clean-room and the mechanism reproducible.