'use client'

import { Button, Description, FieldError, Input, Label, TextField } from '@heroui/react'
import { useState, type FormEvent } from 'react'

import { formatRub } from '@/lib/money'
import { parseCertificateCode } from '@/modules/loyalty'

import { reveal } from '../ui/reveal'
import styles from './Account.module.css'
import { DemoBadge } from './BonusSection'
import { CertificateActivationTerms, CertificateTerms } from './CertificateTerms'
import {
  activationErrorText,
  activationSuccessText,
  certificateInputError,
  certificateStatusText,
  formatCertificateInput,
} from './loyalty-view'
import { activateCertificate, useLoyalty } from './useLoyalty'

/**
 * Раздел «Подарочные сертификаты» (PRD §5.8; пункт 13 юридического аудита): сертификат — отдельный
 * счёт, не бонусы. Его остатком можно оплатить до 100% стоимости билетов; что не потрачено —
 * остаётся на следующие покупки до конца срока, а по заявлению владельца возвращается деньгами.
 * Формат и контрольный символ номера проверяются сразу в браузере; найден ли сертификат — решает
 * сервер. `email` — почта театра для заявлений (контакты сайта).
 */
export function CertificateSection({ email }: { email: string }) {
  const loyalty = useLoyalty()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState('')

  const data = loyalty.status === 'ready' ? loyalty.data : null
  const demo = loyalty.status === 'ready' && loyalty.demo
  const canActivate = loyalty.status === 'ready'

  const onChange = (next: string) => {
    const masked = formatCertificateInput(next)
    setValue(masked)
    setSuccess('')
    // При наборе — только явные ошибки (чужой символ, опечатка в полном номере).
    setError(certificateInputError(masked))
  }

  const onBlur = () => {
    const parsed = parseCertificateCode(value)
    if (parsed.ok) setValue(parsed.code)
    else if (value) setError(certificateInputError(value, true))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !canActivate) return
    const invalid = certificateInputError(value, true)
    if (invalid) {
      setError(invalid)
      document.getElementById('certificate-code')?.focus()
      return
    }
    const parsed = parseCertificateCode(value)
    if (!parsed.ok) return
    setBusy(true)
    setError(null)
    setSuccess('')
    const result = await activateCertificate(parsed.code)
    setBusy(false)
    if (result.ok) {
      setValue('')
      setSuccess(activationSuccessText(result.amountKopecks, result.expiresAt))
    } else {
      setError(activationErrorText(result.status, result.error))
      document.getElementById('certificate-code')?.focus()
    }
  }

  return (
    <div className={styles.certGrid}>
      <div className={styles.card} {...reveal(1)}>
        <p className={styles.cardLabel}>Активировать {demo && <DemoBadge />}</p>
        <CertificateActivationTerms className={styles.cardText} />
        <form className={styles.form} onSubmit={submit} noValidate>
          <TextField
            value={value}
            onChange={onChange}
            onBlur={onBlur}
            autoComplete="off"
            inputMode="text"
            isRequired
            isInvalid={Boolean(error)}
            isDisabled={!canActivate}
            validationBehavior="aria"
            className={styles.code}
          >
            <Label>Номер сертификата</Label>
            <Input
              id="certificate-code"
              placeholder="TRDS-XXXX-XXXX-XXXX"
              spellCheck={false}
              autoCapitalize="characters"
              autoCorrect="off"
              maxLength={19}
            />
            {error ? (
              <FieldError>{error}</FieldError>
            ) : (
              <Description>
                {loyalty.status === 'guest'
                  ? 'Войдите, чтобы активировать сертификат.'
                  : 'Номер напечатан на сертификате или пришёл в письме. Регистр и дефисы не важны.'}
              </Description>
            )}
          </TextField>
          <Button
            type="submit"
            className={styles.submit}
            isPending={busy}
            isDisabled={!canActivate || busy}
          >
            {busy ? 'Проверяем…' : 'Активировать'}
          </Button>
          <p className={styles.success} role="status" aria-live="polite">
            {success}
          </p>
        </form>
      </div>
      <div className={styles.card} {...reveal(2)}>
        <p className={styles.cardLabel}>
          Остаток сертификатов{data ? `: ${formatRub(data.certificateBalanceKopecks ?? 0)}` : ''}
        </p>
        {data && data.certificates.length > 0 ? (
          <>
            <ul className={styles.certs}>
              {data.certificates.map((c) => (
                <li key={`${c.serial}-${c.last4}`}>
                  <span>
                    {c.serial} · ••••{c.last4} · номинал {formatRub(c.amountKopecks)}
                  </span>
                  <b>
                    {formatRub(
                      c.expired && !c.refundRequested ? 0 : (c.remainingKopecks ?? c.amountKopecks),
                    )}
                  </b>
                  <small>{certificateStatusText(c)}</small>
                </li>
              ))}
            </ul>
            {/* Срок — в строке каждого сертификата; общий текст — один раз. */}
            <CertificateTerms
              certificates={data.certificates}
              email={email}
              className={styles.cardText}
            />
          </>
        ) : (
          <p className={styles.cardText}>
            {loyalty.status === 'loading' ? 'Загружаем…' : 'Активированных сертификатов пока нет.'}
          </p>
        )}
      </div>
    </div>
  )
}
