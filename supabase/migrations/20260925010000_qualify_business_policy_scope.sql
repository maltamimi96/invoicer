-- Correct tenant correlation in the lifecycle four-table policies.
-- In a business_members subquery, bare business_id resolves to that inner
-- relation rather than the protected outer row. Qualify every outer reference.
-- Preserve existing operations, role rules, worker restrictions and other
-- policies (including assigned-job customer access). No data is rewritten.
DO $$
DECLARE
  target_table text;
  reader_predicate text;
  writer_predicate text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['customers','invoices','quotes','leads'] LOOP
    reader_predicate := format($predicate$
      (
        EXISTS (
          SELECT 1 FROM public.businesses b
          WHERE b.id = %1$I.business_id AND b.user_id = auth.uid()
        )
        OR EXISTS (
          SELECT 1 FROM public.business_members bm
          WHERE bm.business_id = %1$I.business_id
            AND bm.user_id = auth.uid() AND bm.status = 'active'
        )
      )
      AND NOT public.is_business_worker(%1$I.business_id)
    $predicate$, target_table);

    writer_predicate := format($predicate$
      EXISTS (
        SELECT 1 FROM public.businesses b
        WHERE b.id = %1$I.business_id AND b.user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.business_members bm
        WHERE bm.business_id = %1$I.business_id
          AND bm.user_id = auth.uid() AND bm.status = 'active'
          AND bm.role IN ('admin','editor')
      )
    $predicate$, target_table);

    -- ALTER fails closed if a required policy is unexpectedly absent. This
    -- does not add a second permissive policy that could leave the leak open.
    EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)',
      target_table || '_member_read', target_table, reader_predicate);
    EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)',
      target_table || '_writer_insert', target_table, writer_predicate);
    EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)',
      target_table || '_writer_update', target_table, writer_predicate, writer_predicate);
    EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)',
      target_table || '_writer_delete', target_table, writer_predicate);
  END LOOP;
END $$;
