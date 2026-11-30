SELECT id, channel, external_id, username, created_at
FROM user_identities
WHERE user_id = %s
ORDER BY created_at ASC;
