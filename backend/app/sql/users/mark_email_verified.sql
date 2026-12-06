UPDATE users
SET email_verified_at = COALESCE(email_verified_at, NOW()),
    updated_at = NOW()
WHERE id = %s
RETURNING id, name, email, email_verified_at, created_at, updated_at;
