SELECT id, user_id, session_id, channel, input_type, status,
       started_at, finished_at, latency_ms, llm_calls, tool_calls,
       tools_used, prompt_tokens, completion_tokens, total_tokens,
       estimated_cost_usd::float AS estimated_cost_usd,
       fallback_used, transaction_id, error_type, error_message
FROM agent_runs
WHERE id = %(run_id)s::uuid
  AND (%(user_id)s::uuid IS NULL OR user_id = %(user_id)s::uuid);
