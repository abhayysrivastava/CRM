import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, canManageTemplates, requireUser } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const templateSchema = z.object({
  name: z.string().trim().min(1, "Template name is required"),
  subject: z.string().trim().min(1, "Subject is required"),
  bodyHtml: z.string().min(1, "Body is required"),
});

export async function GET() {
  try {
    const user = await requireUser();
    const templates = await prisma.emailTemplate.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, subject: true, bodyHtml: true, updatedAt: true },
    });
    return NextResponse.json({
      ok: true,
      canEdit: canManageTemplates(user.role),
      templates,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json({ error: "Failed to load templates" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    if (!canManageTemplates(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can create email templates." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = templateSchema.parse(body);
    const created = await prisma.emailTemplate.create({
      data: parsed,
      select: { id: true, name: true, subject: true, bodyHtml: true, updatedAt: true },
    });

    return NextResponse.json({ ok: true, template: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create template" },
      { status: 400 }
    );
  }
}
