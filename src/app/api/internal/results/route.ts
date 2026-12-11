import { NextResponse } from "next/server";
import { resultsBodySchema } from "@/lib/validation/internal";
import { authenticateCallback } from "@/services/publishing/internal-auth";
import { applyResults } from "@/services/publishing/results";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const userId = await authenticateCallback(request);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = resultsBodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  try {
    return NextResponse.json({ results: await applyResults(userId, body.data) });
  } catch {
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
