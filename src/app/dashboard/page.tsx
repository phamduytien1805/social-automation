import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardPage() {
  const supabase = await createClient();
  const count = (q: { count: number | null }) => q.count ?? 0;
  const head = { count: "exact", head: true } as const;

  const [total, published, scheduled, failed, accounts, upcoming, recent] = await Promise.all([
    supabase.from("posts").select("id", head),
    supabase.from("posts").select("id", head).in("status", ["published", "partially_published"]),
    supabase.from("posts").select("id", head).eq("status", "scheduled"),
    supabase.from("posts").select("id", head).eq("status", "failed"),
    supabase.from("social_accounts").select("id", head).eq("status", "active"),
    supabase.from("posts").select("id,title,scheduled_at").eq("status", "scheduled")
      .order("scheduled_at", { ascending: true }).limit(5),
    supabase.from("publish_attempts").select("id,outcome,started_at,error")
      .order("started_at", { ascending: false }).limit(5),
  ]);

  const cards = [
    ["Total posts", count(total)],
    ["Published", count(published)],
    ["Scheduled", count(scheduled)],
    ["Failed", count(failed)],
    ["Connected accounts", count(accounts)],
  ] as const;

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        {cards.map(([label, n]) => (
          <Card key={label}>
            <CardHeader><CardDescription>{label}</CardDescription></CardHeader>
            <CardContent className="text-3xl font-semibold">{n}</CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Upcoming scheduled posts</CardTitle></CardHeader>
          <CardContent>
            {upcoming.data?.length ? (
              <ul className="space-y-1 text-sm">
                {upcoming.data.map((p) => (
                  <li key={p.id}>{p.title || "Untitled"} - {p.scheduled_at ? new Date(p.scheduled_at).toLocaleString() : "unscheduled"}</li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">Nothing scheduled.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recent publishing activity</CardTitle></CardHeader>
          <CardContent>
            {recent.data?.length ? (
              <ul className="space-y-1 text-sm">
                {recent.data.map((a) => (
                  <li key={a.id}>{new Date(a.started_at).toLocaleString()} - {a.outcome ?? "in progress"}{a.error ? `: ${a.error}` : ""}</li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No activity yet.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
