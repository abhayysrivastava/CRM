import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/rbac";
import { getCrmPulse } from "@/lib/queries/pulse";

export const dynamic = "force-dynamic";

/** Lightweight poll endpoint returning CRM data version + unread message count. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const pulse = await getCrmPulse(user.id);
  return NextResponse.json(pulse);
}
