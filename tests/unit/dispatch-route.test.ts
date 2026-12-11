import { afterEach, describe, expect, it, vi } from "vitest";

const record = vi.fn(async () => undefined);
const cycle = vi.fn();

async function load() {
  vi.resetModules();
  vi.doMock("@/lib/env.server", () => ({ getServerEnv: () => ({ INTERNAL_API_SECRET: "internal-secret-for-test", CRON_SECRET: undefined }) }));
  vi.doMock("@/services/publishing/scheduler-health", () => ({ recordDispatcherHeartbeat: record }));
  vi.doMock("@/services/publishing/dispatch-due", () => ({ runDispatchCycle: cycle }));
  return import("@/app/api/internal/dispatch/route");
}
const req = (auth?: string) => new Request("http://x/api/internal/dispatch", { method: "POST", headers: auth ? { authorization: `Bearer ${auth}` } : {} });

afterEach(() => {
  record.mockClear();
  cycle.mockReset();
});

describe("dispatch route heartbeat", () => {
  it("records an OK heartbeat after a completed cycle", async () => {
    cycle.mockResolvedValue({ claimed: 0, skipped_inactive: 0, missed: 0, users: 0, dispatched: 0, dispatch_failed: 0, swept: 0 });
    const { POST } = await load();
    const res = await POST(req("internal-secret-for-test"));
    expect(res.status).toBe(200);
    expect(record).toHaveBeenCalledWith(true);
  });
  it("records the (redacted) error and answers 500 when the cycle throws", async () => {
    cycle.mockRejectedValue(new Error("claim due targets failed (42P01): relation missing"));
    const { POST } = await load();
    const res = await POST(req("internal-secret-for-test"));
    expect(res.status).toBe(500);
    expect(record).toHaveBeenCalledWith(false, expect.stringContaining("claim due targets failed"));
  });
  it("does not record anything for unauthorized callers", async () => {
    const { POST } = await load();
    expect((await POST(req("wrong"))).status).toBe(401);
    expect(record).not.toHaveBeenCalled();
    expect(cycle).not.toHaveBeenCalled();
  });
});
