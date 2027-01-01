import type { Role } from '@/lib/nav/navigation';

/**
 * Roles allowed to use the Admin Panel. Field officers work only in the mobile app.
 * `inspection_role()` returns 'field_officer' for accounts with no staff_roles row, so
 * those are kept out too.
 */
export const PANEL_ROLES: readonly Role[] = ['supervisor', 'dept_head', 'admin'];

export function canUsePanel(role: string | null | undefined): boolean {
  return PANEL_ROLES.includes(role as Role);
}

export const NO_PANEL_ACCESS_MESSAGE =
  'This account does not have access to the admin panel. Field officers should use the mobile app.';

/** Query value put on /login when an existing session is signed out for lacking access. */
export const NO_ACCESS_PARAM = 'no_access';
