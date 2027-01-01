'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useCallback, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { BellRing, ChevronRight, MapPin, Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { getAssignableStaff } from '@/lib/data/inspections';
import { MapContainer } from '@/components/ui/MapContainer';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectOptions, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { createInspectionAction } from './actions';

interface Option {
  value: string;
  label: string;
}
/** An inspection type option, carrying the department it belongs to. */
interface TypeOption extends Option {
  departmentId: string | null;
}

const PRIORITIES: Option[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const STEPS = ['Inspection details', 'Assignment'] as const;

interface Draft {
  typeId: string;
  departmentId: string;
  priority: string;
  siteAddress: string;
  latitude: number | null;
  longitude: number | null;
  instructions: string;
  assignees: string[];
  startDate: string;
  endDate: string;
}

const EMPTY: Draft = {
  typeId: '',
  departmentId: '',
  priority: 'medium',
  siteAddress: '',
  latitude: null,
  longitude: null,
  instructions: '',
  assignees: [],
  startDate: '',
  endDate: '',
};

/** Single-select bound to draft state, rendered with shadcn Select. */
function OptionSelect({
  id,
  value,
  options,
  placeholder,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  options: Option[];
  placeholder: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select items={options} value={value || null} onValueChange={(v) => onChange(v ?? '')} disabled={disabled}>
      <SelectTrigger id={id} className="w-full" data-testid={id}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectOptions items={options} />
      </SelectContent>
    </Select>
  );
}

/**
 * Two-step "Create inspection" dialog: inspection details (type, department, priority, site and
 * instructions), then assignment (one or more officers and the schedule). Masters load when the dialog
 * opens; on success the new inspection opens.
 */
export function CreateInspectionDialog({ triggerLabel = 'New inspection' }: { triggerLabel?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [types, setTypes] = useState<TypeOption[]>([]);
  const [departments, setDepartments] = useState<Option[]>([]);
  const [officers, setOfficers] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [pending, startSaving] = useTransition();

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setError(null);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const toggleOfficer = (value: string) => {
    setError(null);
    setDraft((d) => ({
      ...d,
      assignees: d.assignees.includes(value)
        ? d.assignees.filter((v) => v !== value)
        : [...d.assignees, value],
    }));
  };

  // Only the chosen department's inspection types are offered.
  const typeOptions = useMemo(
    () => (draft.departmentId ? types.filter((t) => t.departmentId === draft.departmentId) : []),
    [types, draft.departmentId],
  );
  // Changing the department invalidates a previously chosen type.
  const changeDepartment = (departmentId: string) => {
    setError(null);
    setDraft((d) => ({ ...d, departmentId, typeId: '' }));
  };
  // Stable references: the map only redraws when the marked site actually moves.
  const sitePoints = useMemo(
    () =>
      draft.latitude != null && draft.longitude != null
        ? [{ id: 'site', lat: draft.latitude, lon: draft.longitude, label: 'Site' }]
        : [],
    [draft.latitude, draft.longitude],
  );
  const pickSite = useCallback((lat: number, lon: number) => {
    setError(null);
    setDraft((d) => ({ ...d, latitude: lat, longitude: lon }));
  }, []);

  function loadMasters() {
    setLoading(true);
    const supabase = createClient();
    void Promise.all([supabase.rpc('get_inspection_masters'), getAssignableStaff(supabase).catch(() => [])]).then(
      ([masters, staff]) => {
        const m = (masters.data ?? {}) as {
          types?: { id: string; name: string; department_id?: string | null; is_active?: boolean }[];
          departments?: { id: string; name: string; is_active?: boolean }[];
        };
        startTransition(() => {
          setTypes(
            (m.types ?? [])
              .filter((t) => t.is_active !== false)
              .map((t) => ({ value: t.id, label: t.name, departmentId: t.department_id ?? null })),
          );
          setDepartments(
            (m.departments ?? []).filter((d) => d.is_active !== false).map((d) => ({ value: d.id, label: d.name })),
          );
          setOfficers(
            staff.map((s) => ({ value: s.user_id, label: s.employee_id ? `${s.full_name} (${s.employee_id})` : s.full_name })),
          );
          setLoading(false);
        });
      },
    );
  }

  function onOpenChange(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (next) {
      setStep(0);
      setDraft(EMPTY);
      setError(null);
      loadMasters();
    }
  }

  function next() {
    if (!draft.departmentId || !draft.typeId || !draft.priority) return setError('Choose a department, inspection type and priority.');
    if (!draft.siteAddress.trim()) return setError('Enter the site address.');
    if (draft.latitude == null) return setError('Click the map to mark the site location.');
    setError(null);
    setStep(1);
  }

  function submit() {
    if (draft.assignees.length === 0) return setError('Choose at least one field officer.');
    if (!draft.startDate) return setError('Choose a start date.');
    if (!draft.endDate) return setError('Choose an end date.');
    if (draft.endDate < draft.startDate) return setError('The end date cannot be before the start date.');
    setError(null);
    startSaving(async () => {
      const res = await createInspectionAction(draft);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const chosen = officers
        .filter((o) => draft.assignees.includes(o.value))
        .map((o) => o.label);
      const officerText = chosen.length
        ? chosen.length === 1
          ? chosen[0]
          : `${chosen.length} officers`
        : '';
      toast.success(`Inspection ${res.refNo ?? ''} created${officerText ? ` and assigned to ${officerText}` : ''}`.replace('  ', ' '));
      if (res.warning) toast.warning(res.warning);
      setOpen(false);
      router.push(`/inspections?inspection=${res.id}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button size="lg" data-testid="create-inspection" />}>
        <Plus /> {triggerLabel}
      </DialogTrigger>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-xl"
        data-testid="create-inspection-dialog"
      >
        <DialogHeader className="px-6 pt-5 pb-4">
          <p className="text-[0.6875rem] font-bold tracking-widest text-info uppercase">
            Step {step + 1} of {STEPS.length}
          </p>
          <DialogTitle className="text-xl font-normal text-primary">Create inspection</DialogTitle>
          <DialogDescription className="sr-only">
            Enter the inspection details, then assign it to a field officer.
          </DialogDescription>
        </DialogHeader>
        <Separator />

        <ol className="flex items-center justify-center gap-3 px-6 py-4 text-xs">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-3">
              {i > 0 && <span aria-hidden className="h-px w-16 bg-border sm:w-24" />}
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                    i <= step ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {i + 1}
                </span>
                <span className={i <= step ? 'font-semibold text-primary' : 'text-muted-foreground'}>{label}</span>
              </span>
            </li>
          ))}
        </ol>

        <div className="px-6 pb-6">
          {loading ? (
            <div className="flex h-48 items-center justify-center text-muted-foreground">
              <Spinner />
            </div>
          ) : step === 0 ? (
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="ci-zone">Department *</FieldLabel>
                <OptionSelect
                  id="ci-zone"
                  value={draft.departmentId}
                  options={departments}
                  placeholder="Select department"
                  onChange={changeDepartment}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="ci-type">Inspection type *</FieldLabel>
                  <OptionSelect
                    id="ci-type"
                    value={draft.typeId}
                    options={typeOptions}
                    placeholder={draft.departmentId ? 'Select inspection type' : 'Select a department first'}
                    onChange={(v) => set('typeId', v)}
                    disabled={!draft.departmentId}
                  />
                  {draft.departmentId && typeOptions.length === 0 && (
                    <FieldDescription>No inspection types are set up for this department.</FieldDescription>
                  )}
                </Field>
                <Field>
                  <FieldLabel htmlFor="ci-priority">Priority *</FieldLabel>
                  <OptionSelect
                    id="ci-priority"
                    value={draft.priority}
                    options={PRIORITIES}
                    placeholder="Select priority"
                    onChange={(v) => set('priority', v)}
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="ci-address">Site address *</FieldLabel>
                <div className="relative">
                  <MapPin className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="ci-address"
                    data-testid="ci-address"
                    className="pl-9"
                    placeholder="Enter site address"
                    value={draft.siteAddress}
                    onChange={(e) => set('siteAddress', e.target.value)}
                  />
                </div>
              </Field>
              <Field>
                <FieldLabel>Site location *</FieldLabel>
                <MapContainer
                  label="Site location picker"
                  height={190}
                  points={sitePoints}
                  onPick={pickSite}
                />
                <FieldDescription data-testid="ci-coords">
                  {draft.latitude != null && draft.longitude != null
                    ? `Marked at ${draft.latitude.toFixed(5)}, ${draft.longitude.toFixed(5)}. Click again to move it.`
                    : 'Click the map to mark the site.'}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="ci-instructions">Instructions</FieldLabel>
                <Textarea
                  id="ci-instructions"
                  rows={3}
                  placeholder="Add field instructions and scope…"
                  value={draft.instructions}
                  onChange={(e) => set('instructions', e.target.value)}
                />
                <FieldDescription>Posted as the first comment for the officer.</FieldDescription>
              </Field>
            </FieldGroup>
          ) : (
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="ci-officer">Assign to officers *</FieldLabel>
                <div
                  id="ci-officer"
                  data-testid="ci-officers"
                  className="max-h-56 space-y-1 overflow-y-auto rounded-lg border p-2"
                >
                  {officers.length === 0 ? (
                    <p className="p-2 text-sm text-muted-foreground">No assignable staff.</p>
                  ) : (
                    officers.map((o) => (
                      <label
                        key={o.value}
                        data-testid={`ci-officer-${o.value}`}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
                      >
                        <Checkbox
                          checked={draft.assignees.includes(o.value)}
                          onCheckedChange={() => toggleOfficer(o.value)}
                        />
                        <span className="flex-1">{o.label}</span>
                      </label>
                    ))
                  )}
                </div>
                <FieldDescription>
                  {draft.assignees.length === 0
                    ? 'Select every officer who should work on this inspection.'
                    : `${draft.assignees.length} officer${draft.assignees.length === 1 ? '' : 's'} selected.`}
                </FieldDescription>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="ci-start-date">Start date *</FieldLabel>
                  <Input
                    id="ci-start-date"
                    data-testid="ci-start-date"
                    type="date"
                    value={draft.startDate}
                    onChange={(e) => {
                      const startDate = e.target.value;
                      setError(null);
                      // Keep the range valid: an end date before the new start is cleared.
                      setDraft((d) => ({
                        ...d,
                        startDate,
                        endDate: d.endDate && startDate && d.endDate < startDate ? '' : d.endDate,
                      }));
                    }}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ci-end-date">End date *</FieldLabel>
                  <Input
                    id="ci-end-date"
                    data-testid="ci-end-date"
                    type="date"
                    min={draft.startDate || undefined}
                    value={draft.endDate}
                    onChange={(e) => set('endDate', e.target.value)}
                  />
                </Field>
              </div>
              <Alert className="border-0 bg-info-soft text-info">
                <BellRing />
                <AlertTitle>Assignment notification</AlertTitle>
                <AlertDescription className="text-muted-foreground">
                  Every selected officer sees the inspection in their list on the mobile app.
                </AlertDescription>
              </Alert>
            </FieldGroup>
          )}

          {error && (
            <p role="alert" className="mt-4 text-sm text-destructive" data-testid="ci-error">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="m-0 rounded-none bg-transparent px-6 py-4">
          {step === 0 ? (
            <>
              <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button size="lg" onClick={next} disabled={loading} data-testid="ci-continue">
                Continue <ChevronRight />
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="lg" onClick={() => setStep(0)} disabled={pending}>
                Back
              </Button>
              <Button size="lg" onClick={submit} disabled={pending} data-testid="ci-submit">
                {pending ? 'Creating…' : 'Create inspection'} <ChevronRight />
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
