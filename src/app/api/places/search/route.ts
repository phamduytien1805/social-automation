import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { placeQuerySchema, searchPlaces } from "@/services/meta/places.server";

export const dynamic = "force-dynamic";

const STATUS = { reconnect: 409, unavailable: 502, rate_limited: 429, not_configured: 503 } as const;

/** GET /api/places/search?q=...&account=<facebook account uuid>  ->  { places } | { error }. Signed-in users only. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const q = placeQuerySchema.safeParse(url.searchParams.get("q") ?? "");
  if (!q.success) return NextResponse.json({ error: "invalid_query", message: q.error.issues[0]?.message ?? "Invalid search" }, { status: 400 });
  const account = z.uuid().safeParse(url.searchParams.get("account"));
  const r = await searchPlaces(user.id, q.data, account.success ? { accountId: account.data } : {});
  if (!r.ok) return NextResponse.json({ error: r.reason }, { status: STATUS[r.reason] });
  return NextResponse.json({ places: r.places }, { headers: { "Cache-Control": "private, max-age=60" } });
}
