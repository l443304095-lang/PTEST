import { NextRequest } from "next/server"
import NextAuth from "next-auth"
import { getToken } from "next-auth/jwt"

import { callbackUrlCookieName, sessionCookieName, stateCookieName } from "@/lib/auth/cookies"
import { getAuthOptions } from "@/lib/auth/config"
import { loadJwtContext } from "@/lib/auth/jwtContext"
import {
  callbackProviderId,
  describeCallbackRequest,
  isOidcCallbackProvider,
  isRecoverableCallbackError,
} from "@/lib/auth/oauthCallbackReplay"
import { safeCallbackUrl } from "@/lib/auth/safeCallbackUrl"
import { evaluateSession } from "@/lib/auth/sessions"

// Read once, like every other reader of the secret (see proxy.ts): the value is
// fixed when the process starts.
const AUTH_SECRET = process.env.NEXTAUTH_SECRET || "build-time-placeholder"

/**
 * One line per OIDC callback request. Without it a replayed callback is
 * invisible: both executions are ordinary 302s, and only the second one logs
 * anything at all (next-auth reports a token-endpoint error, never "this URL was
 * requested twice").
 */
function logCallbackRequest(req: NextRequest, providerId: string): void {
  const url = new URL(req.url)

  console.info(
    "[auth-oidc][callback]",
    describeCallbackRequest({
      method: req.method,
      provider: providerId,
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      error: url.searchParams.get("error"),
      stateCookie: req.cookies.has(stateCookieName()),
      sessionCookie: req.cookies.has(sessionCookieName()),
      forwardedProto: req.headers.get("x-forwarded-proto"),
      host: req.headers.get("host"),
      referer: req.headers.get("referer"),
      fetchMode: req.headers.get("sec-fetch-mode"),
      userAgent: req.headers.get("user-agent"),
    }),
  )
}

/**
 * Whether the session the FIRST execution of a replayed callback created is
 * still usable. Deliberately the same rules as the jwt callback's read path
 * (enabled account, enabled tenant, live row): resuming a dead token would only
 * send the operator to a page that bounces them straight back to /login.
 */
async function sessionFromFirstExecutionIsAlive(req: NextRequest): Promise<boolean> {
  try {
    const token = await getToken({ req, secret: AUTH_SECRET, cookieName: sessionCookieName() })
    const id = typeof token?.id === "string" ? token.id : null
    const sid = typeof token?.sid === "string" ? token.sid : null

    // No sid: a token issued before session hardening, or one whose row insert
    // failed — nothing can vouch for it, so it is not a resumable sign-in.
    if (!id || !sid) return false

    const ctx = await loadJwtContext(id, sid)

    return ctx.enabled && ctx.tenantEnabled && evaluateSession(ctx.session).alive
  } catch (e: any) {
    // A failed check is not a reason to fail the request: the plain error
    // redirect below is exactly what would have happened without the check.
    console.warn("[auth-oidc][callback] session check failed:", e?.message ?? e)
    return false
  }
}

/**
 * A callback response's headers, rebuilt as a mutable set. The cookies of the
 * original redirect (the state cookie being cleared, a rotated CSRF token) have
 * to survive, and `Response`'s own headers can be immutable — `Response.redirect`
 * hands out guarded headers — so nothing here writes through them.
 */
function mutableHeaders(from: Response): Headers {
  const headers = new Headers()
  const setCookies = (from.headers as { getSetCookie?: () => string[] }).getSetCookie
  const hasSetCookieList = typeof setCookies === "function"

  from.headers.forEach((value, key) => {
    // With a real set-cookie list, the per-value form below is authoritative:
    // forEach collapses several cookies into one comma-joined string.
    if (hasSetCookieList && key.toLowerCase() === "set-cookie") return
    headers.append(key, value)
  })

  if (typeof setCookies === "function") {
    for (const cookie of setCookies.call(from.headers)) headers.append("set-cookie", cookie)
  }

  // A callback URL must never be cached — by the browser, its bfcache, or an
  // intermediary: the code in it is single use, so a served-from-cache replay
  // costs the next request that actually needs it.
  headers.set("Cache-Control", "no-store")

  return headers
}

async function handler(req: NextRequest, ctx: { params: Promise<{ nextauth: string[] }> }) {
  const opts = await getAuthOptions(req)
  const callbackProvider = callbackProviderId(new URL(req.url).pathname)
  const oidcProvider = isOidcCallbackProvider(callbackProvider) ? callbackProvider : null

  if (oidcProvider) logCallbackRequest(req, oidcProvider)

  const response = (await NextAuth(opts)(req as any, ctx as any)) as Response

  // Anything that is not a callback redirect is handed back untouched: the
  // session, CSRF and sign-out routes are on a hot path and have no business
  // being rewritten here.
  if (!oidcProvider || !(response instanceof Response)) return response

  const headers = mutableHeaders(response)

  // A replay is NOT a failed sign-in when the first execution's session is
  // alive: finish the flow instead of parking the operator on "the
  // authorization code was already used". views/Login.jsx does the same check
  // in the browser; doing it server-side also covers the cases where that check
  // cannot run (script blocked, getSession wedged, tab closed before the error
  // page rendered).
  if (isRecoverableCallbackError(headers.get("location")) && (await sessionFromFirstExecutionIsAlive(req))) {
    const target = new URL(safeCallbackUrl(req.cookies.get(callbackUrlCookieName())?.value), req.nextUrl.origin)

    console.info("[auth-oidc][callback] replayed after a successful sign-in; continuing to", target.pathname)

    headers.set("Location", target.toString())

    return new Response(null, { status: 302, headers })
  }

  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export { handler as GET, handler as POST }
