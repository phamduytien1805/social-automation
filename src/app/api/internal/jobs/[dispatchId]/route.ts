import { NextResponse } from "next/server";
import { dispatchIdSchema } from "@/lib/validation/internal";
import { claimDispatch } from "@/services/publishing/claim";
import { authenticateCallback } from "@/services/publishing/internal-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ dispatchId: string }> }) {
  let userId: string | null;
  try {
    userId = await authenticateCallback(request);
  } catch {
    return NextResponse.json({ error: "internal error" }, { status: 503 });
  }
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = dispatchIdSchema.safeParse((await ctx.params).dispatchId);
  if (!parsed.success) return NextResponse.json({ error: "invalid dispatch id" }, { status: 400 });
  try {
    const targets = await claimDispatch(userId, parsed.data);
    return NextResponse.json({ dispatch_id: parsed.data, targets });
  } catch {
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
