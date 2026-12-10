import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/dashboard/posts", label: "Posts" },
  { href: "/dashboard/social-accounts", label: "Social Accounts" },
  { href: "/dashboard/settings", label: "Settings" },
];

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login"); // defence in depth; proxy.ts already redirects

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-56 flex-col gap-1 border-r border-gray-200 p-4">
        <div className="mb-4 font-semibold">Social Automation</div>
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="rounded px-2 py-1.5 text-sm hover:bg-gray-100 hover:text-black">
            {n.label}
          </Link>
        ))}
        <div className="mt-auto space-y-2 text-xs text-gray-500">
          <div className="truncate">{user.email}</div>
          <form action="/auth/logout" method="post">
            <button type="submit" className="underline">Log out</button>
          </form>
        </div>
      </aside>
      <main className="flex-1 p-8">{children}</main>
    </div>
  );
}
