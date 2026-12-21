import { prisma } from "@/lib/db";
import { canManageTemplates, getCurrentUser } from "@/lib/rbac";
import { TemplatesClient } from "@/components/settings/TemplatesClient";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const user = (await getCurrentUser())!;
  const templates = await prisma.emailTemplate.findMany({ orderBy: { name: "asc" } });
  return (
    <TemplatesClient
      canEdit={canManageTemplates(user.role)}
      templates={templates.map((t) => ({
        id: t.id,
        name: t.name,
        subject: t.subject,
        bodyHtml: t.bodyHtml,
      }))}
    />
  );
}
