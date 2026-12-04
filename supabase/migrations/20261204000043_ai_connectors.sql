-- OAuth connections for AI assistants (for example ChatGPT) that read Kazi data
-- through the read-only MCP server. Only SHA-256 hashes of codes and tokens are
-- stored; raw values are returned to the client once and never persisted.

-- Clients register themselves with the authorization server (RFC 7591). Public
-- clients only: they authenticate with PKCE rather than a client secret.
CREATE TABLE IF NOT EXISTS public.ai_connector_clients (
  client_id text PRIMARY KEY,
  client_name text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Single-use, short-lived authorization codes issued after a staff member approves.
CREATE TABLE IF NOT EXISTS public.ai_connector_auth_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES public.ai_connector_clients(client_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per granted connection session: a short-lived access token plus a
-- rotating refresh token. Revoking a connection sets revoked_at on its rows.
CREATE TABLE IF NOT EXISTS public.ai_connector_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES public.ai_connector_clients(client_id) ON DELETE CASCADE,
  access_token_hash text NOT NULL UNIQUE,
  access_expires_at timestamptz NOT NULL,
  refresh_token_hash text NOT NULL UNIQUE,
  refresh_expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_connector_tokens_user_idx
  ON public.ai_connector_tokens(user_id, client_id)
  WHERE revoked_at IS NULL;

-- Every data read made through the connector, so staff can see what an assistant accessed.
CREATE TABLE IF NOT EXISTS public.ai_connector_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id uuid REFERENCES public.ai_connector_tokens(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  tool text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_connector_audit_user_idx
  ON public.ai_connector_audit(user_id, created_at DESC);

ALTER TABLE public.ai_connector_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_auth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_audit ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_connector_clients TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_connector_auth_codes TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_connector_tokens TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_connector_audit TO service_role;
