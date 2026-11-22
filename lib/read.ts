import { db } from "./db";
import { monthBounds } from "./billing";
export function indiaMonth() {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  return (
    p.find((x) => x.type === "year")!.value +
    "-" +
    p.find((x) => x.type === "month")!.value
  );
}
const extraFields = `COALESCE((SELECT sum(amount)::int FROM session_extras WHERE session_id=s.id AND NOT voided),0) AS extras,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'amount',amount,'note',note,'recordId',request_id,'recordRevision',COALESCE((SELECT revision FROM financial_records r WHERE r.id=session_extras.request_id),0),'editable',s.status='running' AND NOT EXISTS(SELECT 1 FROM session_players sp WHERE sp.session_id=s.id AND sp.left_at>=session_extras.created_at)) ORDER BY created_at,id) FROM session_extras WHERE session_id=s.id AND NOT voided),'[]') AS extra_items`;
const balanceGroups = `SELECT customer_id,CASE WHEN customer_id IS NULL THEN table_id END AS table_id,sum(amount)::int AS balance FROM active_khata_entries GROUP BY customer_id,CASE WHEN customer_id IS NULL THEN table_id END`;
const salesRows = `SELECT ended_at AS occurred_at,total AS amount FROM sessions WHERE status='billed'
  UNION ALL SELECT created_at,amount FROM active_khata_entries WHERE kind='charge'`;

export async function snapshot(staff: boolean, month: string) {
  const [from, to] = monthBounds(month);
  const c = db();
  const tables = (
    await c.query(`SELECT t.*,row_to_json(s.*) AS session,
    COALESCE((SELECT sum(amount)::int FROM active_khata_entries e WHERE e.table_id=t.id AND e.customer_id IS NULL),0) AS account_balance,
    COALESCE((SELECT sum(amount)::int FROM active_khata_entries e WHERE e.table_id=t.id AND e.customer_id IS NULL),0)+
    COALESCE((SELECT sum(amount-paid)::int FROM khata_settled k WHERE k.table_id=t.id AND k.customer_id IS NOT NULL),0) AS balance
    FROM club_tables t LEFT JOIN LATERAL (SELECT s.*,${extraFields},
    (SELECT count(*)::int FROM frames f WHERE f.session_id=s.id AND NOT f.voided) AS frame_count,
    COALESCE((SELECT jsonb_agg(p ORDER BY p.position) FROM session_players p WHERE p.session_id=s.id),'[]') AS players,
    COALESCE((SELECT jsonb_agg(f ORDER BY f.created_at,f.id) FROM frames f WHERE f.session_id=s.id AND NOT f.voided),'[]') AS frames
    FROM sessions s WHERE s.table_id=t.id AND s.status='running') s ON true ORDER BY t.id`)
  ).rows;
  const settingsRow = (await c.query("SELECT * FROM club_settings WHERE id=1"))
    .rows[0];
  const settings = {
    ...settingsRow,
    logo_url: settingsRow?.logo_url || "/logo.png",
  };
  const serverTime = new Date().toISOString();
  if (!staff)
    return {
      staff: false,
      serverTime,
      settings,
      tables: tables.map((t) => ({
        id: t.id,
        name: t.name,
        hourly_rate: t.hourly_rate,
        frame_rate: t.frame_rate,
        session: t.session ? { status: "running" } : null,
      })),
    };
  const [customers, bills, summary, daily, tableReport, recentPayments] =
    await Promise.all([
      c.query(`SELECT c.*,
      COALESCE((SELECT sum(amount)::int FROM active_khata_entries e WHERE e.customer_id=c.id AND e.kind IN('game','charge')),0) AS billed,
      COALESCE((SELECT -sum(amount)::int FROM active_khata_entries e WHERE e.customer_id=c.id AND e.kind='receipt'),0) AS paid,
      COALESCE((SELECT sum(amount)::int FROM active_khata_entries e WHERE e.customer_id=c.id),0) AS pending,
      (SELECT count(*)::int FROM session_players sp JOIN sessions s ON s.id=sp.session_id WHERE sp.customer_id=c.id AND s.status='billed') AS visits
      FROM customers c ORDER BY lower(c.name)`),
      c.query(
        `SELECT s.*,${extraFields},
      COALESCE((SELECT jsonb_agg(p ORDER BY p.position) FROM session_players p WHERE p.session_id=s.id),'[]') AS players,
      (SELECT count(*)::int FROM frames f WHERE f.session_id=s.id AND NOT f.voided) AS frame_count,
      COALESCE((SELECT sum(paid)::int FROM khata_settled k WHERE k.session_id=s.id),0) AS paid,
      COALESCE((SELECT sum(collected)::int FROM khata_settled k WHERE k.session_id=s.id),0) AS collected,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'customer_id',a.customer_id,'player_name',a.player_name,'amount',a.amount,'paid',COALESCE(k.paid,0),'collected',COALESCE(k.collected,0)))
        FROM allocations a LEFT JOIN khata_settled k ON k.allocation_id=a.id WHERE a.session_id=s.id),'[]') AS allocations
      FROM sessions s WHERE s.ended_at>=$1 AND s.ended_at<$2 AND s.status<>'running' ORDER BY s.ended_at DESC,s.id LIMIT 1000`,
        [from, to],
      ),
      c.query(
        `WITH sales AS (${salesRows}),balances AS (${balanceGroups}) SELECT
      (SELECT COALESCE(sum(amount),0)::int FROM sales WHERE occurred_at>=$1 AND occurred_at<$2) AS sales,
      (SELECT count(*)::int FROM sessions WHERE status='billed' AND ended_at>=$1 AND ended_at<$2) AS sessions,
      (SELECT COALESCE(-sum(amount),0)::int FROM active_khata_entries WHERE kind='receipt' AND created_at>=$1 AND created_at<$2) AS collected,
      (SELECT COALESCE(-sum(amount),0)::int FROM active_khata_entries WHERE kind='receipt' AND method='cash' AND created_at>=$1 AND created_at<$2) AS cash,
      (SELECT COALESCE(-sum(amount),0)::int FROM active_khata_entries WHERE kind='receipt' AND method='upi' AND created_at>=$1 AND created_at<$2) AS upi,
      (SELECT COALESCE(-sum(amount),0)::int FROM active_khata_entries WHERE kind='receipt' AND method IS NULL AND created_at>=$1 AND created_at<$2) AS unspecified,
      (SELECT COALESCE(sum(GREATEST(balance,0)),0)::int FROM balances) AS pending,
      (SELECT COALESCE(sum(GREATEST(-balance,0)),0)::int FROM balances) AS credit,
      (SELECT COALESCE(sum(amount),0)::int FROM sales WHERE (occurred_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date) AS today_sales,
      (SELECT COALESCE(-sum(amount),0)::int FROM active_khata_entries WHERE kind='receipt' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date) AS today_collected`,
        [from, to],
      ),
      c.query(
        `WITH all_sales AS (${salesRows}),sales AS (SELECT (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS day,sum(amount)::int AS sales FROM all_sales WHERE occurred_at>=$1 AND occurred_at<$2 GROUP BY 1),
      collections AS (SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,-sum(amount)::int AS collected FROM active_khata_entries WHERE kind='receipt' AND created_at>=$1 AND created_at<$2 GROUP BY 1)
      SELECT COALESCE(s.day,c.day)::text AS day,COALESCE(s.sales,0) AS sales,COALESCE(c.collected,0) AS collected FROM sales s FULL JOIN collections c USING(day) ORDER BY day`,
        [from, to],
      ),
      c.query(
        `SELECT t.id,t.name,(SELECT count(*)::int FROM sessions s WHERE s.table_id=t.id AND s.status='billed' AND ended_at>=$1 AND ended_at<$2) AS sessions,
      COALESCE((SELECT sum(total)::int FROM sessions s WHERE s.table_id=t.id AND s.status='billed' AND ended_at>=$1 AND ended_at<$2),0)+
      COALESCE((SELECT sum(amount)::int FROM active_khata_entries e WHERE e.table_id=t.id AND e.kind='charge' AND e.created_at>=$1 AND e.created_at<$2),0) AS sales
      FROM club_tables t ORDER BY t.id`,
        [from, to],
      ),
      c.query(
        `SELECT e.id,-e.amount AS amount,e.method,e.created_at,e.customer_id,e.table_id,e.session_id,COALESCE(c.name,t.name) AS player_name
      FROM active_khata_entries e LEFT JOIN customers c ON c.id=e.customer_id LEFT JOIN club_tables t ON t.id=e.table_id
      WHERE e.kind='receipt' AND e.created_at>=$1 AND e.created_at<$2 ORDER BY e.created_at DESC,e.id LIMIT 1000`,
        [from, to],
      ),
    ]);
  return {
    staff: true,
    serverTime,
    settings,
    tables,
    customers: customers.rows,
    bills: bills.rows,
    summary: summary.rows[0],
    daily: daily.rows,
    tableReport: tableReport.rows,
    payments: recentPayments.rows,
    month,
    billsLimited: bills.rows.length === 1000,
  };
}

async function accountHistory(
  customerId: string | undefined,
  tableId: number | undefined,
  month: string,
  limit: number,
) {
  const [from, to] = monthBounds(month);
  const c = db();
  const rows = `SELECT COALESCE(e.record_id,e.id) AS id,e.kind,sum(e.amount)::int AS amount,min(e.note) AS note,min(e.method) AS method,min(e.created_at) AS created_at,false AS voided,e.record_id AS "recordId"
    FROM active_khata_entries e WHERE ($3::uuid IS NOT NULL AND e.customer_id=$3) OR ($3::uuid IS NULL AND e.table_id=$4)
    GROUP BY COALESCE(e.record_id,e.id),e.kind,e.record_id
    UNION ALL SELECT r.id,CASE WHEN r.kind='receipt' THEN 'receipt' ELSE 'charge' END,CASE WHEN r.kind='receipt' THEN -r.amount ELSE r.amount END,r.note,r.method,r.created_at,true,r.id
    FROM financial_records r WHERE r.voided AND r.kind<>'extra' AND (($3::uuid IS NOT NULL AND r.customer_id=$3) OR ($3::uuid IS NULL AND r.table_id=$4))`;
  const values = [from, to, customerId ?? null, tableId ?? null];
  const [entries, opening, counts] = await Promise.all([
    c.query(
      `WITH rows AS (${rows}),history AS (SELECT x.*,sum(CASE WHEN x.voided THEN 0 ELSE x.amount END) OVER(ORDER BY x.created_at,x.id ROWS UNBOUNDED PRECEDING)::int AS balance FROM rows x)
      SELECT h.*,r.revision AS "recordRevision",r.amount AS "recordAmount",(r.id IS NOT NULL AND NOT r.voided) AS editable
      FROM history h LEFT JOIN financial_records r ON r.id=h."recordId" WHERE h.created_at>=$1 AND h.created_at<$2 ORDER BY h.created_at DESC,h.id DESC LIMIT $5`,
      [...values, limit],
    ),
    c.query(
      `WITH rows AS (${rows}) SELECT COALESCE(sum(amount) FILTER(WHERE NOT voided),0)::int AS balance FROM rows WHERE created_at<$1 AND $2::timestamptz IS NOT NULL`,
      values,
    ),
    c.query(
      `WITH rows AS (${rows}) SELECT count(*)::int AS n FROM rows WHERE created_at>=$1 AND created_at<$2`,
      values,
    ),
  ]);
  return {
    entries: entries.rows,
    openingBalance: opening.rows[0].balance,
    entryCount: counts.rows[0].n,
  };
}
export async function customerHistory(
  id: string,
  month: string,
  limit: number,
) {
  const [from, to] = monthBounds(month);
  const history = await accountHistory(id, undefined, month, limit);
  const games = await db().query(
    `SELECT s.id,s.table_name,s.ended_at,s.status,COALESCE(a.amount,0) AS amount,COALESCE(k.paid,0) AS paid
    FROM sessions s JOIN session_players sp ON sp.session_id=s.id AND sp.customer_id=$3 LEFT JOIN allocations a ON a.session_id=s.id AND a.customer_id=$3
    LEFT JOIN khata_settled k ON k.allocation_id=a.id WHERE s.ended_at>=$1 AND s.ended_at<$2 ORDER BY s.ended_at DESC,s.id LIMIT $4`,
    [from, to, id, limit],
  );
  return {
    ...history,
    games: games.rows,
    payments: history.entries
      .filter((e) => e.kind === "receipt" && !e.voided)
      .map((e) => ({ ...e, amount: -e.amount })),
    adjustments: history.entries
      .filter((e) => e.kind === "correction")
      .map((e) => ({ ...e, reason: e.note })),
    gameCount: games.rows.length,
    paymentCount: history.entries.filter((e) => e.kind === "receipt").length,
  };
}
export async function tableHistory(id: number, month: string, limit: number) {
  return accountHistory(undefined, id, month, limit);
}
