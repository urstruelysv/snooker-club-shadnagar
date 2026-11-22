-- Serialize additive backfill with both old and new application writes.
SELECT pg_advisory_xact_lock(1470316);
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
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS accrued_extras integer NOT NULL DEFAULT 0 CHECK(accrued_extras>=0);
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

-- Append-only money journal. A null customer means the real table account,
-- including anonymous games; no synthetic customer profiles are needed.
CREATE TABLE IF NOT EXISTS khata_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key text UNIQUE,
  customer_id uuid REFERENCES customers,
  table_id integer REFERENCES club_tables,
  session_id uuid REFERENCES sessions,
  allocation_id uuid REFERENCES allocations,
  kind text NOT NULL CHECK(kind IN('game','charge','receipt','correction','transfer')),
  amount integer NOT NULL CHECK(amount<>0),
  note text NOT NULL DEFAULT '',
  method text CHECK(method IN('cash','upi')),
  cash_origin boolean NOT NULL DEFAULT false,
  request_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(customer_id IS NOT NULL OR table_id IS NOT NULL),
  CHECK(kind<>'receipt' OR amount<0)
);
CREATE INDEX IF NOT EXISTS khata_customer_idx ON khata_entries(customer_id,created_at,id);
CREATE INDEX IF NOT EXISTS khata_table_idx ON khata_entries(table_id,created_at,id);
CREATE INDEX IF NOT EXISTS khata_session_idx ON khata_entries(session_id);
CREATE INDEX IF NOT EXISTS khata_allocation_idx ON khata_entries(allocation_id);
CREATE INDEX IF NOT EXISTS khata_date_idx ON khata_entries(created_at);
ALTER TABLE khata_entries ADD COLUMN IF NOT EXISTS voided boolean NOT NULL DEFAULT false;
ALTER TABLE khata_entries ADD COLUMN IF NOT EXISTS record_id uuid;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS khata_applications (
  debit_id uuid NOT NULL REFERENCES khata_entries,
  credit_id uuid NOT NULL REFERENCES khata_entries,
  amount integer NOT NULL CHECK(amount>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(debit_id,credit_id),
  CHECK(debit_id<>credit_id)
);
CREATE INDEX IF NOT EXISTS khata_application_credit_idx ON khata_applications(credit_id);
CREATE TABLE IF NOT EXISTS session_extras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions,
  amount integer NOT NULL CHECK(amount>0),
  note text NOT NULL DEFAULT '',
  request_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS session_extra_session_idx ON session_extras(session_id);

-- Backfill only previously unseen source rows. Existing amounts and dates,
-- especially ambiguous signed legacy adjustments, are never rewritten.
INSERT INTO khata_entries(source_key,customer_id,table_id,session_id,allocation_id,kind,amount,note,created_at)
SELECT 'allocation:'||a.id,a.customer_id,s.table_id,s.id,a.id,'game',a.amount,s.table_name,a.created_at
FROM allocations a JOIN sessions s ON s.id=a.session_id WHERE a.amount>0
ON CONFLICT(source_key) DO NOTHING;
INSERT INTO khata_entries(source_key,customer_id,table_id,session_id,allocation_id,kind,amount,method,cash_origin,request_id,created_at)
SELECT 'payment:'||p.id,a.customer_id,s.table_id,s.id,a.id,'receipt',-p.amount,p.method,true,p.request_id,p.created_at
FROM payments p JOIN allocations a ON a.id=p.allocation_id JOIN sessions s ON s.id=a.session_id
ON CONFLICT(source_key) DO NOTHING;
DO $$
DECLARE payment record; applied integer;
BEGIN
  FOR payment IN SELECT d.id AS debit,c.id AS credit,p.created_at FROM payments p
    JOIN khata_entries d ON d.source_key='allocation:'||p.allocation_id
    JOIN khata_entries c ON c.source_key='payment:'||p.id WHERE NOT d.voided AND NOT c.voided ORDER BY p.created_at,p.id
  LOOP
    SELECT LEAST(d.amount-COALESCE((SELECT sum(amount) FROM khata_applications WHERE debit_id=d.id),0),
      -c.amount-COALESCE((SELECT sum(amount) FROM khata_applications WHERE credit_id=c.id),0))::int INTO applied
      FROM khata_entries d,khata_entries c WHERE d.id=payment.debit AND c.id=payment.credit;
    IF applied>0 THEN
      INSERT INTO khata_applications(debit_id,credit_id,amount,created_at) VALUES(payment.debit,payment.credit,applied,payment.created_at)
      ON CONFLICT(debit_id,credit_id) DO UPDATE SET amount=khata_applications.amount+EXCLUDED.amount;
    END IF;
  END LOOP;
END $$;
INSERT INTO khata_entries(source_key,customer_id,kind,amount,note,created_at)
SELECT 'adjustment:'||id,customer_id,'correction',amount,reason,created_at
FROM customer_adjustments WHERE amount<>0 ON CONFLICT(source_key) DO NOTHING;
INSERT INTO khata_entries(source_key,table_id,session_id,kind,amount,note,created_at)
SELECT 'anonymous:'||s.id,s.table_id,s.id,'game',s.total-COALESCE(a.total,0),s.table_name,s.ended_at
FROM sessions s LEFT JOIN (SELECT session_id,sum(amount)::int AS total FROM allocations GROUP BY session_id) a ON a.session_id=s.id
WHERE s.status='billed' AND s.total>COALESCE(a.total,0)
ON CONFLICT(source_key) DO NOTHING;

-- Settle old noncash credits without recategorising them as receipts.
DO $$
DECLARE credit record; debit record; remaining integer; applied integer;
BEGIN
  FOR credit IN SELECT e.*, -e.amount-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE a.credit_id=e.id),0)::int AS available
    FROM khata_entries e WHERE NOT e.voided AND e.amount<0 ORDER BY e.created_at,e.id
  LOOP
    remaining := credit.available;
    IF remaining<=0 THEN CONTINUE; END IF;
    FOR debit IN SELECT e.id,e.amount-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE a.debit_id=e.id),0)::int AS available
      FROM khata_entries e WHERE NOT e.voided AND e.amount>0 AND
        ((credit.customer_id IS NOT NULL AND e.customer_id=credit.customer_id) OR
         (credit.customer_id IS NULL AND e.customer_id IS NULL AND e.table_id=credit.table_id))
      ORDER BY e.created_at,e.id
    LOOP
      applied := LEAST(remaining,debit.available);
      IF applied>0 THEN
        INSERT INTO khata_applications(debit_id,credit_id,amount) VALUES(debit.id,credit.id,applied)
        ON CONFLICT(debit_id,credit_id) DO UPDATE SET amount=khata_applications.amount+EXCLUDED.amount;
        remaining := remaining-applied;
      END IF;
      EXIT WHEN remaining<=0;
    END LOOP;
  END LOOP;
END $$;

CREATE OR REPLACE VIEW khata_settled AS
SELECT e.id,e.session_id,e.allocation_id,e.customer_id,e.table_id,e.amount,
  COALESCE(sum(a.amount),0)::int AS paid,
  COALESCE(sum(a.amount) FILTER(WHERE credit.cash_origin),0)::int AS collected
FROM khata_entries e LEFT JOIN khata_applications a ON a.debit_id=e.id
LEFT JOIN khata_entries credit ON credit.id=a.credit_id WHERE NOT e.voided AND e.amount>0 AND e.kind<>'transfer'
GROUP BY e.id;

-- During rolling deployment, the previous application can still insert these
-- source rows. Mirror them immediately so no payment falls between backfill
-- and promotion. Source keys make both migration and new-app inserts safe.
CREATE OR REPLACE FUNCTION khata_reconcile_account(account_customer uuid, account_table integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE credit record; debit record; remaining integer; applied integer;
BEGIN
  FOR credit IN SELECT e.*,-e.amount-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE a.credit_id=e.id),0)::int AS available
    FROM khata_entries e WHERE NOT e.voided AND e.amount<0 AND
      ((account_customer IS NOT NULL AND e.customer_id=account_customer) OR
       (account_customer IS NULL AND e.customer_id IS NULL AND e.table_id=account_table))
    ORDER BY e.created_at,e.id
  LOOP
    remaining := credit.available;
    IF remaining<=0 THEN CONTINUE; END IF;
    FOR debit IN SELECT e.id,e.amount-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE a.debit_id=e.id),0)::int AS available
      FROM khata_entries e WHERE NOT e.voided AND e.amount>0 AND
        ((account_customer IS NOT NULL AND e.customer_id=account_customer) OR
         (account_customer IS NULL AND e.customer_id IS NULL AND e.table_id=account_table))
      ORDER BY e.created_at,e.id
    LOOP
      applied := LEAST(remaining,debit.available);
      IF applied>0 THEN
        INSERT INTO khata_applications(debit_id,credit_id,amount) VALUES(debit.id,credit.id,applied)
        ON CONFLICT(debit_id,credit_id) DO UPDATE SET amount=khata_applications.amount+EXCLUDED.amount;
        remaining := remaining-applied;
      END IF;
      EXIT WHEN remaining<=0;
    END LOOP;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION khata_mirror_legacy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE session_row sessions; debit uuid; credit uuid;
BEGIN
  IF TG_TABLE_NAME='allocations' THEN
    SELECT * INTO session_row FROM sessions WHERE id=NEW.session_id;
    IF NEW.amount>0 THEN
      INSERT INTO khata_entries(source_key,customer_id,table_id,session_id,allocation_id,kind,amount,note,created_at)
      VALUES('allocation:'||NEW.id,NEW.customer_id,session_row.table_id,NEW.session_id,NEW.id,'game',NEW.amount,session_row.table_name,NEW.created_at)
      ON CONFLICT(source_key) DO NOTHING;
      PERFORM khata_reconcile_account(NEW.customer_id,NULL);
    END IF;
  ELSIF TG_TABLE_NAME='payments' THEN
    SELECT * INTO session_row FROM sessions WHERE id=(SELECT session_id FROM allocations WHERE id=NEW.allocation_id);
    INSERT INTO khata_entries(source_key,customer_id,table_id,session_id,allocation_id,kind,amount,method,cash_origin,request_id,created_at)
    SELECT 'payment:'||NEW.id,a.customer_id,session_row.table_id,a.session_id,a.id,'receipt',-NEW.amount,NEW.method,true,NEW.request_id,NEW.created_at
    FROM allocations a WHERE a.id=NEW.allocation_id ON CONFLICT(source_key) DO NOTHING;
    SELECT id INTO debit FROM khata_entries WHERE source_key='allocation:'||NEW.allocation_id;
    SELECT id INTO credit FROM khata_entries WHERE source_key='payment:'||NEW.id;
    IF debit IS NOT NULL AND credit IS NOT NULL THEN
      INSERT INTO khata_applications(debit_id,credit_id,amount,created_at)
      SELECT debit,credit,LEAST(NEW.amount,k.amount-k.paid,NEW.amount-COALESCE((SELECT sum(amount) FROM khata_applications WHERE credit_id=credit),0)),NEW.created_at FROM khata_settled k WHERE k.id=debit AND k.amount>k.paid
      ON CONFLICT DO NOTHING;
    END IF;
    PERFORM khata_reconcile_account((SELECT customer_id FROM allocations WHERE id=NEW.allocation_id),NULL);
  ELSIF TG_TABLE_NAME='customer_adjustments' THEN
    IF NEW.amount<>0 THEN
      INSERT INTO khata_entries(source_key,customer_id,kind,amount,note,created_at)
      VALUES('adjustment:'||NEW.id,NEW.customer_id,'correction',NEW.amount,NEW.reason,NEW.created_at) ON CONFLICT(source_key) DO NOTHING;
      PERFORM khata_reconcile_account(NEW.customer_id,NULL);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS khata_mirror_allocation ON allocations;
CREATE TRIGGER khata_mirror_allocation AFTER INSERT ON allocations FOR EACH ROW EXECUTE FUNCTION khata_mirror_legacy();
DROP TRIGGER IF EXISTS khata_mirror_payment ON payments;
CREATE TRIGGER khata_mirror_payment AFTER INSERT ON payments FOR EACH ROW EXECUTE FUNCTION khata_mirror_legacy();
DROP TRIGGER IF EXISTS khata_mirror_adjustment ON customer_adjustments;
CREATE TRIGGER khata_mirror_adjustment AFTER INSERT ON customer_adjustments FOR EACH ROW EXECUTE FUNCTION khata_mirror_legacy();

CREATE OR REPLACE FUNCTION khata_mirror_anonymous() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE unassigned integer;
BEGIN
  IF NEW.status='billed' THEN
    SELECT NEW.total-COALESCE(sum(amount),0)::int INTO unassigned FROM allocations WHERE session_id=NEW.id;
    IF unassigned>0 THEN
      INSERT INTO khata_entries(source_key,table_id,session_id,kind,amount,note,created_at)
      VALUES('anonymous:'||NEW.id,NEW.table_id,NEW.id,'game',unassigned,NEW.table_name,NEW.ended_at) ON CONFLICT(source_key) DO NOTHING;
      PERFORM khata_reconcile_account(NULL,NEW.table_id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS khata_mirror_anonymous_bill ON sessions;
CREATE TRIGGER khata_mirror_anonymous_bill AFTER INSERT OR UPDATE OF status,total ON sessions FOR EACH ROW EXECUTE FUNCTION khata_mirror_anonymous();

-- Editable source records; every change keeps an immutable version below.
CREATE TABLE IF NOT EXISTS financial_records (
 id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN('charge','receipt','extra')),
 customer_id uuid REFERENCES customers, table_id integer REFERENCES club_tables,
 session_id uuid REFERENCES sessions, amount integer NOT NULL CHECK(amount>0),
 note text NOT NULL DEFAULT '', method text CHECK(method IN('cash','upi')),
 attribution jsonb NOT NULL DEFAULT '[]', revision integer NOT NULL DEFAULT 0,
 voided boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS financial_record_versions (
 record_id uuid NOT NULL REFERENCES financial_records, revision integer NOT NULL,
 data jsonb NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(record_id,revision)
);
CREATE INDEX IF NOT EXISTS financial_customer_idx ON financial_records(customer_id,created_at);
CREATE INDEX IF NOT EXISTS financial_table_idx ON financial_records(table_id,created_at);
CREATE INDEX IF NOT EXISTS financial_session_idx ON financial_records(session_id);
CREATE INDEX IF NOT EXISTS khata_record_idx ON khata_entries(record_id);
ALTER TABLE session_extras ADD COLUMN IF NOT EXISTS voided boolean NOT NULL DEFAULT false;
-- Group original receipt slices into one editable receipt. Their original rows stay intact.
INSERT INTO financial_records(id,kind,customer_id,table_id,session_id,amount,note,method,attribution,created_at)
SELECT request_id, CASE WHEN bool_and(kind='receipt') THEN 'receipt' ELSE 'charge' END,
 CASE WHEN count(DISTINCT customer_id)=1 AND bool_and(customer_id IS NOT NULL) THEN (array_agg(customer_id))[1] END,
 CASE WHEN count(DISTINCT customer_id)<>1 OR NOT bool_and(customer_id IS NOT NULL) THEN min(table_id) END,
 CASE WHEN count(DISTINCT customer_id)<>1 AND count(DISTINCT session_id)=1 THEN (array_agg(session_id))[1] END,
 sum(abs(amount))::int,min(note),min(method),
 jsonb_agg(jsonb_build_object('customerId',customer_id,'tableId',table_id,'sessionId',session_id,'amount',abs(amount))),min(created_at)
FROM khata_entries WHERE request_id IS NOT NULL AND kind IN('receipt','charge') AND record_id IS NULL
GROUP BY request_id ON CONFLICT DO NOTHING;
UPDATE khata_entries e SET record_id=r.id FROM financial_records r WHERE e.request_id=r.id AND e.kind IN('receipt','charge') AND e.record_id IS NULL;
INSERT INTO financial_records(id,kind,table_id,session_id,amount,note,created_at)
SELECT x.request_id,'extra',s.table_id,s.id,x.amount,x.note,x.created_at FROM session_extras x JOIN sessions s ON s.id=x.session_id ON CONFLICT DO NOTHING;
INSERT INTO financial_record_versions(record_id,revision,data)
SELECT id,revision,to_jsonb(r) FROM financial_records r ON CONFLICT DO NOTHING;
CREATE OR REPLACE VIEW active_khata_entries AS SELECT * FROM khata_entries WHERE NOT voided;
