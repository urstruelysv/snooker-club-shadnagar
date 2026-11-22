import { isStaff } from "@/lib/auth";
import { snapshot, indiaMonth } from "@/lib/read";
import { csvCell } from "@/lib/billing";
import { failure } from "@/lib/http";
export async function GET(req: Request) {
  if (!(await isStaff()))
    return Response.json({ error: "Staff access required" }, { status: 401 });
  try {
    const month = new URL(req.url).searchParams.get("month") ?? indiaMonth();
    const s = await snapshot(true, month);
    if (!s.daily) throw new Error("Missing report");
    const lines = [
      ["Date (India)", "Billed sales (INR)", "Collected (INR)"],
      ...s.daily.map((d) => [d.day, d.sales, d.collected]),
      [],
      ["Monthly sales", s.summary.sales],
      ["Monthly collected", s.summary.collected],
      ["Cash", s.summary.cash],
      ["UPI", s.summary.upi],
      ["Unspecified method", s.summary.unspecified],
      ["Advance credit held", s.summary.credit],
      ["Current outstanding", s.summary.pending],
    ];
    return new Response(
      "\uFEFF" + lines.map((row) => row.map(csvCell).join(",")).join("\r\n"),
      {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="club-report-${month}.csv"`,
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (e) {
    return failure(e);
  }
}
