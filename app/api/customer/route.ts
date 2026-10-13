import { z } from "zod";
import { isStaff } from "@/lib/auth";
import { customerHistory, indiaMonth } from "@/lib/read";
import { failure, noCache } from "@/lib/http";
export async function GET(req: Request) {
  if (!(await isStaff()))
    return Response.json({ error: "Staff access required" }, { status: 401 });
  try {
    const q = new URL(req.url).searchParams;
    const id = z.string().uuid().safeParse(q.get("id"));
    if (!id.success)
      return Response.json({ error: "Choose a customer" }, { status: 400 });
    const limit = Math.max(50, Math.min(5000, Number(q.get("limit")) || 50));
    return Response.json(
      await customerHistory(
        id.data,
        q.get("month") ?? indiaMonth(),
        Math.floor(limit),
      ),
      { headers: noCache },
    );
  } catch (e) {
    return failure(e);
  }
}
