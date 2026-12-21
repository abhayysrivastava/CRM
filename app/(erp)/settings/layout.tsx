import { SettingsNav } from "@/components/settings/SettingsNav";
import { getCurrentUser, canManageSettings, canManageTemplates, canManageUsers } from "@/lib/rbac";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  const role = user?.role ?? "TEAM";
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <SettingsNav
        canManageSettings={canManageSettings(role)}
        canManageTemplates={canManageTemplates(role)}
        canManageUsers={canManageUsers(role)}
      />
      <div className="min-h-0 flex-1 overflow-auto bg-gray-100">{children}</div>
    </div>
  );
}
