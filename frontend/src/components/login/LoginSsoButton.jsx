'use client'

import { Button, CircularProgress } from '@mui/material'
import { useTranslations } from 'next-intl'

export default function LoginSsoButton({ providerName, onClick, disabled, starting = false }) {
  const t = useTranslations()
  return (
    <Button
      fullWidth
      variant='contained'
      size='large'
      disabled={disabled}
      onClick={onClick}
      startIcon={starting ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : <i className='ri-shield-keyhole-line' />}
      sx={{ py: 1.5, fontWeight: 600 }}
    >
      {t('auth.continueWith', { provider: providerName })}
    </Button>
  )
}
