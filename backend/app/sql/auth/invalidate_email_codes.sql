UPDATE email_verification_codes
SET used_at = NOW()
WHERE user_id = %s
  AND purpose = %s
  AND used_at IS NULL;
