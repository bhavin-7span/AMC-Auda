'use client';

import { useSearchParams } from 'next/navigation';
import { NO_ACCESS_PARAM, NO_PANEL_ACCESS_MESSAGE } from '@/lib/auth/panel-access';

/** Explains why the user landed on /login after being signed out for lacking panel access. */
export function AccessNotice() {
  const params = useSearchParams();
  if (params.get('error') !== NO_ACCESS_PARAM) return null;
  return (
    <p
      role="alert"
      data-testid="login-no-access"
      className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {NO_PANEL_ACCESS_MESSAGE}
    </p>
  );
}
