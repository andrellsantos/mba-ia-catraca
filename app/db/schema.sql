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
