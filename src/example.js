/**
 * example.js — Offline demonstration of every rung of the degradation ladder.
 *
 *   node example.js
 *
 * No network, no credentials. The provider is a scripted stub; the circuit
 * breaker reads the ACTUAL token counts the stub reports.
 */
import { deliberate, formatTraceForDisplay, STATE } from './core.js';
import { makeProvider } from './stub-provider.js';

const personas = [
  { persona: 'legal-expert',    role: 'Counsel',   score: 0.91, instructions: 'Legal lens.' },
  { persona: 'finance-expert',  role: 'CFO',       score: 0.88, instructions: 'Financial lens.' },
  { persona: 'ops-expert',      role: 'COO',       score: 0.80, instructions: 'Operations lens.' },
];

const Q = 'Should we sign the multi-year vendor contract now?';

async function scenario(title, script, opts = {}) {
  const deps = { runChatCompletion: makeProvider(script) };
  const out = await deliberate(Q, personas, opts, deps);
  const view = formatTraceForDisplay(out.trace);
  console.log(`\n=== ${title} ===`);
  console.log('state        :', out.trace.state);
  console.log('deliberated  :', out.deliberated, '| success:', out.success);
  console.log('primary      :', out.primaryPersona);
  console.log('measured tok :', view.totals.tokens, '/ budget', view.totals.budget);
  console.log('final        :', (out.finalResponse || '').slice(0, 70));
}

// 1. Full synthesis — 3 cheap answers, synthesis runs.
await scenario('SYNTHESIZED (happy path)', {
  'legal-expert': { text: 'Add a termination-for-convenience clause first.' },
  'finance-expert': { text: 'NPV is positive only above 3 years; negotiate a ramp.' },
  'ops-expert': { text: 'Ops can absorb it if onboarding slips two weeks.' },
  'deliberation-synthesizer': { text: 'Sign only with a termination clause and a pricing ramp.' },
});

// 2. Circuit broken — one persona's ACTUAL completion tokens blow the budget,
//    measured AFTER the parallel round, so synthesis is skipped deterministically.
await scenario('CIRCUIT_BROKEN (measured overspend -> best single)', {
  'legal-expert': { text: 'Termination clause is mandatory.' },
  'finance-expert': { text: 'Runaway verbose answer.', padCompletion: 999999 },
  'ops-expert': { text: 'Fine operationally.' },
  'deliberation-synthesizer': { text: 'should never be reached' },
}, { maxTotalTokens: 500 });

// 3. Degrade to single — two personas fail, exactly one valid answer remains.
await scenario('DEGRADED_SINGLE (one survivor -> no synthesis)', {
  'legal-expert': { text: 'Only counsel responded: insist on an exit clause.' },
  'finance-expert': { fail: 'model unavailable' },
  'ops-expert': { fail: 'model unavailable' },
});

// 4. Synthesis error — personas answer, synthesizer times out; fall back to best.
await scenario('SYNTHESIS_ERROR (synth fails -> best single)', {
  'legal-expert': { text: 'Exit clause required.' },
  'finance-expert': { text: 'Negotiate the ramp.' },
  'ops-expert': { text: 'Operationally fine.' },
  'deliberation-synthesizer': { delayMs: 10_000, text: 'too slow' },
}, { timeoutMs: 120 });

// 5. Total failure — every persona fails => structured failure, success:false.
await scenario('TOTAL_FAILURE (all fail -> structured failure)', {
  'legal-expert': { fail: true }, 'finance-expert': { fail: true }, 'ops-expert': { fail: true },
});

// 6. Per-consultation timeout — a slow persona is dropped, the round proceeds.
await scenario('PER-CONSULTATION TIMEOUT (slow persona dropped)', {
  'legal-expert': { text: 'Fast: exit clause.' },
  'finance-expert': { delayMs: 10_000, text: 'never delivered' },
  'ops-expert': { text: 'Fast: operationally fine.' },
  'deliberation-synthesizer': { text: 'Sign with an exit clause; ops is fine.' },
}, { timeoutMs: 150 });

console.log('\nStates exercised:', Object.values(STATE).join(', '));
