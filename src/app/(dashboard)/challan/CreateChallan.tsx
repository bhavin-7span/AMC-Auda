'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState, useTransition } from 'react';
import { ChevronRight, Crosshair, Eye, ImagePlus, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { MapContainer } from '@/components/ui/MapContainer';
import { Button } from '@/components/ui/button';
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

export interface DeptOption {
  id: string;
  name: string;
}

/** The mobile-app RPCs used here are not in the generated database types. */
type LooseRpc = (fn: string, args?: object) => Promise<{ data: unknown; error: { message: string } | null }>;
const looseRpc = (client: ReturnType<typeof createClient>) => client.rpc.bind(client) as unknown as LooseRpc;

const MAX_PHOTOS = 5;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const LIMITS = { amount: 10, remarks: 1000, place: 300, name: 100, mobile: 10, address: 300 } as const;

interface Option {
  value: string;
  label: string;
}
interface ChallanType {
  id: string;
  name: string;
  department_id: string | null;
  amount: number | null;
}
interface Officer {
  id: string;
  full_name: string;
  employee_id: string;
}
interface Photo {
  id: string;
  file: File;
  preview: string;
}
interface Draft {
  departmentId: string;
  typeId: string;
  amount: string;
  remarks: string;
  place: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  name: string;
  mobile: string;
  address: string;
}

const EMPTY: Draft = {
  departmentId: '',
  typeId: '',
  amount: '',
  remarks: '',
  place: '',
  latitude: null,
  longitude: null,
  accuracy: null,
  name: '',
  mobile: '',
  address: '',
};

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

function Counter({ value, max }: { value: string; max: number }) {
  return (
    <p className="text-right text-xs text-muted-foreground">
      {value.length}/{max}
    </p>
  );
}

const MAX_EDGE = 2560;

/**
 * The challan-evidence bucket accepts only image/jpeg (max 10 MB), the format the mobile
 * app uploads. Re-encode whatever the user picked (PNG, WebP, HEIC where the browser can
 * decode it) as JPEG, scaling very large images down, so any photo can be attached.
 */
async function toJpeg(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    // JPEG has no transparency; paint white so transparent PNG areas do not turn black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new Error('encode failed');
    const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified });
  } finally {
    bitmap.close();
  }
}

function formatIst(d: Date): string {
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * "New challan" dialog. Mirrors the mobile app's New challan form (department, violation,
 * fine, remarks, officer/date/location, violator details, 1-5 incident photos) and then a
 * Preview step. Submitting uploads the photos to the challan-evidence bucket under the
 * signed-in user's folder and calls the same issue_challan RPC the mobile app uses, so
 * every rule (type belongs to department, 10-digit mobile, lengths, photo required) is
 * enforced by the backend. The challan is issued immediately, as on mobile.
 */
export function CreateChallan() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<0 | 1>(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Option[]>([]);
  const [types, setTypes] = useState<ChallanType[]>([]);
  const [officer, setOfficer] = useState<Officer | null>(null);
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [pending, startSaving] = useTransition();
  const [openedAt, setOpenedAt] = useState<Date>(() => new Date());
  const fileInput = useRef<HTMLInputElement>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setError(null);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const typeOptions = useMemo(
    () =>
      types
        .filter((t) => draft.departmentId && (t.department_id === null || t.department_id === draft.departmentId))
        .map((t) => ({ value: t.id, label: t.name })),
    [types, draft.departmentId],
  );

  const changeDepartment = (departmentId: string) => {
    setError(null);
    setDraft((d) => ({ ...d, departmentId, typeId: '', amount: '' }));
  };

  // Picking a violation pre-fills the configured fine; the officer can still change it.
  const changeType = (typeId: string) => {
    const t = types.find((x) => x.id === typeId);
    setError(null);
    setDraft((d) => ({ ...d, typeId, amount: t?.amount != null ? String(t.amount) : d.amount }));
  };

  const sitePoints = useMemo(
    () =>
      draft.latitude != null && draft.longitude != null
        ? [{ id: 'site', lat: draft.latitude, lon: draft.longitude, label: 'Violation location' }]
        : [],
    [draft.latitude, draft.longitude],
  );
  const pickSite = useCallback((lat: number, lon: number) => {
    setError(null);
    setDraft((d) => ({ ...d, latitude: lat, longitude: lon, accuracy: null }));
  }, []);

  function useMyLocation() {
    if (!navigator.geolocation) return setError('This browser cannot read your location. Click the map instead.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setError(null);
        setDraft((d) => ({
          ...d,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        }));
      },
      () => {
        setLocating(false);
        setError('Could not read your location. Allow location access or click the map instead.');
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  function loadMasters() {
    setLoading(true);
    const supabase = createClient();
    void looseRpc(supabase)('get_challan_masters').then(({ data, error: rpcError }) => {
      if (rpcError || !data) {
        setError('Could not load challan masters. Close and try again.');
        setLoading(false);
        return;
      }
      const m = data as {
        officer?: Officer;
        departments?: { id: string; name: string }[];
        types?: ChallanType[];
      };
      setOfficer(m.officer ?? null);
      setDepartments((m.departments ?? []).map((d) => ({ value: d.id, label: d.name })));
      setTypes(m.types ?? []);
      setLoading(false);
    });
  }

  function clearPhotos() {
    setPhotos((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.preview));
      return [];
    });
  }

  function onOpenChange(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (next) {
      setStep(0);
      setDraft(EMPTY);
      clearPhotos();
      setError(null);
      setOpenedAt(new Date());
      loadMasters();
    } else {
      clearPhotos();
    }
  }

  async function addPhotos(files: FileList | null) {
    if (!files) return;
    const picked = Array.from(files);
    if (fileInput.current) fileInput.current.value = '';
    const accepted: Photo[] = [];
    for (const original of picked) {
      if (!original.type.startsWith('image/')) {
        setError('Only image files can be attached.');
        continue;
      }
      let file = original;
      try {
        file = await toJpeg(original);
      } catch {
        // Already a small JPEG the browser could not re-encode is still acceptable as is.
        if (original.type !== 'image/jpeg') {
          setError(`"${original.name}" could not be read as an image. Try a JPEG or PNG.`);
          continue;
        }
      }
      if (file.size > MAX_PHOTO_BYTES) {
        setError(`"${original.name}" is larger than 10 MB.`);
        continue;
      }
      accepted.push({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) });
    }
    setPhotos((prev) => {
      const room = MAX_PHOTOS - prev.length;
      if (accepted.length > room) {
        accepted.slice(room).forEach((p) => URL.revokeObjectURL(p.preview));
        setError(`You can attach at most ${MAX_PHOTOS} photos.`);
      }
      return [...prev, ...accepted.slice(0, room)];
    });
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const gone = prev.find((p) => p.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return prev.filter((p) => p.id !== id);
    });
  }

  /** Returns an error message, or null when the form can be previewed. */
  function validate(): string | null {
    if (!draft.departmentId) return 'Select a department.';
    if (!draft.typeId) return 'Select the violation / reason.';
    const amount = draft.amount.trim();
    if (amount && !/^\d+(\.\d{1,2})?$/.test(amount)) return 'Enter the fine amount as a number, e.g. 500.';
    if (draft.latitude == null || draft.longitude == null) {
      return 'Mark the violation location: use your location or click the map.';
    }
    if (draft.name.trim().length < 2) return 'Enter the violator name (at least 2 characters).';
    if (!/^[0-9]{10}$/.test(draft.mobile.trim())) return 'Enter a 10-digit mobile number.';
    if (!draft.address.trim()) return 'Enter the violator address.';
    if (photos.length === 0) return 'Attach at least one incident photo.';
    return null;
  }

  function preview() {
    const problem = validate();
    if (problem) return setError(problem);
    setError(null);
    setStep(1);
  }

  function submit() {
    const problem = validate();
    if (problem || !officer) return setError(problem ?? 'Officer details are missing. Close and try again.');
    setError(null);
    startSaving(async () => {
      const supabase = createClient();
      const challanId = crypto.randomUUID();
      const uploaded: string[] = [];
      try {
        const issuedAt = new Date();
        const photoPayload = [];
        for (const p of photos) {
          const path = `${officer.id}/${challanId}/${p.id}.jpg`;
          const { error: upError } = await supabase.storage
            .from('challan-evidence')
            .upload(path, p.file, { contentType: 'image/jpeg', upsert: false });
          if (upError) throw new Error(`Photo upload failed: ${upError.message}`);
          uploaded.push(path);
          photoPayload.push({
            id: p.id,
            storage_path: path,
            latitude: draft.latitude,
            longitude: draft.longitude,
            accuracy_m: draft.accuracy,
            is_mocked: false,
            captured_at: new Date(p.file.lastModified || Date.now()).toISOString(),
            clock_suspect: false,
          });
        }
        const amount = draft.amount.trim();
        const { error: issueError } = await looseRpc(supabase)('issue_challan', {
          p: {
            id: challanId,
            department_id: draft.departmentId,
            type_id: draft.typeId,
            amount: amount || null,
            reason: draft.remarks.trim() || null,
            location_name: draft.place.trim() || null,
            latitude: draft.latitude,
            longitude: draft.longitude,
            accuracy_m: draft.accuracy,
            is_mocked: false,
            issued_at: issuedAt.toISOString(),
            violator_name: draft.name.trim(),
            violator_mobile: draft.mobile.trim(),
            violator_address: draft.address.trim(),
            photos: photoPayload,
          },
        });
        if (issueError) throw new Error(issueError.message);
        toast.success('Challan issued');
        setOpen(false);
        clearPhotos();
        router.push(`/challan?challan=${challanId}`, { scroll: false });
        router.refresh();
      } catch (e) {
        // Best effort: drop photos uploaded for a challan that was not created.
        if (uploaded.length) void supabase.storage.from('challan-evidence').remove(uploaded);
        const m = e instanceof Error ? e.message : 'Could not issue the challan.';
        setError(
          /invalid department or challan type/i.test(m)
            ? 'The violation does not belong to the selected department.'
            : /invalid challan payload/i.test(m)
              ? 'Some details are invalid. Check the mobile number, name and location.'
              : m,
        );
        setStep(0);
      }
    });
  }

  const departmentName = departments.find((d) => d.value === draft.departmentId)?.label ?? '—';
  const typeName = typeOptions.find((t) => t.value === draft.typeId)?.label ?? '—';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button size="lg" data-testid="new-challan" />}>
        <Plus /> New challan
      </DialogTrigger>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        data-testid="challan-form"
      >
        <DialogHeader className="shrink-0 px-6 pt-5 pb-4 pr-12">
          <DialogTitle className="text-xl font-normal text-primary">
            {step === 0 ? 'New challan' : 'Preview challan'}
          </DialogTitle>
          <DialogDescription>
            {step === 0
              ? 'Fill in the details and attach incident photos. The challan is issued when you confirm.'
              : 'Check the details. Issuing creates the challan and its reference number.'}
          </DialogDescription>
        </DialogHeader>
        <Separator className="shrink-0" />
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5" data-testid="challan-scroll">
          {loading ? (
            <div className="flex h-48 items-center justify-center text-muted-foreground">
              <Spinner />
            </div>
          ) : step === 0 ? (
            <>
              <section className="space-y-4">
                <h3 className="text-base font-semibold">Violation</h3>
                <FieldGroup className="gap-4">
                  <Field>
                    <FieldLabel htmlFor="challan-department">Department *</FieldLabel>
                    <OptionSelect
                      id="challan-department"
                      value={draft.departmentId}
                      options={departments}
                      placeholder="Select"
                      onChange={changeDepartment}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="challan-type">Violation / reason *</FieldLabel>
                    <OptionSelect
                      id="challan-type"
                      value={draft.typeId}
                      options={typeOptions}
                      placeholder={draft.departmentId ? 'Select' : 'Select a department first'}
                      onChange={changeType}
                      disabled={!draft.departmentId}
                    />
                    {draft.departmentId && typeOptions.length === 0 && (
                      <FieldDescription>No violations are set up for this department.</FieldDescription>
                    )}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="challan-amount">Fine amount (₹, optional)</FieldLabel>
                    <Input
                      id="challan-amount"
                      data-testid="challan-amount"
                      inputMode="decimal"
                      placeholder="e.g. 500"
                      maxLength={LIMITS.amount}
                      value={draft.amount}
                      onChange={(e) => set('amount', e.target.value)}
                    />
                    <Counter value={draft.amount} max={LIMITS.amount} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="challan-remarks">Remarks (optional)</FieldLabel>
                    <Textarea
                      id="challan-remarks"
                      rows={3}
                      maxLength={LIMITS.remarks}
                      value={draft.remarks}
                      onChange={(e) => set('remarks', e.target.value)}
                    />
                    <Counter value={draft.remarks} max={LIMITS.remarks} />
                  </Field>
                </FieldGroup>
              </section>

              <section className="space-y-4">
                <h3 className="text-base font-semibold">Officer, date and location</h3>
                <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Officer</dt>
                  <dd data-testid="challan-officer">{officer?.full_name || '—'}</dd>
                  <dt className="text-muted-foreground">Employee ID</dt>
                  <dd>{officer?.employee_id || '—'}</dd>
                  <dt className="text-muted-foreground">Date and time</dt>
                  <dd>{formatIst(openedAt)}</dd>
                  <dt className="text-muted-foreground">GPS location</dt>
                  <dd data-testid="challan-coords">
                    {draft.latitude != null && draft.longitude != null
                      ? `${draft.latitude.toFixed(6)}, ${draft.longitude.toFixed(6)}${
                          draft.accuracy != null ? ` (±${Math.round(draft.accuracy)} m)` : ''
                        }`
                      : 'Not marked'}
                  </dd>
                </dl>
                <Button type="button" variant="outline" className="w-full" onClick={useMyLocation} disabled={locating}>
                  <Crosshair /> {locating ? 'Locating…' : 'Refresh GPS'}
                </Button>
                <MapContainer label="Violation location picker" height={190} points={sitePoints} onPick={pickSite} />
                <FieldDescription>Use your location, or click the map to mark the spot.</FieldDescription>
                <Field>
                  <FieldLabel htmlFor="challan-place">Place / landmark (optional)</FieldLabel>
                  <Input
                    id="challan-place"
                    placeholder="e.g. Near Lal Darwaja bus stand"
                    maxLength={LIMITS.place}
                    value={draft.place}
                    onChange={(e) => set('place', e.target.value)}
                  />
                  <Counter value={draft.place} max={LIMITS.place} />
                </Field>
              </section>

              <section className="space-y-4">
                <h3 className="text-base font-semibold">Violator details</h3>
                <FieldGroup className="gap-4">
                  <Field>
                    <FieldLabel htmlFor="challan-name">Name *</FieldLabel>
                    <Input
                      id="challan-name"
                      data-testid="challan-name"
                      maxLength={LIMITS.name}
                      value={draft.name}
                      onChange={(e) => set('name', e.target.value)}
                    />
                    <Counter value={draft.name} max={LIMITS.name} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="challan-mobile">Mobile number *</FieldLabel>
                    <Input
                      id="challan-mobile"
                      data-testid="challan-mobile"
                      inputMode="numeric"
                      maxLength={LIMITS.mobile}
                      value={draft.mobile}
                      onChange={(e) => set('mobile', e.target.value.replace(/\D/g, ''))}
                    />
                    <Counter value={draft.mobile} max={LIMITS.mobile} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="challan-address">Address *</FieldLabel>
                    <Textarea
                      id="challan-address"
                      data-testid="challan-address"
                      rows={3}
                      maxLength={LIMITS.address}
                      value={draft.address}
                      onChange={(e) => set('address', e.target.value)}
                    />
                    <Counter value={draft.address} max={LIMITS.address} />
                  </Field>
                </FieldGroup>
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold">Incident photos *</h3>
                  <span className="text-xs text-muted-foreground">
                    {photos.length}/{MAX_PHOTOS}
                  </span>
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  data-testid="challan-photo-input"
                  onChange={(e) => void addPhotos(e.target.files)}
                />
                {photos.length > 0 && (
                  <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {photos.map((p) => (
                      <li key={p.id} className="relative aspect-square overflow-hidden rounded-lg border">
                        {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                        <img src={p.preview} alt={p.file.name} className="size-full object-cover" />
                        <button
                          type="button"
                          aria-label={`Remove ${p.file.name}`}
                          onClick={() => removePhoto(p.id)}
                          className="absolute top-1 right-1 rounded-full bg-background/90 p-1 shadow"
                        >
                          <X className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => fileInput.current?.click()}
                  disabled={photos.length >= MAX_PHOTOS}
                >
                  <ImagePlus /> Add photo
                </Button>
              </section>
            </>
          ) : (
            <dl className="grid grid-cols-[9rem_1fr] gap-y-2 text-sm" data-testid="challan-preview">
              <dt className="text-muted-foreground">Department</dt>
              <dd>{departmentName}</dd>
              <dt className="text-muted-foreground">Violation / reason</dt>
              <dd>{typeName}</dd>
              <dt className="text-muted-foreground">Fine amount</dt>
              <dd>{draft.amount.trim() ? `₹ ${draft.amount.trim()}` : '—'}</dd>
              <dt className="text-muted-foreground">Remarks</dt>
              <dd className="break-words whitespace-pre-wrap">{draft.remarks.trim() || '—'}</dd>
              <dt className="text-muted-foreground">Officer</dt>
              <dd>
                {officer?.full_name} {officer?.employee_id ? `(${officer.employee_id})` : ''}
              </dd>
              <dt className="text-muted-foreground">Date and time</dt>
              <dd>{formatIst(openedAt)}</dd>
              <dt className="text-muted-foreground">GPS location</dt>
              <dd>
                {draft.latitude?.toFixed(6)}, {draft.longitude?.toFixed(6)}
              </dd>
              <dt className="text-muted-foreground">Place / landmark</dt>
              <dd>{draft.place.trim() || '—'}</dd>
              <dt className="text-muted-foreground">Violator</dt>
              <dd>{draft.name.trim()}</dd>
              <dt className="text-muted-foreground">Mobile</dt>
              <dd>{draft.mobile.trim()}</dd>
              <dt className="text-muted-foreground">Address</dt>
              <dd className="break-words whitespace-pre-wrap">{draft.address.trim()}</dd>
              <dt className="text-muted-foreground">Photos</dt>
              <dd>
                <ul className="flex flex-wrap gap-2">
                  {photos.map((p) => (
                    <li key={p.id} className="size-16 overflow-hidden rounded-md border">
                      {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                      <img src={p.preview} alt={p.file.name} className="size-full object-cover" />
                    </li>
                  ))}
                </ul>
              </dd>
            </dl>
          )}
        </div>
        {error && (
          <p
            role="alert"
            className="shrink-0 border-t bg-destructive/5 px-6 py-2 text-sm text-destructive"
            data-testid="challan-error"
          >
            {error}
          </p>
        )}
        <DialogFooter className="m-0 shrink-0 rounded-none bg-background px-6 py-4">
          {step === 0 ? (
            <>
              <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button size="lg" onClick={preview} disabled={loading} data-testid="challan-preview-btn">
                <Eye /> Preview
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="lg" onClick={() => setStep(0)} disabled={pending}>
                Back
              </Button>
              <Button size="lg" onClick={submit} disabled={pending} data-testid="challan-save">
                {pending ? 'Issuing…' : 'Issue challan'} <ChevronRight />
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
