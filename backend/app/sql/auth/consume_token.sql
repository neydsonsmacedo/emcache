UPDATE auth_tokens
SET used_at = NOW()
WHERE token_hash = %s
  AND purpose = %s
  AND used_at IS NULL
  AND revoked_at IS NULL
  AND expires_at > NOW()
RETURNING id, user_id, purpose, expires_at, used_at;
