-- Taarak initial schema

CREATE TABLE users (
  id                     uuid PRIMARY KEY,
  google_sub             text UNIQUE,
  email                  text NOT NULL,
  display_name           text NOT NULL DEFAULT '',
  role                   text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'astrologer', 'moderator')),
  locale                 text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi')),
  play_account_id        text NOT NULL UNIQUE,
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_idx ON users (lower(email));

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

-- GeoNames gazetteer (CC BY 4.0)
CREATE TABLE cities (
  id            integer PRIMARY KEY,
  name          text NOT NULL,
  ascii_name    text NOT NULL,
  admin1_name   text NOT NULL DEFAULT '',
  country_code  char(2) NOT NULL,
  country_name  text NOT NULL DEFAULT '',
  lat           double precision NOT NULL,
  lon           double precision NOT NULL,
  timezone      text NOT NULL,
  population    integer NOT NULL DEFAULT 0
);
CREATE TABLE city_names (
  city_id    integer NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name_norm  text NOT NULL,
  PRIMARY KEY (name_norm, city_id)
);
CREATE INDEX city_names_prefix_idx ON city_names (name_norm text_pattern_ops);

CREATE TABLE kundalis (
  id                  uuid PRIMARY KEY,
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                text NOT NULL,
  gender              text NOT NULL DEFAULT 'unspecified' CHECK (gender IN ('male', 'female', 'other', 'unspecified')),
  birth_date          date NOT NULL,
  birth_time          time NOT NULL,
  city_id             integer REFERENCES cities(id),
  place_label         text NOT NULL,
  lat                 double precision NOT NULL,
  lon                 double precision NOT NULL,
  timezone            text NOT NULL,
  utc_offset_minutes  double precision NOT NULL,
  birth_utc           timestamptz NOT NULL,
  calc                jsonb NOT NULL,
  calc_version        text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kundalis_user_idx ON kundalis (user_id, created_at DESC);

-- Google Play purchases. Tokens are stored encrypted; lookups use a SHA-256 hash.
CREATE TABLE purchases (
  id                  uuid PRIMARY KEY,
  token_hash          text NOT NULL UNIQUE,
  token_enc           text NOT NULL,
  product_id          text NOT NULL,
  order_id            text,
  user_id             uuid REFERENCES users(id) ON DELETE SET NULL,
  kundali_id          uuid REFERENCES kundalis(id) ON DELETE SET NULL,
  state               text NOT NULL CHECK (state IN ('pending', 'purchased', 'canceled', 'refunded', 'duplicate')),
  consumed            boolean NOT NULL DEFAULT false,
  test_purchase       boolean NOT NULL DEFAULT false,
  purchase_time       timestamptz,
  refund_requested_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchases_kundali_idx ON purchases (kundali_id);
CREATE INDEX purchases_unconsumed_idx ON purchases (state) WHERE consumed = false;
CREATE INDEX purchases_order_idx ON purchases (order_id);

CREATE TABLE report_unlocks (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kundali_id     uuid NOT NULL REFERENCES kundalis(id) ON DELETE CASCADE,
  purchase_id    uuid NOT NULL REFERENCES purchases(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  revoke_reason  text
);
-- At most one live unlock per report: the database itself prevents double unlocks.
CREATE UNIQUE INDEX report_unlocks_live_idx ON report_unlocks (kundali_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX report_unlocks_purchase_idx ON report_unlocks (purchase_id);

CREATE TABLE report_files (
  kundali_id   uuid NOT NULL REFERENCES kundalis(id) ON DELETE CASCADE,
  lang         text NOT NULL CHECK (lang IN ('en', 'hi')),
  calc_hash    text NOT NULL,
  storage_key  text NOT NULL,
  size_bytes   integer NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kundali_id, lang)
);

CREATE TABLE play_notifications (
  message_id   text PRIMARY KEY,
  kind         text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);

-- Consultations
CREATE TABLE astrologer_profiles (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name      text NOT NULL,
  bio               text NOT NULL,
  languages         text[] NOT NULL,
  specialties       text[] NOT NULL,
  experience_years  integer NOT NULL CHECK (experience_years BETWEEN 0 AND 80),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  is_online         boolean NOT NULL DEFAULT false,
  review_note       text,
  reviewed_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX astrologer_status_idx ON astrologer_profiles (status);

CREATE TABLE availability_slots (
  id             uuid PRIMARY KEY,
  astrologer_id  uuid NOT NULL REFERENCES astrologer_profiles(user_id) ON DELETE CASCADE,
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'booked', 'cancelled')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX slots_astrologer_idx ON availability_slots (astrologer_id, starts_at);

CREATE TABLE bookings (
  id             uuid PRIMARY KEY,
  slot_id        uuid NOT NULL REFERENCES availability_slots(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  astrologer_id  uuid NOT NULL REFERENCES astrologer_profiles(user_id) ON DELETE CASCADE,
  status         text NOT NULL CHECK (status IN ('requested', 'confirmed', 'declined', 'cancelled', 'completed')),
  topic          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
-- A slot can hold only one active booking.
CREATE UNIQUE INDEX bookings_active_slot_idx ON bookings (slot_id) WHERE status IN ('requested', 'confirmed', 'completed');
CREATE INDEX bookings_user_idx ON bookings (user_id, created_at DESC);
CREATE INDEX bookings_astrologer_idx ON bookings (astrologer_id, created_at DESC);

CREATE TABLE chat_messages (
  id          bigserial PRIMARY KEY,
  booking_id  uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  sender_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  body_enc    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_booking_idx ON chat_messages (booking_id, id);

CREATE TABLE abuse_reports (
  id               uuid PRIMARY KEY,
  reporter_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  target_type      text NOT NULL CHECK (target_type IN ('astrologer', 'message', 'booking')),
  target_id        text NOT NULL,
  reason           text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolution_note  text,
  handled_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  handled_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX abuse_reports_status_idx ON abuse_reports (status, created_at);
