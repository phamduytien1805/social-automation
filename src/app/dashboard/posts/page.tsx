import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function Page() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Posts</h1>
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>Post composer and history arrive in a later phase.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
