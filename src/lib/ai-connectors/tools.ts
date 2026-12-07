import { loadAsanaTaskHealth } from "@/lib/asana-task-health";
import { loadUpcomingAsanaTasks } from "@/lib/asana-upcoming-tasks";
import { loadCompletedAsanaTasks } from "@/lib/asana-completed-tasks";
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
/** Survey averages are withheld below this many responses, so no one can be picked out. */
const SURVEY_MIN_RESPONSES = 5;
/** Department totals are withheld for smaller groups, so a single person cannot be picked out. */
const DEPARTMENT_MIN_STAFF = 5;

function addDaysIso(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The Monday of the week containing the date (weeks start on Monday, as in check-ins). */
export function mondayOf(date: string) {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return addDaysIso(date, -((day + 6) % 7));
}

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

/**
 * Whose daily logs a user may read. HR sees everyone. Managers see themselves and
 * their direct reports. Everyone else sees only their own.
 */
export function dailyLogScope(
  user: Pick<ConnectorUser, "id" | "role">,
  directReportIds: string[],
): { organisationWide: true } | { organisationWide: false; userIds: string[] } {
  if (hasRole(user.role, "hr")) return { organisationWide: true };
  if (user.role === "manager") return { organisationWide: false, userIds: [user.id, ...directReportIds] };
  return { organisationWide: false, userIds: [user.id] };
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
    name: "list_daily_logs",
    title: "Daily activity logs",
    description:
      "List daily activity logs: the tasks each person logged, with client, category and minutes spent. Shows your own logs, your direct reports' logs for managers, and everyone's for HR. Outside-hours reasons are never included.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "First date to include (YYYY-MM-DD)." },
        to: { type: "string", description: "Last date to include (YYYY-MM-DD)." },
        limit: { type: "integer", description: "Maximum days to return.", maximum: 100 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const from = readDate(args.from);
      const to = readDate(args.to);
      const limit = readLimit(args.limit, 31, 100);
      const scope = dailyLogScope(user, await directReportIds(user.id));

      let query = db
        .from("daily_activity_logs")
        .select("log_date, entries, users!daily_activity_logs_user_id_fkey(name, department)")
        .order("log_date", { ascending: false })
        .limit(limit);
      if (from) query = query.gte("log_date", from);
      if (to) query = query.lte("log_date", to);
      if (!scope.organisationWide) query = query.in("user_id", scope.userIds);

      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load daily logs");
      const logs = ((data ?? []) as Record<string, unknown>[]).map((row) => {
        const person = row.users as { name: string; department: string | null } | null;
        const entries = (Array.isArray(row.entries) ? row.entries : []) as Record<string, unknown>[];
        return {
          log_date: row.log_date,
          person: person ? { name: person.name, department: person.department } : null,
          entries: entries.map((entry) => ({
            task: entry.task,
            client: entry.client ?? null,
            category: entry.category,
            minutes: entry.minutes,
          })),
          total_minutes: entries.reduce((sum, entry) => sum + (typeof entry.minutes === "number" ? entry.minutes : 0), 0),
        };
      });
      return { count: logs.length, logs };
    },
  },
  {
    name: "list_my_asana_tasks",
    title: "Your completed Asana tasks",
    description:
      "List tasks you completed in Asana within a date range, from your own Asana connection. Only your own tasks are included, and only if you have connected Asana in Integrations.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "First day to include (YYYY-MM-DD, UTC)." },
        days: { type: "integer", description: "How many days from the first day to include.", maximum: 31 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const from = readDate(args.from) ?? new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
      const days = readLimit(args.days, 7, 31);
      let result;
      try {
        result = await loadCompletedAsanaTasks({ userId: user.id, rangeStart: from, rangeDays: days });
      } catch {
        throw new ConnectorToolError("Asana could not be reached. Try again later.");
      }
      if (!result.connected)
        throw new ConnectorToolError("You have not connected Asana in Kazi yet.");
      return { from, days, count: result.tasks.length, tasks: result.tasks };
    },
  },
  {
    name: "list_my_open_asana_tasks",
    title: "Your open Asana tasks",
    description:
      "List your open Asana tasks that are overdue or due today, plus open tasks that are blocked by other work. Future tasks are not included. Only your own tasks are shown, and only if you have connected Asana in Integrations.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    run: async (_args, user) => {
      const today = new Date().toISOString().slice(0, 10);
      let result;
      try {
        result = await loadAsanaTaskHealth({ userId: user.id, today });
      } catch {
        throw new ConnectorToolError("Asana could not be reached. Try again later.");
      }
      if (!result.connected)
        throw new ConnectorToolError("You have not connected Asana in Kazi yet.");
      const { dueToday, overdue, blocked } = result.health;
      return {
        today,
        overdue,
        due_today: dueToday,
        blocked,
        counts: { overdue: overdue.length, due_today: dueToday.length, blocked: blocked.length },
      };
    },
  },
  {
    name: "list_my_upcoming_asana_tasks",
    title: "Your upcoming Asana tasks",
    description:
      "List your open Asana tasks due in the coming days, after today. Only your own tasks are shown, and only if you have connected Asana in Integrations.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", description: "How many days ahead to look (default 7).", maximum: 31 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const days = readLimit(args.days, 7, 31);
      const today = new Date().toISOString().slice(0, 10);
      let result;
      try {
        result = await loadUpcomingAsanaTasks({ userId: user.id, today, days });
      } catch {
        throw new ConnectorToolError("Asana could not be reached. Try again later.");
      }
      if (!result.connected)
        throw new ConnectorToolError("You have not connected Asana in Kazi yet.");
      return { today, days, count: result.tasks.length, tasks: result.tasks };
    },
  },
  {
    name: "list_development_plans",
    title: "Development plans",
    description:
      "List development plans (IDPs): title, goals, start and due dates, status, and actions with their done state. Shows your own plans; managers also see their direct reports' plans, and HR sees everyone's.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "Only plans with this status: active, completed or cancelled." },
        limit: { type: "integer", description: "Maximum plans to return.", maximum: 50 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const status = args.status;
      if (status !== undefined && !["active", "completed", "cancelled"].includes(status as string))
        throw new ConnectorToolError("status must be active, completed or cancelled");
      const limit = readLimit(args.limit, 20, 50);
      // Same rule as the in-app plan page: the owner, the plan's manager, and HR.
      let query = db
        .from("idps")
        .select("title, goals, status, start_date, due_date, actions, owner:users!idps_user_id_fkey(name)")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (!hasRole(user.role, "hr")) query = query.or(`user_id.eq.${user.id},manager_id.eq.${user.id}`);
      if (status) query = query.eq("status", status);

      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load development plans");
      return { count: (data ?? []).length, plans: data ?? [] };
    },
  },
  {
    name: "list_my_review_results",
    title: "Your review results",
    description:
      "List your own performance review results once HR has released them for the cycle: rating, strengths, development areas, and whether you acknowledged them. Reviewers' identities are not included.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 50 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const limit = readLimit(args.limit, 20, 50);
      const { data, error } = await db
        .from("performance_reviews")
        .select(
          "review_type, overall_rating, strengths, development_areas, submitted_at, employee_acknowledged_at, review_cycles!inner(title, cycle, results_released_at)",
        )
        .eq("reviewee_id", user.id)
        .not("review_cycles.results_released_at", "is", null)
        .order("submitted_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (error) throw new ConnectorToolError("Could not load review results");
      return { count: (data ?? []).length, reviews: data ?? [] };
    },
  },
  {
    name: "list_pips",
    title: "Performance improvement plans",
    description:
      "List performance improvement plans (PIPs): the concern, expected outcomes, support, actions, review date and outcome. Shown only to the person on the plan, their manager, the HR partner, and HR.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum plans to return.", maximum: 50 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const limit = readLimit(args.limit, 20, 50);
      // Same rule as the in-app PIP page: the person on the plan, its manager, its HR partner, and HR.
      let query = db
        .from("pips")
        .select(
          "concern, expected_outcomes, support_provided, check_in_frequency, actions, start_date, review_date, resolved_at, outcome",
        )
        .order("start_date", { ascending: false })
        .limit(limit);
      if (!hasRole(user.role, "hr"))
        query = query.or(`user_id.eq.${user.id},manager_id.eq.${user.id},hr_id.eq.${user.id}`);

      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load performance improvement plans");
      return { count: (data ?? []).length, pips: data ?? [] };
    },
  },
  {
    name: "list_my_overtime_requests",
    title: "Your overtime requests",
    description:
      "List your own overtime requests: the date, task, hours outside working time, and whether it was approved, declined or is pending.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 100 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const limit = readLimit(args.limit, 50, 100);
      const { data, error } = await db
        .from("overtime_requests")
        .select("log_date, task, outside_minutes, reason, status")
        .eq("user_id", user.id)
        .order("log_date", { ascending: false })
        .limit(limit);
      if (error) throw new ConnectorToolError("Could not load overtime requests");
      return { count: (data ?? []).length, requests: data ?? [] };
    },
  },
  {
    name: "list_my_coffee_chats",
    title: "Your coffee chats",
    description:
      "List your coffee chat pairings: the period, the status, and the colleague you were matched with.",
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
      const { data, error } = await db
        .from("coffee_chat_matches")
        .select("period_start, status, user_a_id, user_b_id")
        .or(`user_a_id.eq.${user.id},user_b_id.eq.${user.id}`)
        .order("period_start", { ascending: false })
        .limit(limit);
      if (error) throw new ConnectorToolError("Could not load coffee chats");
      const rows = (data ?? []) as { period_start: string; status: string; user_a_id: string; user_b_id: string }[];
      const partnerIds = [...new Set(rows.map((row) => (row.user_a_id === user.id ? row.user_b_id : row.user_a_id)))];
      const { data: people } = partnerIds.length
        ? await db.from("users").select("id, name").in("id", partnerIds)
        : { data: [] };
      const names = new Map(((people ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
      const chats = rows.map((row) => {
        const partnerId = row.user_a_id === user.id ? row.user_b_id : row.user_a_id;
        return { period_start: row.period_start, status: row.status, partner: names.get(partnerId) ?? null };
      });
      return { count: chats.length, chats };
    },
  },
  {
    name: "list_my_rewards",
    title: "Your rewards",
    description:
      "Show your reward points balance and the recent points entries, with the reason for each.",
    permission: "view_own_pulse",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum ledger entries to return.", maximum: 100 },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const limit = readLimit(args.limit, 25, 100);
      const [{ data: wallet, error: walletError }, { data: ledger, error: ledgerError }] = await Promise.all([
        db.from("reward_wallets").select("balance").eq("user_id", user.id).maybeSingle(),
        db
          .from("reward_ledger")
          .select("amount, reason, created_at")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(limit),
      ]);
      if (walletError || ledgerError) throw new ConnectorToolError("Could not load rewards");
      return {
        balance: (wallet as { balance: number } | null)?.balance ?? 0,
        entries: ledger ?? [],
      };
    },
  },
  {
    name: "list_survey_results",
    title: "Engagement survey results",
    description:
      "Show engagement survey results as company-wide averages for each rating question, with the number of responses. Results are withheld for any survey with fewer than 5 responses. Free-text answers are never included. Only available to HR and admins.",
    permission: "manage_surveys",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum surveys to return.", maximum: 20 },
      },
      additionalProperties: false,
    },
    run: async (args) => {
      const limit = readLimit(args.limit, 10, 20);
      const { data: surveys, error } = await db
        .from("surveys")
        .select("id, title, status, questions, opens_at, closes_at")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new ConnectorToolError("Could not load surveys");

      const results = [];
      for (const survey of (surveys ?? []) as {
        id: string;
        title: string;
        status: string;
        questions: { id: string; text: string; type: string }[];
        opens_at: string | null;
        closes_at: string | null;
      }[]) {
        const { data: responses } = await db.from("survey_responses").select("answers").eq("survey_id", survey.id);
        const answers = (responses ?? []) as { answers: Record<string, string | number> }[];
        const base = { title: survey.title, status: survey.status, opens_at: survey.opens_at, closes_at: survey.closes_at, responses: answers.length };
        if (answers.length < SURVEY_MIN_RESPONSES) {
          results.push({ ...base, questions: null, note: `Fewer than ${SURVEY_MIN_RESPONSES} responses, so results are withheld.` });
          continue;
        }
        const questions = survey.questions
          .filter((question) => question.type === "scale")
          .map((question) => {
            const values = answers
              .map((response) => Number(response.answers[question.id]))
              .filter((value) => Number.isFinite(value));
            const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
            return {
              question: question.text,
              average: average === null ? null : Math.round(average * 10) / 10,
              responses: values.length,
            };
          });
        results.push({ ...base, questions, note: null });
      }
      return { count: results.length, surveys: results };
    },
  },
  {
    name: "list_job_openings",
    title: "Job openings",
    description:
      "List job openings with title, department, location, status and dates. Candidate names and details are never included. Only available to people who work on hiring.",
    permission: "view_hiring",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "Only jobs with this status." },
        limit: { type: "integer", description: "Maximum rows to return.", maximum: 100 },
      },
      additionalProperties: false,
    },
    run: async (args) => {
      const limit = readLimit(args.limit, 50, 100);
      let query = db
        .from("jobs")
        .select("title, department, location, status, published_at, closes_at, employment_type")
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (typeof args.status === "string" && args.status) query = query.eq("status", args.status);
      const { data, error } = await query;
      if (error) throw new ConnectorToolError("Could not load job openings");
      return { count: (data ?? []).length, jobs: data ?? [] };
    },
  },
  {
    name: "list_hiring_pipeline",
    title: "Hiring pipeline counts",
    description:
      "Count candidates at each stage (applied, screened, interview, offer, hired, rejected) for each job, plus how many are shortlisted. Only counts are returned: no candidate names, contact details, CVs, scores or notes. Only available to people who work on hiring.",
    permission: "view_hiring",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum jobs to return.", maximum: 50 },
      },
      additionalProperties: false,
    },
    run: async (args) => {
      const limit = readLimit(args.limit, 20, 50);
      const { data: jobRows, error: jobError } = await db
        .from("jobs")
        .select("id, title, status")
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (jobError) throw new ConnectorToolError("Could not load jobs");
      const jobs = (jobRows ?? []) as { id: string; title: string; status: string }[];
      if (jobs.length === 0) return { jobs: [] };

      const { data: candidateRows, error: candidateError } = await db
        .from("candidates")
        .select("job_id, stage, shortlisted")
        .in("job_id", jobs.map((job) => job.id));
      if (candidateError) throw new ConnectorToolError("Could not load the hiring pipeline");

      const stages = ["applied", "screened", "interview", "offer", "hired", "rejected"];
      const counts = new Map<string, Record<string, number> & { shortlisted: number; total: number }>();
      for (const job of jobs) counts.set(job.id, { ...Object.fromEntries(stages.map((stage) => [stage, 0])), shortlisted: 0, total: 0 } as Record<string, number> & { shortlisted: number; total: number });
      for (const row of (candidateRows ?? []) as { job_id: string; stage: string; shortlisted: boolean }[]) {
        const entry = counts.get(row.job_id);
        if (!entry) continue;
        entry[row.stage] = (entry[row.stage] ?? 0) + 1;
        entry.total += 1;
        if (row.shortlisted) entry.shortlisted += 1;
      }
      return {
        jobs: jobs.map((job) => ({ title: job.title, status: job.status, ...counts.get(job.id) })),
      };
    },
  },
  {
    name: "list_team_summary",
    title: "Team summary",
    description:
      "Weekly team summary. Managers get one row per direct report: check-in status, hours logged, open and overdue goals, last one-on-one, open action items, and overdue Asana tasks where the person shares them. HR gets totals by department, withheld for departments under 5 people. No notes or personal text are included.",
    permission: "view_analytics",
    inputSchema: {
      type: "object",
      properties: {
        week_start: { type: "string", description: "Monday of the week to summarise (YYYY-MM-DD). Defaults to this week." },
      },
      additionalProperties: false,
    },
    run: async (args, user) => {
      const today = new Date().toISOString().slice(0, 10);
      const weekStart = readDate(args.week_start) ?? mondayOf(today);
      const weekEnd = addDaysIso(weekStart, 6);
      const isHr = hasRole(user.role, "hr");

      let peopleQuery = db.from("users").select("id, name, department").eq("is_active", true);
      if (!isHr) peopleQuery = peopleQuery.eq("manager_id", user.id);
      const { data: peopleRows, error: peopleError } = await peopleQuery;
      if (peopleError) throw new ConnectorToolError("Could not load your team");
      const people = (peopleRows ?? []) as { id: string; name: string; department: string | null }[];
      const ids = people.map((person) => person.id);
      if (ids.length === 0) return { week_start: weekStart, week_end: weekEnd, people: [], departments: [] };

      const [checkinRes, logRes, goalRes] = await Promise.all([
        db.from("checkins").select("user_id, status").eq("week_start", weekStart).in("user_id", ids),
        db.from("daily_activity_logs").select("user_id, entries").gte("log_date", weekStart).lte("log_date", weekEnd).in("user_id", ids),
        db
          .from("goals")
          .select("owner_id, status, due_date")
          .eq("level", "individual")
          .in("owner_id", ids)
          .not("status", "in", "(completed,cancelled)"),
      ]);
      if (checkinRes.error || logRes.error || goalRes.error)
        throw new ConnectorToolError("Could not load the team summary");

      const checkinBy = new Map<string, string>(
        ((checkinRes.data ?? []) as { user_id: string; status: string }[]).map((row) => [row.user_id, row.status]),
      );
      const minutesBy = new Map<string, number>();
      const daysBy = new Map<string, number>();
      for (const row of (logRes.data ?? []) as { user_id: string; entries: { minutes?: unknown }[] }[]) {
        const entries = Array.isArray(row.entries) ? row.entries : [];
        const minutes = entries.reduce((sum, entry) => sum + (typeof entry.minutes === "number" ? entry.minutes : 0), 0);
        if (minutes > 0) {
          minutesBy.set(row.user_id, (minutesBy.get(row.user_id) ?? 0) + minutes);
          daysBy.set(row.user_id, (daysBy.get(row.user_id) ?? 0) + 1);
        }
      }
      const goalsBy = new Map<string, { open: number; atRisk: number; overdue: number }>();
      for (const goal of (goalRes.data ?? []) as { owner_id: string; status: string; due_date: string | null }[]) {
        const entry = goalsBy.get(goal.owner_id) ?? { open: 0, atRisk: 0, overdue: 0 };
        entry.open += 1;
        if (goal.status === "at_risk") entry.atRisk += 1;
        if (goal.due_date && goal.due_date < today) entry.overdue += 1;
        goalsBy.set(goal.owner_id, entry);
      }

      if (isHr) {
        const byDepartment = new Map<string, typeof people>();
        for (const person of people) {
          const key = person.department ?? "No department";
          byDepartment.set(key, [...(byDepartment.get(key) ?? []), person]);
        }
        const departments = [...byDepartment.entries()].map(([department, members]) => {
          if (members.length < DEPARTMENT_MIN_STAFF)
            return { department, staff: members.length, note: `Fewer than ${DEPARTMENT_MIN_STAFF} people, so totals are withheld.` };
          const memberIds = members.map((member) => member.id);
          const submitted = memberIds.filter((id) => checkinBy.get(id) && checkinBy.get(id) !== "draft").length;
          const minutes = memberIds.reduce((sum, id) => sum + (minutesBy.get(id) ?? 0), 0);
          const overdueGoals = memberIds.reduce((sum, id) => sum + (goalsBy.get(id)?.overdue ?? 0), 0);
          return {
            department,
            staff: members.length,
            checkins_submitted: submitted,
            hours_logged: Math.round((minutes / 60) * 10) / 10,
            average_hours_per_person: Math.round((minutes / 60 / members.length) * 10) / 10,
            overdue_goals: overdueGoals,
            note: null,
          };
        });
        return { week_start: weekStart, week_end: weekEnd, departments };
      }

      // Manager view: one row per direct report, with one-on-one and Asana data added below.
      const { data: meetings } = await db
        .from("one_on_ones")
        .select("report_id, scheduled_at, action_items")
        .eq("manager_id", user.id)
        .in("report_id", ids);
      const meetingBy = new Map<string, { last: string | null; open: number }>();
      for (const meeting of (meetings ?? []) as { report_id: string; scheduled_at: string | null; action_items: { done: boolean }[] }[]) {
        const entry = meetingBy.get(meeting.report_id) ?? { last: null, open: 0 };
        if (meeting.scheduled_at && meeting.scheduled_at <= new Date().toISOString() && (!entry.last || meeting.scheduled_at > entry.last))
          entry.last = meeting.scheduled_at;
        entry.open += (meeting.action_items ?? []).filter((item) => !item.done).length;
        meetingBy.set(meeting.report_id, entry);
      }

      const { data: sharing } = await db
        .from("asana_connections")
        .select("user_id, share_task_health_with_manager")
        .in("user_id", ids);
      const sharedIds = new Set(
        ((sharing ?? []) as { user_id: string; share_task_health_with_manager: boolean }[])
          .filter((row) => row.share_task_health_with_manager)
          .map((row) => row.user_id),
      );

      const rows = [];
      for (const person of people) {
        const status = checkinBy.get(person.id);
        const meeting = meetingBy.get(person.id);
        let overdueAsana: number | string = "not shared";
        if (sharedIds.has(person.id)) {
          try {
            const health = await loadAsanaTaskHealth({ userId: person.id, today });
            overdueAsana = health.connected ? health.health.overdue.length : "not connected";
          } catch {
            overdueAsana = "unavailable";
          }
        }
        const minutes = minutesBy.get(person.id) ?? 0;
        const goals = goalsBy.get(person.id);
        rows.push({
          name: person.name,
          department: person.department,
          checkin: status === undefined ? "missing" : status === "draft" ? "draft" : "submitted",
          hours_logged: Math.round((minutes / 60) * 10) / 10,
          days_logged: daysBy.get(person.id) ?? 0,
          open_goals: goals?.open ?? 0,
          at_risk_goals: goals?.atRisk ?? 0,
          overdue_goals: goals?.overdue ?? 0,
          last_one_on_one: meeting?.last ? meeting.last.slice(0, 10) : null,
          open_action_items: meeting?.open ?? 0,
          overdue_asana_tasks: overdueAsana,
        });
      }
      return { week_start: weekStart, week_end: weekEnd, people: rows };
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
