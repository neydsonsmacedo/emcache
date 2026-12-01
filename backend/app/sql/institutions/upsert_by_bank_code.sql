INSERT INTO institutions (name, slug, bank_code, kind)
VALUES (%s, %s, %s, 'bank')
ON CONFLICT (bank_code) DO UPDATE SET
    updated_at = NOW()
RETURNING id;
