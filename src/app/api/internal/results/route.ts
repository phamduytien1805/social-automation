import { NextResponse } from "next/server";
import { resultsBodySchema } from "@/lib/validation/internal";
import { authenticateCallback } from "@/services/publishing/internal-auth";
import { applyResults } from "@/services/publishing/results";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let userId: string | null;
  try {
    userId = await authenticateCallback(request);
  } catch {
    // DB outage: 5xx so n8n retries the report node instead of dropping the result on a 401.
    return NextResponse.json({ error: "internal error" }, { status: 503 });
  }
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = resultsBodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  try {
    return NextResponse.json({ results: await applyResults(userId, body.data) });
  } catch {
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
