import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { AdminListResult } from './admin';

type Client = SupabaseClient<Database>;

/**
 * Typed data-access for MIS reports (Phase 8).
 *
 * admin_report runs role-scoped, server-side report queries; admin_log_export records an
 * audit entry whenever an export is generated (RFP 8.4). Report row shapes are open
 * records because columns vary per report type; the export layer renders generically.
 */

export type ReportName = 'inspections' | 'attendance' | 'challans';

export const REPORT_NAMES: readonly ReportName[] = ['inspections', 'attendance', 'challans'];

/**
 * Column order per report. admin_report builds rows as jsonb, which does not keep the
 * SELECT order, so rows are re-keyed in this order for the preview and every export.
 */
const REPORT_COLUMNS: Record<ReportName, readonly string[]> = {
  inspections: [
    'ref_no', 'title', 'status', 'priority', 'department', 'type', 'assignee',
    'location_name', 'created_ist', 'closed_ist',
  ],
  attendance: [
    'employee_id', 'full_name', 'punch_type', 'punched_ist', 'attendance_date',
    'geofence', 'distance_m', 'site', 'is_exception',
  ],
  challans: [
    'ref_no', 'status', 'department', 'violation', 'rule_section', 'amount', 'violator',
    'mobile', 'address', 'place', 'officer', 'officer_employee_id', 'issued_ist',
    'paid_ist', 'cancelled_ist',
  ],
};

function orderColumns(report: ReportName, row: ReportRow): ReportRow {
  const ordered: ReportRow = {};
  for (const key of REPORT_COLUMNS[report]) if (key in row) ordered[key] = row[key];
  for (const key of Object.keys(row)) if (!(key in ordered)) ordered[key] = row[key];
  return ordered;
}

export type ReportRow = Record<string, string | number | boolean | null>;

export interface ReportFilters {
  department?: string | null;
  status?: string | null;
  from?: string | null;
  to?: string | null;
}

export async function runReport(
  supabase: Client,
  report: ReportName,
  filters: ReportFilters = {},
  page = 0,
  pageSize = 50,
): Promise<AdminListResult<ReportRow>> {
  const { data, error } = await supabase.rpc('admin_report', {
    p_report: report,
    p_filters: filters as never,
    p_page: page,
    p_page_size: pageSize,
  });
  if (error) throw error;
  const result = data as unknown as AdminListResult<ReportRow>;
  return { ...result, rows: (result.rows ?? []).map((r) => orderColumns(report, r)) };
}

/** Record an export in the audit trail. Returns the audit row id. */
export async function logExport(
  supabase: Client,
  report: ReportName,
  format: string,
  filters: ReportFilters,
): Promise<string> {
  const { data, error } = await supabase.rpc('admin_log_export', {
    p_report: report,
    p_format: format,
    p_filters: filters as never,
  });
  if (error) throw error;
  return data as unknown as string;
}
