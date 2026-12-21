import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, canManageTemplates, requireUser } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().trim().min(1).optional(),
  subject: z.string().trim().min(1).optional(),
  bodyHtml: z.string().min(1).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireUser();
    if (!canManageTemplates(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can edit email templates." },
        { status: 403 }
      );
    }

    const data = patchSchema.parse(await req.json());
    if (!Object.keys(data).length) {
      return NextResponse.json({ error: "No fields provided" }, { status: 400 });
    }

    const updated = await prisma.emailTemplate.update({
      where: { id: params.id },
      data,
      select: { id: true, name: true, subject: true, bodyHtml: true, updatedAt: true },
    });
    return NextResponse.json({ ok: true, template: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update template" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireUser();
    if (!canManageTemplates(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can delete email templates." },
        { status: 403 }
      );
    }

    await prisma.emailTemplate.delete({ where: { id: params.id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete template" },
      { status: 400 }
    );
  }
}
