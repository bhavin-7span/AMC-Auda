'use client';

import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { addDays } from '@/lib/data/attendance';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 62;

/**
 * True only for a complete YYYY-MM-DD value. While paging through months with the
 * native calendar's arrows, browsers emit change events carrying partial values
 * (e.g. "2026-02"); those must never count as a selection.
 */
function isFullDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  return !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
}

/**
 * Local controls for the attendance screens. Filter state lives in the page's client
 * board, so changing a date applies immediately and never writes search params; the
 * URL is only read once (server side) to seed the initial filter values.
 */

/** Previous/next day, date input and jump to today. */
export function DayControls({ date, today, onChange }: { date: string; today: string; onChange: (d: string) => void }) {
  const go = (next: string) => {
    if (isFullDate(next) && next <= today) onChange(next);
  };

  return (
    <div className="flex items-center gap-2" data-testid="day-picker">
      <Button variant="outline" size="icon-lg" aria-label="Previous day" data-testid="day-prev" onClick={() => go(addDays(date, -1))}>
        <ChevronLeft />
      </Button>
      <Input
        type="date"
        aria-label="Attendance date"
        /* Uncontrolled + key: the picked date shows instantly, and the input only
           remounts when the board confirms a different date. */
        key={date}
        defaultValue={date}
        max={today}
        onChange={(e) => go(e.target.value)}
        className="h-9 w-40"
        data-testid="day-input"
      />
      <Button
        variant="outline"
        size="icon-lg"
        aria-label="Next day"
        data-testid="day-next"
        disabled={date >= today}
        onClick={() => go(addDays(date, 1))}
      >
        <ChevronRight />
      </Button>
      <Button variant="ghost" size="lg" disabled={date === today} onClick={() => onChange(today)}>
        Today
      </Button>
    </div>
  );
}

/** Apply the same normalisation the data layer uses, so what is picked is what loads. */
function normalizeRange(nextFrom: string, nextTo: string, today: string): [string, string] | null {
  if (!isFullDate(nextFrom) || !isFullDate(nextTo)) return null;
  let [a, b] = nextFrom <= nextTo ? [nextFrom, nextTo] : [nextTo, nextFrom];
  if (b > today) b = today;
  if (a > b) a = b;
  const earliest = addDays(b, -(MAX_RANGE_DAYS - 1));
  if (a < earliest) a = earliest;
  return [a, b];
}

/** Date range for an employee's detail, with 7/30-day presets. */
export function RangeControls({
  from,
  to,
  today,
  onChange,
}: {
  from: string;
  to: string;
  today: string;
  onChange: (from: string, to: string) => void;
}) {
  const go = (nextFrom: string, nextTo: string) => {
    const range = normalizeRange(nextFrom, nextTo, today);
    if (range) onChange(range[0], range[1]);
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="range-picker">
      <Button variant="ghost" size="lg" onClick={() => go(addDays(to, -6), to)}>
        7 days
      </Button>
      <Button variant="ghost" size="lg" onClick={() => go(addDays(to, -29), to)}>
        30 days
      </Button>
      <Input
        type="date"
        aria-label="From"
        key={from}
        defaultValue={from}
        max={today}
        onChange={(e) => go(e.target.value, to)}
        className="h-9 w-40"
        data-testid="range-from"
      />
      <span className="text-sm text-muted-foreground">to</span>
      <Input
        type="date"
        aria-label="To"
        key={to}
        defaultValue={to}
        min={from}
        max={today}
        onChange={(e) => go(from, e.target.value)}
        className="h-9 w-40"
        data-testid="range-to"
      />
    </div>
  );
}

/** Status tabs with counts; selection is reported to the board, not the URL. */
export function StatusTabs({
  value,
  tabs,
  onChange,
}: {
  value: string;
  tabs: { key: string; label: string; count: number }[];
  onChange: (key: string) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(String(next))}>
      <TabsList variant="line" className="h-12 flex-wrap gap-5">
        {tabs.map((t) => (
          <TabsTrigger
            key={t.key}
            value={t.key}
            data-testid={t.key === 'exceptions' ? 'filter-exceptions' : `filter-${t.key}`}
            className="flex-none px-0"
          >
            {t.label}
            <Badge variant={t.key === 'exceptions' && t.count > 0 ? 'warning' : 'outline'} className="h-4 min-w-4 px-1 text-[10px] tabular-nums">
              {t.count}
            </Badge>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** Employee name / ID search, applied on Enter or blur. */
export function EmployeeSearch({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const apply = (q: string) => {
    if (q.trim() !== value) onChange(q.trim());
  };

  return (
    <div className="relative w-full sm:w-80">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        placeholder="Search employee name or ID…"
        aria-label="Search employee"
        defaultValue={value}
        key={value}
        onKeyDown={(e) => e.key === 'Enter' && apply(e.currentTarget.value)}
        onBlur={(e) => apply(e.currentTarget.value)}
        className="h-9 pl-9"
        data-testid="attendance-search"
      />
    </div>
  );
}
