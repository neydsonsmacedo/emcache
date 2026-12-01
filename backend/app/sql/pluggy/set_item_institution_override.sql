UPDATE pluggy_items
SET institution_id = %(institution_id)s,
    institution_override = %(institution_override)s,
    updated_at = NOW()
WHERE pluggy_item_id = %(pluggy_item_id)s
RETURNING pluggy_item_id, user_id, institution_id, institution_override,
          connector_id, connector_name, status;
