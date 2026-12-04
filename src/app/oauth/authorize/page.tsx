import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import {
  checkAuthorizeRequest,
  redirectUrlWith,
} from "@/lib/ai-connectors/oauth";
import { toolTitles } from "@/lib/ai-connectors/tools";
import { getExtraPermissions } from "@/lib/user-permissions";
import { approveConnectorAuthorization } from "@/features/ai-connectors/actions";

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw))
    if (typeof value === "string") params.set(key, value);

  const session = await getServerSession(authOptions);
  if (!session?.user?.id)
    redirect(
      `/login?next=${encodeURIComponent(`/oauth/authorize?${params.toString()}`)}`,
    );

  const check = await checkAuthorizeRequest(params);
  if (!check.ok) {
    if ("redirectError" in check)
      redirect(
        redirectUrlWith(check.redirectError.redirectUri, {
          error: check.redirectError.error,
          state: check.redirectError.state,
        }),
      );
    return <ConsentFrame title="Can't connect this app">{check.message}</ConsentFrame>;
  }

  const user = {
    id: session.user.id as string,
    name: session.user.name ?? "",
    role: session.user.role,
    extraPermissions: await getExtraPermissions(session.user.id as string),
  };
  const titles = toolTitles(user);
  const { request } = check;

  return (
    <ConsentFrame title={`Connect ${request.clientName} to Kazi?`}>
      <p className="text-sm text-[var(--text-lo)]">
        {request.clientName} will be able to read the data below, limited to what
        your Kazi account can already see. It cannot change anything.
      </p>
      {titles.length > 0 ? (
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-[var(--text-hi)]">
          {titles.map((title) => (
            <li key={title}>{title}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-[var(--text-hi)]">
          Your account has no data this connection can read.
        </p>
      )}
      <p className="mt-4 text-xs text-[var(--text-lo)]">
        Requests are logged. You can disconnect at any time from your profile
        settings.
      </p>
      <form action={approveConnectorAuthorization} className="mt-6 flex justify-end gap-3">
        <input type="hidden" name="client_id" value={request.clientId} />
        <input type="hidden" name="redirect_uri" value={request.redirectUri} />
        <input type="hidden" name="response_type" value="code" />
        <input type="hidden" name="code_challenge" value={request.codeChallenge} />
        <input type="hidden" name="code_challenge_method" value="S256" />
        {request.state !== null && (
          <input type="hidden" name="state" value={request.state} />
        )}
        <button
          type="submit"
          name="decision"
          value="deny"
          className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--text-hi)] hover:bg-[var(--surface-2)]"
        >
          Cancel
        </button>
        <button
          type="submit"
          name="decision"
          value="allow"
          className="rounded-xl bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"
        >
          Allow
        </button>
      </form>
    </ConsentFrame>
  );
}

function ConsentFrame({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f6f2] p-4">
      <section className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl shadow-slate-200/50">
        <h1 className="text-lg font-semibold text-[var(--text-hi)]">{title}</h1>
        <div className="mt-2">{children}</div>
      </section>
    </main>
  );
}
