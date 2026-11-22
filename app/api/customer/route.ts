import { z } from "zod";
import { isStaff } from "@/lib/auth";
import { customerHistory, tableHistory, indiaMonth } from "@/lib/read";
import { failure, noCache } from "@/lib/http";
export async function GET(req: Request) {
  if (!(await isStaff()))
    return Response.json({ error: "Staff access required" }, { status: 401 });
  try {
    const q = new URL(req.url).searchParams;
    const limit = Math.floor(
      Math.max(50, Math.min(5000, Number(q.get("limit")) || 50)),
    );
    const month = q.get("month") ?? indiaMonth();
    if (q.has("tableId")) {
      const id = z.coerce.number().int().min(1).max(3).parse(q.get("tableId"));
      return Response.json(await tableHistory(id, month, limit), {
        headers: noCache,
      });
    }
    const id = z.string().uuid().safeParse(q.get("id"));
    if (!id.success)
      return Response.json(
        { error: "Choose a person or table" },
        { status: 400 },
      );
    return Response.json(await customerHistory(id.data, month, limit), {
      headers: noCache,
    });
  } catch (e) {
    return failure(e);
  }
}
