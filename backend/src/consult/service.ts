import { randomUUID } from 'node:crypto';
import type { Db } from '../db/db.js';
import type { AuthUser } from '../auth/auth.js';
import type { Sealer } from '../util/crypto.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../util/errors.js';

export const LANGUAGES = ['hi', 'en', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or'] as const;
export const SPECIALTIES = ['vedic', 'kp', 'numerology', 'tarot', 'vastu', 'palmistry', 'marriage', 'career', 'health'] as const;

interface ProfileRow {
  user_id: string;
  display_name: string;
  bio: string;
  languages: string[];
  specialties: string[];
  experience_years: number;
  status: string;
  is_online: boolean;
  review_note: string | null;
}

const profileApi = (r: ProfileRow) => ({
  id: r.user_id,
  displayName: r.display_name,
  bio: r.bio,
  languages: r.languages,
  specialties: r.specialties,
  experienceYears: r.experience_years,
  status: r.status,
  isOnline: r.is_online,
  reviewNote: r.review_note,
});

export class ConsultService {
  constructor(
    private readonly db: Db,
    private readonly sealer: Sealer,
  ) {}

  async directory(filter: { language?: string; specialty?: string; onlineOnly?: boolean }) {
    const where = [`p.status = 'approved'`];
    const params: unknown[] = [];
    if (filter.language) {
      params.push(filter.language);
      where.push(`$${params.length} = ANY (p.languages)`);
    }
    if (filter.specialty) {
      params.push(filter.specialty);
      where.push(`$${params.length} = ANY (p.specialties)`);
    }
    if (filter.onlineOnly) where.push('p.is_online');
    const r = await this.db.query<ProfileRow & { next_slot: Date | null }>(
      `SELECT p.*, (SELECT min(s.starts_at) FROM availability_slots s
                     WHERE s.astrologer_id = p.user_id AND s.status = 'open' AND s.starts_at > now()) AS next_slot
         FROM astrologer_profiles p WHERE ${where.join(' AND ')}
        ORDER BY p.is_online DESC, p.experience_years DESC LIMIT 100`,
      params,
    );
    return r.rows.map((row) => ({ ...profileApi(row), nextSlot: row.next_slot ? new Date(row.next_slot).toISOString() : null }));
  }

  async publicProfile(id: string) {
    const r = await this.db.query<ProfileRow>(`SELECT * FROM astrologer_profiles WHERE user_id = $1 AND status = 'approved'`, [id]);
    if (!r.rows[0]) throw notFound('astrologer_not_found');
    const slots = await this.db.query<{ id: string; starts_at: Date; ends_at: Date }>(
      `SELECT id, starts_at, ends_at FROM availability_slots
        WHERE astrologer_id = $1 AND status = 'open' AND starts_at > now() ORDER BY starts_at LIMIT 50`,
      [id],
    );
    return {
      ...profileApi(r.rows[0]),
      slots: slots.rows.map((s) => ({ id: s.id, startsAt: new Date(s.starts_at).toISOString(), endsAt: new Date(s.ends_at).toISOString() })),
    };
  }

  async myProfile(user: AuthUser) {
    const r = await this.db.query<ProfileRow>('SELECT * FROM astrologer_profiles WHERE user_id = $1', [user.id]);
    return r.rows[0] ? profileApi(r.rows[0]) : null;
  }

  /** Apply, or edit an existing profile. Every change goes back to moderation. */
  async upsertProfile(user: AuthUser, p: { displayName: string; bio: string; languages: string[]; specialties: string[]; experienceYears: number }) {
    await this.db.query(
      `INSERT INTO astrologer_profiles (user_id, display_name, bio, languages, specialties, experience_years)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, bio = EXCLUDED.bio,
         languages = EXCLUDED.languages, specialties = EXCLUDED.specialties, experience_years = EXCLUDED.experience_years,
         status = CASE WHEN astrologer_profiles.status = 'suspended' THEN 'suspended' ELSE 'pending' END,
         is_online = false, updated_at = now()`,
      [user.id, p.displayName, p.bio, p.languages, p.specialties, p.experienceYears],
    );
    return this.myProfile(user);
  }

  private async requireApproved(user: AuthUser): Promise<void> {
    const r = await this.db.query<{ status: string }>('SELECT status FROM astrologer_profiles WHERE user_id = $1', [user.id]);
    if (r.rows[0]?.status !== 'approved') throw forbidden('astrologer_not_approved');
  }

  async setOnline(user: AuthUser, online: boolean): Promise<void> {
    await this.requireApproved(user);
    await this.db.query('UPDATE astrologer_profiles SET is_online = $2 WHERE user_id = $1', [user.id, online]);
  }

  async addSlot(user: AuthUser, startsAt: Date, minutes: number) {
    await this.requireApproved(user);
    if (startsAt.getTime() < Date.now() + 5 * 60000) throw badRequest('slot_in_past');
    const endsAt = new Date(startsAt.getTime() + minutes * 60000);
    const overlap = await this.db.query(
      `SELECT 1 FROM availability_slots WHERE astrologer_id = $1 AND status <> 'cancelled' AND starts_at < $3 AND ends_at > $2`,
      [user.id, startsAt, endsAt],
    );
    if (overlap.rowCount > 0) throw conflict('slot_overlaps');
    const id = randomUUID();
    await this.db.query('INSERT INTO availability_slots (id, astrologer_id, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [id, user.id, startsAt, endsAt]);
    return { id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
  }

  async mySlots(user: AuthUser) {
    const r = await this.db.query<{ id: string; starts_at: Date; ends_at: Date; status: string }>(
      `SELECT id, starts_at, ends_at, status FROM availability_slots WHERE astrologer_id = $1 AND ends_at > now() - interval '1 day'
        AND status <> 'cancelled' ORDER BY starts_at`,
      [user.id],
    );
    return r.rows.map((s) => ({ id: s.id, startsAt: new Date(s.starts_at).toISOString(), endsAt: new Date(s.ends_at).toISOString(), status: s.status }));
  }

  async cancelSlot(user: AuthUser, slotId: string): Promise<void> {
    const r = await this.db.query(`UPDATE availability_slots SET status = 'cancelled' WHERE id = $1 AND astrologer_id = $2 AND status = 'open'`, [slotId, user.id]);
    if (r.rowCount === 0) throw notFound('slot_not_found');
  }

  async book(user: AuthUser, slotId: string, topic: string) {
    return this.db.tx(async (q) => {
      const s = (
        await q.query<{ id: string; astrologer_id: string; status: string; starts_at: Date }>(
          `SELECT s.id, s.astrologer_id, s.status, s.starts_at FROM availability_slots s
             JOIN astrologer_profiles p ON p.user_id = s.astrologer_id AND p.status = 'approved'
            WHERE s.id = $1 FOR UPDATE OF s`,
          [slotId],
        )
      ).rows[0];
      if (!s) throw notFound('slot_not_found');
      if (s.astrologer_id === user.id) throw badRequest('cannot_book_self');
      if (s.status !== 'open' || new Date(s.starts_at).getTime() < Date.now()) throw conflict('slot_unavailable');
      const id = randomUUID();
      await q.query(`UPDATE availability_slots SET status = 'booked' WHERE id = $1`, [slotId]);
      await q.query(`INSERT INTO bookings (id, slot_id, user_id, astrologer_id, status, topic) VALUES ($1, $2, $3, $4, 'requested', $5)`, [
        id, slotId, user.id, s.astrologer_id, topic,
      ]);
      return { id, status: 'requested' };
    });
  }

  private async bookingFor(user: AuthUser, id: string) {
    const r = await this.db.query<{ id: string; user_id: string; astrologer_id: string; status: string; slot_id: string }>(
      'SELECT id, user_id, astrologer_id, status, slot_id FROM bookings WHERE id = $1',
      [id],
    );
    const b = r.rows[0];
    if (!b || (b.user_id !== user.id && b.astrologer_id !== user.id)) throw notFound('booking_not_found');
    return b;
  }

  async transition(user: AuthUser, id: string, action: 'confirm' | 'decline' | 'cancel' | 'complete') {
    const b = await this.bookingFor(user, id);
    const isAstrologer = b.astrologer_id === user.id;
    const allowed: Record<typeof action, { from: string[]; to: string; astrologerOnly: boolean }> = {
      confirm: { from: ['requested'], to: 'confirmed', astrologerOnly: true },
      decline: { from: ['requested'], to: 'declined', astrologerOnly: true },
      complete: { from: ['confirmed'], to: 'completed', astrologerOnly: true },
      cancel: { from: ['requested', 'confirmed'], to: 'cancelled', astrologerOnly: false },
    };
    const rule = allowed[action];
    if (rule.astrologerOnly && !isAstrologer) throw forbidden();
    if (!rule.from.includes(b.status)) throw conflict('invalid_booking_state');
    await this.db.tx(async (q) => {
      await q.query('UPDATE bookings SET status = $2, updated_at = now() WHERE id = $1', [id, rule.to]);
      if (rule.to === 'declined' || rule.to === 'cancelled') {
        await q.query(`UPDATE availability_slots SET status = 'open' WHERE id = $1 AND starts_at > now()`, [b.slot_id]);
      }
    });
    return { id, status: rule.to };
  }

  async listBookings(user: AuthUser, as: 'client' | 'astrologer') {
    const col = as === 'client' ? 'b.user_id' : 'b.astrologer_id';
    const r = await this.db.query<{
      id: string; status: string; topic: string; starts_at: Date; ends_at: Date; astrologer_name: string; client_name: string;
      astrologer_id: string; user_id: string;
    }>(
      `SELECT b.id, b.status, b.topic, s.starts_at, s.ends_at, p.display_name AS astrologer_name, u.display_name AS client_name,
              b.astrologer_id, b.user_id
         FROM bookings b JOIN availability_slots s ON s.id = b.slot_id
         JOIN astrologer_profiles p ON p.user_id = b.astrologer_id JOIN users u ON u.id = b.user_id
        WHERE ${col} = $1 ORDER BY s.starts_at DESC LIMIT 100`,
      [user.id],
    );
    return r.rows.map((b) => ({
      id: b.id,
      status: b.status,
      topic: b.topic,
      startsAt: new Date(b.starts_at).toISOString(),
      endsAt: new Date(b.ends_at).toISOString(),
      astrologerId: b.astrologer_id,
      astrologerName: b.astrologer_name,
      clientName: b.client_name || 'Client',
    }));
  }

  async messages(user: AuthUser, bookingId: string, afterId: number) {
    await this.bookingFor(user, bookingId);
    const r = await this.db.query<{ id: string; sender_id: string | null; body_enc: string; created_at: Date }>(
      'SELECT id, sender_id, body_enc, created_at FROM chat_messages WHERE booking_id = $1 AND id > $2 ORDER BY id LIMIT 200',
      [bookingId, afterId],
    );
    return r.rows.map((m) => ({
      id: Number(m.id),
      mine: m.sender_id === user.id,
      body: this.sealer.open(m.body_enc),
      createdAt: new Date(m.created_at).toISOString(),
    }));
  }

  async send(user: AuthUser, bookingId: string, body: string) {
    const b = await this.bookingFor(user, bookingId);
    if (b.status !== 'confirmed') throw conflict('chat_closed');
    const r = await this.db.query<{ id: string; created_at: Date }>(
      'INSERT INTO chat_messages (booking_id, sender_id, body_enc) VALUES ($1, $2, $3) RETURNING id, created_at',
      [bookingId, user.id, this.sealer.seal(body)],
    );
    return { id: Number(r.rows[0]!.id), mine: true, body, createdAt: new Date(r.rows[0]!.created_at).toISOString() };
  }

  async report(user: AuthUser, targetType: 'astrologer' | 'message' | 'booking', targetId: string, reason: string) {
    // Reporters may only report things they can see.
    if (targetType === 'astrologer') await this.publicProfile(targetId);
    if (targetType === 'booking') await this.bookingFor(user, targetId);
    if (targetType === 'message') {
      const m = await this.db.query<{ booking_id: string }>('SELECT booking_id FROM chat_messages WHERE id = $1', [Number(targetId) || 0]);
      if (!m.rows[0]) throw notFound('message_not_found');
      await this.bookingFor(user, m.rows[0].booking_id);
    }
    const id = randomUUID();
    await this.db.query('INSERT INTO abuse_reports (id, reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4, $5)', [
      id, user.id, targetType, targetId, reason,
    ]);
    return { id };
  }

  // ---- Moderation ----

  async modProfiles(status: string) {
    const r = await this.db.query<ProfileRow & { email: string }>(
      `SELECT p.*, u.email FROM astrologer_profiles p JOIN users u ON u.id = p.user_id WHERE p.status = $1 ORDER BY p.updated_at`,
      [status],
    );
    return r.rows.map((x) => ({ ...profileApi(x), email: x.email }));
  }

  async moderateProfile(mod: AuthUser, id: string, decision: 'approve' | 'reject' | 'suspend', note: string) {
    const status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'suspended';
    return this.db.tx(async (q) => {
      const r = await q.query(
        `UPDATE astrologer_profiles SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now(),
                is_online = CASE WHEN $2 = 'approved' THEN is_online ELSE false END WHERE user_id = $1`,
        [id, status, note, mod.id],
      );
      if (r.rowCount === 0) throw notFound('astrologer_not_found');
      if (status === 'approved') await q.query(`UPDATE users SET role = 'astrologer' WHERE id = $1 AND role = 'user'`, [id]);
      if (status === 'suspended') {
        await q.query(`UPDATE availability_slots SET status = 'cancelled' WHERE astrologer_id = $1 AND status = 'open'`, [id]);
      }
      return { id, status };
    });
  }

  async modReports(status: string) {
    const r = await this.db.query<{ id: string; target_type: string; target_id: string; reason: string; status: string; created_at: Date }>(
      'SELECT id, target_type, target_id, reason, status, created_at FROM abuse_reports WHERE status = $1 ORDER BY created_at LIMIT 200',
      [status],
    );
    return r.rows.map((x) => ({ id: x.id, targetType: x.target_type, targetId: x.target_id, reason: x.reason, status: x.status, createdAt: new Date(x.created_at).toISOString() }));
  }

  /** A moderator sees reported content only through a report, never by browsing chats. */
  async modReportDetail(id: string) {
    const r = await this.db.query<{ id: string; target_type: string; target_id: string; reason: string; status: string }>(
      'SELECT id, target_type, target_id, reason, status FROM abuse_reports WHERE id = $1',
      [id],
    );
    const rep = r.rows[0];
    if (!rep) throw notFound('report_not_found');
    let content: unknown = null;
    if (rep.target_type === 'message') {
      const m = await this.db.query<{ body_enc: string; sender_id: string | null; created_at: Date }>(
        'SELECT body_enc, sender_id, created_at FROM chat_messages WHERE id = $1',
        [Number(rep.target_id) || 0],
      );
      if (m.rows[0]) content = { body: this.sealer.open(m.rows[0].body_enc), senderId: m.rows[0].sender_id, createdAt: new Date(m.rows[0].created_at).toISOString() };
    } else if (rep.target_type === 'astrologer') {
      const p = await this.db.query<ProfileRow>('SELECT * FROM astrologer_profiles WHERE user_id = $1', [rep.target_id]);
      content = p.rows[0] ? profileApi(p.rows[0]) : null;
    }
    return { id: rep.id, targetType: rep.target_type, targetId: rep.target_id, reason: rep.reason, status: rep.status, content };
  }

  async resolveReport(mod: AuthUser, id: string, outcome: 'resolved' | 'dismissed', note: string, suspendAstrologer: boolean) {
    const rep = await this.modReportDetail(id);
    if (rep.status !== 'open') throw conflict('report_closed');
    if (suspendAstrologer) {
      if (rep.targetType !== 'astrologer') throw badRequest('not_an_astrologer_report');
      await this.moderateProfile(mod, rep.targetId, 'suspend', note);
    }
    await this.db.query(
      'UPDATE abuse_reports SET status = $2, resolution_note = $3, handled_by = $4, handled_at = now() WHERE id = $1',
      [id, outcome, note, mod.id],
    );
    return { id, status: outcome };
  }
}

export function requireModerator(user: AuthUser): void {
  if (user.role !== 'moderator') throw new HttpError(403, 'moderator_only');
}
