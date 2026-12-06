INSERT INTO email_verification_codes (id, user_id, purpose, code_hash, max_attempts, expires_at)
VALUES (%s, %s, %s, %s, %s, %s)
RETURNING id, user_id, purpose, attempts, max_attempts, expires_at, created_at;
