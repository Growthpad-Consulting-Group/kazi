import LoginPage from "@/features/auth/components/LoginPage";
import { safeNextPath } from "@/lib/safe-next-path";

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return (
    <LoginPage
      googleWorkspaceLoginEnabled={Boolean(
        process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
      )}
      nextPath={safeNextPath(typeof next === "string" ? next : null)}
    />
  );
}
