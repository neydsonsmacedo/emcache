INSERT INTO users (name, email, password_hash)
VALUES (%s, LOWER(%s), %s)
RETURNING id, name, email, password_hash, email_verified_at, created_at, updated_at;
