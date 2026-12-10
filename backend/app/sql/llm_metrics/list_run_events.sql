SELECT id, run_id, seq, created_at, stage, component, status, duration_ms, payload
FROM agent_run_events
WHERE run_id = %(run_id)s::uuid
ORDER BY seq ASC;
