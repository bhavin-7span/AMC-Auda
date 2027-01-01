'use server';

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { canUsePanel, NO_PANEL_ACCESS_MESSAGE } from '@/lib/auth/panel-access';

export interface LoginState {
  error: string | null;
  /** Echoed back so the email field keeps its value after a failed attempt. */
  email?: string;
}

/**
 * Server action: sign in with email + password against Supabase Auth.
 *
 * Returns a GENERIC error on failure (req 1.2 — never reveal whether the email or the
 * password was wrong). On success, redirects to the dashboard. Supabase Auth enforces
 * password policy, lockout and (if enabled) leaked-password protection server-side.
 */
export async function loginAction(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');

  if (!email || !password) {
    return { error: 'Enter your email and password.', email };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    // Generic message regardless of the underlying reason (req 1.2).
    // NOTE: failed-login auditing is sourced from Supabase Auth's own server-side logs,
    // not written here — there is no authenticated session to attribute the write to, and
    // an anon-writable audit path would be an abuse vector.
    return { error: 'Invalid email or password.', email };
  }

  // Only supervisors, department heads and admins may use the panel. Field officers (and
  // accounts with no role, which inspection_role() reports as field_officer) are signed
  // straight back out. Fail closed if the role cannot be read.
  const { data: role, error: roleError } = await supabase.rpc('inspection_role');
  if (roleError || !canUsePanel(role)) {
    try {
      await supabase.rpc('write_audit_log', {
        p_action: 'login_denied',
        p_entity: 'auth.users',
        p_entity_id: undefined,
        p_before: undefined,
        p_after: { reason: roleError ? 'role_unavailable' : 'role_not_allowed', role: role ?? null } as never,
        p_client: 'web',
      });
    } catch {
      // Never block on the audit write.
    }
    await supabase.auth.signOut();
    return {
      error: roleError ? 'Could not verify your access. Please try again.' : NO_PANEL_ACCESS_MESSAGE,
      email,
    };
  }

  // Record the successful login in the append-only audit trail (req 9.1). We now have a
  // session, so write_audit_log can attribute it to the user.
  try {
    await supabase.rpc('write_audit_log', {
      p_action: 'login',
      p_entity: 'auth.users',
      p_entity_id: undefined,
      p_before: undefined,
      p_after: undefined,
      p_client: 'web',
    });
  } catch {
    // Non-fatal: never block sign-in on an audit write.
  }

  redirect('/dashboard');
}
