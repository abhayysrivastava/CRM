"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { ChevronDown, LogOut, Settings, KeyRound, Plug, BarChart3, Users, UserCircle, GitBranch, Mail } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { RoleBadge } from "@/components/ui/RoleBadge";
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuSeparator, MenuLabel } from "@/components/ui/menu";
import { ActivitySystray } from "./ActivitySystray";
import { MessagesBell } from "./MessagesBell";
import { SoundToggle } from "./SoundToggle";
import { canManageSettings, canManageTemplates, canManageUsers, canViewTeam, isExecutive, hasExecPortal } from "@/lib/roles";
import type { SystrayActivity } from "@/lib/queries/systray";
import type { Role } from "@prisma/client";

type NavUser = {
  id: string;
  name?: string | null;
  email: string;
  image?: string | null;
  role: Role;
  color: number;
};

export function Navbar({
  user,
  activities,
  activityBadge,
  unreadMessages = 0,
  initialPulseVersion = "",
  initialLatestMsgId = null,
  initialLatestUpdateId = null,
}: {
  user: NavUser;
  activities: SystrayActivity[];
  activityBadge: number;
  unreadMessages?: number;
  initialPulseVersion?: string;
  initialLatestMsgId?: string | null;
  initialLatestUpdateId?: string | null;
}) {
  const pathname = usePathname();
  const { data: sessionData } = useSession();
  const isActive = (href: string) => pathname.startsWith(href);
  const activeAvatar =
    sessionData?.user && "image" in sessionData.user ? (sessionData.user.image ?? null) : user.image;
  // CEO/COO don't manage leads — hide the pipeline/leads/activities surfaces.
  const execPortal = hasExecPortal(user.role);

  return (
    <header
      className="flex h-navbar shrink-0 items-center gap-1 px-2 text-white shadow-md"
      style={{ background: "var(--o-brand-gradient)", borderBottom: "2px solid rgba(212,160,23,0.55)" }}
    >
      <Link href="/crm" className="group flex items-center gap-2.5 px-2 text-white">
        <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-white font-display text-[16px] font-extrabold leading-none shadow-sm ring-1 ring-white/50">
          <span style={{ color: "#0B1F5B" }}>C</span>
          <span style={{ color: "#D4A017" }}>5</span>
        </span>
        <span className="hidden font-display text-[18px] font-extrabold leading-none tracking-tight sm:inline">
          <span className="text-white">CORE</span>
          <span style={{ color: "#F4C84A" }}>5</span>
          <span className="ml-1.5 align-middle text-[12px] font-semibold tracking-[0.18em] text-white/70">
            CRM
          </span>
        </span>
      </Link>

      <nav className="ml-2 flex items-center">
        {/* Sales & Leads — hidden for CEO/COO (they don't manage leads) */}
        {!execPortal && (
          <>
            <Menu>
              <MenuTrigger className="flex items-center gap-1 rounded px-3 py-1.5 text-md hover:bg-white/10 data-[state=open]:bg-white/10">
                Sales <ChevronDown size={14} />
              </MenuTrigger>
              <MenuContent>
                <MenuItem asChildHref="/crm/pipeline">My Pipeline</MenuItem>
                <MenuItem asChildHref="/crm/activities">My Activities</MenuItem>
                <MenuItem disabled>My Quotations</MenuItem>
              </MenuContent>
            </Menu>

            <NavLink href="/crm/leads" active={isActive("/crm/leads")}>
              Leads
            </NavLink>
          </>
        )}

        {/* CEO/COO: no lead-management surfaces, but they can inspect every
            user's pipeline deeply via the switcher on the board. */}
        {execPortal && (
          <NavLink href="/crm/pipeline" active={isActive("/crm/pipeline")}>
            <span className="inline-flex items-center gap-1">
              <GitBranch size={14} /> Pipelines
            </span>
          </NavLink>
        )}

        {/* Reporting */}
        <Menu>
          <MenuTrigger className="flex items-center gap-1 rounded px-3 py-1.5 text-md hover:bg-white/10 data-[state=open]:bg-white/10">
            Reporting <ChevronDown size={14} />
          </MenuTrigger>
          <MenuContent>
            <MenuItem asChildHref="/crm/reporting">Dashboard</MenuItem>
            <MenuItem asChildHref="/crm/reporting?view=pipeline">Pipeline Analysis</MenuItem>
          </MenuContent>
        </Menu>

        {/* Team performance / executive overview — anyone who sees beyond own leads */}
        {canViewTeam(user.role) && (
          <NavLink href="/crm/team" active={isActive("/crm/team")}>
            <span className="inline-flex items-center gap-1">
              <BarChart3 size={14} /> {isExecutive(user.role) ? "Executive" : "Team"}
            </span>
          </NavLink>
        )}

        {/* Private chat — everyone */}
        <MessagesBell
          initialUnread={unreadMessages}
          initialVersion={initialPulseVersion}
          initialLatestMsgId={initialLatestMsgId}
          initialLatestUpdateId={initialLatestUpdateId}
        />

        {/* Configuration — CEO / admin */}
        {canManageSettings(user.role) && (
          <Menu>
            <MenuTrigger className="flex items-center gap-1 rounded px-3 py-1.5 text-md hover:bg-white/10 data-[state=open]:bg-white/10">
              Configuration <ChevronDown size={14} />
            </MenuTrigger>
            <MenuContent>
              <MenuItem asChildHref="/settings/stages">Stages</MenuItem>
              <MenuItem asChildHref="/settings/tags">Tags</MenuItem>
              <MenuItem asChildHref="/settings/automation">Automation Rules</MenuItem>
              <MenuItem asChildHref="/settings/templates">Email Templates</MenuItem>
              <MenuItem asChildHref="/settings/users">Users &amp; Teams</MenuItem>
            </MenuContent>
          </Menu>
        )}
      </nav>

      <div className="ml-auto flex items-center gap-1">
        <SoundToggle />
        <ActivitySystray activities={activities} badge={activityBadge} />

        <Menu>
          <MenuTrigger className="flex items-center gap-1.5 rounded px-2 py-1 hover:bg-white/10 data-[state=open]:bg-white/10">
            <Avatar name={user.name} email={user.email} image={activeAvatar} color={user.color} size={26} />
            <span className="hidden text-md md:inline">{user.name || user.email}</span>
            <RoleBadge role={user.role} size="xs" onDark className="hidden shadow-sm ring-1 ring-white/40 lg:inline-flex" />
            <ChevronDown size={14} />
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>{user.email}</MenuLabel>
            <MenuItem asChildHref="/settings/profile">
              <UserCircle size={15} /> My Profile
            </MenuItem>
            <MenuItem asChildHref="/settings/integrations">
              <Plug size={15} /> My Integrations
            </MenuItem>
            <MenuItem asChildHref="/settings/account">
              <KeyRound size={15} /> Change Password
            </MenuItem>
            {canManageUsers(user.role) && (
              <MenuItem asChildHref="/settings/users">
                <Users size={15} /> Users &amp; Teams
              </MenuItem>
            )}
            {canManageTemplates(user.role) && !canManageSettings(user.role) && (
              <MenuItem asChildHref="/settings/templates">
                <Mail size={15} /> Email Templates
              </MenuItem>
            )}
            {canManageSettings(user.role) && (
              <MenuItem asChildHref="/settings/stages">
                <Settings size={15} /> Configuration
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem onSelect={() => signOut({ callbackUrl: "/login" })}>
              <LogOut size={15} /> Log out
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </header>
  );
}

function NavLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`rounded px-3 py-1.5 text-md text-white hover:bg-white/10 ${active ? "bg-white/15" : ""}`}
    >
      {children}
    </Link>
  );
}
