"use client";

import { useEffect, useState, useTransition } from "react";
import toast from "react-hot-toast";
import SettingsSection from "@/features/settings/components/SettingsSection";
import { Button } from "@/components/ui/Button";
import { disconnectConnectedApp, getConnectedApps } from "../actions";

type ConnectedApp = {
  clientId: string;
  name: string;
  connectedAt: string;
  lastUsedAt: string | null;
};

function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function ConnectedAppsSection() {
  const [loaded, setLoaded] = useState<{ mcpUrl: string; apps: ConnectedApp[] } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    getConnectedApps()
      .then(setLoaded)
      .catch(() => toast.error("Could not load connected apps"));
  }, []);

  function disconnect(app: ConnectedApp) {
    startTransition(async () => {
      try {
        await disconnectConnectedApp(app.clientId);
        setLoaded((prev) =>
          prev ? { ...prev, apps: prev.apps.filter((item) => item.clientId !== app.clientId) } : prev,
        );
        toast.success(`Disconnected ${app.name}`);
      } catch {
        toast.error("Could not disconnect this app");
      }
    });
  }

  return (
    <SettingsSection
      title="Connected apps"
      description="AI assistants that can read your Kazi data, limited to what your account can see"
      icon="solar:plug-circle-broken"
    >
      {!loaded ? (
        <p className="text-sm text-[var(--text-lo)]">Loading…</p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-lo)]">
            To connect ChatGPT, add a custom connector with this server address, then sign in to Kazi when prompted.
          </p>
          <code className="block break-all rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--text-hi)]">
            {loaded.mcpUrl}
          </code>
          {loaded.apps.length === 0 ? (
            <p className="text-sm text-[var(--text-lo)]">No apps are connected.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {loaded.apps.map((app) => (
                <li key={app.clientId} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div>
                    <p className="text-sm font-medium text-[var(--text-hi)]">{app.name}</p>
                    <p className="text-xs text-[var(--text-lo)]">
                      Connected {formatDate(app.connectedAt)}
                      {app.lastUsedAt ? ` · last used ${formatDate(app.lastUsedAt)}` : ""}
                    </p>
                  </div>
                  <Button variant="danger" size="sm" disabled={pending} onClick={() => disconnect(app)}>
                    Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
