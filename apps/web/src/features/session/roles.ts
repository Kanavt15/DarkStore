import type { Role } from '@darkstore/contracts';

export const ROLE_HOME: Record<Role, '/shop' | '/pick' | '/manage'> = {
  CUSTOMER: '/shop',
  PICKER: '/pick',
  MANAGER: '/manage',
};

export const ROLE_NAME: Record<Role, string> = {
  CUSTOMER: 'Customer',
  PICKER: 'Picker',
  MANAGER: 'Manager',
};

/**
 * Where to go after signing in. The requested page is used only when it belongs
 * to the role, which also rules out links that point to another site.
 */
export function landingPage(role: Role, requested: string | undefined): string {
  const home = ROLE_HOME[role];
  const path = requested?.split(/[?#]/)[0];
  const isOwnPage = path === home || path?.startsWith(`${home}/`);
  return requested && isOwnPage ? requested : home;
}
