UPDATE email_verification_codes
SET attempts = attempts + 1
WHERE id = %s
  AND used_at IS NULL
RETURNING attempts, max_attempts;
