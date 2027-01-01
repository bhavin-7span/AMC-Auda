'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import {
  addInspectionComment,
  assignInspection,
  createInspection,
  getAssignableStaff,
  getInspectionDetail,
  getManagerActions,
  listInspectionAssignees,
  setInspectionAssignees,
  signEvidenceUrls,
  transitionInspection,
  type AssignableStaff,
  type InspectionAssignee,
  type InspectionDetailShape,
  type ManagerAction,
  setInspectionDueDate,
} from '@/lib/data/inspections';

export interface CreateInspectionInput {
  typeId: string;
  departmentId: string;
  priority: string;
  siteAddress: string;
  latitude: number | null;
  longitude: number | null;
  instructions: string;
  /** One or more officers; every one of them receives the inspection. */
  assignees: string[];
  /** Start date, YYYY-MM-DD (IST). Stored as scheduled_at. */
  startDate: string;
  /** End date, YYYY-MM-DD (IST), on or after the start. Stored as due_date. */
  endDate: string;
}

export type CreateInspectionResult =
  | { ok: true; id: string; refNo: string | null; warning: string | null }
  | { ok: false; error: string };

const PRIORITIES = new Set(['low', 'medium', 'high']);

function cleanError(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String(e.message) : '';
  if (/not authorized|can_manage|permission/i.test(m)) return 'You are not allowed to create inspections.';
  return m || 'Could not create the inspection.';
}

/**
 * Create an inspection, assign it to every chosen officer and post the instructions as
 * the first comment. save_inspection, the assignee RPCs and add_inspection_comment each
 * validate and authorize the caller. Assignment or comment failures after the record
 * exists are reported as a warning rather than losing the new inspection.
 */
export async function createInspectionAction(input: CreateInspectionInput): Promise<CreateInspectionResult> {
  const siteAddress = input.siteAddress.trim();
  const assignees = [...new Set((input.assignees ?? []).map((a) => String(a)).filter(Boolean))];
  if (!input.typeId || !input.departmentId) return { ok: false, error: 'Choose a department and inspection type.' };
  if (!PRIORITIES.has(input.priority)) return { ok: false, error: 'Choose a priority.' };
  if (!siteAddress) return { ok: false, error: 'Enter the site address.' };
  if (input.latitude == null || input.longitude == null) return { ok: false, error: 'Pick the site location on the map.' };
  if (assignees.length === 0) return { ok: false, error: 'Choose at least one field officer.' };
  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00+05:30`).getTime());
  if (!isDate(input.startDate)) return { ok: false, error: 'Choose a start date.' };
  if (!isDate(input.endDate)) return { ok: false, error: 'Choose an end date.' };
  if (input.endDate < input.startDate) return { ok: false, error: 'The end date cannot be before the start date.' };
  // No time is chosen any more; keep the previous default start time of 10:00 IST.
  const scheduledAt = new Date(`${input.startDate}T10:00:00+05:30`);

  const supabase = await createClient();
  // The type must belong to the chosen department (the form filters, but never trust the client).
  const { data: typeRow } = await supabase
    .from('inspection_types')
    .select('department_id')
    .eq('id', input.typeId)
    .maybeSingle();
  if (!typeRow || typeRow.department_id !== input.departmentId) {
    return { ok: false, error: 'The inspection type does not belong to the selected department.' };
  }
  let created: { id: string; ref_no: string | null };
  try {
    created = await createInspection(supabase, {
      title: siteAddress,
      departmentId: input.departmentId,
      typeId: input.typeId,
      priority: input.priority,
      locationName: siteAddress,
      latitude: input.latitude,
      longitude: input.longitude,
      scheduledAt: scheduledAt.toISOString(),
    });
  } catch (e) {
    return { ok: false, error: cleanError(e) };
  }

  const warnings: string[] = [];
  try {
    await setInspectionDueDate(supabase, created.id, input.endDate);
  } catch (e) {
    warnings.push(`End date was not saved: ${workflowError(e)}`);
  }
  try {
    await setInspectionAssignees(supabase, { inspectionId: created.id, assignees, note: 'Inspection created' });
  } catch (setErr) {
    if (isMissingFunction(setErr)) {
      // Multi-assignee RPC not deployed: fall back to the single-assignee RPC and say so.
      try {
        await assignInspection(supabase, { id: created.id, assignee: assignees[0] });
        if (assignees.length > 1) warnings.push('Only the first officer could be assigned.');
      } catch (e) {
        warnings.push(`Created, but assignment failed: ${workflowError(e)}`);
      }
    } else {
      // A real failure (permission, status, unknown officer): show it instead of hiding it
      // behind a silent single-officer fallback.
      warnings.push(`Created, but assignment failed: ${workflowError(setErr)}`);
    }
  }
  const instructions = input.instructions.trim();
  if (instructions) {
    try {
      await addInspectionComment(supabase, { inspectionId: created.id, body: `Instructions: ${instructions}` });
    } catch (e) {
      warnings.push(`Instructions were not saved: ${cleanError(e)}`);
    }
  }

  revalidatePath('/inspections');
  return { ok: true, id: created.id, refNo: created.ref_no, warning: warnings.join(' ') || null };
}

export type InspectionDrawerData =
  | {
      ok: true;
      detail: InspectionDetailShape;
      signedUrls: Record<string, string>;
      actions: ManagerAction[];
      staff: AssignableStaff[];
      /** Current assignees (m4_22); empty when only the legacy single column exists. */
      assignees: InspectionAssignee[];
    }
  | { ok: false; error: string };

/**
 * Everything the inspection detail drawer needs, in one round trip: the detail
 * (get_inspection_detail enforces view access), short-lived evidence URLs, the current
 * assignees and, for managers, the workflow actions and assignable staff.
 */
export async function loadInspectionDrawer(id: string): Promise<InspectionDrawerData> {
  const supabase = await createClient();
  try {
    const detail = await getInspectionDetail(supabase, id);
    const [signedUrls, actions, staff, assignees] = await Promise.all([
      signEvidenceUrls(supabase, detail.evidence.map((e) => e.storage_path)),
      detail.can_manage ? getManagerActions(supabase, detail.inspection.status) : Promise.resolve([]),
      detail.can_manage ? getAssignableStaff(supabase).catch(() => []) : Promise.resolve([]),
      listInspectionAssignees(supabase, [id]),
    ]);
    return { ok: true, detail, signedUrls, actions, staff, assignees };
  } catch (e) {
    const m = workflowError(e);
    return { ok: false, error: /not found|IN404/i.test(m) ? 'Inspection not found.' : m };
  }
}

export interface InspectionActionState {
  ok: boolean;
  error: string | null;
}

/** True when the multi-assignee RPC does not exist (PostgREST PGRST202 / Postgres 42883). */
function isMissingFunction(e: unknown): boolean {
  const code = typeof e === 'object' && e && 'code' in e ? String(e.code) : '';
  return code === 'PGRST202' || code === '42883';
}

function workflowError(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String(e.message) : 'Operation failed.';
  if (/not authorized|can_manage|permission/i.test(m)) return 'Not authorized.';
  return m;
}

/** Apply a workflow transition. The transition_inspection RPC validates + authorizes. */
export async function transitionAction(
  _prev: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const id = String(formData.get('id') ?? '');
  const action = String(formData.get('action') ?? '');
  const note = (formData.get('note') as string) || null;
  if (!id || !action) return { ok: false, error: 'Missing inspection or action.' };

  try {
    const supabase = await createClient();
    await transitionInspection(supabase, { id, action, note });
    revalidatePath('/inspections');
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: workflowError(e) };
  }
}

/**
 * Assign / reassign an inspection to one or more officers. Accepts `assignees` as
 * repeated fields or a JSON array; the multi-assignee RPC replaces the whole set, with
 * a legacy single-assignee fallback while m4_22 is not deployed.
 */
export async function assignAction(
  _prev: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const id = String(formData.get('id') ?? '');
  const note = (formData.get('note') as string) || null;

  const collected: string[] = [];
  for (const value of formData.getAll('assignees')) {
    const raw = String(value ?? '');
    if (!raw) continue;
    if (raw.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          collected.push(...parsed.map((v) => String(v)));
          continue;
        }
      } catch {
        // Fall through and treat the value as a single id.
      }
    }
    collected.push(raw);
  }
  const assignees = [...new Set(collected.filter(Boolean))];
  if (!id || assignees.length === 0) return { ok: false, error: 'Select at least one staff member.' };

  try {
    const supabase = await createClient();
    await setInspectionAssignees(supabase, { inspectionId: id, assignees, note });
    revalidatePath('/inspections');
    return { ok: true, error: null };
  } catch (setErr) {
    if (!isMissingFunction(setErr)) return { ok: false, error: workflowError(setErr) };
    try {
      const supabase = await createClient();
      await assignInspection(supabase, { id, assignee: assignees[0], note });
      revalidatePath('/inspections');
      return assignees.length > 1
        ? { ok: false, error: 'Multi-officer assignment is unavailable; only the first officer was assigned.' }
        : { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: workflowError(e) };
    }
  }
}

/** Add a comment to the inspection thread. */
export async function commentAction(
  _prev: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const id = String(formData.get('id') ?? '');
  const body = String(formData.get('body') ?? '').trim();
  if (!id || !body) return { ok: false, error: 'Enter a comment.' };

  try {
    const supabase = await createClient();
    await addInspectionComment(supabase, { inspectionId: id, body });
    revalidatePath('/inspections');
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: workflowError(e) };
  }
}
