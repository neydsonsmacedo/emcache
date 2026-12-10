INSERT INTO agent_run_events (
    run_id, seq, created_at, stage, component, status, duration_ms, payload
)
VALUES (
    %(run_id)s::uuid, %(seq)s, %(created_at)s, %(stage)s, %(component)s,
    %(status)s, %(duration_ms)s, %(payload)s
);
