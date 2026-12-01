SELECT pi.pluggy_item_id, pi.connector_id, pi.connector_name,
       pi.institution_id, pi.institution_override
FROM pluggy_items pi
LEFT JOIN institutions inst ON inst.id = pi.institution_id
WHERE pi.connector_id = 200
   OR LOWER(COALESCE(pi.connector_name, '')) LIKE '%meupluggy%'
   OR LOWER(COALESCE(pi.connector_name, '')) LIKE '%meu pluggy%'
   OR inst.slug = 'meupluggy';
