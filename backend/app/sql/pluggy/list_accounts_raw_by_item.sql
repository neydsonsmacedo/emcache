SELECT pluggy_account_id, type, subtype, name, number, raw_payload
FROM pluggy_accounts
WHERE pluggy_item_id = %s
ORDER BY CASE WHEN type = 'BANK' THEN 0 ELSE 1 END, created_at ASC;
