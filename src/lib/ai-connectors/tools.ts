import { hasRole, userCan, type Permission } from "@/lib/rbac";
import { supabaseAdmin } from "@/lib/supabase";
import type { ConnectorAuth } from "./oauth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- connector and audit tables are newer than generated types.
const db = supabaseAdmin as any;

type ConnectorUser = ConnectorAuth["user"];

type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  /** The app permission the signed-in person must hold to use this tool. */
  permission: Permission;
  inputSchema: {
    type: "object";
    properties: Record<string, { type: string; description: string; maximum?: number }>;
    additionalProperties: false;
  };
  run: (args: Record<string, unknown>, user: ConnectorUser) => Promise<unknown>;
};

/** Errors here are shown to the assistant, so they never include internal detail. */
export class ConnectorToolError extends Error {}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function readLimit(value: unknown, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max)
    throw new ConnectorToolError(`limit must be a whole number from 1 to ${max}`);
  return value;
}

function readDate(value: unknown) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !DATE_PATTERN.test(value) || Number.isNaN(Date.parse(value)))
    throw new ConnectorToolError("Dates must use the YYYY-MM-DD format");
  return value;
}

function readText(value: unknown, max: number) {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max)
    throw new ConnectorToolError(`Text filters must be 1 to ${max} characters`);
  return value.trim();
}

/**
 * Which people's check-ins a user may read through the connector. This mirrors
 * the in-app rules: HR and admins see everyone, managers see their own and their
 * direct reports', and everyone else sees only their own.
 */
export function checkinScope(
  user: Pick<ConnectorUser, "id" | "role" | "extraPermissions">,
  directReportIds: string[],
): { organisationWide: true } | { organisationWide: false; userIds: string[] } {
  if (hasRole(user.role, "hr")) return { organisationWide: true };
  if (userCan(user, "manage_checkins"))
    return { organisationWide: false, userIds: [user.id, ...directReportIds] };
  return { organisationWide: false, userIds: [user.id] };
}

async function directReportIds(managerId: string): Promise<string[]> {
  const { data, error } = await db
    .from("users")
    .select("id")
    .eq("manager_id", managerId)
    .eq("is_active", true);
  if (error) throw new ConnectorToolError("Could not load reporting lines");
  return ((data ?? []) as { id: string }[]).map((row) => row.id);
}

/**
 * Which goals a user may read. Company and team goals are visible to everyone;
 * individual goals only to their owner, the owner's manager and HR.
 */
export function goalScope(
  user: Pick<ConnectorUser, "id" | "role">,
  directReportIds: string[],
): { organisationWide: true } | { organisationWide: false; filter: string } {
  if (hasRole(user.role, "hr")) return { organisationWide: true };
  const people = [user.id, ...directReportIds].join(",");
  return { organisationWide: false, filter: `level.in.(company,team),owner_id.in.(${people})` };
}

const TOOLS: ToolDefinition[] = [
  {
    name: "list_staff",
    title: "Staff directory",
    description:
      "List staff directory entries: name, job title, department, location and start date. Use department to narrow the list.",
    permission: "view_people",
    inputSchema: {
      type: "object",
      properties: {
        department: { type: "string", description: "Only people in this department, matched exactly." },
        include_inactive: { type: "boolean", description: "Include people who are no longer active." },
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 200 },
      },
      additionalProperties: false,
    },
    run: async (args) => {
      const department = readText(args.department, 100);
      const limit = readLimit(args.limit, 100, 200);
      let query = db
        .from("users")
        .select("id, name, job_title, department, location, start_date, is_active")
        .order("name", { ascending: true })
        .limit(limit);
      if (args.include_inactive !== true) query = query.eq("is_active", true);
      if (department) query = query.eq("department", department);
      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load the staff directory");
      return { count: (data ?? []).length, staff: data ?? [] };
    },
  },
  {
    name: "list_checkins",
    title: "Weekly check-ins",
    description:
      "List weekly check-ins (wins, priorities, blockers, mood and manager comments). Results are limited to the people the signed-in user is allowed to see.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        week_start: { type: "string", description: "Only check-ins for the week starting on this date (YYYY-MM-DD)." },
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 100 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const weekStart = readDate(args.week_start);
      const limit = readLimit(args.limit, 25, 100);
      const scope = checkinScope(user, await directReportIds(user.id));

      let query = db
        .from("checkins")
        .select(
          "week_start, status, wins, priorities, blockers, mood, manager_comment, users!checkins_user_id_fkey(name, department, job_title)",
        )
        .order("week_start", { ascending: false })
        .limit(limit);
      if (weekStart) query = query.eq("week_start", weekStart);
      if (!scope.organisationWide) query = query.in("user_id", scope.userIds);

      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load check-ins");
      // Private mood notes are left out even where the check-in itself is visible.
      const checkins = ((data ?? []) as Record<string, unknown>[]).map((row) => {
        const person = row.users as { name: string; department: string | null; job_title: string | null } | null;
        return {
          week_start: row.week_start,
          status: row.status,
          person: person ? { name: person.name, department: person.department, job_title: person.job_title } : null,
          wins: row.wins,
          priorities: row.priorities,
          blockers: row.blockers,
          mood: row.mood,
          manager_comment: row.manager_comment,
        };
      });
      return { count: checkins.length, checkins };
    },
  },
  {
    name: "list_goals",
    title: "Goals",
    description:
      "List goals with level, status, progress, target and due date. Company and team goals are shown to everyone; individual goals only to the owner, their manager and HR.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        level: { type: "string", description: "Only goals at this level: company, team or individual." },
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 200 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const level = args.level;
      if (level !== undefined && !["company", "team", "individual"].includes(level as string))
        throw new ConnectorToolError("level must be company, team or individual");
      const limit = readLimit(args.limit, 50, 200);
      const scope = goalScope(user, await directReportIds(user.id));

      let query = db
        .from("goals")
        .select("id, title, level, status, progress, target_value, current_value, target_unit, due_date, owner_id")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (level) query = query.eq("level", level);
      if (!scope.organisationWide) query = query.or(scope.filter);

      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load goals");
      const rows = (data ?? []) as Record<string, unknown>[];
      const ownerIds = [...new Set(rows.map((row) => row.owner_id).filter((id): id is string => typeof id === "string"))];
      const { data: owners } = ownerIds.length
        ? await db.from("users").select("id, name").in("id", ownerIds)
        : { data: [] };
      const names = new Map(((owners ?? []) as { id: string; name: string }[]).map((owner) => [owner.id, owner.name]));
      const goals = rows.map(({ owner_id, ...goal }) => ({
        ...goal,
        owner: typeof owner_id === "string" ? names.get(owner_id) ?? null : null,
      }));
      return { count: goals.length, goals };
    },
  },
  {
    name: "list_one_on_ones",
    title: "One-on-one meetings",
    description:
      "List one-on-one meetings with the date, agenda and open action items. Private meeting notes and AI talking points are never included. Only the two people in a meeting, and HR, can see it.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 100 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const limit = readLimit(args.limit, 25, 100);
      const isHr = hasRole(user.role, "hr");
      let query = db
        .from("one_on_ones")
        .select(
          "scheduled_at, agenda, action_items, manager:users!one_on_ones_manager_id_fkey(name), report:users!one_on_ones_report_id_fkey(name)",
        )
        .order("scheduled_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (!isHr) query = query.or(`manager_id.eq.${user.id},report_id.eq.${user.id}`);

      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load one-on-one meetings");
      return { count: (data ?? []).length, meetings: data ?? [] };
    },
  },
  {
    name: "list_reviews",
    title: "Performance reviews",
    description:
      "List performance reviews with cycle, status, overall rating, strengths and development areas. Only available to people who manage reviews.",
    permission: "manage_reviews",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 200 },
      },
      additionalProperties: false,
    },
    run: async (args) => {
      const limit = readLimit(args.limit, 50, 200);
      const { data, error } = await db
        .from("performance_reviews")
        .select(
          "review_type, status, overall_rating, strengths, development_areas, submitted_at, reviewee:users!performance_reviews_reviewee_id_fkey(name, department, job_title), review_cycles(title, cycle)",
        )
        .order("submitted_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (error) throw new ConnectorToolError("Could not load performance reviews");
      return { count: (data ?? []).length, reviews: data ?? [] };
    },
  },
];

/** Tools this person may use, as MCP tool descriptors. */
export function visibleTools(user: ConnectorUser) {
  return TOOLS.filter((tool) => userCan(user, tool.permission));
}

export function toolDescriptors(user: ConnectorUser) {
  return visibleTools(user).map(({ name, title, description, inputSchema }) => ({
    name,
    title,
    description,
    inputSchema,
  }));
}

/** Human-readable names of the tools this person can use, for the consent screen. */
export function toolTitles(user: ConnectorUser) {
  return visibleTools(user).map((tool) => tool.title);
}

/**
 * Runs one tool for a connected assistant. Permission is checked again here,
 * and every read is written to the audit log before any data is loaded.
 */
export async function callConnectorTool(
  name: string,
  args: Record<string, unknown>,
  auth: ConnectorAuth,
): Promise<unknown> {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool || !userCan(auth.user, tool.permission))
    throw new ConnectorToolError("This tool is not available for your account");

  const { error } = await db.from("ai_connector_audit").insert({
    token_id: auth.tokenId,
    user_id: auth.user.id,
    client_id: auth.clientId,
    tool: tool.name,
  });
  if (error) throw new Error("Could not record the request");

  return tool.run(args, auth.user);
}
