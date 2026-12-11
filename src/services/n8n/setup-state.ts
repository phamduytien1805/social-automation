import { redactString } from "@/lib/redact";
import { TEMPLATE_VERSION } from "./template";

export type SetupState = { state: "ready" } | { state: "setting_up" } | { state: "failed"; error: string };

export interface SetupRow {
  n8n_workflow_id: string | null;
  rendered_hash: string | null;
  template_version: number | null;
  last_reconcile_error: string | null;
  lock_expires_at: string | null;
}

export function deriveSetupState(row: SetupRow | null | undefined, now = Date.now()): SetupState {
  if (!row) return { state: "setting_up" };
  if (row.lock_expires_at && new Date(row.lock_expires_at).getTime() > now) return { state: "setting_up" };
  if (row.last_reconcile_error) return { state: "failed", error: redactString(row.last_reconcile_error) };
  if (row.n8n_workflow_id && row.rendered_hash && row.template_version === TEMPLATE_VERSION) return { state: "ready" };
  return { state: "setting_up" };
}
