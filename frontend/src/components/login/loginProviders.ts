// Login page helpers for the tenant login URL /login/<slug> (issue #1289).

const PROVIDERS_API = '/api/v1/auth/providers'
const PROVIDER_IDP = 'oidc'

/** Endpoint describing the sign-in options of /login, or of a tenant's /login/<slug>. */
export function providersEndpoint(tenantSlug?: string | null): string {
  return tenantSlug ? `${PROVIDERS_API}?tenant=${encodeURIComponent(tenantSlug)}` : PROVIDERS_API
}

/**
 * NextAuth provider the SSO button starts: the one the API named (a tenant's
 * own IdP is "oidc-<tenant>"), else the provider IdP.
 */
export function ssoProviderId(answer: { oidcProviderId?: unknown } | null | undefined): string {
  const id = answer?.oidcProviderId
  return typeof id === 'string' && (id === PROVIDER_IDP || id.startsWith(`${PROVIDER_IDP}-`)) ? id : PROVIDER_IDP
}

/**
 * Why an SSO start failed. Raised instead of the previous silent no-op:
 * next-auth's client signIn() swallows every fetch/parse failure of an OAuth
 * provider, so a failed start looked like a dead button — the operator clicked
 * again and again, and every click was one more parallel flow racing on the
 * rotating CSRF cookie. `code` carries the NextAuth error of the answer URL
 * (e.g. "Configuration" for a discovery failure), for the error message.
 */
export class SsoStartError extends Error {
  readonly code?: string

  constructor(message: string, code?: string) {
    super(message)
    this.name = 'SsoStartError'
    if (code) this.code = code
  }
}

export type SsoDeps = {
  getCsrfToken: () => Promise<string | undefined>
  fetch: typeof fetch
  navigate: (url: string) => void
}

/**
 * NextAuth error URL ("/api/auth/error?error=..." and, defensively, any
 * answer carrying an `error` search param). Returns the error code, else null.
 */
function errorUrlCode(url: string): string | null {
  try {
    const parsed = new URL(url, 'https://same-origin.invalid')
    return parsed.searchParams.get('error')
  } catch {
    return null
  }
}

/**
 * The sign-in POST next-auth's client sends, in our own hands: same endpoint,
 * same form fields, but the answer is examined instead of blindly followed —
 * a missing url or an error redirect raises SsoStartError where the client
 * signIn() navigated nowhere or into an error page without a word.
 */
async function postSignIn(providerId: string, callbackUrl: string, deps: SsoDeps): Promise<string> {
  const csrfToken = (await deps.getCsrfToken()) || ''
  const res = await deps.fetch(`/api/auth/signin/${encodeURIComponent(providerId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrfToken, callbackUrl, json: 'true' }),
  })
  const data = (await res.json().catch(() => null)) as { url?: unknown } | null
  const url = typeof data?.url === 'string' && data.url ? data.url : null

  if (!url) {
    // Non-JSON answer (unknown provider, a proxy error page) or no url at all.
    throw new SsoStartError(`SSO sign-in POST answered no redirect URL (HTTP ${res.status})`)
  }
  const code = errorUrlCode(url)
  if (code) throw new SsoStartError(`SSO sign-in refused by next-auth (${code})`, code)
  return url
}

// One SSO flow at a time, per browser tab. Every start fetches a fresh CSRF
// token, and /api/auth/csrf rotates the cookie on every call — two parallel
// starts invalidate each other's token and the slower POST bounces off with
// CSRFTokenMismatch. Exactly what repeated clicking on a slow start produced.
let startInFlight: Promise<void> | null = null

/**
 * Start the SSO flow of one NextAuth provider id and send the browser to the
 * IdP. The provider IdP and a tenant IdP take the same path: a tenant IdP is
 * deliberately absent from the public provider list (it would enumerate the
 * tenants) and signIn() refuses a provider it does not list, so both sign-ins
 * are posted directly — to a route that registers the one provider addressed.
 * Concurrent calls share the flow that is already running and reject with it
 * when it fails, so a double-click can no longer split into two flows.
 */
export function startSso(providerId: string, callbackUrl: string, deps: SsoDeps): Promise<void> {
  if (startInFlight) return startInFlight
  const flow = (async () => {
    const url = await postSignIn(providerId, callbackUrl, deps)
    deps.navigate(url)
  })()
  startInFlight = flow.finally(() => {
    startInFlight = null
  })
  return startInFlight
}
