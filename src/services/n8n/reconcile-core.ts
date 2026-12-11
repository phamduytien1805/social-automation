/**
 * Declarative reconcile (architecture C1): make the user's n8n workflow + credentials match the app's state.
 * Pure of env / server-only so the operator CLI and tests can use it; `reconcile.ts` wires it to env.
 *
 * Idempotent and serialized per user (lease lock in `n8n_workflows`, see migration 20261212000001).
 * The n8n public API (1.123) has no credential update, so a changed token = create new credential -> point
 * the workflow at it (PUT) -> delete the old one. Old ids are persisted in `retired_credential_ids` BEFORE
 * the workflow update and only removed after it, so a crash never leaves the workflow without credentials.
 */
import { redactString } from "@/lib/redact";
import { randomBytes, createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SecretBox } from "@/lib/security/secret-box";
import type { Database } from "@/types/database";
import { N8nApiError, type N8nClient } from "./n8n-client";
import { hashWorkflow, renderWorkflow, TEMPLATE_VERSION, type RenderAccount } from "./template";

export type ReconcileErrorCode = "lock_timeout" | "db" | "n8n" | "config";

export class ReconcileError extends Error {
  constructor(
    message: string,
    readonly code: ReconcileErrorCode,
  ) {
    super(message);
    this.name = "ReconcileError";
  }
}

export interface ReconcileDeps {
  db: SupabaseClient<Database>;
  n8n: N8nClient;
  box: Pick<SecretBox, "encrypt" | "decrypt" | "keyVersionOf">;
  appBaseUrl: string;
  graphVersion: string;
  keyVersion: number;
  /** Prefix of every n8n object name (workflow, credentials). Default "sp"; live tests use "zz-test". */
  namePrefix?: string;
  /** Max time to wait for another reconcile of the same user to finish. Default 30 s. */
  lockWaitMs?: number;
  /**
   * A credential replaced/removed by a reconcile is only deleted from n8n once it has been retired this long (default
   * 15 min, > the longest publish execution of ~5 min polling), so in-flight executions that still reference it keep
   * working. Deletion happens on the first reconcile after the grace period. Tests may pass 0.
   */
  retiredGraceMs?: number;
  /** Clock override (tests). */
  now?: () => number;
  /** Lease length; a crashed reconcile frees the lock after this. Default 120 s. */
  lockTtlSeconds?: number;
}

export interface ReconcileOptions {
  /** Re-PUT the workflow even when the rendered hash is unchanged (repair). */
  force?: boolean;
  /** Generate new webhook + callback secrets (their credentials are rotated too). */
  rotateSecrets?: boolean;
}

export interface ReconcileResult {
  workflowId: string;
  webhookPath: string;
  action: "created" | "updated" | "unchanged";
  renderedHash: string;
  accounts: number;
  credentialsCreated: number;
  credentialsDeleted: number;
  warnings: string[];
}

export const DEFAULT_RETIRED_GRACE_MS = 15 * 60_000;

/**
 * `retired_credential_ids` stores `<n8nId>@<retiredAtEpochMs>` (no schema change). A bare id (legacy, written before the
 * grace period existed) counts as retired long ago. n8n ids never contain "@".
 */
export function parseRetired(entry: string): { id: string; retiredAt: number } {
  const i = entry.lastIndexOf("@");
  const at = i > 0 ? Number(entry.slice(i + 1)) : NaN;
  return i > 0 && Number.isFinite(at) ? { id: entry.slice(0, i), retiredAt: at } : { id: entry, retiredAt: 0 };
}
export const formatRetired = (id: string, retiredAt: number) => `${id}@${retiredAt}`;

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const fingerprint = (v: string) => createHash("sha256").update(v).digest("hex");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function dbFail(ctx: string, e: { code?: string; message: string }): never {
  throw new ReconcileError(`${ctx} failed (${e.code ?? "no code"}): ${e.message}`, "db");
}

export async function reconcileWorkflowWith(deps: ReconcileDeps, userId: string, opts: ReconcileOptions = {}): Promise<ReconcileResult> {
  const { db } = deps;
  const token = await acquireLock(deps, userId);
  const secretsSeen: string[] = [];
  try {
    return await run(deps, userId, opts, secretsSeen);
  } catch (e) {
    const err = e instanceof ReconcileError ? e : new ReconcileError(e instanceof Error ? `${e.name}: ${e.message}` : "unknown error", e instanceof N8nApiError ? "n8n" : "config");
    // Never persist anything secret-like (messages should not contain any; this is belt and braces).
    let msg = err.message;
    for (const s of secretsSeen) if (s) msg = msg.split(s).join("[redacted]");
    msg = redactString(msg).slice(0, 500);
    await db.from("n8n_workflows").update({ last_reconcile_error: msg }).eq("user_id", userId);
    throw new ReconcileError(msg, err.code);
  } finally {
    await db.rpc("release_n8n_reconcile_lock", { p_user_id: userId, p_token: token });
  }
}

async function acquireLock(deps: ReconcileDeps, userId: string): Promise<string> {
  const deadline = Date.now() + (deps.lockWaitMs ?? 30_000);
  for (;;) {
    const { data, error } = await deps.db.rpc("acquire_n8n_reconcile_lock", { p_user_id: userId, p_ttl_seconds: deps.lockTtlSeconds ?? 120 });
    if (error) dbFail("acquire lock", error);
    if (data) return data;
    if (Date.now() > deadline) throw new ReconcileError("Another setup run for this account is still in progress", "lock_timeout");
    await sleep(150);
  }
}

async function run(deps: ReconcileDeps, userId: string, opts: ReconcileOptions, secretsSeen: string[]): Promise<ReconcileResult> {
  const { db, n8n, box } = deps;
  const prefix = deps.namePrefix ?? "sp";
  const tag = userId.slice(0, 8);
  const warnings: string[] = [];
  let created = 0;
  let deleted = 0;

  // --- workflow row, webhook path -------------------------------------------------------------
  const { data: wfRow, error: wfErr } = await db.from("n8n_workflows").select("*").eq("user_id", userId).single();
  if (wfErr || !wfRow) dbFail("load workflow row", wfErr ?? { message: "missing row" });
  const webhookPath = wfRow.webhook_path ?? randomBytes(16).toString("hex");
  if (!wfRow.webhook_path) {
    const { error } = await db.from("n8n_workflows").update({ webhook_path: webhookPath }).eq("user_id", userId);
    if (error) dbFail("save webhook path", error);
  }
  const nowMs = () => (deps.now ?? Date.now)();
  let retired: string[] = [...wfRow.retired_credential_ids];
  const retire = async (...ids: string[]) => {
    const known = new Set(retired.map((e) => parseRetired(e).id));
    retired = [...retired, ...ids.filter((i) => !known.has(i)).map((i) => formatRetired(i, nowMs()))];
    const { error } = await db.from("n8n_workflows").update({ retired_credential_ids: retired }).eq("user_id", userId);
    if (error) dbFail("record retired credentials", error);
  };

  // --- secrets ----------------------------------------------------------------------------------
  const { data: secRow, error: secErr } = await db.from("n8n_workflow_secrets").select("*").eq("user_id", userId).maybeSingle();
  if (secErr) dbFail("load secrets", secErr);
  let webhookSecret: string;
  let callbackSecret: string;
  if (!secRow || opts.rotateSecrets) {
    webhookSecret = randomBytes(32).toString("base64url");
    callbackSecret = randomBytes(32).toString("base64url");
    const { error } = await db.from("n8n_workflow_secrets").upsert(
      {
        user_id: userId,
        webhook_secret_enc: box.encrypt(webhookSecret, `webhook-secret:${userId}`),
        callback_secret_hash: createHash("sha256").update(callbackSecret).digest("hex"),
        callback_secret_enc: box.encrypt(callbackSecret, `callback-secret:${userId}`),
        key_version: deps.keyVersion,
      },
      { onConflict: "user_id" },
    );
    if (error) dbFail("save secrets", error);
  } else {
    webhookSecret = box.decrypt(secRow.webhook_secret_enc, `webhook-secret:${userId}`);
    callbackSecret = box.decrypt(secRow.callback_secret_enc, `callback-secret:${userId}`);
  }
  secretsSeen.push(webhookSecret, callbackSecret);

  // --- credentials ------------------------------------------------------------------------------
  const { data: credRows, error: credErr } = await db.from("n8n_credentials").select("*").eq("user_id", userId);
  if (credErr) dbFail("load credentials", credErr);
  const rows = credRows ?? [];

  /** Ensure the credential for (kind, account) holds `value`; returns its n8n id. */
  async function ensureCredential(kind: "webhook" | "callback" | "social", accountId: string | null, name: string, value: string): Promise<string> {
    const existing = rows.find((r) => r.kind === kind && r.social_account_id === accountId);
    const fp = fingerprint(value);
    if (existing && existing.token_fingerprint === fp) return existing.n8n_credential_id;
    const cred = await n8n.createHeaderAuthCredential(name, "Authorization", `Bearer ${value}`);
    created++;
    if (existing) {
      await retire(existing.n8n_credential_id);
      const { error } = await db.from("n8n_credentials").update({ n8n_credential_id: cred.id, token_fingerprint: fp }).eq("id", existing.id);
      if (error) dbFail("switch credential", error);
      existing.n8n_credential_id = cred.id;
      existing.token_fingerprint = fp;
    } else {
      const { data, error } = await db
        .from("n8n_credentials")
        .insert({ user_id: userId, kind, social_account_id: accountId, n8n_credential_id: cred.id, token_fingerprint: fp })
        .select("*")
        .single();
      if (error || !data) dbFail("save credential", error ?? { message: "no row" });
      rows.push(data);
    }
    return cred.id;
  }

  const webhookCredId = await ensureCredential("webhook", null, `${prefix}-${tag}-webhook`, webhookSecret);
  const callbackCredId = await ensureCredential("callback", null, `${prefix}-${tag}-callback`, callbackSecret);

  const { data: accountRows, error: accErr } = await db
    .from("social_accounts")
    .select("id, platform, platform_account_id, display_name")
    .eq("user_id", userId)
    .in("platform", ["facebook", "instagram", "threads"])
    .eq("status", "active");
  if (accErr) dbFail("load accounts", accErr);

  const accounts: RenderAccount[] = [];
  for (const a of accountRows ?? []) {
    const label = a.display_name ?? a.platform_account_id;
    if (!SAFE_ID.test(a.platform_account_id)) {
      warnings.push(`Skipped ${label}: unexpected account id format`);
      continue;
    }
    const { data: sec } = await db.from("social_account_secrets").select("access_token_enc").eq("social_account_id", a.id).maybeSingle();
    if (!sec) {
      warnings.push(`Skipped ${label}: no stored token (reconnect it)`);
      continue;
    }
    const tokenValue = box.decrypt(sec.access_token_enc, `social-account:${a.id}`);
    secretsSeen.push(tokenValue);
    const platform = a.platform === "instagram" ? "instagram" : a.platform === "threads" ? "threads" : "facebook";
    const short = { instagram: "ig", threads: "th", facebook: "fb" }[platform];
    const credentialId = await ensureCredential("social", a.id, `${prefix}-${tag}-${short}-${a.platform_account_id}`, tokenValue);
    accounts.push({ socialAccountId: a.id, platform, platformAccountId: a.platform_account_id, name: label, credentialId });
  }

  // credentials of accounts that are no longer rendered: retire now, delete after the workflow update
  const keep = new Set(accounts.map((a) => a.socialAccountId));
  for (const r of rows.filter((r) => r.kind === "social" && !(r.social_account_id && keep.has(r.social_account_id)))) {
    await retire(r.n8n_credential_id);
    const { error } = await db.from("n8n_credentials").delete().eq("id", r.id);
    if (error) dbFail("remove credential row", error);
  }

  // --- render + apply ---------------------------------------------------------------------------
  const rendered = renderWorkflow({
    templateVersion: TEMPLATE_VERSION,
    appBaseUrl: deps.appBaseUrl,
    graphVersion: deps.graphVersion,
    webhookPath,
    webhookCredId,
    callbackCredId,
    accounts,
    workflowName: `${prefix}-${tag} Social Publisher`,
  });
  const renderedHash = hashWorkflow(rendered);

  let remote: { id: string; active?: boolean } | null = null;
  if (wfRow.n8n_workflow_id) {
    try {
      remote = await n8n.getWorkflow(wfRow.n8n_workflow_id);
    } catch (e) {
      if (!(e instanceof N8nApiError && e.status === 404)) throw e;
    }
  }

  let action: ReconcileResult["action"] = "unchanged";
  let workflowId: string;
  if (!remote) {
    const w = await n8n.createWorkflow(rendered);
    workflowId = w.id;
    action = "created";
    // Persist the id at once so a failure below cannot orphan the workflow; hash stays unset until applied.
    const { error } = await db
      .from("n8n_workflows")
      .update({ n8n_workflow_id: w.id, rendered_hash: null, template_version: null })
      .eq("user_id", userId);
    if (error) dbFail("save workflow id", error);
    await n8n.activateWorkflow(w.id);
  } else {
    workflowId = remote.id;
    const upToDate = !opts.force && wfRow.rendered_hash === renderedHash && wfRow.template_version === TEMPLATE_VERSION;
    if (!upToDate) {
      // 1.123: PUT on an active workflow keeps it active and re-registers webhooks (verified live).
      const w = await n8n.updateWorkflow(remote.id, rendered);
      action = "updated";
      remote = { id: w.id, active: w.active };
    }
    if (!remote.active) {
      await n8n.activateWorkflow(workflowId);
      if (action === "unchanged") action = "updated";
    }
  }

  const { error: saveErr } = await db
    .from("n8n_workflows")
    .update({
      n8n_workflow_id: workflowId,
      template_version: TEMPLATE_VERSION,
      rendered_hash: renderedHash,
      last_reconciled_at: new Date().toISOString(),
      last_reconcile_error: null,
    })
    .eq("user_id", userId);
  if (saveErr) dbFail("save reconcile state", saveErr);

  // --- delete retired credentials (the workflow no longer references them) ----------------------
  // Only credentials retired longer than the grace period are deleted; younger ones wait for the next reconcile.
  const graceMs = deps.retiredGraceMs ?? DEFAULT_RETIRED_GRACE_MS;
  const stillRetired: string[] = [];
  let deferred = 0;
  for (const entry of retired) {
    const { id, retiredAt } = parseRetired(entry);
    if (nowMs() - retiredAt < graceMs) {
      stillRetired.push(entry);
      deferred++;
      continue;
    }
    try {
      await n8n.deleteCredential(id);
      deleted++;
    } catch (e) {
      stillRetired.push(entry);
      warnings.push(`Could not delete old credential ${id}: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  if (deferred) warnings.push(`${deferred} replaced credential(s) will be deleted by a later reconcile (grace period for in-flight runs)`);
  if (retired.length) {
    const { error } = await db.from("n8n_workflows").update({ retired_credential_ids: stillRetired }).eq("user_id", userId);
    if (error) dbFail("clear retired credentials", error);
  }

  return { workflowId, webhookPath, action, renderedHash, accounts: accounts.length, credentialsCreated: created, credentialsDeleted: deleted, warnings };
}
