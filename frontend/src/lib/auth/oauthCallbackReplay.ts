// src/lib/auth/oauthCallbackReplay.ts
//
// A replayed OAuth callback: recognise it, describe it, recover from it.
//
// next-auth answers a callback it cannot complete with a redirect to
// `/api/auth/error?error=OAuthCallback` (any exception while handling the
// callback) or `?error=Callback` (an exception thrown after the provider
// answered). Both land on the login page and both mean the same thing: this
// callback did not produce a session.
//
// The commonest cause is that the SAME callback URL was requested twice. The
// first execution exchanged the authorization code at the token endpoint and
// set the session cookie; the second one is answered `invalid_code` /
// `invalid_grant` ("code unknown or already used") because a code is single
// use. From the server that looks like a failed sign-in, but it is the echo of
// a successful one — and it only becomes VISIBLE after a sign-out, because the
// login page's recovery needs the session the first execution created.
//
// What re-requests the URL is not visible server-side (the browser's silent
// retry of a GET whose connection died mid-response, a manual reload, a
// restored tab and a proxy retry all look identical). So the route logs one
// line per callback request — `describeCallbackRequest` below — and recovers
// when the session from the first execution is still alive.
//
// Pure helpers only: the route owns the Request and the database access, which
// is what keeps this file testable without a server.

/**
 * Provider id of a callback path, or null when the path is not one.
 * `/api/auth/callback/oidc` → `"oidc"`, `/api/auth/callback/oidc-t-acme` →
 * `"oidc-t-acme"`; everything else (the sign-in POST, session reads) is null.
 */
export function callbackProviderId(pathname: string): string | null {
  const match = /^\/api\/auth\/callback\/([^/]+)\/?$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch {
    // A broken percent-encoding still names a provider; the value is only used
    // for logs and to decide that this IS a callback.
    return match[1]
  }
}

/** Every error code next-auth puts on the URL when a callback does not complete. */
const CALLBACK_ERROR_CODES: ReadonlySet<string> = new Set(["OAuthCallback", "Callback"])

/**
 * True when a callback provider id belongs to an OIDC connection — the
 * provider's own ("oidc") or a tenant's (issue #1289). The credentials and LDAP
 * providers share the same `/api/auth/callback/<id>` endpoint and must not be
 * treated as OIDC flows.
 */
export function isOidcCallbackProvider(providerId: string | null | undefined): boolean {
  return providerId === "oidc" || (typeof providerId === "string" && providerId.startsWith("oidc-"))
}

/**
 * True for the redirect next-auth emits when a callback did not complete.
 * Accepts the absolute Location next-auth builds and a bare path, and tolerates
 * any other URL (a provider's own error page) by answering false.
 */
export function isRecoverableCallbackError(location: string | null | undefined): boolean {
  if (!location) return false

  try {
    const url = new URL(location, "https://same-origin.invalid")
    const code = url.searchParams.get("error")

    return code !== null && CALLBACK_ERROR_CODES.has(code)
  } catch {
    return false
  }
}

/**
 * A prefix long enough to tell two requests apart in the log, short enough that
 * nothing secret can be recovered from it: the authorization code is single use
 * and the state is bound to a cookie, but neither belongs in a log file.
 */
export function maskSecret(value: string | null | undefined, length = 8): string {
  if (!value) return "-"
  return `${value.slice(0, length)}…`
}

export type CallbackRequestFacts = {
  method: string
  provider: string
  code: string | null
  state: string | null
  error: string | null
  stateCookie: boolean
  sessionCookie: boolean
  forwardedProto: string | null
  host: string | null
  referer: string | null
  fetchMode: string | null
  userAgent: string | null
}

/**
 * One callback request as a single JSON line. Every field answers a question
 * the current investigation has to answer:
 *
 *  - `code` tells two executions of the same flow apart from two flows;
 *  - `stateCookie` separates "the sign-in POST never landed its cookie" from
 *    "a previous execution already consumed it";
 *  - `sessionCookie` says whether the first execution's session reached the
 *    browser;
 *  - `forwardedProto` / `host` catch an http/https or host drift between the
 *    sign-in POST and the callback (the cookie is then simply not sent);
 *  - `referer` / `fetchMode` / `ua` identify the replayer: a navigation from the
 *    IdP, a reload, or something fetching the URL in the background.
 */
export function describeCallbackRequest(facts: CallbackRequestFacts): string {
  return JSON.stringify({
    method: facts.method,
    provider: facts.provider,
    code: maskSecret(facts.code),
    state: maskSecret(facts.state, 6),
    error: facts.error,
    stateCookie: facts.stateCookie ? "present" : "missing",
    sessionCookie: facts.sessionCookie ? "present" : "missing",
    proto: facts.forwardedProto ?? "-",
    host: facts.host ?? "-",
    referer: facts.referer ? facts.referer.slice(0, 200) : "-",
    fetchMode: facts.fetchMode ?? "-",
    ua: facts.userAgent ? facts.userAgent.slice(0, 120) : "-",
  })
}
