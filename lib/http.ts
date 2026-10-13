import { ClubError } from "./db";
export function failure(e: unknown) {
  if (e instanceof ClubError)
    return Response.json({ error: e.message }, { status: e.status });
  if (e instanceof Error && "code" in e && e.code === "23505")
    return Response.json(
      {
        error:
          "This record already exists. Refresh and check the profile or table.",
      },
      { status: 409 },
    );
  console.error(
    "Club API error",
    e instanceof Error ? e.message : "Unknown failure",
  );
  return Response.json(
    { error: "Could not save or load data. Please try again." },
    { status: 503 },
  );
}
export const noCache = { "Cache-Control": "private, no-store, max-age=0" };
