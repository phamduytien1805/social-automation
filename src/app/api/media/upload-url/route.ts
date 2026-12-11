import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createUploadUrl, MediaError } from "@/services/media/media";

export const dynamic = "force-dynamic";

/** Body (optional, default `{kind:"image"}`): `{ kind: "image" | "video", ext?: "jpg" | "mp4" | "mov" }`. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    return NextResponse.json(await createUploadUrl(user.id, body));
  } catch (e) {
    if (e instanceof MediaError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "Could not prepare the upload" }, { status: 500 });
  }
}
