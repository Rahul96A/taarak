import type { Db } from '../db/db.js';
import type { ReportStorage } from '../storage/storage.js';

/**
 * Deletes an account and its personal data: profile, birth details and charts, generated PDFs,
 * astrologer profile and slots, bookings and chat messages, sessions.
 * Purchase rows are kept for tax and refund records but are detached from the person
 * (user_id and kundali_id become NULL through ON DELETE SET NULL).
 */
export async function deleteAccount(db: Db, storage: ReportStorage, userId: string): Promise<void> {
  await storage.deletePrefix(`reports/${userId}/`);
  await db.tx(async (q) => {
    // Bookings where the user is the astrologer cascade through astrologer_profiles; where the user is
    // the client they cascade through users. Messages cascade with their booking.
    await q.query('DELETE FROM astrologer_profiles WHERE user_id = $1', [userId]);
    await q.query('UPDATE abuse_reports SET reporter_id = NULL WHERE reporter_id = $1', [userId]);
    await q.query('DELETE FROM users WHERE id = $1', [userId]);
  });
}
