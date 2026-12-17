// Who may enter past days.
// - Admins can edit any past session.
// - Staff can edit past days only when an admin unlocked them in Settings (store lock
//   off, or the user is on the store's allowed list), and only back to PAST_DAYS ago.
// - The "enter a past day" calendar offers the same PAST_DAYS for everyone, admins too.

export const PAST_DAYS = 2

// Local calendar date (YYYY-MM-DD), `offset` days from today.
export function localDate(offset = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return d.toLocaleDateString('en-CA')
}

export type StoreLock = { past_lock: boolean | null; past_edit_users: string[] | null }

// A missing row (e.g. migration not run) means locked.
export function unlockedFor(lock: StoreLock | null, userId: string): boolean {
  return !!lock && (lock.past_lock === false || (lock.past_edit_users ?? []).includes(userId))
}
