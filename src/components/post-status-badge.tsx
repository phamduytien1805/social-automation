import { Badge } from "@/components/ui/badge";
import { statusLabel, statusVariant } from "@/lib/posts/logic";

export function PostStatusBadge({ status }: { status: string }) {
  return <Badge variant={statusVariant(status)}>{statusLabel(status)}</Badge>;
}
