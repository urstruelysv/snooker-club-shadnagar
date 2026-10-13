import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import {
  cookieName,
  signSession,
  verifyPassword,
  sameOrigin,
} from "@/lib/auth";
import { transaction } from "@/lib/db";
import { failure } from "@/lib/http";
export async function POST(req: Request) {
  if (!sameOrigin(req))
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  try {
    const body = await req.json();
    if (typeof body.password !== "string" || body.password.length > 200)
      return Response.json(
        { error: "Enter the staff password" },
        { status: 400 },
      );
    const ip =
      req.headers.get("x-vercel-forwarded-for") ??
      req.headers.get("x-forwarded-for") ??
      "local";
    const key = createHmac("sha256", process.env.SESSION_SECRET ?? "")
      .update(ip)
      .digest("hex");
    const allowed = await transaction(async (c) => {
      await c.query(
        "INSERT INTO login_throttle(key,attempts,window_started) VALUES($1,1,now()) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN login_throttle.window_started<now()-interval '15 minutes' THEN 1 ELSE login_throttle.attempts+1 END,window_started=CASE WHEN login_throttle.window_started<now()-interval '15 minutes' THEN now() ELSE login_throttle.window_started END",
        [key],
      );
      const row = (
        await c.query("SELECT attempts FROM login_throttle WHERE key=$1", [key])
      ).rows[0];
      return row.attempts <= 10;
    });
    if (!allowed)
      return Response.json(
        { error: "Too many attempts. Try again in 15 minutes." },
        { status: 429 },
      );
    if (!verifyPassword(body.password))
      return Response.json(
        { error: "That password is not correct" },
        { status: 401 },
      );
    (await cookies()).set(cookieName, signSession(), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 12 * 3600,
    });
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
export async function DELETE(req: Request) {
  if (!sameOrigin(req))
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  (await cookies()).delete(cookieName);
  return Response.json({ ok: true });
}
