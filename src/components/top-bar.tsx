"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import {
  CalendarBlank, CaretDown, ClockCounterClockwise, DotsThree, FileText, GearSix, Monitor, Moon, PencilSimpleLine, Plugs, Plus,
  Pulse, SignOut, SquaresFour, Sun,
} from "@phosphor-icons/react/dist/ssr";
import type { Icon } from "@phosphor-icons/react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { segmentItem, segmentOff, segmentOn, segmentTrack } from "@/components/segmented-control";
import { Wordmark } from "@/components/wordmark";
import { cn } from "@/lib/utils";

interface NavItem { href: string; label: string; icon: Icon; exact?: boolean; excludes?: string[] }

const OVERVIEW: NavItem = { href: "/dashboard", label: "Overview", icon: SquaresFour, exact: true };
const POSTS: NavItem = { href: "/dashboard/posts", label: "Posts", icon: FileText, excludes: ["/dashboard/posts/new"] };
const NEW_POST: NavItem = { href: "/dashboard/posts/new", label: "New", icon: PencilSimpleLine };
const CALENDAR: NavItem = { href: "/dashboard/calendar", label: "Calendar", icon: CalendarBlank };
const HISTORY: NavItem = { href: "/dashboard/history", label: "History", icon: ClockCounterClockwise };
const ACCOUNTS: NavItem = { href: "/dashboard/social-accounts", label: "Accounts", icon: Plugs };
const ACTIVITY: NavItem = { href: "/dashboard/activity", label: "Activity", icon: Pulse };
const SETTINGS: NavItem = { href: "/dashboard/settings", label: "Settings", icon: GearSix };

const TABS = [OVERVIEW, POSTS, NEW_POST, CALENDAR];
const MORE_TAB = [HISTORY, ACCOUNTS, ACTIVITY, SETTINGS];
const MORE_TAB_ITEMS = MORE_TAB.map((item) => ({ item, from: "base" as const }));

function isActive(pathname: string, item: NavItem) {
  if (item.exact) return pathname === item.href;
  if (item.excludes?.some((x) => pathname === x || pathname.startsWith(`${x}/`))) return false;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** Responsive visibility of a section in the top bar's segmented nav: always (md+), from lg, or from xl. */
const SHOW_FROM = { base: "", lg: "hidden lg:inline-flex", xl: "hidden xl:inline-flex" } as const;
const HIDE_FROM = { base: "", lg: "lg:hidden", xl: "xl:hidden" } as const;
const BAR_ITEMS: { item: NavItem; from: keyof typeof SHOW_FROM }[] = [
  { item: OVERVIEW, from: "base" },
  { item: POSTS, from: "base" },
  { item: CALENDAR, from: "base" },
  { item: HISTORY, from: "lg" },
  { item: ACCOUNTS, from: "xl" },
  { item: ACTIVITY, from: "xl" },
  { item: SETTINGS, from: "xl" },
];

function MoreMenu({ items, pathname, trigger }: { items: { item: NavItem; from: keyof typeof HIDE_FROM }[]; pathname: string; trigger: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {items.map(({ item, from }) => (
          <DropdownMenuItem key={item.href} asChild className={HIDE_FROM[from]}>
            <Link href={item.href} aria-current={isActive(pathname, item) ? "page" : undefined}>
              <item.icon /> {item.label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ email, name }: { email: string; name: string }) {
  const { setTheme } = useTheme();
  const display = name || email;
  const initials = display.slice(0, 2).toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Account menu for ${display}`} className="focus-ring motion-bento flex h-9 items-center gap-1.5 rounded-pill bg-chip pr-2.5 pl-1 text-[13px] font-semibold transition-colors outline-none hover:bg-chip-strong">
          <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-surface">{initials}</span>
          <CaretDown aria-hidden className="size-4 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="space-y-0.5">
          <span className="block truncate text-[14px] font-medium">{display}</span>
          {name && <span className="type-meta block truncate">{email}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="type-meta">Theme</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => setTheme("light")}><Sun /> Light</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme("dark")}><Moon /> Dark</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme("system")}><Monitor /> System</DropdownMenuItem>
        <DropdownMenuSeparator />
        <form action="/auth/logout" method="post">
          <DropdownMenuItem asChild>
            <button type="submit" className="w-full"><SignOut /> Log out</button>
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 52px translucent top bar: wordmark, pill segmented nav (md+), "New post" CTA, user menu. */
export function TopBar({ email, name }: { email: string; name: string }) {
  const pathname = usePathname();
  const moreActive = BAR_ITEMS.slice(3).some(({ item }) => isActive(pathname, item));
  return (
    <header className="sticky top-0 z-30 h-[52px] border-b border-hairline bg-glass backdrop-blur-[20px] backdrop-saturate-[180%]">
      <div className="mx-auto flex h-full max-w-[1400px] items-center justify-between gap-4 px-4 md:px-8">
        <Link href="/dashboard" className="focus-ring rounded-sm outline-none" aria-label="Social Automation, overview"><Wordmark /></Link>

        {/* md+: pill segmented nav. Sections beyond what fits collapse into More (History < lg, the rest < xl). */}
        <nav aria-label="Main" className={cn(segmentTrack, "hidden md:inline-flex")}>
          {BAR_ITEMS.map(({ item, from }) => {
            const active = isActive(pathname, item);
            return (
              <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={cn(segmentItem, "h-8 px-3.5", SHOW_FROM[from], active ? segmentOn : segmentOff)}>
                {item.label}
              </Link>
            );
          })}
          <MoreMenu
            items={BAR_ITEMS.slice(3)}
            pathname={pathname}
            trigger={<button type="button" className={cn(segmentItem, "h-8 px-3.5 xl:hidden", moreActive ? segmentOn : segmentOff)}>More <CaretDown aria-hidden className="size-4" /></button>}
          />
        </nav>

        <div className="flex items-center gap-2.5">
          <Button asChild size="sm" className="hidden max-lg:size-9 max-lg:px-0 md:inline-flex"><Link href="/dashboard/posts/new" aria-label="New post"><Plus /><span className="hidden lg:inline">New post</span></Link></Button>
          <UserMenu email={email} name={name} />
        </div>
      </div>
    </header>
  );
}

/** Mobile (<md) bottom tab bar: 24px Phosphor icons; History, Accounts, Activity and Settings live under More. */
export function TabBar() {
  const pathname = usePathname();
  const moreActive = MORE_TAB.some((i) => isActive(pathname, i));
  const tab = "focus-ring motion-bento flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-md text-[11px] font-medium transition-colors outline-none";
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul className="grid grid-cols-5 px-1">
        {TABS.map((item) => {
          const active = isActive(pathname, item);
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={cn(tab, active ? "text-accent" : "text-muted-foreground")}>
                <item.icon aria-hidden className="size-6" />
                {item.label}
              </Link>
            </li>
          );
        })}
        <li>
          <MoreMenu
            items={MORE_TAB_ITEMS}
            pathname={pathname}
            trigger={
              <button type="button" className={cn(tab, "w-full", moreActive ? "text-accent" : "text-muted-foreground")}>
                <DotsThree aria-hidden className="size-6" />
                More
              </button>
            }
          />
        </li>
      </ul>
    </nav>
  );
}
