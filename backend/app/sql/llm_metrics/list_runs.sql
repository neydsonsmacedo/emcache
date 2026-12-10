SELECT id, user_id, session_id, channel, input_type, status,
       started_at, finished_at, latency_ms, llm_calls, tool_calls,
       tools_used, prompt_tokens, completion_tokens, total_tokens,
       estimated_cost_usd::float AS estimated_cost_usd,
       fallback_used, transaction_id, error_type, error_message
FROM agent_runs
WHERE (%(user_id)s::uuid IS NULL OR user_id = %(user_id)s::uuid)
  AND (%(status)s::varchar IS NULL OR status = %(status)s::varchar)
  AND (%(channel)s::varchar IS NULL OR channel = %(channel)s::varchar)
  AND (%(date_from)s::date IS NULL OR started_at >= %(date_from)s::date)
  AND (%(date_to)s::date IS NULL OR started_at < %(date_to)s::date + 1)
ORDER BY started_at DESC
LIMIT %(limit)s::int OFFSET %(offset)s::int;
