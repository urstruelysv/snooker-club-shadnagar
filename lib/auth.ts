import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { cookies } from "next/headers";
export const cookieName = "club_staff";
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("Staff access is not configured");
  return s;
}
export function signSession() {
  const body = Buffer.from(
    JSON.stringify({
      expires: Date.now() + 12 * 3600000,
      nonce: randomBytes(16).toString("hex"),
    }),
  ).toString("base64url");
  return (
    body + "." + createHmac("sha256", secret()).update(body).digest("base64url")
  );
}
export function verifySession(token: string | undefined) {
  if (!token) return false;
  try {
    const [body, sig] = token.split(".");
    const expected = createHmac("sha256", secret()).update(body).digest();
    const supplied = Buffer.from(sig, "base64url");
    return (
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected) &&
      JSON.parse(Buffer.from(body, "base64url").toString()).expires > Date.now()
    );
  } catch {
    return false;
  }
}
export async function isStaff() {
  return verifySession((await cookies()).get(cookieName)?.value);
}
export function verifyPassword(password: string) {
  const [salt, hash] = (process.env.STAFF_PASSWORD_HASH ?? "").split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, 64);
  return actual.length === expected.length && timingSafeEqual(expected, actual);
}
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return !!origin && origin === new URL(req.url).origin;
}
