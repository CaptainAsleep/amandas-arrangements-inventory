/**
 * Access model (R18): a short allowlist of members, each with a role.
 * Members are keyed by lower-cased email so they can be added from the
 * Firebase console without knowing a UID.
 *
 *   members/{email} = { role: 'editor' | 'viewer', name: string }
 *
 * Amanda is the only editor in prod. Michael is a viewer in prod and an
 * editor in dev. F02 (staff accounts) extends this collection later.
 */
export type Role = 'editor' | 'viewer';

export interface Member {
  email: string;
  role: Role;
  name?: string;
}

export const MEMBERS = 'members';

export function memberKey(email: string): string {
  return email.trim().toLowerCase();
}

export function isRole(value: unknown): value is Role {
  return value === 'editor' || value === 'viewer';
}
