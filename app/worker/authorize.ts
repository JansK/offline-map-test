// The OAuth sign-in and consent page Claude sends you to when you add the connector.
import { AuthorizationError, CimdFetchError, type ConsentDescription, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { checkPassword, hasSession, sessionCookie } from "./session";

const esc = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:16px/1.5 -apple-system,system-ui,sans-serif;margin:0;background:#f3f1ec;color:#1d2b3a;display:grid;place-items:center;min-height:100vh;padding:16px}
main{background:#fff;border-radius:16px;padding:24px;max-width:420px;width:100%;box-shadow:0 4px 24px rgba(0,0,0,.08)}
h1{font-size:22px;margin:0 0 8px}p{margin:8px 0;color:#4a5566}
input{font:inherit;width:100%;padding:12px;border:1px solid #cfd5dd;border-radius:10px;margin:8px 0}
button{font:inherit;font-weight:600;min-height:46px;padding:0 18px;border-radius:10px;border:1px solid #1d2b3a;background:#1d2b3a;color:#fff;margin:8px 8px 0 0}
button.alt{background:#fff;color:#1d2b3a}.warn{color:#b3401c;font-weight:600}.err{color:#b3401c}
</style></head><body><main>${body}</main></body></html>`;
const html = (s: string, headers?: Headers, status = 200) => {
  const h = headers ?? new Headers(); h.set("Content-Type", "text/html; charset=utf-8");
  return new Response(s, { status, headers: h });
};

function loginForm(error = "") {
  return page("Sign in", `<h1>Sign in to your trip planner</h1><p>Claude wants to connect. Enter your password first.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post"><input type="hidden" name="step" value="login"><input type="password" name="password" autocomplete="current-password" placeholder="Password" required autofocus><button>Sign in</button></form>`);
}

function consentForm(d: ConsentDescription, handle: string) {
  const who = d.clientDomain ? `Published by <strong>${esc(d.clientDomain)}</strong>.` : "This app registered itself, so its name isn't verified.";
  return page("Allow access", `<h1>Allow ${esc(d.clientName)} to use your trips?</h1>
<p>${who} Access goes to <strong>${esc(d.redirectHost)}</strong>.</p>
${d.redirectIsLoopback ? `<p class="warn">This sends access to an app on your own computer. Continue only if you just started connecting from it.</p>` : ""}
<p>It will be able to read your trips and add, change, move and remove places.</p>
<form method="post"><input type="hidden" name="step" value="consent"><input type="hidden" name="handle" value="${esc(handle)}">
${d.scope.map(s => `<input type="hidden" name="scope" value="${esc(s)}">`).join("")}
<button name="decision" value="approve">Allow</button><button class="alt" name="decision" value="deny">Deny</button></form>`);
}

export async function handleAuthorize(req: Request, env: Env & { OAUTH_PROVIDER: OAuthHelpers }): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (req.method === "POST") {
      const form = await req.formData();
      if (form.get("step") === "login") {
        if (!(await checkPassword(env, String(form.get("password") ?? "")))) return html(loginForm("Wrong password."), undefined, 401);
        const h = new Headers({ Location: req.url, "Set-Cookie": await sessionCookie(env, new URL(req.url).protocol === "https:") });
        return new Response(null, { status: 303, headers: h }); // back to GET with the same OAuth query
      }
      if (!(await hasSession(env, req))) return html(loginForm(), undefined, 401);
      const handle = String(form.get("handle"));
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(req, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const approved = await oauth.approveConsent(req, handle, { scope: form.getAll("scope").map(String) });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request, userId: "owner", metadata: {}, scope: approved.request.scope, props: { userId: "owner" },
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }

    const request = await oauth.parseAuthRequest(req); // validate before showing anything
    if (!(await hasSession(env, req))) return html(loginForm());
    const details = await oauth.describeConsent(request);
    const consent = await oauth.beginConsent(request);
    return html(consentForm(details, consent.handle), consent.headers);
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError || e instanceof CimdFetchError) {
      const msg = e instanceof AuthorizationError ? e.description : "This app could not be verified.";
      return html(page("Can't connect", `<h1>Can't connect</h1><p>${esc(msg || "The request was invalid or expired.")}</p><p>Start connecting again from Claude.</p>`), undefined, 400);
    }
    throw e;
  }
}
