SELECT id, run_id, user_id, created_at, operation, provider, model, llm_config_id,
       attempt, is_fallback, status, http_status, error_type, error_message,
       latency_ms, time_to_first_token_ms, prompt_tokens, completion_tokens,
       total_tokens, cached_tokens, audio_seconds::float AS audio_seconds,
       finish_reason, tool_calls_requested,
       estimated_cost_usd::float AS estimated_cost_usd, metadata
FROM llm_calls
WHERE run_id = %(run_id)s::uuid
ORDER BY created_at ASC, attempt ASC;
