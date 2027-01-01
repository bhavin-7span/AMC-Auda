-- Rollback for m4_25_coassignee_visibility.
-- Reverses the text patches (co-assignee checks) in the shared inspection functions and RLS
-- policies, restoring the single-assignee behavior. Leaves inspection_is_assignee() and the
-- inspection_assignees table in place (harmless when unused).

do $$
declare
  fn   text;
  def  text;
  pol  record;
begin
  foreach fn in array array[
    'public.get_inspections(timestamp with time zone, uuid, integer)',
    'public.get_inspection_detail(uuid)',
    'public.transition_inspection(uuid, text, text, uuid)',
    'public.add_inspection_comment(uuid, uuid, text, timestamp with time zone)',
    'public.add_inspection_evidence(jsonb)',
    'public.save_inspection(jsonb)',
    'public.inspection_evidence_readable(text)'
  ] loop
    def := pg_get_functiondef(fn::regprocedure);
    def := replace(def,
      '(public.inspection_can_view(v_row.created_by, v_row.assigned_to, v_row.department_id) or public.inspection_is_assignee(v_row.id))',
      'public.inspection_can_view(v_row.created_by, v_row.assigned_to, v_row.department_id)');
    def := replace(def,
      '(public.inspection_is_owner(v_row.created_by, v_row.assigned_to) or public.inspection_is_assignee(v_row.id))',
      'public.inspection_is_owner(v_row.created_by, v_row.assigned_to)');
    def := replace(def,
      '(public.inspection_can_view(i.created_by, i.assigned_to, i.department_id) or public.inspection_is_assignee(i.id))',
      'public.inspection_can_view(i.created_by, i.assigned_to, i.department_id)');
    execute def;
  end loop;

  alter policy "Staff can read visible inspections" on public.inspections
    using (public.inspection_can_view(created_by, assigned_to, department_id));
  for pol in select * from (values
      ('inspection_evidence', 'Staff can read evidence of visible inspections'),
      ('inspection_comments', 'Staff can read comments of visible inspections'),
      ('inspection_events',   'Staff can read history of visible inspections')) v(t, p)
  loop
    execute format(
      'alter policy %I on public.%I using (exists (select 1 from public.inspections i where i.id = %I.inspection_id and public.inspection_can_view(i.created_by, i.assigned_to, i.department_id)))',
      pol.p, pol.t, pol.t);
  end loop;
end $$;
