INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at)
VALUES (%s, %s, %s, %s)
RETURNING id, user_id, purpose, expires_at, created_at;
