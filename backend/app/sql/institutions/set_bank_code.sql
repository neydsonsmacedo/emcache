UPDATE institutions
SET bank_code = %s,
    updated_at = NOW()
WHERE id = %s
  AND bank_code IS NULL;
