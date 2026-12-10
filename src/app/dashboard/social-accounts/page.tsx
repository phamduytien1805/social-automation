import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function Page() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Social Accounts</h1>
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>Connecting Facebook, Instagram and Threads arrives in Phase 2.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
