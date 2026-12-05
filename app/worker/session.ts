// One owner, one password (the OWNER_PASSWORD secret). Signed cookie sessions.
const COOKIE = "tp_session";
const DAYS = 90;
const enc = new TextEncoder();

async function key(env: Env) {
  if (!env.OWNER_PASSWORD) throw new Error("OWNER_PASSWORD secret is not set");
  return crypto.subtle.importKey("raw", enc.encode("session|" + env.OWNER_PASSWORD), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function checkPassword(env: Env, given: string) {
  // Compare digests so timing doesn't leak the password.
  const [a, b] = await Promise.all([given, env.OWNER_PASSWORD ?? ""].map(s => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = env.OWNER_PASSWORD ? 0 : 1;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function sessionCookie(env: Env, secure: boolean) {
  const exp = String(Date.now() + DAYS * 864e5);
  const sig = b64(await crypto.subtle.sign("HMAC", await key(env), enc.encode(exp)));
  return `${COOKIE}=${exp}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure ? "; Secure" : ""}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

export async function hasSession(env: Env, req: Request) {
  const m = (req.headers.get("Cookie") ?? "").match(new RegExp(`${COOKIE}=(\\d+)\\.([\\w-]+)`));
  if (!m || +m[1] < Date.now()) return false;
  const expect = b64(await crypto.subtle.sign("HMAC", await key(env), enc.encode(m[1])));
  return expect === m[2];
}
