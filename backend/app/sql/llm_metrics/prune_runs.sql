DELETE FROM agent_runs
WHERE started_at < NOW() - make_interval(days => %(days)s::int);
