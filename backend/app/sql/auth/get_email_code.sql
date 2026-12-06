SELECT id, user_id, purpose, code_hash, attempts, max_attempts, expires_at, used_at, created_at
FROM email_verification_codes
WHERE id = %s
LIMIT 1;
