DELETE FROM institutions inst
WHERE inst.slug = %s
  AND NOT EXISTS (
      SELECT 1 FROM pluggy_items pi WHERE pi.institution_id = inst.id
  )
  AND NOT EXISTS (
      SELECT 1 FROM manual_transactions mt WHERE mt.institution_id = inst.id
  );
