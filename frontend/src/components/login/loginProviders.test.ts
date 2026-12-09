/**
 * Which providers answer and which NextAuth provider the SSO button starts,
 * on /login and on a tenant's /login/<slug> (issue #1289) — plus the failure
 * handling: a failed start raises instead of silently doing nothing, and
 * concurrent starts share one flow instead of racing on the rotating CSRF
 * cookie (every /api/auth/csrf call rotates it, so two parallel sign-ins
 * invalided each other's token and the browser never left the login page).
 */
import { describe, expect, it } from 'vitest'

import { providersEndpoint, ssoProviderId, SsoStartError, startSso } from './loginProviders'

describe('providersEndpoint', () => {
  it('asks for the platform providers on /login', () => {
    expect(providersEndpoint()).toBe('/api/v1/auth/providers')
    expect(providersEndpoint('')).toBe('/api/v1/auth/providers')
  })

  it("asks for the tenant's providers on /login/<slug>, slug encoded", () => {
    expect(providersEndpoint('acme')).toBe('/api/v1/auth/providers?tenant=acme')
    expect(providersEndpoint('a b&c')).toBe('/api/v1/auth/providers?tenant=a%20b%26c')
  })
})

describe('ssoProviderId', () => {
  it("starts the provider the API names (a tenant IdP's own id)", () => {
    expect(ssoProviderId({ oidcProviderId: 'oidc-t-acme' })).toBe('oidc-t-acme')
  })

  it('falls back to the provider IdP for an older answer or anything unexpected', () => {
    expect(ssoProviderId({})).toBe('oidc')
    expect(ssoProviderId(null)).toBe('oidc')
    expect(ssoProviderId({ oidcProviderId: 'credentials' })).toBe('oidc')
  })
})

describe('startSso (issue #1289)', () => {
  function deps(url = 'https://idp.acme.example/auth?x=1') {
    const calls: any = { fetch: [], navigate: [] }
    return {
      calls,
      d: {
        getCsrfToken: async () => 'csrf-1',
        fetch: (async (input: string, init: any) => {
          calls.fetch.push([input, init])
          return new Response(JSON.stringify({ url }), { status: 200 })
        }) as unknown as typeof fetch,
        navigate: (to: string) => { calls.navigate.push(to) },
      },
    }
  }

  it('posts the provider IdP sign-in itself and follows the IdP URL', async () => {
    const { calls, d } = deps()
    await startSso('oidc', '/home', d)
    const [got, init] = calls.fetch[0]
    expect(got).toBe('/api/auth/signin/oidc')
    expect(init.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({ csrfToken: 'csrf-1', callbackUrl: '/home', json: 'true' })
    expect(calls.navigate).toEqual(['https://idp.acme.example/auth?x=1'])
  })

  // The tenant IdP is not in the public provider list (it would enumerate the
  // tenants), and next-auth's client signIn() refuses a provider it does not
  // list: the sign-in request is posted directly instead. Both IdPs now take
  // the same path, so a failure is reportable for either.
  it("posts a tenant IdP's sign-in the same way, provider id encoded", async () => {
    const { calls, d } = deps()
    await startSso('oidc-t-acme', '/home', d)
    expect(calls.fetch[0][0]).toBe('/api/auth/signin/oidc-t-acme')
    expect(calls.navigate).toEqual(['https://idp.acme.example/auth?x=1'])
  })

  it('raises instead of navigating when the answer names no redirect URL', async () => {
    const { calls, d } = deps(undefined as any)
    d.fetch = async () => new Response('{}', { status: 200 })
    await expect(startSso('oidc-t-acme', '/home', d)).rejects.toBeInstanceOf(SsoStartError)
    expect(calls.navigate).toEqual([])
  })

  it('raises with the NextAuth code of an error redirect, without following it', async () => {
    const { calls, d } = deps()
    d.fetch = async () =>
      new Response(JSON.stringify({ url: 'https://app.example.com/api/auth/error?error=Configuration' }), { status: 200 })
    const err: unknown = await startSso('oidc-t-acme', '/home', d).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SsoStartError)
    expect((err as SsoStartError).code).toBe('Configuration')
    expect(calls.navigate).toEqual([])
  })

  it('shares one flow across concurrent starts (no CSRF cookie race)', async () => {
    const { calls, d } = deps()
    const first = startSso('oidc', '/home', d)
    const second = startSso('oidc', '/home', d)
    expect(second).toBe(first)
    await Promise.all([first, second])
    expect(calls.fetch).toHaveLength(1)
    expect(calls.navigate).toEqual(['https://idp.acme.example/auth?x=1'])
  })

  it('starts a fresh flow again once the previous one settled', async () => {
    const { calls, d } = deps()
    await startSso('oidc', '/home', d)
    await startSso('oidc', '/home', d)
    expect(calls.fetch).toHaveLength(2)
    expect(calls.navigate).toHaveLength(2)
  })
})
