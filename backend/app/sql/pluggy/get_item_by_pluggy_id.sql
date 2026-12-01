SELECT pluggy_item_id, user_id, institution_id, institution_override,
       connector_id, connector_name,
       status, execution_status, client_user_id, last_updated_at,
       next_auto_sync_at, created_at, updated_at
FROM pluggy_items
WHERE pluggy_item_id = %s;
