"use client";

import { useEffect, useState, useTransition } from "react";
import toast from "react-hot-toast";
import { Icon } from "@iconify/react";
import SettingsSection from "@/features/settings/components/SettingsSection";
import { Button } from "@/components/ui/Button";
import { cn } from "@/shared/lib/cn";
import { disconnectConnectedApp, getConnectedApps } from "../actions";
import { ASSISTANT_GUIDES, splitCode, stepText, TEST_PROMPT } from "../setup-guides";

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

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error("Could not copy. Select the text and copy it manually.");
  }
}

export default function ConnectedAppsSection() {
  const [loaded, setLoaded] = useState<{ mcpUrl: string; apps: ConnectedApp[] } | null>(null);
  const [activeGuide, setActiveGuide] = useState(ASSISTANT_GUIDES[0].id);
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

  const guide = ASSISTANT_GUIDES.find((item) => item.id === activeGuide) ?? ASSISTANT_GUIDES[0];

  return (
    <SettingsSection
      title="AI assistants"
      description="Ask ChatGPT or Claude questions about Kazi. They only see what your account can see."
      icon="solar:plug-circle-broken"
    >
      {!loaded ? (
        <p className="text-sm text-[var(--text-lo)]">Loading…</p>
      ) : (
        <div className="space-y-6">
          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--text-hi)]">1. Copy your Kazi address</p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <code className="block flex-1 break-all rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--text-hi)]">
                {loaded.mcpUrl}
              </code>
              <Button
                variant="secondary"
                size="sm"
                icon="solar:copy-broken"
                onClick={() => copyText(loaded.mcpUrl, "Address copied")}
              >
                Copy address
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium text-[var(--text-hi)]">2. Follow the steps for your assistant</p>
            <div role="tablist" className="flex flex-wrap gap-2">
              {ASSISTANT_GUIDES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={activeGuide === item.id}
                  onClick={() => setActiveGuide(item.id)}
                  className={cn(
                    "rounded-xl border px-4 py-2 text-sm font-medium transition-colors",
                    activeGuide === item.id
                      ? "border-brand-500 bg-brand-500/10 text-brand-600"
                      : "border-[var(--border)] text-[var(--text-lo)] hover:text-[var(--text-hi)]",
                  )}
                >
                  {item.name}
                </button>
              ))}
            </div>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-[var(--text-hi)]">
              {guide.steps.map((step) => (
                <li key={step}>
                  {splitCode(stepText(step, loaded.mcpUrl)).map((part, index) =>
                    part.code ? (
                      <code key={index} className="break-all rounded bg-[var(--surface-2)] px-1 py-0.5 text-xs">
                        {part.text}
                      </code>
                    ) : (
                      <span key={index}>{part.text}</span>
                    ),
                  )}
                </li>
              ))}
            </ol>
            <p className="text-xs text-[var(--text-lo)]">{guide.planNote}</p>
            <a
              href={guide.helpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline"
            >
              Official {guide.name} help article
              <Icon icon="solar:arrow-right-up-broken" className="h-3.5 w-3.5" />
            </a>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--text-hi)]">3. Try it</p>
            <p className="text-sm text-[var(--text-lo)]">
              Paste this into the chat. A list of people means the connection works.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <p className="flex-1 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text-hi)]">
                {TEST_PROMPT}
              </p>
              <Button
                variant="secondary"
                size="sm"
                icon="solar:copy-broken"
                onClick={() => copyText(TEST_PROMPT, "Question copied")}
              >
                Copy question
              </Button>
            </div>
          </div>

          <div className="space-y-2 border-t border-[var(--border)] pt-5">
            <p className="text-sm font-medium text-[var(--text-hi)]">Connected</p>
            {loaded.apps.length === 0 ? (
              <p className="text-sm text-[var(--text-lo)]">Nothing is connected yet.</p>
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
        </div>
      )}
    </SettingsSection>
  );
}
