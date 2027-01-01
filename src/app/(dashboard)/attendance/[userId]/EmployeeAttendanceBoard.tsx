'use client';

import Link from 'next/link';
import { useCallback, useMemo, useRef, useState, useTransition } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  addDays,
  formatMinutes,
  summarizeByDay,
  type AttendanceRow,
  type AttendanceRules,
  type DaySummary,
} from '@/lib/data/attendance';
import { RangeControls } from '../AttendanceFilters';
import { DayMap } from '../DayMap';
import { PunchLog } from '../PunchLog';
import { STATUS_BADGE, fmtDate, fmtTime } from '../format';
import { fetchAttendanceAction } from '../actions';

/**
 * Client board for one employee's attendance (Phase 6). The range lives here: picking a
 * date fetches that window through the admin-gated server action and re-renders in
 * place, so from/to never appear in the URL. The server page seeds the initial range
 * (including a deep-linked ?date= / ?from=&to=) once.
 */
export function EmployeeAttendanceBoard({
  userId,
  name,
  employeeId,
  today,
  from: initialFrom,
  to: initialTo,
  punches: initialPunches,
  rules,
}: {
  userId: string;
  name: string | null;
  employeeId: string | null;
  today: string;
  from: string;
  to: string;
  punches: AttendanceRow[];
  rules: AttendanceRules | null;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [punches, setPunches] = useState(initialPunches);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Only the newest requested window may commit, so slow responses cannot roll the view back.
  const latestRange = useRef(`${initialFrom}|${initialTo}`);

  const loadRange = useCallback(
    (nextFrom: string, nextTo: string) => {
      latestRange.current = `${nextFrom}|${nextTo}`;
      setFrom(nextFrom);
      setTo(nextTo);
      startTransition(async () => {
        const res = await fetchAttendanceAction({ user: userId, dateFrom: nextFrom, dateTo: nextTo });
        if (latestRange.current !== `${nextFrom}|${nextTo}`) return;
        if (res.ok) {
          setPunches(res.punches);
          setError(null);
        } else {
          setError(res.error);
        }
      });
    },
    [userId],
  );

  const days = useMemo<DaySummary[]>(() => summarizeByDay(punches, rules), [punches, rules]);
  const byDate = useMemo(() => new Map(days.map((d) => [d.attendance_date, d])), [days]);
  const dates = useMemo(() => {
    const list: string[] = [];
    for (let d = to; d >= from; d = addDays(d, -1)) list.push(d);
    return list;
  }, [from, to]);

  const totalWorked = days.reduce((n, d) => n + d.worked_minutes, 0);
  const daysOutside = days.filter((d) => d.outside_count > 0).length;
  const summary = {
    present: days.length,
    absent: dates.length - days.length,
    halfDay: days.filter((d) => d.status === 'half_day').length,
    missingOut: days.filter((d) => d.status === 'missing_out').length,
    outside: days.reduce((n, d) => n + d.outside_count, 0),
    punches: days.reduce((n, d) => n + d.punch_count, 0),
  };
  const firstIns = days.map((d) => d.first_in).filter((t): t is string => Boolean(t));
  const avgFirstIn = firstIns.length
    ? (() => {
        // Average clock time of first check-in, in IST minutes past midnight.
        const mins = firstIns.map((t) => (Math.floor(new Date(t).getTime() / 60000) + 330) % 1440);
        const avg = Math.round(mins.reduce((a, b) => a + b, 0) / mins.length);
        const h = Math.floor(avg / 60);
        return `${h % 12 || 12}:${String(avg % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
      })()
    : '—';

  const stats = [
    { title: 'Days present', value: `${summary.present} / ${dates.length}`, hint: `${summary.absent} absent` },
    { title: 'Total worked', value: formatMinutes(totalWorked), hint: `${summary.punches} punches` },
    {
      title: 'Avg. per day',
      value: formatMinutes(summary.present ? Math.round(totalWorked / summary.present) : 0),
      hint: 'Days present only',
    },
    { title: 'Avg. first in', value: avgFirstIn, hint: 'IST' },
    { title: 'Half day / missing out', value: `${summary.halfDay} / ${summary.missingOut}`, hint: '' },
    { title: 'Out of geo-fence', value: summary.outside, hint: `${daysOutside} day${daysOutside === 1 ? '' : 's'} affected` },
  ];

  return (
    <div className="space-y-6">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2"
        nativeButton={false}
        render={<Link href="/attendance" data-testid="back-to-attendance" />}
      >
        <ArrowLeft /> Day-wise attendance
      </Button>

      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold tracking-tight" data-testid="employee-name">
                {name ?? 'Employee'}
              </h2>
              <p className="text-sm text-muted-foreground">
                {employeeId ?? '—'} · {fmtDate(from)} – {fmtDate(to)}
                {pending && (
                  <span className="ml-2 text-xs text-muted-foreground" data-testid="attendance-loading">
                    Updating…
                  </span>
                )}
              </p>
            </div>
            <RangeControls from={from} to={to} today={today} onChange={loadRange} />
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="employee-stats">
            {stats.map((s) => (
              <Card key={s.title} size="sm">
                <CardHeader>
                  <CardDescription>{s.title}</CardDescription>
                  <CardTitle className="text-2xl font-semibold tabular-nums group-data-[size=sm]/card:text-2xl">{s.value}</CardTitle>
                </CardHeader>
                {s.hint && <CardContent className="text-xs text-muted-foreground">{s.hint}</CardContent>}
              </Card>
            ))}
          </div>

          <div className="space-y-6" data-testid="employee-days">
            {dates.map((date) => {
              const day = byDate.get(date);
              const status = STATUS_BADGE[day?.status ?? 'absent'];
              return (
                <Card key={date} size="sm" className="gap-0 py-0" data-testid={`day-${date}`}>
                  <CardHeader className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b bg-muted/50 py-3">
                    <CardTitle className="min-w-36">{fmtDate(date)}</CardTitle>
                    <Badge variant={status.variant}>{status.label}</Badge>
                    {day && (
                      <CardDescription className="flex flex-wrap gap-x-6 gap-y-1">
                        <span>
                          In <strong className="font-medium text-foreground tabular-nums">{fmtTime(day.first_in)}</strong>
                        </span>
                        <span>
                          Out <strong className="font-medium text-foreground tabular-nums">{fmtTime(day.last_out)}</strong>
                        </span>
                        <span>
                          Worked{' '}
                          <strong className="font-medium text-foreground tabular-nums">
                            {formatMinutes(day.worked_minutes)}
                          </strong>
                        </span>
                      </CardDescription>
                    )}
                    {day && day.outside_count > 0 && (
                      <Badge variant="destructive">
                        {day.outside_count} out of geo-fence
                      </Badge>
                    )}
                  </CardHeader>
                  <CardContent className="px-0">
                    {day ? (
                      <>
                        <PunchLog punches={day.punches} />
                        <DayMap date={date} punches={day.punches} />
                      </>
                    ) : (
                      <p className="px-4 py-3 text-sm text-muted-foreground">No punches recorded.</p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
