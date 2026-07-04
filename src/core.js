/**
 * core.js — Clean-room reference implementation of
 * "Parallel Multi-Persona Deliberation with Measured-Token Circuit Breaker
 *  and Degrade-to-Best-Single".
 *
 * Defensive publication — public prior art. Illustrative only.
 * Dependency-free, offline-runnable Node.js (ESM). No provider SDKs,
 * no credentials. The model-provider call is INJECTED via `deps.runChatCompletion`.
 *
 * Author: Gustavo Assuncao, PhD — Gus IT LLC (Florida, USA), 2026-07-03
 * License: AGPL-3.0-or-later OR commercial (Gus IT LLC).
 */

// The single empirically-tuned constant — the mid-run consumed-token budget
// that trips the circuit breaker — is deployment-specific and config-driven.
// The exact production value is [WITHHELD — trade secret]; the mechanism does
// not depend on any particular number, only on the comparison being made
// against ACTUAL consumed tokens after the parallel round.
export const DEFAULT_CONFIG = Object.freeze({
  maxPersonas: 3,          // top-N cut of the ranked persona list
  timeoutMs: 30000,        // per-consultation Promise.race deadline
  maxTotalTokens: 16000,   // [WITHHELD — trade secret] in production; config-driven
  synthesisModel: 'synthesis-model-stub',
  deliberationModel: null, // null => each persona uses its own preferred model
});

// Distinct, machine-readable degradation states emitted on the trace.
export const STATE = Object.freeze({
  SYNTHESIZED: 'synthesized',          // full path: >=2 answers, synthesis succeeded
  CIRCUIT_BROKEN: 'circuitBroken',     // measured tokens exceeded budget -> best single
  DEGRADED_SINGLE: 'degradedSingle',   // exactly one valid answer -> return it, no synth
  SYNTHESIS_ERROR: 'synthesisError',   // synthesis failed/timed out -> best single
  TOTAL_FAILURE: 'totalFailure',       // zero valid answers -> structured failure
  BAD_INPUT: 'badInput',               // invalid arguments -> structured failure
});

const nowMs = (deps) => (deps.now ? deps.now() : Date.now());

/**
 * Wrap any promise in a per-consultation deadline using Promise.race.
 * The loser (timeout) rejects; the winner resolves. The timer is cleared
 * so the process can exit cleanly.
 */
function withDeadline(promise, timeoutMs, label) {
  let timer;
  const deadline = new Promise((_, reject) => {
    // Kept ref'd on purpose: it is short-lived and always cleared in finally,
    // and it must keep the event loop alive so the deadline can actually fire
    // even when the only other pending timer (the in-flight call) is unref'd.
    timer = setTimeout(() => reject(new Error(`${label} timeout`)), timeoutMs);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function buildDeliberationPrompt(persona) {
  const role = persona.role || persona.persona || 'assistant';
  const dept = persona.department ? ` in ${persona.department}` : '';
  return [
    persona.instructions || '',
    `You are responding as the "${persona.persona || 'assistant'}" persona (${role})${dept}.`,
    'Provide your expert perspective, concise and scoped to your domain.',
  ].filter(Boolean).join('\n\n');
}

/**
 * Consult one persona under a deadline. ALWAYS resolves (never throws): a
 * failed or timed-out consultation returns a structured error record with
 * tokens=0, so the caller can sum a complete per-persona ledger.
 *
 * The returned record carries the ACTUAL prompt+completion tokens reported by
 * the provider for THIS call — this is the meter the circuit breaker reads.
 */
export async function consultPersona(persona, userMessage, options, deps) {
  const { model, timeoutMs = DEFAULT_CONFIG.timeoutMs } = options;
  const started = nowMs(deps);
  try {
    const messages = [
      { role: 'system', content: buildDeliberationPrompt(persona) },
      { role: 'user', content: userMessage },
    ];
    const result = await withDeadline(
      deps.runChatCompletion({
        messages,
        model: model || persona.model || null,
        persona: persona.persona,
        route: '/deliberation',
      }),
      timeoutMs,
      'Deliberation',
    );
    const promptTokens = result.promptTokens || 0;
    const completionTokens = result.completionTokens || 0;
    return {
      persona: persona.persona,
      personaRole: persona.role || null,
      personaDepartment: persona.department || null,
      response: result.text || '',
      promptTokens,
      completionTokens,
      tokens: promptTokens + completionTokens, // measured, not estimated
      modelUsed: result.modelUsed || null,
      latencyMs: nowMs(deps) - started,
      error: null,
    };
  } catch (err) {
    return {
      persona: persona.persona,
      personaRole: persona.role || null,
      personaDepartment: persona.department || null,
      response: null,
      promptTokens: 0,
      completionTokens: 0,
      tokens: 0,
      modelUsed: null,
      latencyMs: nowMs(deps) - started,
      error: err?.message || String(err),
    };
  }
}

const SYNTHESIS_SYSTEM =
  'You are a synthesis coordinator combining expert perspectives into one ' +
  'coherent answer, resolving contradictions in favor of the domain expert.';

export async function synthesize(userMessage, personaResults, options, deps) {
  const { model = DEFAULT_CONFIG.synthesisModel, timeoutMs = DEFAULT_CONFIG.timeoutMs } = options;
  const started = nowMs(deps);
  const valid = personaResults.filter((r) => r.response && !r.error);
  const formatted = valid
    .map((r) => `### ${r.persona}${r.personaRole ? ` (${r.personaRole})` : ''}\n${r.response}`)
    .join('\n\n---\n\n');
  const userBlock =
    `User question:\n${userMessage}\n\nPersona responses:\n${formatted}\n\nSynthesize:`;
  try {
    const result = await withDeadline(
      deps.runChatCompletion({
        messages: [
          { role: 'system', content: SYNTHESIS_SYSTEM },
          { role: 'user', content: userBlock },
        ],
        model,
        persona: 'deliberation-synthesizer',
        route: '/deliberation/synthesis',
      }),
      timeoutMs,
      'Synthesis',
    );
    const tokens = (result.promptTokens || 0) + (result.completionTokens || 0);
    return { synthesis: result.text || '', tokens, latencyMs: nowMs(deps) - started, error: null };
  } catch (err) {
    return { synthesis: null, tokens: 0, latencyMs: nowMs(deps) - started, error: err?.message || String(err) };
  }
}

/**
 * Orchestrate a single deliberation round.
 *
 * @param {string} userMessage
 * @param {Array}  rankedPersonas  personas pre-ranked best-first (score desc)
 * @param {object} options         merged over DEFAULT_CONFIG
 * @param {object} deps            { runChatCompletion, now? } — INJECTED provider
 * @returns {object} { success, finalResponse, primaryPersona, deliberated, trace }
 *
 * The trace is a full per-persona audit ledger and carries exactly one of the
 * STATE flags describing which rung of the degradation ladder produced the
 * returned answer.
 */
export async function deliberate(userMessage, rankedPersonas, options = {}, deps) {
  const config = { ...DEFAULT_CONFIG, ...options };
  const started = nowMs(deps);

  const fail = (state, error) => ({
    success: false,
    error,
    finalResponse: null,
    deliberated: false,
    trace: { state, error, startedAt: new Date(0).toISOString(), consultations: [], totalTokens: 0 },
  });

  if (!userMessage || typeof userMessage !== 'string') return fail(STATE.BAD_INPUT, 'Invalid user message');
  if (!Array.isArray(rankedPersonas) || rankedPersonas.length === 0)
    return fail(STATE.BAD_INPUT, 'No personas available for deliberation');

  const selected = rankedPersonas.slice(0, config.maxPersonas);
  const trace = {
    state: null,
    startedAt: new Date(0).toISOString(),
    selectedPersonas: selected.map((p) => ({ persona: p.persona, role: p.role, score: p.score })),
    consultations: [],
    synthesis: null,
    totalTokens: 0,
    budget: config.maxTotalTokens,
    totalLatencyMs: 0,
    rounds: 0,
  };

  try {
    // ── Round 1: consult top-N personas CONCURRENTLY, each under its own deadline.
    const consultations = await Promise.all(
      selected.map((p) =>
        consultPersona(p, userMessage, { model: config.deliberationModel, timeoutMs: config.timeoutMs }, deps),
      ),
    );
    trace.consultations = consultations;
    trace.rounds = 1;

    // ── Meter ACTUAL consumed tokens from the round just paid for.
    const measuredTokens = consultations.reduce((sum, r) => sum + (r.tokens || 0), 0);
    trace.totalTokens = measuredTokens;

    const valid = consultations.filter((r) => r.response && !r.error);

    // ── CIRCUIT BREAKER: measured spend already over budget => do NOT pay for
    //    synthesis. Return the best already-paid-for single answer.
    if (measuredTokens > config.maxTotalTokens) {
      const best = pickBest(valid);
      trace.state = STATE.CIRCUIT_BROKEN;
      trace.reason = 'Measured token budget exceeded before synthesis';
      trace.totalLatencyMs = nowMs(deps) - started;
      return {
        success: true,
        finalResponse: best ? best.response : 'Unable to generate a response within resource limits.',
        primaryPersona: best ? best.persona : selected[0]?.persona || null,
        deliberated: false,
        trace,
      };
    }

    // ── Ladder rung: zero valid answers => structured failure.
    if (valid.length === 0) {
      trace.state = STATE.TOTAL_FAILURE;
      trace.totalLatencyMs = nowMs(deps) - started;
      return { success: false, error: 'All persona consultations failed', finalResponse: null, deliberated: false, trace };
    }

    // ── Ladder rung: exactly one valid answer => no synthesis needed.
    if (valid.length === 1) {
      trace.state = STATE.DEGRADED_SINGLE;
      trace.synthesis = { skipped: true, reason: 'Single valid response' };
      trace.totalLatencyMs = nowMs(deps) - started;
      return { success: true, finalResponse: valid[0].response, primaryPersona: valid[0].persona, deliberated: false, trace };
    }

    // ── Full path: >=2 valid answers => synthesize.
    const synth = await synthesize(userMessage, consultations, { model: config.synthesisModel, timeoutMs: config.timeoutMs }, deps);
    trace.synthesis = synth;
    trace.totalTokens += synth.tokens || 0;
    trace.totalLatencyMs = nowMs(deps) - started;

    // ── Ladder rung: synthesis failed/timed out => best single, distinct state.
    if (synth.error) {
      const best = pickBest(valid);
      trace.state = STATE.SYNTHESIS_ERROR;
      return { success: true, finalResponse: best.response, primaryPersona: best.persona, deliberated: false, synthesisError: synth.error, trace };
    }

    trace.state = STATE.SYNTHESIZED;
    return {
      success: true,
      finalResponse: synth.synthesis,
      primaryPersona: 'deliberation',
      contributingPersonas: valid.map((r) => r.persona),
      deliberated: true,
      trace,
    };
  } catch (err) {
    trace.state = STATE.TOTAL_FAILURE;
    trace.totalLatencyMs = nowMs(deps) - started;
    trace.error = err?.message || String(err);
    return { success: false, error: trace.error, finalResponse: null, deliberated: false, trace };
  }
}

/** Best already-paid-for answer: valid responses are pre-ranked best-first. */
function pickBest(valid) {
  return valid.length ? valid[0] : null;
}

/** Reduce a trace to a compact, display-safe audit view. */
export function formatTraceForDisplay(trace) {
  if (!trace) return null;
  return {
    state: trace.state,
    circuitBroken: trace.state === STATE.CIRCUIT_BROKEN,
    personas: (trace.consultations || []).map((c) => ({
      name: c.persona,
      responded: !c.error,
      latencyMs: c.latencyMs,
      tokens: c.tokens,
      error: c.error,
      preview: c.response ? c.response.slice(0, 160) : null,
    })),
    synthesis: trace.synthesis
      ? { performed: !trace.synthesis.skipped, tokens: trace.synthesis.tokens || 0, error: trace.synthesis.error || null }
      : null,
    totals: { tokens: trace.totalTokens || 0, budget: trace.budget || null, latencyMs: trace.totalLatencyMs || 0, rounds: trace.rounds || 0 },
  };
}
