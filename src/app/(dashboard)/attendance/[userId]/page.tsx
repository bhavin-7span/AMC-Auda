import { createClient } from '@/lib/supabase/server';
import {
  addDays,
  adminListAllAttendance,
  getAttendanceRules,
  todayIST,
  type AttendanceRules,
  type AttendanceRow,
} from '@/lib/data/attendance';
import { getAssignableStaff } from '@/lib/data/inspections';
import { EmployeeAttendanceBoard } from './EmployeeAttendanceBoard';

const MAX_RANGE_DAYS = 62;

function isDate(v: string | undefined): v is string {
  return Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
}

/**
 * One employee's attendance (Phase 6). The server resolves the session, identifies the
 * employee and seeds the board with the initial window's punches and the rules; range
 * changes afterwards happen inside the board through the admin-gated
 * fetchAttendanceAction, so from/to never appear in the URL. Opened from the day-wise
 * list (the link may carry ?date= to seed the starting window).
 */
export default async function EmployeeAttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ date?: string; from?: string; to?: string }>;
}) {
  const { userId } = await params;
  const sp = await searchParams;
  // createClient awaits connection(), so reading the clock below is request-time.
  const supabase = await createClient();
  const today = todayIST();

  let to = isDate(sp.to) ? sp.to : isDate(sp.date) ? sp.date : today;
  if (to > today) to = today;
  let from = isDate(sp.from) && sp.from <= to ? sp.from : addDays(to, -6);
  if (from < addDays(to, -(MAX_RANGE_DAYS - 1))) from = addDays(to, -(MAX_RANGE_DAYS - 1));

  let error: string | null = null;
  let punches: AttendanceRow[] = [];
  let rules: AttendanceRules | null = null;
  let name: string | null = null;
  let employeeId: string | null = null;

  try {
    const [punchRows, rulesRow, staff] = await Promise.all([
      adminListAllAttendance(supabase, { user: userId, dateFrom: from, dateTo: to }),
      getAttendanceRules(supabase),
      getAssignableStaff(supabase).catch(() => []),
    ]);
    punches = punchRows;
    rules = rulesRow;
    const member = staff.find((s) => s.user_id === userId);
    name = member?.full_name ?? punches[0]?.full_name ?? null;
    employeeId = member?.employee_id ?? punches[0]?.employee_id ?? null;
  } catch (e) {
    error =
      e instanceof Error && /not authorized/i.test(e.message)
        ? 'You do not have permission to view attendance.'
        : 'Could not load attendance.';
  }

  if (error) {
    return (
      <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
        {error}
      </p>
    );
  }

  return (
    <EmployeeAttendanceBoard
      userId={userId}
      name={name}
      employeeId={employeeId}
      today={today}
      from={from}
      to={to}
      punches={punches}
      rules={rules}
    />
  );
}
