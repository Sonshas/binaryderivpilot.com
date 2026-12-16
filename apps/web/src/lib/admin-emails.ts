import type { UserRole } from '@/types'

function parseEmails(raw: string | undefined): Set<string> {
  const emails = new Set<string>()
  if (!raw) return emails
  for (const part of raw.split(/[,;\s]+/)) {
    const email = part.trim().toLowerCase()
    if (email.includes('@')) emails.add(email)
  }
  return emails
}

const ADMIN_EMAILS = parseEmails(import.meta.env.VITE_ADMIN_EMAILS)
const VIP_EMAILS = parseEmails(import.meta.env.VITE_VIP_EMAILS)

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.trim().toLowerCase())
}

const STAFF_ROLES = new Set(['admin', 'superadmin', 'finance'])

/** Allow-listed email, or a staff role stored on the account. */
export function isStaffUser(email: string | null | undefined, role?: string | null): boolean {
  if (isAdminEmail(email)) return true
  return role != null && STAFF_ROLES.has(role)
}

export function isVipEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return VIP_EMAILS.has(email.trim().toLowerCase())
}

export function roleWithAdminList(email: string | null | undefined, role: UserRole): UserRole {
  if (!isAdminEmail(email)) return role
  if (role === 'trader') return 'admin'
  return role
}
