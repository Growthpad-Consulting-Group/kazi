import { getAsanaAccessToken } from "@/lib/asana-completed-tasks";

const ASANA_API = "https://app.asana.com/api/1.0";

type AsanaUpcomingTask = {
  gid: string;
  name: string;
  due_on: string | null;
  permalink_url?: string;
  projects?: { gid: string; name: string }[];
};

export type UpcomingAsanaTask = {
  id: string;
  name: string;
  dueOn: string;
  project: string | null;
  url: string | null;
};

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * The person's open Asana tasks due after today, up to `days` ahead. Only
 * their own tasks are read, and only the projects they chose in Integrations.
 * Throws when Asana is unreachable, so callers can report it.
 */
export async function loadUpcomingAsanaTasks({
  userId,
  today,
  days,
}: {
  userId: string;
  today: string;
  days: number;
}): Promise<{ connected: false } | { connected: true; tasks: UpcomingAsanaTask[] }> {
  const access = await getAsanaAccessToken({ userId });
  if (!access.connected) return access;

  const last = addDays(today, days);
  const query = new URLSearchParams({
    "assignee.any": "me",
    completed: "false",
    "due_on.after": today,
    "due_on.before": addDays(last, 1),
    sort_by: "due_date",
    sort_ascending: "true",
    limit: "100",
    opt_fields: "gid,name,due_on,permalink_url,projects.gid,projects.name",
  });
  if (access.selectedProjectGids.length)
    query.set("projects.any", access.selectedProjectGids.join(","));

  const response = await fetch(
    `${ASANA_API}/workspaces/${access.workspaceGid}/tasks/search?${query}`,
    { headers: { Authorization: `Bearer ${access.accessToken}` } },
  );
  const payload = (await response.json().catch(() => null)) as {
    data?: AsanaUpcomingTask[];
    errors?: { message?: string }[];
  } | null;
  if (!response.ok)
    throw new Error(payload?.errors?.[0]?.message ?? "Asana could not load upcoming tasks.");

  // Asana's date filters may include the boundary days, so keep only tasks strictly after today.
  const tasks = (payload?.data ?? [])
    .filter((task): task is AsanaUpcomingTask & { due_on: string } => Boolean(task.due_on) && task.due_on! > today && task.due_on! <= last)
    .map((task) => ({
      id: task.gid,
      name: task.name,
      dueOn: task.due_on,
      project: task.projects?.[0]?.name ?? null,
      url: task.permalink_url ?? null,
    }));
  return { connected: true, tasks };
}
