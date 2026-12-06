SELECT id, name, email, password_hash, email_verified_at, created_at, updated_at
FROM users
WHERE LOWER(email) = LOWER(%s)
LIMIT 1;
