import { describe, expect, it } from "vitest"

import {
  callbackProviderId,
  describeCallbackRequest,
  isOidcCallbackProvider,
  isRecoverableCallbackError,
  maskSecret,
} from "./oauthCallbackReplay"

describe("callbackProviderId", () => {
  it("reads the provider off a callback path", () => {
    expect(callbackProviderId("/api/auth/callback/oidc")).toBe("oidc")
    expect(callbackProviderId("/api/auth/callback/oidc-t-acme")).toBe("oidc-t-acme")
    // A trailing slash must not make the callback unrecognised.
    expect(callbackProviderId("/api/auth/callback/oidc/")).toBe("oidc")
  })

  it("ignores every other auth route", () => {
    for (const path of [
      "/api/auth/signin/oidc",
      "/api/auth/signout",
      "/api/auth/session",
      "/api/auth/csrf",
      "/api/auth/callback",
      "/api/auth/callback/",
      "/api/v1/auth/oidc",
      "/login",
    ]) {
      expect(callbackProviderId(path), path).toBeNull()
    }
  })
})

describe("isOidcCallbackProvider", () => {
  it("accepts the provider and every tenant connection", () => {
    expect(isOidcCallbackProvider("oidc")).toBe(true)
    expect(isOidcCallbackProvider("oidc-t-acme")).toBe(true)
  })

  it("refuses the local providers and an absent id", () => {
    for (const provider of ["credentials", "ldap", "oidcish", "", null, undefined]) {
      expect(isOidcCallbackProvider(provider), String(provider)).toBe(false)
    }
  })
})

describe("isRecoverableCallbackError", () => {
  it("recognises the two codes next-auth uses for a callback that did not complete", () => {
    expect(isRecoverableCallbackError("/api/auth/error?error=OAuthCallback")).toBe(true)
    expect(isRecoverableCallbackError("/api/auth/error?error=Callback")).toBe(true)
    // Absolute form, as next-auth builds it.
    expect(isRecoverableCallbackError("https://app.example/api/auth/error?error=OAuthCallback")).toBe(true)
    // The login page is the configured error page, so this is what the browser
    // actually lands on.
    expect(isRecoverableCallbackError("/login?error=OAuthCallback")).toBe(true)
  })

  it("treats every other redirect as not recoverable", () => {
    for (const location of [
      null,
      undefined,
      "",
      "/home",
      "/login",
      "/api/auth/error?error=AccessDenied",
      "/api/auth/error?error=OAuthSignin",
      "/api/auth/error?error=Configuration",
      "https://idp.example/error?error=access_denied",
    ]) {
      expect(isRecoverableCallbackError(location as any), String(location)).toBe(false)
    }
  })
})

describe("maskSecret", () => {
  it("keeps a correlatable prefix and never the whole value", () => {
    expect(maskSecret("abc123def456")).toBe("abc123de…")
    expect(maskSecret("abc", 6)).toBe("abc…")
  })

  it("renders a missing value as a dash", () => {
    expect(maskSecret(null)).toBe("-")
    expect(maskSecret(undefined)).toBe("-")
    expect(maskSecret("")).toBe("-")
  })
})

describe("describeCallbackRequest", () => {
  const facts = {
    method: "GET",
    provider: "oidc",
    code: "0a1b2c3d4e5f6071",
    state: "9f8e7d6c5b4a",
    error: null,
    stateCookie: true,
    sessionCookie: false,
    forwardedProto: "https",
    host: "app.example",
    referer: "https://idp.example/auth?client_id=x",
    fetchMode: "navigate",
    userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
  }

  it("keeps the secrets out and the discriminating facts in", () => {
    const line = describeCallbackRequest(facts)
    const parsed = JSON.parse(line)

    expect(line).not.toContain("0a1b2c3d4e5f6071")
    expect(line).not.toContain("9f8e7d6c5b4a")
    expect(parsed.code).toBe("0a1b2c3d…")
    expect(parsed.state).toBe("9f8e7d…")
    expect(parsed.stateCookie).toBe("present")
    expect(parsed.sessionCookie).toBe("missing")
    expect(parsed.proto).toBe("https")
    expect(parsed.fetchMode).toBe("navigate")
    expect(parsed.referer).toContain("idp.example")
  })

  it("survives a request that carries none of them", () => {
    const parsed = JSON.parse(
      describeCallbackRequest({
        ...facts,
        code: null,
        state: null,
        error: "access_denied",
        stateCookie: false,
        sessionCookie: false,
        forwardedProto: null,
        host: null,
        referer: null,
        fetchMode: null,
        userAgent: null,
      }),
    )

    expect(parsed.code).toBe("-")
    expect(parsed.state).toBe("-")
    expect(parsed.error).toBe("access_denied")
    expect(parsed.proto).toBe("-")
    expect(parsed.host).toBe("-")
    expect(parsed.referer).toBe("-")
    expect(parsed.ua).toBe("-")
  })
})
