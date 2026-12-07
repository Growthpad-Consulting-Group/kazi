import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/user-permissions", () => ({ getExtraPermissions: async () => [] }));

import { handleMcpPayload } from "./mcp";
import { checkinScope } from "./tools";
import type { ConnectorAuth } from "./oauth";

const employee: ConnectorAuth = {
  tokenId: "t1",
  clientId: "c1",
  user: { id: "u1", name: "Ama", role: "employee", extraPermissions: [] },
};

const hr: ConnectorAuth = {
  ...employee,
  user: { id: "u2", name: "Kofi", role: "hr", extraPermissions: [] },
};

describe("handleMcpPayload", () => {
  it("returns no body for notifications", async () => {
    expect(
      await handleMcpPayload({ jsonrpc: "2.0", method: "notifications/initialized" }, employee),
    ).toBeNull();
  });

  it("negotiates a supported protocol version", async () => {
    const response = (await handleMcpPayload(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      employee,
    )) as { result: { protocolVersion: string; capabilities: unknown } };
    expect(response.result.protocolVersion).toBe("2025-03-26");
    expect(response.result.capabilities).toEqual({ tools: { listChanged: false } });
  });

  it("reports unknown methods", async () => {
    const response = (await handleMcpPayload({ jsonrpc: "2.0", id: 7, method: "resources/list" }, employee)) as {
      error: { code: number };
    };
    expect(response.error.code).toBe(-32601);
  });

  it("rejects an empty batch", async () => {
    const response = (await handleMcpPayload([], employee)) as { error: { code: number } };
    expect(response.error.code).toBe(-32600);
  });

  it("lists only the tools the person may use", async () => {
    const employeeTools = (await handleMcpPayload({ jsonrpc: "2.0", id: 1, method: "tools/list" }, employee)) as {
      result: { tools: { name: string }[] };
    };
    // Everyone can see the directory; reviews need manage_reviews.
    expect(employeeTools.result.tools.map((tool) => tool.name)).toEqual([
      "list_staff",
      "list_checkins",
      "list_goals",
      "list_one_on_ones",
      "list_daily_logs",
      "list_my_asana_tasks",
      "list_my_open_asana_tasks",
      "list_my_upcoming_asana_tasks",
      "list_development_plans",
      "list_my_review_results",
      "list_pips",
      "list_my_overtime_requests",
      "list_my_coffee_chats",
      "list_my_rewards",
    ]);

    const hrTools = (await handleMcpPayload({ jsonrpc: "2.0", id: 2, method: "tools/list" }, hr)) as {
      result: { tools: { name: string }[] };
    };
    expect(hrTools.result.tools.map((tool) => tool.name)).toEqual([
      "list_staff",
      "list_checkins",
      "list_goals",
      "list_one_on_ones",
      "list_daily_logs",
      "list_my_asana_tasks",
      "list_my_open_asana_tasks",
      "list_my_upcoming_asana_tasks",
      "list_development_plans",
      "list_my_review_results",
      "list_pips",
      "list_my_overtime_requests",
      "list_my_coffee_chats",
      "list_my_rewards",
      "list_survey_results",
      "list_job_openings",
      "list_hiring_pipeline",
      "list_team_summary",
      "list_reviews",
    ]);
  });

  it("returns a tool error inside the result for a tool the person cannot use", async () => {
    const response = (await handleMcpPayload(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_reviews", arguments: {} } },
      employee,
    )) as { result: { isError: boolean } };
    expect(response.result.isError).toBe(true);
  });
});

describe("checkinScope", () => {
  it("gives HR and admins organisation-wide access", () => {
    expect(checkinScope({ id: "u2", role: "hr", extraPermissions: [] }, [])).toEqual({ organisationWide: true });
    expect(checkinScope({ id: "u3", role: "admin", extraPermissions: [] }, [])).toEqual({ organisationWide: true });
  });

  it("gives managers themselves and their direct reports", () => {
    expect(checkinScope({ id: "m1", role: "manager", extraPermissions: [] }, ["r1", "r2"])).toEqual({
      organisationWide: false,
      userIds: ["m1", "r1", "r2"],
    });
  });

  it("limits everyone else to their own check-ins", () => {
    expect(checkinScope({ id: "e1", role: "employee", extraPermissions: [] }, ["r1"])).toEqual({
      organisationWide: false,
      userIds: ["e1"],
    });
  });
});

import { goalScope } from "./tools";

describe("goalScope", () => {
  it("shows HR everything", () => {
    expect(goalScope({ id: "h1", role: "hr" }, [])).toEqual({ organisationWide: true });
  });

  it("shows company and team goals plus the person's own and their reports' individual goals", () => {
    expect(goalScope({ id: "m1", role: "manager" }, ["r1"])).toEqual({
      organisationWide: false,
      filter: "level.in.(company,team),owner_id.in.(m1,r1)",
    });
  });
});

import { dailyLogScope } from "./tools";

describe("dailyLogScope", () => {
  it("shows HR everyone's logs", () => {
    expect(dailyLogScope({ id: "h1", role: "hr" }, [])).toEqual({ organisationWide: true });
  });

  it("shows managers their own and their direct reports' logs", () => {
    expect(dailyLogScope({ id: "m1", role: "manager" }, ["r1"])).toEqual({
      organisationWide: false,
      userIds: ["m1", "r1"],
    });
  });

  it("limits everyone else to their own logs", () => {
    expect(dailyLogScope({ id: "e1", role: "employee" }, ["r1"])).toEqual({
      organisationWide: false,
      userIds: ["e1"],
    });
  });
});

import { mondayOf } from "./tools";

describe("mondayOf", () => {
  it("returns the Monday of the week containing the date", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07"); // a Monday
    expect(mondayOf("2026-12-06")).toBe("2026-11-30"); // a Sunday belongs to the week before
    expect(mondayOf("2026-12-10")).toBe("2026-12-07");
  });
});
