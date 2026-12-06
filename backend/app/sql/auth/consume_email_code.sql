UPDATE email_verification_codes
SET used_at = NOW()
WHERE id = %s
  AND used_at IS NULL
  AND expires_at > NOW()
  AND attempts < max_attempts
  AND code_hash = %s
RETURNING id, user_id, purpose, expires_at, used_at;
