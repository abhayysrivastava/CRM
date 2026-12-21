"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plug, Columns3, Tags, Workflow, Mail, Users, KeyRound, UserCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type Scope = "all" | "settings" | "templates" | "users";
const ITEMS: { href: string; label: string; icon: typeof Plug; scope: Scope }[] = [
  { href: "/settings/profile", label: "My Profile", icon: UserCircle, scope: "all" },
  { href: "/settings/integrations", label: "My Integrations", icon: Plug, scope: "all" },
  { href: "/settings/account", label: "Change Password", icon: KeyRound, scope: "all" },
  { href: "/settings/users", label: "Users & Teams", icon: Users, scope: "users" },
  { href: "/settings/stages", label: "Stages", icon: Columns3, scope: "settings" },
  { href: "/settings/tags", label: "Tags", icon: Tags, scope: "settings" },
  { href: "/settings/automation", label: "Automation Rules", icon: Workflow, scope: "settings" },
  { href: "/settings/templates", label: "Email Templates", icon: Mail, scope: "templates" },
];

export function SettingsNav({
  canManageSettings = false,
  canManageTemplates = false,
  canManageUsers = false,
}: {
  canManageSettings?: boolean;
  canManageTemplates?: boolean;
  canManageUsers?: boolean;
}) {
  const pathname = usePathname();
  const items = ITEMS.filter(
    (it) =>
      it.scope === "all" ||
      (it.scope === "settings" && canManageSettings) ||
      (it.scope === "templates" && canManageTemplates) ||
      (it.scope === "users" && canManageUsers)
  );
  return (
    <aside className="w-56 shrink-0 border-r border-gray-200 bg-white py-3">
      <div className="px-4 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Settings</div>
      <nav className="flex flex-col">
        {items.map((it) => {
          const active = pathname === it.href;
          const Icon = it.icon;
          return (
            <Link
              key={it.href}
              href={it.href}
              className={cn(
                "flex items-center gap-2 px-4 py-2 text-md text-gray-700 hover:bg-gray-100",
                active && "border-r-2 bg-gray-100 font-medium text-brand"
              )}
              style={active ? { borderColor: "var(--o-brand-primary)" } : {}}
            >
              <Icon size={15} /> {it.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
