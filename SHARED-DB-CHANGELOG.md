# Shared Database Change Log — Admin Panel (for Mobile Team review)

This is the complete, reviewable list of everything the Admin Panel added to the shared
`Auda RFP` Supabase project (`ephubkikqxmqxrzfkpxc`). **Every change is additive and
non-breaking** — no existing table, column, RPC signature, or policy used by the mobile
app was altered, renamed, dropped, or re-typed. Share this with the mobile team for the
Phase-1.6 RBAC sign-off and the coordination checklist in `tasks.md`.

## New migrations (all prefixed `m4_`, after the mobile team's `m2_`/`m3_`)

| Migration | What it adds (additive only) |
| --- | --- |
| `m4_01_audit_log` | `audit_log` table (append-only) + `write_audit_log()` |
| `m4_02_attendance_corrections` | `attendance_corrections` table + `admin_correct_attendance()` |
| `m4_03_notifications_escalations` | `notification_templates`, `escalation_rules` tables |
| `m4_04_challan_stub` | `challan_types` table + `app_settings.challan_enabled` (default false) |
| `m4_05_admin_rpcs_lists_and_audit` | `admin_list_inspections`, `admin_audit_search` |
| `m4_05_admin_rpcs_user_role` | `admin_set_role`, `admin_upsert_employee_profile` |
| `m4_06_admin_list_users` | `admin_list_users` |
| `m4_07_admin_bulk_upload_users` | `admin_bulk_upload_users` |
| `m4_08_admin_upsert_master` | `admin_upsert_master` |
| `m4_09_admin_set_master_active` | `admin_set_master_active` |
| `m4_10_inspection_manager_actions` | `inspection_manager_actions` |
| `m4_11_admin_attendance` | `admin_list_attendance`, `admin_update_attendance_rules` |
| `m4_12_admin_dashboard_widgets` | `admin_dashboard_widgets` |
| `m4_13_admin_report` | `admin_report`, `admin_log_export` |
| `m4_14_admin_notifications_health` | `admin_upsert_notification_template`, `admin_upsert_escalation_rule`, `admin_system_health` |
| `m4_15_fk_covering_indexes` | indexes on `challan_types.department_id`, `escalation_rules.template_code` |
| `m4_16_admin_bulk_upload_master` | `admin_bulk_upload_master` |
| `m4_17_admin_travel_report` | `admin_travel_report` |
| `m4_18_upsert_master_empty_numeric_guard` | hardened `admin_upsert_master` (nullif empty numerics) |
| `m4_19_audit_ip_parse_fix` | bugfix: `write_audit_log` multi-IP x-forwarded-for crash |
| `m4_20_challans_table` | `challans` + `challan_statuses` tables + `challan_ref_seq` (full M-Challan) |
| `m4_21_challan_rpcs` | `admin_upsert_challan`, `admin_transition_challan`, `admin_list_challans`, `admin_challan_detail` |
| `m4_22_inspection_assignees` | `inspection_assignees` table + `admin_set_inspection_assignees`, `admin_list_inspection_assignees` (multi-officer assignment) |
| `m4_23_drop_employee_id_format_check` | **Not additive:** drops `employee_profiles_employee_id_check` (`^[A-Z0-9-]{3,20}$`) so Employee ID has no length or character rule. `UNIQUE` and `NOT NULL` remain. Mobile team should confirm the app does not rely on the old format. |
| `m4_24_inspection_assignees` | Deploys the multi-officer assignment described in the m4_22 section below (it was never applied to the live project; live `m4_22_challan_mobile` is a different migration): `inspection_assignees` table (+RLS, backfilled from `inspections.assigned_to`), `admin_set_inspection_assignees`, `admin_list_inspection_assignees`, and the widened officer filter in `admin_list_inspections`. `inspections.assigned_to` stays the primary (first) assignee; co-assignee visibility on mobile is added by m4_25. |
| `m4_25_coassignee_visibility` | **Changes mobile-facing behavior.** Adds `inspection_is_assignee(p_id)` and extends the visibility/owner checks so every officer in `inspection_assignees` gets the same access as the primary assignee: `get_inspections`, `get_inspection_detail`, `transition_inspection`, `add_inspection_comment`, `add_inspection_evidence`, `save_inspection` (edit path), `inspection_evidence_readable`, and the SELECT policies on `inspections`, `inspection_evidence`, `inspection_comments`, `inspection_events`. Signatures unchanged; each function was patched in place (only the check expression changed). Rollback: `supabase/rollback/m4_25_coassignee_visibility_rollback.sql`. |
| `m4_26_admin_report_challans` | Additive: new `'challans'` branch in `admin_report` (M-Challan MIS report; filters department, status, from/to on issue date; only when `app_settings.challan_enabled`). Inspections/attendance branches unchanged. |
| `m4_27_inspection_due_date` | Additive: nullable `inspections.due_date date` (inspection end date; `scheduled_at` stays the start) + `admin_set_inspection_due_date(p_id, p_due_date)` (managers only, must be on/after the start date, audited). Mobile payloads from `inspection_json` now include a `due_date` key. |

## Multi-officer inspection assignment (m4_22)

Admins can now assign one inspection to several field officers. The change is additive
and keeps the mobile contract intact:

- `inspection_assignees` — junction table: `inspection_id uuid → inspections(id)` (cascade),
  `user_id uuid`, `assigned_at timestamptz default now()`, `assigned_by uuid`, primary key
  `(inspection_id, user_id)`, RLS enabled (read admin/dept_head/supervisor, write via the
  SECURITY DEFINER RPCs only).
- `admin_set_inspection_assignees(p_inspection, p_assignees uuid[], p_note, p_event_id)` —
  replaces the whole assignee set transactionally; authorizes via `inspection_role()` +
  `inspection_can_manage`; writes an `inspection_events` entry and an `audit_log` row per
  added/removed officer; **syncs the legacy `inspections.assigned_to` column to the first
  assignee (null when the set is emptied)** so every existing mobile read/RPC keeps working.
- `admin_list_inspection_assignees(p_ids uuid[])` — returns
  `{inspection_id, user_id, full_name, employee_id}` rows for list/detail rendering.
- The `admin_list_inspections` officer filter (`p_assigned_to`) is widened in the same
  migration to match rows where that officer is either the legacy `assigned_to` or a
  member of the new assignee set, so the register's officer filter keeps working.
- Nothing existing was altered: `inspections.assigned_to`, `assign_inspection`,
  `save_inspection`, `get_inspection_detail` and the mobile visibility functions are
  unchanged. The admin panel degrades gracefully until this migration is applied: creation
  and reassignment fall back to the legacy single-assignee RPC and surface a warning that
  only the first officer was assigned.

## M-Challan module (now fully built, not a stub)

The optional M-Challan module is now implemented end-to-end in the admin panel, still
gated behind `app_settings.challan_enabled`. The mobile app ships no challan
functionality, so these are the sole challan objects in the project (no collision).

- `challans` — transaction table: `ref_no` (`CHL-YYYY-NNNNNN` via `challan_ref_seq`),
  type, department, status, violation, rule/section, offender, location + lat/long,
  amount, evidence_path, issued/paid/cancelled/notified timestamps. RLS: read
  admin/dept_head/supervisor, write admin/dept_head.
- `challan_statuses` — config statuses: draft → issued → paid / cancelled.
- Workflow: create (draft) → issue → pay, with cancel from draft/issued; each transition
  audited. PDF generation with the unique reference number. Delivery (SMS/link) and
  payment integration are deferred until an AUDA-approved gateway exists (seams present:
  `notified_at`, `paid_at`).

## New column on an existing table

- `app_settings.challan_enabled boolean NOT NULL DEFAULT false` — additive, defaulted, so
  existing mobile reads/writes of `app_settings` are unaffected.

## Existing objects used but NOT modified

Reads/calls only, via existing RLS + RPCs: `inspection_role()`, `inspection_can_view/
manage/manage_staff()`, `get_inspections`, `get_inspection_detail`, `save_inspection`,
`assign_inspection`, `transition_inspection`, `add_inspection_comment`,
`get_assignable_staff`, `get_team_locations`, `get_inspection_masters`,
`departments`, `inspection_types`, `inspection_statuses`, `inspection_transitions`,
`staff_roles`, `employee_profiles`, `attendance_punches`, `attendance_rules`, `shifts`,
`work_locations`, `location_points`, `app_settings`.

## RBAC decision to confirm (Phase 1.6)

The Admin Panel kept the existing **4-role enum** in `staff_roles`
(`field_officer / supervisor / dept_head / admin`) — **Option A**. No change to the
mobile app's role model. All admin RPCs check `inspection_role()` and reject non-admins.
**Please confirm this is acceptable**, or flag if configurable roles are required (that
would be a coordinated schema change).

## Coordination checklist (for the two teams)

- [ ] Agree a branching/migration process so both clients' migrations stay linear.
- [ ] Confirm none of the new `m4_*` RPCs/tables collide with planned mobile work.
- [ ] Confirm the RBAC decision (Option A) above.
- [ ] Mobile team pulls the regenerated types after these migrations.

## Security notes carried over (mobile-team-owned, not changed by Admin Panel)

- `tracking_tokens` has RLS enabled with no policy (deny-all for `authenticated`; accessed
  via the mobile SECURITY DEFINER RPCs). Confirm intended before go-live.
- `ingest_location_points` and `is_employee_id_available` are `anon`-executable
  SECURITY DEFINER functions (mobile). Confirm intended before go-live.
