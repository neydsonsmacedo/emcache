SELECT id, name, slug, pluggy_connector_id, bank_code, kind
FROM institutions
WHERE bank_code = %s
LIMIT 1;
