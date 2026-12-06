SELECT id, name, email, password_hash, email_verified_at
FROM users
WHERE id = %s
LIMIT 1;
