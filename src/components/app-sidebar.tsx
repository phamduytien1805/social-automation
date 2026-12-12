"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { Activity, CalendarDays, ChevronsUpDown, FileText, History, LayoutDashboard, LogOut, Monitor, Moon, Plug, Settings, SquarePen, Sun, type LucideIcon } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from "@/components/ui/sidebar";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Wordmark } from "@/components/wordmark";

interface NavItem { href: string; label: string; icon: LucideIcon; exact?: boolean; excludes?: string[] }

// `label` values are keys in the `nav` message namespace.
const GROUPS: { label: string; items: NavItem[] }[] = [
  { label: "workspace", items: [{ href: "/dashboard", label: "overview", icon: LayoutDashboard, exact: true }] },
  {
    label: "content",
    items: [
      { href: "/dashboard/posts/new", label: "newPost", icon: SquarePen },
      { href: "/dashboard/posts", label: "posts", icon: FileText, excludes: ["/dashboard/posts/new"] },
      { href: "/dashboard/calendar", label: "calendar", icon: CalendarDays },
      { href: "/dashboard/history", label: "history", icon: History },
    ],
  },
  { label: "channels", items: [{ href: "/dashboard/social-accounts", label: "accounts", icon: Plug }] },
  {
    label: "system",
    items: [
      { href: "/dashboard/activity", label: "activity", icon: Activity },
      { href: "/dashboard/settings", label: "settings", icon: Settings },
    ],
  },
];

function isActive(pathname: string, item: NavItem) {
  if (item.exact) return pathname === item.href;
  if (item.excludes?.some((x) => pathname === x || pathname.startsWith(`${x}/`))) return false;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function AppSidebar({ email, name, badges = {} }: { email: string; name: string; badges?: Record<string, number> }) {
  const t = useTranslations("nav");
  const tl = useTranslations("language");
  const pathname = usePathname();
  const { setTheme } = useTheme();
  const { setOpenMobile } = useSidebar();
  const display = name || email;
  const initials = display.slice(0, 2).toUpperCase();

  return (
    <Sidebar>
      <SidebarHeader className="h-16 justify-center border-b border-sidebar-border px-6">
        <Wordmark />
      </SidebarHeader>
      <SidebarContent className="gap-0 py-4">
        {GROUPS.map((g) => (
          <SidebarGroup key={g.label} className="p-0 pb-4">
            <SidebarGroupLabel className="type-eyebrow h-7 rounded-none px-6 text-[11px] font-semibold text-muted-foreground">{t(g.label)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0">
                {g.items.map((item) => {
                  const active = isActive(pathname, item);
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        className="relative h-10 cursor-pointer gap-3 rounded-none px-6 text-[13px] font-medium text-muted-foreground before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-transparent hover:bg-surface-2 hover:text-foreground data-[active=true]:bg-transparent data-[active=true]:font-semibold data-[active=true]:text-foreground data-[active=true]:before:bg-brand"
                      >
                        <Link href={item.href} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                          <item.icon className="size-4" />
                          <span>{t(item.label)}</span>
                          {(badges[item.href] ?? 0) > 0 && (
                            <span className="ml-auto min-w-5 border border-foreground px-1 text-center text-[11px] leading-4 font-semibold tabular-nums">
                              {badges[item.href]}
                              <span className="sr-only"> {t("needAttention")}</span>
                            </span>
                          )}
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border p-0">
        <div className="flex items-center justify-between gap-3 border-b border-sidebar-border px-6 py-3">
          <span className="type-meta">{tl("label")}</span>
          <LanguageSwitcher />
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton className="h-16 cursor-pointer gap-3 rounded-none px-6 hover:bg-surface-2">
                  <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-surface-2 text-xs font-semibold">{initials}</span>
                  <span className="grid flex-1 text-left leading-tight">
                    <span className="truncate text-[13px] font-medium">{display}</span>
                    {name && <span className="type-meta truncate">{email}</span>}
                  </span>
                  <ChevronsUpDown aria-hidden className="ml-auto size-4 text-muted-foreground" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-56">
                <DropdownMenuLabel>{t("theme")}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => setTheme("light")}><Sun /> {t("light")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTheme("dark")}><Moon /> {t("dark")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTheme("system")}><Monitor /> {t("system_theme")}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <form action="/auth/logout" method="post">
                  <DropdownMenuItem asChild>
                    <button type="submit" className="w-full"><LogOut /> {t("logout")}</button>
                  </DropdownMenuItem>
                </form>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
