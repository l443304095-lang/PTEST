// Single source of truth for NextAuth cookie names and the `secure` flag.
//
// The NAMES stay derived from NEXTAUTH_URL and static for the process
// lifetime: three readers (proxy.ts twice, the 2FA verify route) must
// look up the same name the issuer wrote, and they have no per-request
// agreement with it.
//
// The FLAG is per-request and monotonic: env OR actual transport. It can only
// ever ADD `Secure`, never remove it, so no existing session regresses. A
// spoofed x-forwarded-proto can only make the attacker's own browser refuse
// to send the cookie over http — the failure direction is safe, which is why
// this needs no TRUST_PROXY_HEADERS opt-in. Requiring one would recreate the
// exact trap being fixed: TLS added, variable forgotten, still vulnerable.

export function envPrefersSecureCookies(): boolean {
  return process.env.NEXTAUTH_URL?.startsWith('https://') ?? false
}

export function sessionCookieName(): string {
  return envPrefersSecureCookies()
    ? '__Secure-next-auth.session-token'
    : 'next-auth.session-token'
}

export function callbackUrlCookieName(): string {
  return envPrefersSecureCookies()
    ? '__Secure-next-auth.callback-url'
    : 'next-auth.callback-url'
}

export function csrfCookieName(): string {
  return envPrefersSecureCookies()
    ? '__Host-next-auth.csrf-token'
    : 'next-auth.csrf-token'
}

// The OIDC check cookies (state, PKCE verifier, nonce) need the same static
// treatment. Left to next-auth's defaults, their NAME is re-derived from the
// per-request origin (`__Secure-` prefix whenever the detected origin is
// https), so a mixed-protocol path — NEXTAUTH_URL unset with proxy headers
// present on one leg and absent on the other, or an http sign-in start and an
// https callback — makes the callback look for a cookie name the sign-in POST
// never wrote: "State cookie was missing", every time, with no server-side
// trace of anything wrong. Like the three above, the name is frozen from the
// environment for the process lifetime and only the `secure` flag follows the
// actual transport.
export function stateCookieName(): string {
  return envPrefersSecureCookies()
    ? '__Secure-next-auth.state'
    : 'next-auth.state'
}

export function pkceCookieName(): string {
  return envPrefersSecureCookies()
    ? '__Secure-next-auth.pkce.code_verifier'
    : 'next-auth.pkce.code_verifier'
}

export function nonceCookieName(): string {
  return envPrefersSecureCookies()
    ? '__Secure-next-auth.nonce'
    : 'next-auth.nonce'
}

export function requestPrefersSecure(headers: Headers | null | undefined): boolean {
  if (!headers) return false
  const proto = headers.get('x-forwarded-proto')
  if (proto) {
    // Only the first hop is client-facing; later hops describe internal legs.
    const first = proto.split(',')[0]?.trim().toLowerCase()
    if (first === 'https') return true
    if (first === 'http') return false
  }
  return headers.get('x-forwarded-ssl')?.trim().toLowerCase() === 'on'
}

export function resolveCookieSecure(headers: Headers | null | undefined): boolean {
  return envPrefersSecureCookies() || requestPrefersSecure(headers)
}
