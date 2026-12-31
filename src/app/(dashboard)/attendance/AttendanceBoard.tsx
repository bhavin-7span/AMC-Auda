'use client';

import { useCallback, useMemo, useRef, useState, useTransition } from 'react';
import { ChevronLeft, ChevronRight, Hourglass, LogIn, Timer, TriangleAlert, UserCheck, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  formatMinutes,
  summarizeByDay,
  type AttendanceRow,
  type AttendanceRules,
} from '@/lib/data/attendance';
import { DayControls, EmployeeSearch, StatusTabs } from './AttendanceFilters';
import { DayTable, type DailyRow } from './DayTable';
import { fetchAttendanceAction } from './actions';
import { fmtDate } from './format';

const PAGE_SIZE = 20;

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'present', label: 'Present' },
  { key: 'checked_in', label: 'Checked in' },
  { key: 'absent', label: 'Absent' },
  { key: 'exceptions', label: 'Out of geo-fence' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export interface StaffOption {
  user_id: string;
  full_name: string;
  employee_id: string;
}

/**
 * Client board for the day-wise attendance list. Filter state (date, tab, query, page)
 * lives here: changing a date fetches that day's punches through a server action and
 * re-renders in place, so no filter value is ever written to the URL. The server page
 * seeds the initial values (including any ?date= / ?exceptions= deep link) once.
 */
export function AttendanceBoard({
  today,
  staff,
  rules,
  punches: initialPunches,
  date: initialDate,
  tab: initialTab,
  q: initialQuery,
}: {
  today: string;
  staff: StaffOption[];
  rules: AttendanceRules | null;
  punches: AttendanceRow[];
  date: string;
  tab: Tab;
  q: string;
}) {
  const [date, setDate] = useState(initialDate);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [q, setQ] = useState(initialQuery);
  const [page, setPage] = useState(0);
  const [punches, setPunches] = useState(initialPunches);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Only the newest requested date may commit, so slow responses cannot roll the view back.
  const latestDate = useRef(initialDate);

  const loadDate = useCallback((next: string) => {
    latestDate.current = next;
    setDate(next);
    setPage(0);
    startTransition(async () => {
      const res = await fetchAttendanceAction({ dateFrom: next, dateTo: next });
      if (latestDate.current !== next) return;
      if (res.ok) {
        setPunches(res.punches);
        setError(null);
      } else {
        setError(res.error);
      }
    });
  }, []);

  const rows = useMemo<DailyRow[]>(() => {
    const summaries = summarizeByDay(punches, rules);
    const seen = new Set(summaries.map((s) => s.user_id));
    return [
      // Punches stay where they were fetched; the table only needs the day totals.
      ...summaries.map<DailyRow>((s) => ({
        user_id: s.user_id,
        full_name: s.full_name,
        employee_id: s.employee_id,
        status: s.status,
        first_in: s.first_in,
        last_out: s.last_out,
        worked_minutes: s.worked_minutes,
        punch_count: s.punch_count,
        exception_count: s.exception_count,
        outside_count: s.outside_count,
      })),
      ...staff
        .filter((s) => !seen.has(s.user_id))
        .map<DailyRow>((s) => ({
          user_id: s.user_id,
          full_name: s.full_name,
          employee_id: s.employee_id,
          status: 'absent' as const,
          first_in: null,
          last_out: null,
          worked_minutes: 0,
          punch_count: 0,
          exception_count: 0,
          outside_count: 0,
        })),
    ].sort((a, b) => (a.full_name ?? '').localeCompare(b.full_name ?? ''));
  }, [punches, rules, staff]);

  const present = rows.filter((r) => r.status !== 'absent');
  const counts: Record<Tab, number> = {
    all: rows.length,
    present: present.length,
    checked_in: rows.filter((r) => r.status === 'checked_in').length,
    absent: rows.length - present.length,
    exceptions: rows.filter((r) => r.outside_count > 0).length,
  };
  const halfDay = rows.filter((r) => r.status === 'half_day').length;
  const missingOut = rows.filter((r) => r.status === 'missing_out').length;
  const outsidePunches = rows.reduce((n, r) => n + r.outside_count, 0);
  const avgWorked = present.length
    ? Math.round(present.reduce((n, r) => n + r.worked_minutes, 0) / present.length)
    : 0;
  const rate = rows.length ? Math.round((present.length / rows.length) * 100) : 0;

  const stats = [
    { title: 'Present', value: `${present.length} / ${rows.length}`, hint: `${rate}% attendance`, icon: UserCheck, tone: 'bg-success-soft text-success' },
    { title: 'Checked in now', value: counts.checked_in, hint: date === today ? 'No check-out yet' : 'Past day', icon: LogIn, tone: 'bg-info-soft text-info' },
    { title: 'Absent', value: counts.absent, hint: 'No punches for the day', icon: UserX, tone: 'bg-destructive-soft text-destructive' },
    { title: 'Avg. worked', value: formatMinutes(avgWorked), hint: 'Per present employee', icon: Timer, tone: 'bg-info-soft text-info' },
    {
      title: 'Half day / missing out',
      value: `${halfDay} / ${missingOut}`,
      hint: rules ? `Half day under ${formatMinutes(rules.half_day_minutes)}` : '',
      icon: Hourglass,
      tone: 'bg-warning-soft text-warning',
    },
    {
      title: 'Out of geo-fence',
      value: outsidePunches,
      hint: `${counts.exceptions} employee${counts.exceptions === 1 ? '' : 's'} affected`,
      icon: TriangleAlert,
      tone: 'bg-destructive-soft text-destructive',
    },
  ];

  const matchesTab = (r: DailyRow) => {
    switch (tab) {
      case 'present':
        return r.status !== 'absent';
      case 'checked_in':
        return r.status === 'checked_in';
      case 'absent':
        return r.status === 'absent';
      case 'exceptions':
        return r.outside_count > 0;
      default:
        return true;
    }
  };
  const filtered = rows.filter(
    (r) =>
      matchesTab(r) &&
      (!q || `${r.full_name ?? ''} ${r.employee_id ?? ''}`.toLowerCase().includes(q)),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  if (error) {
    return (
      <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
        {error}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="attendance-stats">
        {stats.map((s) => (
          <Card key={s.title} size="sm">
            <CardHeader>
              <span className={`mb-2 flex size-8 items-center justify-center rounded-md ${s.tone}`}>
                <s.icon className="size-4" />
              </span>
              <CardDescription>{s.title}</CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums group-data-[size=sm]/card:text-2xl">{s.value}</CardTitle>
            </CardHeader>
            {s.hint && <CardContent className="text-xs text-muted-foreground">{s.hint}</CardContent>}
          </Card>
        ))}
      </div>

      <Card className="gap-0 py-0">
        <div className="border-b px-4">
          <StatusTabs
            value={tab}
            tabs={TABS.map((t) => ({ ...t, count: counts[t.key] }))}
            onChange={(key) => {
              setTab(key as Tab);
              setPage(0);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <EmployeeSearch
            value={q}
            onChange={(value) => {
              setQ(value);
              setPage(0);
            }}
          />
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <div className="text-right leading-tight">
              <p className="text-sm font-medium" data-testid="attendance-day">
                {fmtDate(date, { weekday: 'long' })}
              </p>
              {date === today && <p className="text-xs text-success">Today · live</p>}
              {pending && (
                <p className="text-xs text-muted-foreground" data-testid="attendance-loading">
                  Updating…
                </p>
              )}
            </div>
            <DayControls date={date} today={today} onChange={loadDate} />
          </div>
        </div>
        <DayTable rows={shown} date={date} />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground">
          <span data-testid="data-table-range">
            Showing {filtered.length ? page * PAGE_SIZE + 1 : 0}–{Math.min(filtered.length, (page + 1) * PAGE_SIZE)} of{' '}
            {filtered.length} records
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-disabled={page <= 0}
              className={page <= 0 ? 'pointer-events-none opacity-50' : undefined}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              <ChevronLeft /> Previous
            </Button>
            <span data-testid="page-indicator" className="tabular-nums">
              Page {page + 1} of {pageCount}
            </span>
            <Button
              variant="outline"
              size="sm"
              aria-disabled={page >= pageCount - 1}
              className={page >= pageCount - 1 ? 'pointer-events-none opacity-50' : undefined}
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            >
              Next <ChevronRight />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
