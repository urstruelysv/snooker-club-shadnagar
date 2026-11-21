CREATE TABLE IF NOT EXISTS club_settings (id integer PRIMARY KEY CHECK(id=1), name text NOT NULL, address text NOT NULL DEFAULT '', logo_url text NOT NULL DEFAULT '/logo.png');
INSERT INTO club_settings(id,name,logo_url) VALUES(1,'Snooker''s Club Shadnagar','/logo.png') ON CONFLICT (id) DO UPDATE SET logo_url=EXCLUDED.logo_url WHERE club_settings.logo_url='';
UPDATE club_settings SET logo_url='/logo.png' WHERE id=1 AND (logo_url='' OR logo_url IS NULL);
CREATE TABLE IF NOT EXISTS club_tables (id integer PRIMARY KEY CHECK(id BETWEEN 1 AND 3), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 60), hourly_rate integer NOT NULL CHECK(hourly_rate BETWEEN 1 AND 100000), frame_rate integer NOT NULL CHECK(frame_rate BETWEEN 1 AND 100000));
INSERT INTO club_tables VALUES (1,'English · Main floor',250,100),(2,'English · Upstairs',250,100),(3,'French · Main floor',200,100) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80), phone text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS customer_phone_unique ON customers(phone) WHERE phone<>'';
CREATE INDEX IF NOT EXISTS customer_name_idx ON customers(lower(name));
CREATE TABLE IF NOT EXISTS sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), table_id integer NOT NULL REFERENCES club_tables, table_name text NOT NULL, billing text NOT NULL CHECK(billing IN('time','frame')), rate integer NOT NULL CHECK(rate BETWEEN 1 AND 100000), started_at timestamptz NOT NULL DEFAULT clock_timestamp(), ended_at timestamptz, status text NOT NULL DEFAULT 'running' CHECK(status IN('running','billed','cancelled')), revision integer NOT NULL DEFAULT 0, settlement text NOT NULL DEFAULT 'split' CHECK(settlement IN('split','ltp')), payer integer, total integer CHECK(total>=0), cancel_reason text, CHECK((status='running' AND ended_at IS NULL) OR (status<>'running' AND ended_at IS NOT NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS one_running_session ON sessions(table_id) WHERE status='running';
CREATE INDEX IF NOT EXISTS session_ended_idx ON sessions(ended_at DESC) WHERE status='billed';
CREATE TABLE IF NOT EXISTS session_players (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES sessions, customer_id uuid NOT NULL REFERENCES customers, name text NOT NULL, position integer NOT NULL CHECK(position BETWEEN 0 AND 3), UNIQUE(session_id,position), UNIQUE(session_id,customer_id));
CREATE INDEX IF NOT EXISTS session_player_customer_idx ON session_players(customer_id);
CREATE TABLE IF NOT EXISTS frames (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES sessions, loser integer, voided boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS frames_session_idx ON frames(session_id);
CREATE TABLE IF NOT EXISTS allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES sessions, customer_id uuid NOT NULL REFERENCES customers, player_name text NOT NULL, amount integer NOT NULL CHECK(amount>=0), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(session_id,customer_id));
CREATE INDEX IF NOT EXISTS allocations_customer_idx ON allocations(customer_id,created_at);
CREATE TABLE IF NOT EXISTS payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), allocation_id uuid NOT NULL REFERENCES allocations, amount integer NOT NULL CHECK(amount>0), method text NOT NULL CHECK(method IN('cash','upi')), created_at timestamptz NOT NULL DEFAULT now(), request_id uuid NOT NULL);
CREATE INDEX IF NOT EXISTS payment_allocation_idx ON payments(allocation_id);
CREATE INDEX IF NOT EXISTS payment_date_idx ON payments(created_at);
CREATE TABLE IF NOT EXISTS requests (id uuid PRIMARY KEY, fingerprint text NOT NULL, result jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS audit (id bigserial PRIMARY KEY, action text NOT NULL, target text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS login_throttle (key text PRIMARY KEY, attempts integer NOT NULL, window_started timestamptz NOT NULL);

ALTER TABLE frames ADD COLUMN IF NOT EXISTS voided boolean NOT NULL DEFAULT false;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS accrued_total integer NOT NULL DEFAULT 0 CHECK(accrued_total>=0);
ALTER TABLE session_players ADD COLUMN IF NOT EXISTS left_at timestamptz;
ALTER TABLE session_players ADD COLUMN IF NOT EXISTS accrued_amount integer NOT NULL DEFAULT 0 CHECK(accrued_amount>=0);
CREATE UNIQUE INDEX IF NOT EXISTS allocation_session_customer_unique ON allocations(session_id,customer_id);
CREATE TABLE IF NOT EXISTS customer_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers,
  amount integer NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS customer_adjustment_customer_idx ON customer_adjustments(customer_id);
