import { isStaff, sameOrigin } from "@/lib/auth";
import { runAction } from "@/lib/actions";
import { failure, noCache } from "@/lib/http";
export async function POST(req: Request) {
  if (!sameOrigin(req))
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  if (!(await isStaff()))
    return Response.json(
      { error: "Unlock staff access to make changes" },
      { status: 401 },
    );
  try {
    if (Number(req.headers.get("content-length")) > 400000)
      return Response.json({ error: "Request too large" }, { status: 413 });
    return Response.json(await runAction(await req.json()), {
      headers: noCache,
    });
  } catch (e) {
    return failure(e);
  }
}
