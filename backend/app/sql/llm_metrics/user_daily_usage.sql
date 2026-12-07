SELECT
    COUNT(*)::int AS runs_count,
    COALESCE(SUM(estimated_cost_usd), 0)::float AS total_cost_usd
FROM agent_runs
WHERE user_id = %(user_id)s::uuid
  AND started_at >= %(since)s
  AND status <> 'blocked_guardrail';
