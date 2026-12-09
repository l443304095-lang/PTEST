import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/db/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/auth/oidc', () => ({
  getOidcConfig: async () => null,
  isOidcEnabled: async () => false,
}))
vi.mock('./oidcConnections', async () => {
  const actual = await vi.importActual<typeof import('./oidcConnections')>('./oidcConnections')
  return { ...actual, listActiveOidcConnections: async () => [] }
})

import { getAuthOptions } from './config'

const ORIGINAL = process.env.NEXTAUTH_URL

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.NEXTAUTH_URL
  else process.env.NEXTAUTH_URL = ORIGINAL
})

function cookieOpts(opts: any) {
  return {
    session: opts.cookies.sessionToken.options.secure,
    callback: opts.cookies.callbackUrl.options.secure,
    csrf: opts.cookies.csrfToken.options.secure,
    state: opts.cookies.state.options.secure,
    pkce: opts.cookies.pkceCodeVerifier.options.secure,
    nonce: opts.cookies.nonce.options.secure,
  }
}

const ALL_FALSE = { session: false, callback: false, csrf: false, state: false, pkce: false, nonce: false }
const ALL_TRUE = { session: true, callback: true, csrf: true, state: true, pkce: true, nonce: true }

describe('getAuthOptions(req) overrides only the secure flag', () => {
  beforeEach(() => { process.env.NEXTAUTH_URL = 'http://192.168.1.151:3000' })

  it('sets secure on every cookie when the request arrived over https', async () => {
    const req = new Request('http://internal/api/auth/session', {
      headers: { 'x-forwarded-proto': 'https' },
    })
    const opts = await getAuthOptions(req)
    expect(cookieOpts(opts)).toEqual(ALL_TRUE)
  })

  it('leaves secure false on a genuinely plaintext request', async () => {
    const req = new Request('http://internal/api/auth/session')
    const opts = await getAuthOptions(req)
    expect(cookieOpts(opts)).toEqual(ALL_FALSE)
  })

  it('does NOT change the cookie names when the flag flips', async () => {
    const req = new Request('http://internal/api/auth/session', {
      headers: { 'x-forwarded-proto': 'https' },
    })
    const opts = await getAuthOptions(req)
    // Readers depend on the name; only the flag is per-request. The OIDC
    // check cookies (state, pkce, nonce) must behave exactly like the rest:
    // next-auth's own default would re-derive their name from the per-request
    // origin, splitting the flow when the sign-in POST and the callback GET
    // disagree on the protocol (the "State cookie was missing" bug).
    expect(opts.cookies.sessionToken.name).toBe('next-auth.session-token')
    expect(opts.cookies.csrfToken.name).toBe('next-auth.csrf-token')
    expect(opts.cookies.state.name).toBe('next-auth.state')
    expect(opts.cookies.pkceCodeVerifier.name).toBe('next-auth.pkce.code_verifier')
    expect(opts.cookies.nonce.name).toBe('next-auth.nonce')
  })

  it('works with no argument, for the 71 getServerSession call sites', async () => {
    const opts = await getAuthOptions()
    expect(opts.cookies.sessionToken.name).toBe('next-auth.session-token')
    expect(cookieOpts(opts)).toEqual(ALL_FALSE)
  })
})

describe('NEXTAUTH_URL=https freezes the __Secure- names of every cookie', () => {
  beforeEach(() => { process.env.NEXTAUTH_URL = 'https://proxcenter.example.com' })

  it('prefixes the OIDC check cookies like the main three', async () => {
    const opts = await getAuthOptions()
    expect(opts.cookies.sessionToken.name).toBe('__Secure-next-auth.session-token')
    expect(opts.cookies.csrfToken.name).toBe('__Host-next-auth.csrf-token')
    expect(opts.cookies.state.name).toBe('__Secure-next-auth.state')
    expect(opts.cookies.pkceCodeVerifier.name).toBe('__Secure-next-auth.pkce.code_verifier')
    expect(opts.cookies.nonce.name).toBe('__Secure-next-auth.nonce')
    // envPrefersSecureCookies is monotonic add-only: the flag can never go
    // back to false under an https NEXTAUTH_URL.
    expect(cookieOpts(opts)).toEqual(ALL_TRUE)
  })

  it('keeps the 15-minute maxAge next-auth uses for the check cookies', async () => {
    const opts = await getAuthOptions()
    expect(opts.cookies.state.options.maxAge).toBe(60 * 15)
    expect(opts.cookies.pkceCodeVerifier.options.maxAge).toBe(60 * 15)
    expect(opts.cookies.nonce.options.maxAge).toBe(60 * 15)
  })
})
