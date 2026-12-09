'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getCsrfToken, getSession, signIn } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography
} from '@mui/material'
import LoginShell from '@components/login/LoginShell'
import { useBranding } from '@/contexts/BrandingContext'
import { safeCallbackUrl } from '@/lib/auth/safeCallbackUrl'
import { droppedSessionHttpsAddress } from '@/lib/auth/insecureLogin'
import { providersEndpoint, ssoProviderId, SsoStartError, startSso } from '@/components/login/loginProviders'

const ssoDeps = { getCsrfToken, fetch: (...args) => fetch(...args), navigate: url => window.location.assign(url) }

/** Human-readable detail appended to the SSO start error, e.g. " (Configuration)". */
const ssoErrorDetail = e => (e instanceof SsoStartError && e.code ? ` (${e.code})` : '')

// NextAuth error codes that reach this page as ?error=... after an OAuth
// callback failure, mapped to their localized message. Unlisted codes stay
// shown verbatim so a future next-auth code is never silently swallowed.
const OAUTH_ERROR_KEYS = {
  OAuthCallback: 'auth.oauthCallback',
  Callback: 'auth.oauthCallback',
  Configuration: 'auth.ssoConfiguration',
  AccessDenied: 'auth.accessDenied',
}
// The codes a DUPLICATE callback produces. When the same callback URL is
// executed twice (a retried request after a dropped keep-alive connection,
// or a re-opened redirect), the first execution consumed the code, created
// the session and logged the user in; the replay fails here. If a session
// exists, the sign-in actually SUCCEEDED and the page just finishes it
// instead of showing an error for a failure the user never experienced.
const RECOVERABLE_OAUTH_ERRORS = new Set(['OAuthCallback', 'Callback'])

// A callback whose code was already consumed cannot be resumed when its first
// execution left no session (the response carrying the cookie was lost, or the
// browser never stored it). There is exactly one way out: start a FRESH flow.
// The IdP still holds the SSO session the operator just opened, so the retry
// costs one redirect and no prompt. Bounded twice — once per mount, and once
// per minute across reloads — so an IdP that genuinely refuses can never turn
// this into a redirect loop.
const SSO_RETRY_KEY = 'proxcenter.ssoCallbackRetryAt'
const SSO_RETRY_WINDOW_MS = 60_000

function claimSsoCallbackRetry() {
  try {
    const last = Number(window.sessionStorage.getItem(SSO_RETRY_KEY) || 0)

    if (Number.isFinite(last) && Date.now() - last < SSO_RETRY_WINDOW_MS) return false
    window.sessionStorage.setItem(SSO_RETRY_KEY, String(Date.now()))

    return true
  } catch {
    // Private mode or storage disabled: no retry rather than a possible loop.
    return false
  }
}

// signIn() reports success even when the browser refused the Secure session
// cookie of an https install opened over plain HTTP; the page would then bounce
// back to /login without a word. Returns the HTTPS address to show, or null.
const droppedSessionAddress = () =>
  droppedSessionHttpsAddress(window.isSecureContext, window.location, () => getSession())

/** @param {{ mode?: string, forceLocal?: boolean, tenantSlug?: string | null }} props */
export default function LoginPage({ forceLocal = false, tenantSlug = null }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  // Only a path inside this application is ever navigated to after sign-in.
  const callbackUrl = safeCallbackUrl(searchParams.get('callbackUrl'))
  const errorParam = searchParams.get('error')
  const t = useTranslations()
  const { branding, loading: brandingLoading } = useBranding()

  const [authMethod, setAuthMethod] = useState('local')
  const [isPasswordShown, setIsPasswordShown] = useState(false)
  const [loading, setLoading] = useState(false)
  const [checkingSetup, setCheckingSetup] = useState(true)
  const [error, setError] = useState('')
  const [ldapEnabled, setLdapEnabled] = useState(false)
  const [oidcEnabled, setOidcEnabled] = useState(false)
  const [oidcProviderName, setOidcProviderName] = useState('SSO')
  // NextAuth id the SSO button starts: "oidc", or a tenant IdP's own on /login/<slug>.
  const [oidcProviderId, setOidcProviderId] = useState('oidc')
  // SSO-only login behavior (from /api/v1/auth/providers).
  const [showLocalLogin, setShowLocalLogin] = useState(true)
  const [forceSsoRedirect, setForceSsoRedirect] = useState(false)
  // Gate the form render until providers are known, so the local form never
  // flashes before an auto-redirect or a hide decision.
  const [providersLoaded, setProvidersLoaded] = useState(false)
  const [redirectingSso, setRedirectingSso] = useState(false)
  const [ssoStarting, setSsoStarting] = useState(false)
  // While a recoverable OAuth error (?error=OAuthCallback) is checked for an
  // already-created session, the page holds back both the form and the error
  // message and shows the spinner instead — the silent completion either
  // navigates away or the message appears after the check settles.
  const [recovering, setRecovering] = useState(false)
  // One fresh SSO start per mount after a consumed authorization code (see
  // claimSsoCallbackRetry): the ref survives the effect re-running when the
  // provider id resolves, so the retry can never fire twice.
  const ssoRetryRef = useRef(false)
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [totpStep, setTotpStep] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [totpError, setTotpError] = useState('')
  const [totpLoading, setTotpLoading] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  const handleKeyEvent = useCallback((e) => {
    if (e.getModifierState) setCapsLock(e.getModifierState('CapsLock'))
  }, [])

  useEffect(() => {
    fetch('/api/v1/app/status')
      .then(res => res.json())
      .then(data => {
        if (data.setupRequired) router.push('/setup')
        else setCheckingSetup(false)
      })
      .catch(() => setCheckingSetup(false))
  }, [router])

  useEffect(() => {
    fetch(providersEndpoint(tenantSlug))
      .then(res => res.json())
      .then(data => {
        setLdapEnabled(data.ldapEnabled || false)
        setOidcEnabled(data.oidcEnabled || false)
        setOidcProviderName(data.oidcProviderName || 'SSO')
        setOidcProviderId(ssoProviderId(data))
        setShowLocalLogin(data.showLocalLogin !== false)
        setForceSsoRedirect(data.forceSsoRedirect || false)
      })
      .catch(() => {})
      // Always mark providers as resolved (even on failure) so the form falls
      // back to visible rather than spinning forever — never lock the admin out.
      .finally(() => setProvidersLoaded(true))
  }, [tenantSlug])

  // OIDC error codes that reach this page as ?error=... are shown through
  // the map above (friendly text) or verbatim when unknown. A DUPLICATE
  // OAuth callback (OAuthCallback / Callback) is special: the FIRST execution
  // of the same callback URL usually already exchanged the code, set the
  // session cookie and logged the user in, and this redirect is the replay.
  // While the session is checked the message is HELD BACK — rendering it
  // immediately would flash a failure the user never experienced before the
  // silent completion kicks in. If no session exists (the callback really
  // failed) or the check does not settle within 5s, the message shows anyway.
  useEffect(() => {
    if (!errorParam) return
    const decoded = decodeURIComponent(errorParam)

    if (decoded === 'OidcLinkRefused') {
      setError(t('auth.oidcLinkRefused'))
      return
    }

    const message = OAUTH_ERROR_KEYS[decoded] ? t(OAUTH_ERROR_KEYS[decoded]) : decoded
    if (!RECOVERABLE_OAUTH_ERRORS.has(decoded)) {
      setError(message)
      return
    }

    let cancelled = false
    setRecovering(true)

    const showHeldBackMessage = () => {
      if (cancelled) return
      cancelled = true
      setRecovering(false)
      setError(message)
    }
    // getSession() talks to /api/auth/session on the same origin; a stuck
    // answer must not spin forever — fall back to the visible error.
    const timeout = setTimeout(showHeldBackMessage, 5000)

    getSession()
      .then(session => {
        if (cancelled) return
        if (session?.user) {
          cancelled = true
          clearTimeout(timeout)
          router.replace(callbackUrl)
          router.refresh()
          return
        }
        // No session: the first execution did not land a cookie either, so
        // there is nothing to resume and re-showing the message would dead-end
        // the operator on "the code was already used". Start one fresh flow
        // instead — a new authorize always yields a new code.
        //
        // Waits for the provider list first: a tenant login page addresses its
        // own IdP ("oidc-<tenant>"), and that id only arrives with the answer.
        // The effect re-runs when it does; the 5s fallback above keeps running
        // so a provider fetch that never settles cannot spin forever.
        if (!providersLoaded) return
        clearTimeout(timeout)
        if (!ssoRetryRef.current && claimSsoCallbackRetry()) {
          ssoRetryRef.current = true
          cancelled = true
          setRecovering(false)
          setRedirectingSso(true)
          startSso(oidcProviderId, callbackUrl, ssoDeps)
            .catch(e => setError(t('auth.ssoStartFailed', { detail: ssoErrorDetail(e) })))
            .finally(() => setRedirectingSso(false))
          return
        }
        showHeldBackMessage()
      })
      .catch(() => {
        clearTimeout(timeout)
        showHeldBackMessage()
      })

    return () => {
      cancelled = true
      clearTimeout(timeout)
      setRecovering(false)
    }
  }, [errorParam, callbackUrl, router, t, oidcProviderId, providersLoaded])

  // Auto-redirect to the IdP when forced. Skipped on the /access escape hatch
  // and whenever an OIDC error bounced us back (?error=), to avoid a loop.
  // One attempt per mount: a failed start falls back to the form with the
  // error shown instead of spinning forever or restarting in a loop.
  const autoSsoTried = useRef(false)
  useEffect(() => {
    if (
      providersLoaded &&
      oidcEnabled &&
      forceSsoRedirect &&
      !forceLocal &&
      !errorParam &&
      !redirectingSso &&
      !autoSsoTried.current
    ) {
      autoSsoTried.current = true
      setRedirectingSso(true)
      startSso(oidcProviderId, callbackUrl, ssoDeps)
        .catch(e => setError(t('auth.ssoStartFailed', { detail: ssoErrorDetail(e) })))
        .finally(() => setRedirectingSso(false))
    }
  }, [providersLoaded, oidcEnabled, forceSsoRedirect, forceLocal, errorParam, redirectingSso, callbackUrl, oidcProviderId, t])

  const handleLogin = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = authMethod === 'local'
        ? await signIn('credentials', { email, password, redirect: false, callbackUrl })
        : await signIn('ldap', { username, password, redirect: false, callbackUrl })
      if (result?.error === 'TOTP_REQUIRED') {
        setTotpStep(true)
        setTotpError('')
        setTotpCode('')
      } else if (result?.error === 'PASSWORD_EXPIRED') {
        // Password expiry policy (local addition): map the authorize error
        // code to a localised, actionable message instead of the raw code.
        setError(t('auth.passwordExpired'))
      } else if (result?.error) {
        setError(result.error)
      } else if (result?.ok) {
        const httpsUrl = await droppedSessionAddress()

        if (httpsUrl) {
          setError(t('auth.httpsRequired', { url: httpsUrl }))

          return
        }

        router.push(callbackUrl)
        router.refresh()
      }
    } catch {
      setError(t('auth.loginError'))
    } finally {
      setLoading(false)
    }
  }, [authMethod, email, password, username, callbackUrl, router, t])

  const handleTotpSubmit = useCallback(async (e) => {
    e?.preventDefault?.()
    if (!totpCode.trim()) return
    setTotpLoading(true)
    setTotpError('')
    try {
      const result = authMethod === 'local'
        ? await signIn('credentials', {
            email, password, totpCode: totpCode.trim(),
            redirect: false, callbackUrl
          })
        : await signIn('ldap', {
            username, password, totpCode: totpCode.trim(),
            redirect: false, callbackUrl
          })
      if (result?.error) {
        setTotpError(t('twoFactor.loginTotpInvalid'))
      } else if (result?.ok) {
        const httpsUrl = await droppedSessionAddress()

        if (httpsUrl) {
          setTotpError(t('auth.httpsRequired', { url: httpsUrl }))

          return
        }

        router.push(callbackUrl)
        router.refresh()
      }
    } catch {
      setTotpError(t('twoFactor.loginTotpInvalid'))
    } finally {
      setTotpLoading(false)
    }
  }, [authMethod, email, password, username, totpCode, callbackUrl, router, t])

  const handleTotpCancel = useCallback(() => {
    setTotpStep(false)
    setTotpCode('')
    setTotpError('')
    setPassword('')
  }, [])

  const handleSso = useCallback(() => {
    if (ssoStarting) return
    setSsoStarting(true)
    startSso(oidcProviderId, callbackUrl, ssoDeps)
      .catch(e => setError(t('auth.ssoStartFailed', { detail: ssoErrorDetail(e) })))
      .finally(() => setSsoStarting(false))
  }, [callbackUrl, oidcProviderId, ssoStarting, t])

  // Hold the full-screen spinner until setup + providers are known, while
  // an SSO auto-redirect is in flight, and while a duplicate-callback
  // session recovery is being checked, so the local form never flashes.
  if (checkingSetup || !providersLoaded || redirectingSso || recovering) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress />
      </Box>
    )
  }

  // On /access (forceLocal) the local form is always shown. Otherwise it
  // follows the showLocalLogin flag.
  const showLocalForm = forceLocal || showLocalLogin

  return (
    <>
      <LoginShell
        branding={branding}
        brandingLoading={brandingLoading}
        ldapEnabled={ldapEnabled}
        oidcEnabled={oidcEnabled}
        oidcProviderName={oidcProviderName}
        showLocalForm={showLocalForm}
        authMethod={authMethod}
        setAuthMethod={setAuthMethod}
        email={email} setEmail={setEmail}
        username={username} setUsername={setUsername}
        password={password} setPassword={setPassword}
        isPasswordShown={isPasswordShown} setIsPasswordShown={setIsPasswordShown}
        rememberMe={rememberMe} setRememberMe={setRememberMe}
        capsLock={capsLock} onPasswordKey={handleKeyEvent}
        loading={loading}
        ssoStarting={ssoStarting}
        error={error}
        mounted={mounted}
        onSubmit={handleLogin}
        onSso={handleSso}
      />
      <Dialog open={totpStep} onClose={handleTotpCancel} fullWidth maxWidth='xs'>
        <DialogTitle>{t('twoFactor.loginTotpTitle')}</DialogTitle>
        <DialogContent>
          <Box component='form' onSubmit={handleTotpSubmit} sx={{ pt: 1 }}>
            <TextField
              autoFocus
              fullWidth
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder='123456'
              inputProps={{ maxLength: 11, autoComplete: 'one-time-code' }}
              error={!!totpError}
              helperText={totpError || t('twoFactor.loginRecoveryHint')}
              disabled={totpLoading}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleTotpCancel} disabled={totpLoading}>
            {t('twoFactor.loginBack')}
          </Button>
          <Button
            onClick={handleTotpSubmit}
            variant='contained'
            disabled={!totpCode.trim() || totpLoading}
          >
            {totpLoading ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : t('twoFactor.wizardVerify')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
