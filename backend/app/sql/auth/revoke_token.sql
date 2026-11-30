UPDATE auth_tokens
SET revoked_at = NOW()
WHERE token_hash = %s
  AND revoked_at IS NULL
RETURNING id;
