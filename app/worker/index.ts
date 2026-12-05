import { OAuthProvider, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { api } from "./api";
import { handleAuthorize } from "./authorize";
import { mcpHandler } from "./mcp";

type FullEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

const app: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/authorize") return handleAuthorize(request, env as FullEnv);
    if (url.pathname.startsWith("/api/")) return api.fetch(request, env, ctx);
    return new Response("Not found", { status: 404 });
  },
};

// The public address isn't known until deploy, so the provider is built from the
// address each request arrives on (one instance per hostname).
const providers = new Map<string, OAuthProvider<Env>>();
const providerFor = (origin: string) => providers.get(origin) ?? providers.set(origin, new OAuthProvider<Env>({
  resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: "Trip planner" },
  apiRoute: "/mcp",
  apiHandler: mcpHandler as any,
  defaultHandler: app,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/oauth/token",
  clientRegistrationEndpoint: "/register",
  scopesSupported: ["trips"],
  accessTokenTTL: 3600,
  refreshTokenTTL: 60 * 60 * 24 * 90,
})).get(origin)!;

export default {
  fetch(request, env, ctx) {
    return providerFor(new URL(request.url).origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
