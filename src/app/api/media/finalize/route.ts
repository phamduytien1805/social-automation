import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { finalizeMedia, MediaError } from "@/services/media/media";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await finalizeMedia(user.id, await request.json().catch(() => null)));
  } catch (e) {
    if (e instanceof MediaError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "Could not save the image" }, { status: 500 });
  }
}
