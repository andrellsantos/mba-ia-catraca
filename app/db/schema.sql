CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('organizer', 'participant'))
);

CREATE TABLE IF NOT EXISTS events (
  id          text PRIMARY KEY,
  owner_id    text NOT NULL REFERENCES users (id),
  name        text NOT NULL,
  starts_at   timestamptz NOT NULL,
  venue       text NOT NULL,
  capacity    integer NOT NULL CHECK (capacity >= 1),
  price_cents integer NOT NULL CHECK (price_cents > 0),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tickets (
  id             text PRIMARY KEY,
  event_id       text NOT NULL REFERENCES events (id),
  user_id        text REFERENCES users (id),
  buyer_email    text NOT NULL,
  code           text NOT NULL UNIQUE,
  status         text NOT NULL CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  checked_in     boolean NOT NULL DEFAULT false,
  price_cents    integer NOT NULL,
  gateway_result text NOT NULL CHECK (gateway_result IN ('approved', 'declined')),
  gateway_due_at timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tickets_event_status ON tickets (event_id, status);
CREATE INDEX IF NOT EXISTS tickets_user ON tickets (user_id);
