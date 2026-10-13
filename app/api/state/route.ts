import { isStaff } from "@/lib/auth";
import { snapshot, indiaMonth } from "@/lib/read";
import { failure, noCache } from "@/lib/http";
import { db } from "@/lib/db";
import { monthBounds } from "@/lib/billing";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const staff = await isStaff();
    const month = new URL(req.url).searchParams.get("month") ?? indiaMonth();
    monthBounds(month);
    const version = (
      await db().query("SELECT COALESCE(max(id),0)::text AS version FROM audit")
    ).rows[0].version;
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const etag =
      'W/"' +
      [staff ? "staff" : "public", version, month, today].join(":") +
      '"';
    if (req.headers.get("if-none-match") === etag)
      return new Response(null, {
        status: 304,
        headers: { ...noCache, ETag: etag },
      });
    return Response.json(await snapshot(staff, month), {
      headers: { ...noCache, ETag: etag },
    });
  } catch (e) {
    return failure(e);
  }
}
