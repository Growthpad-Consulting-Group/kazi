import Image from "next/image";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import {
  checkAuthorizeRequest,
  redirectUrlWith,
} from "@/lib/ai-connectors/oauth";
import { classifyRedirect } from "@/lib/ai-connectors/trusted-apps";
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
    return (
      <ConsentFrame>
        <h1 className="text-lg font-semibold text-[var(--text-hi)]">Can&apos;t connect this app</h1>
        <p className="mt-2 text-sm text-[var(--text-lo)]">{check.message}</p>
      </ConsentFrame>
    );
  }

  const user = {
    id: session.user.id as string,
    name: session.user.name ?? "",
    role: session.user.role,
    extraPermissions: await getExtraPermissions(session.user.id as string),
  };
  const titles = toolTitles(user);
  const { request } = check;
  const trust = classifyRedirect(request.redirectUri);

  return (
    <ConsentFrame>
      <h1 className="text-lg font-semibold text-[var(--text-hi)]">
        Connect {request.clientName} to Kazi?
      </h1>

      {trust.kind === "verified" ? (
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          Verified: {trust.appName}
        </p>
      ) : trust.kind === "local" ? (
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-500/10 px-2.5 py-1 text-xs font-medium text-[var(--text-lo)]">
          Runs on this computer
        </p>
      ) : (
        <div className="mt-3 rounded-xl border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-medium">This app isn&apos;t recognised by Kazi.</p>
          <p className="mt-1 text-xs">
            Only connect apps you trust. Anyone can give an app any name.
          </p>
        </div>
      )}

      <p className="mt-4 text-sm text-[var(--text-lo)]">
        {request.clientName} will be able to read these kinds of Kazi information.
        Within each one, it only sees the records your account can already see
        in Kazi. It cannot change anything.
      </p>
      {titles.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[var(--text-hi)]">
          {titles.map((title) => (
            <li key={title}>{title}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-[var(--text-hi)]">
          Your account has no data this connection can read.
        </p>
      )}
      <p className="mt-4 text-xs text-[var(--text-lo)]">
        After you allow, you&apos;ll be sent back to <span className="font-medium">{trust.host}</span>.
        Requests are logged. You can disconnect at any time in Integrations.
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

function ConsentFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f6f2] p-4">
      <div className="w-full max-w-md">
        <div className="mb-4 flex justify-center">
          <Image
            src="/kazi-logo.svg"
            alt="Kazi"
            width={460}
            height={68}
            priority
            className="h-auto w-full max-w-[400px]"
          />
        </div>
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl shadow-slate-200/50">
          {children}
        </section>
      </div>
    </main>
  );
}
