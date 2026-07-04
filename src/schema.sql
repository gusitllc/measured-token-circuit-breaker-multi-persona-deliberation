-- schema.sql — audit ledger for deliberation traces (illustrative).
-- Every deliberation round persists one row; the full per-persona ledger and
-- the terminal degradation state are retained for audit and cost forensics.

CREATE SCHEMA IF NOT EXISTS ai;

CREATE TABLE IF NOT EXISTS ai.deliberation_traces (
  id             TEXT PRIMARY KEY,            -- trace_<uuid16>
  question       TEXT        NOT NULL,
  -- terminal degradation state: 'synthesized' | 'circuitBroken'
  --   | 'degradedSingle' | 'synthesisError' | 'totalFailure' | 'badInput'
  state          TEXT        NOT NULL,
  deliberated    BOOLEAN     NOT NULL DEFAULT FALSE,
  -- full per-persona ledger: [{persona, tokens, latencyMs, error, ...}]
  consultations  JSONB       NOT NULL DEFAULT '[]'::jsonb,
  synthesis      JSONB,
  measured_tokens INTEGER    NOT NULL DEFAULT 0, -- ACTUAL prompt+completion summed
  token_budget   INTEGER,                        -- config budget at run time
  total_latency_ms INTEGER   NOT NULL DEFAULT 0,
  final_response TEXT,
  primary_persona TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delib_state    ON ai.deliberation_traces (state);
CREATE INDEX IF NOT EXISTS idx_delib_created  ON ai.deliberation_traces (created_at);
-- Cost forensics: find rounds where the breaker tripped.
CREATE INDEX IF NOT EXISTS idx_delib_broken
  ON ai.deliberation_traces (created_at) WHERE state = 'circuitBroken';
