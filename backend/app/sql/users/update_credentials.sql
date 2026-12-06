UPDATE users
SET name = COALESCE(%s, name),
    password_hash = %s,
    updated_at = NOW()
WHERE id = %s
RETURNING id, name, email, password_hash, email_verified_at, created_at, updated_at;
