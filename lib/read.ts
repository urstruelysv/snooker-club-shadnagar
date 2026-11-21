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
export async function snapshot(staff: boolean, month: string) {
  const [from, to] = monthBounds(month);
  const c = db();
  const tables = (
    await c.query(
      `SELECT t.*,row_to_json(s.*) AS session FROM club_tables t LEFT JOIN LATERAL (SELECT s.*, (SELECT count(*)::int FROM frames f WHERE f.session_id=s.id AND NOT f.voided) AS frame_count, COALESCE((SELECT jsonb_agg(p ORDER BY p.position) FROM session_players p WHERE p.session_id=s.id),'[]') AS players,COALESCE((SELECT jsonb_agg(f ORDER BY f.created_at,f.id) FROM frames f WHERE f.session_id=s.id AND NOT f.voided),'[]') AS frames FROM sessions s WHERE s.table_id=t.id AND s.status='running') s ON true ORDER BY t.id`,
    )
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
      c.query(
        `SELECT c.*,COALESCE((SELECT sum(a.amount) FROM allocations a WHERE a.customer_id=c.id),0)::int AS billed,COALESCE((SELECT sum(ad.amount) FROM customer_adjustments ad WHERE ad.customer_id=c.id),0)::int AS adjustments,COALESCE((SELECT sum(p.amount) FROM payments p JOIN allocations a ON a.id=p.allocation_id WHERE a.customer_id=c.id),0)::int AS paid,(SELECT count(*)::int FROM session_players sp JOIN sessions s ON s.id=sp.session_id WHERE sp.customer_id=c.id AND s.status='billed') AS visits FROM customers c ORDER BY lower(c.name)`,
      ),
      c.query(
        `SELECT s.*,COALESCE((SELECT jsonb_agg(p ORDER BY p.position) FROM session_players p WHERE p.session_id=s.id),'[]') AS players,(SELECT count(*)::int FROM frames f WHERE f.session_id=s.id AND NOT f.voided) AS frame_count,COALESCE((SELECT sum(p.amount) FROM payments p JOIN allocations a ON a.id=p.allocation_id WHERE a.session_id=s.id),0)::int AS paid,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'customer_id',a.customer_id,'player_name',a.player_name,'amount',a.amount,'paid',COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.allocation_id=a.id),0))) FROM allocations a WHERE a.session_id=s.id),'[]') AS allocations FROM sessions s WHERE s.ended_at>=$1 AND s.ended_at<$2 AND s.status<>'running' ORDER BY s.ended_at DESC LIMIT 1000`,
        [from, to],
      ),
      c.query(
        `SELECT (SELECT COALESCE(sum(total),0)::int FROM sessions WHERE status='billed' AND ended_at>=$1 AND ended_at<$2) AS sales,(SELECT count(*)::int FROM sessions WHERE status='billed' AND ended_at>=$1 AND ended_at<$2) AS sessions,(SELECT COALESCE(sum(amount),0)::int FROM payments WHERE created_at>=$1 AND created_at<$2) AS collected,(SELECT COALESCE(sum(amount),0)::int FROM payments WHERE method='cash' AND created_at>=$1 AND created_at<$2) AS cash,(SELECT COALESCE(sum(amount),0)::int FROM payments WHERE method='upi' AND created_at>=$1 AND created_at<$2) AS upi,(SELECT COALESCE(sum(amount),0)::int FROM allocations)-(SELECT COALESCE(sum(amount),0)::int FROM payments) AS pending,(SELECT COALESCE(sum(total),0)::int FROM sessions WHERE status='billed' AND (ended_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date) AS today_sales,(SELECT COALESCE(sum(amount),0)::int FROM payments WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date) AS today_collected`,
        [from, to],
      ),
      c.query(
        `WITH sales AS (SELECT (ended_at AT TIME ZONE 'Asia/Kolkata')::date AS day,sum(total)::int AS sales FROM sessions WHERE status='billed' AND ended_at>=$1 AND ended_at<$2 GROUP BY 1), collections AS (SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,sum(amount)::int AS collected FROM payments WHERE created_at>=$1 AND created_at<$2 GROUP BY 1) SELECT COALESCE(s.day,c.day)::text AS day,COALESCE(s.sales,0) AS sales,COALESCE(c.collected,0) AS collected FROM sales s FULL JOIN collections c USING(day) ORDER BY day`,
        [from, to],
      ),
      c.query(
        `SELECT t.id,t.name,count(s.id)::int AS sessions,COALESCE(sum(s.total),0)::int AS sales FROM club_tables t LEFT JOIN sessions s ON s.table_id=t.id AND s.status='billed' AND s.ended_at>=$1 AND s.ended_at<$2 GROUP BY t.id ORDER BY t.id`,
        [from, to],
      ),
      c.query(
        `SELECT p.*,a.customer_id,a.player_name,a.session_id FROM payments p JOIN allocations a ON a.id=p.allocation_id WHERE p.created_at>=$1 AND p.created_at<$2 ORDER BY p.created_at DESC LIMIT 1000`,
        [from, to],
      ),
    ]);
  return {
    staff: true,
    serverTime,
    settings,
    tables,
    customers: customers.rows.map((x) => ({
      ...x,
      pending: x.billed + x.adjustments - x.paid,
    })),
    bills: bills.rows,
    summary: summary.rows[0],
    daily: daily.rows,
    tableReport: tableReport.rows,
    payments: recentPayments.rows,
    month,
    billsLimited: bills.rows.length === 1000,
  };
}

export async function customerHistory(
  id: string,
  month: string,
  limit: number,
) {
  const [from, to] = monthBounds(month);
  const c = db();
  const [games, payments, adjustments, counts] = await Promise.all([
    c.query(
      `SELECT s.id,s.table_name,s.ended_at,s.status,COALESCE(a.amount,0) AS amount,COALESCE((SELECT sum(p.amount) FROM payments p WHERE p.allocation_id=a.id),0)::int AS paid FROM sessions s JOIN session_players sp ON sp.session_id=s.id AND sp.customer_id=$3 LEFT JOIN allocations a ON a.session_id=s.id AND a.customer_id=$3 WHERE s.ended_at>=$1 AND s.ended_at<$2 ORDER BY s.ended_at DESC,s.id LIMIT $4`,
      [from, to, id, limit],
    ),
    c.query(
      `SELECT p.id,p.amount,p.method,p.created_at FROM payments p JOIN allocations a ON a.id=p.allocation_id WHERE a.customer_id=$3 AND p.created_at>=$1 AND p.created_at<$2 ORDER BY p.created_at DESC,p.id LIMIT $4`,
      [from, to, id, limit],
    ),
    c.query(
      `SELECT id,amount,reason,created_at FROM customer_adjustments WHERE customer_id=$3 AND created_at>=$1 AND created_at<$2 ORDER BY created_at DESC,id DESC LIMIT $4`,
      [from, to, id, limit],
    ),
    c.query(
      `SELECT (SELECT count(*)::int FROM sessions s JOIN session_players sp ON sp.session_id=s.id WHERE sp.customer_id=$3 AND s.ended_at>=$1 AND s.ended_at<$2) AS game_count,(SELECT count(*)::int FROM payments p JOIN allocations a ON a.id=p.allocation_id WHERE a.customer_id=$3 AND p.created_at>=$1 AND p.created_at<$2) AS payment_count`,
      [from, to, id],
    ),
  ]);
  return {
    games: games.rows,
    payments: payments.rows,
    adjustments: adjustments.rows,
    gameCount: counts.rows[0].game_count,
    paymentCount: counts.rows[0].payment_count,
  };
}
