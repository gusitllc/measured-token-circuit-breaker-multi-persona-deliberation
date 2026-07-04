/**
 * stub-provider.js — Injectable, deterministic fake model provider.
 *
 * Stands in for the platform LLM bridge (`runChatCompletion`) so the reference
 * implementation runs fully offline with NO network, NO SDK and NO credentials.
 * It reports ACTUAL prompt/completion token counts the same way a real bridge
 * does, which is all the circuit breaker relies on.
 */

// A crude, deterministic "tokenizer": ~1 token per 4 characters.
export const countTokens = (s) => Math.max(1, Math.ceil((s || '').length / 4));

/**
 * Build an injectable runChatCompletion(deps) function whose per-persona
 * behavior is scripted, so each scenario in example.js is fully deterministic.
 *
 * @param {object} script  map of persona-id -> behavior:
 *   { text?, delayMs?, fail?, padCompletion? }  (padCompletion inflates the
 *   reported completion tokens to exercise the circuit breaker)
 *   plus a special key 'deliberation-synthesizer' for the synthesis call.
 * @param {object} clock   { setTimeout }  (defaults to global setTimeout)
 */
export function makeProvider(script, clock = { setTimeout }) {
  return function runChatCompletion({ messages, persona }) {
    const key = persona in script ? persona : '__default__';
    const b = script[key] || { text: `stub answer from ${persona}` };
    const promptText = messages.map((m) => m.content).join('\n');
    const text = b.text ?? `stub answer from ${persona}`;
    const completionTokens = countTokens(text) + (b.padCompletion || 0);

    return new Promise((resolve, reject) => {
      const emit = () => {
        if (b.fail) return reject(new Error(b.fail === true ? 'provider error' : b.fail));
        resolve({
          text,
          promptTokens: countTokens(promptText),
          completionTokens,
          modelUsed: b.modelUsed || 'stub-1',
        });
      };
      if (b.delayMs) {
        const t = clock.setTimeout(emit, b.delayMs);
        if (t && typeof t.unref === 'function') t.unref();
      } else {
        emit();
      }
    });
  };
}
