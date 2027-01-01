import { createClient } from '@/lib/supabase/server';
import {
  adminListAllAttendance,
  getAttendanceRules,
  todayIST,
  type AttendanceRules,
  type AttendanceRow,
} from '@/lib/data/attendance';
import { getAssignableStaff } from '@/lib/data/inspections';
import { AttendanceBoard } from './AttendanceBoard';
import { RulesForm } from './RulesForm';

// Attendance is live, per-day data: never reuse a cached render for a visited URL.
// export const dynamic = 'force-dynamic';

function seedDate(v: string | undefined, today: string): string {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= today ? v : today;
}

/**
 * GPS attendance administration & monitoring (Phase 6), day-wise. The server resolves
 * the session, seeds the board with today's (or a deep-linked date's) punches, rules
 * and staff list; every filter change afterwards happens inside the board through the
 * admin-gated fetchAttendanceAction, so dates never appear in the URL. Rules config
 * (6.3) stays on this page.
 */
export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; status?: string; exceptions?: string; q?: string }>;
}) {
  const sp = await searchParams;
  // createClient awaits connection(), so reading the clock below is request-time.
  const supabase = await createClient();
  const today = todayIST();
  const date = seedDate(sp.date, today);
  const tab =
    sp.exceptions === '1'
      ? 'exceptions'
      : sp.status === 'present' || sp.status === 'checked_in' || sp.status === 'absent'
        ? sp.status
        : 'all';
  const q = (sp.q ?? '').trim().toLowerCase();

  let error: string | null = null;
  let punches: AttendanceRow[] = [];
  let rules: AttendanceRules | null = null;
  let staff: { user_id: string; full_name: string; employee_id: string }[] = [];

  try {
    const [punchRows, rulesRow, staffRows] = await Promise.all([
      adminListAllAttendance(supabase, { dateFrom: date, dateTo: date }),
      getAttendanceRules(supabase),
      // Staff list only adds absentees; never fail the view if it can't load.
      getAssignableStaff(supabase).catch(() => []),
    ]);
    punches = punchRows;
    rules = rulesRow;
    staff = staffRows.map((s) => ({ user_id: s.user_id, full_name: s.full_name, employee_id: s.employee_id }));
  } catch (e) {
    error =
      e instanceof Error && /not authorized/i.test(e.message)
        ? 'You do not have permission to view attendance.'
        : 'Could not load attendance.';
  }

  return (
    <div className="space-y-6">
      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : (
        <AttendanceBoard
          today={today}
          staff={staff}
          rules={rules}
          punches={punches}
          date={date}
          tab={tab}
          q={q}
        />
      )}

      {rules ? (
        <RulesForm rules={rules} />
      ) : (
        <p className="text-sm text-muted-foreground">Attendance rules not configured.</p>
      )}
    </div>
  );
}
