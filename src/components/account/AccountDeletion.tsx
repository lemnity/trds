'use client'

import { Button } from '@heroui/react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import { formatRub } from '@/lib/money'

import { endSession } from '../auth/session'
import styles from './Account.module.css'
import { certificatesKeptOnDeletion, formatDate } from './loyalty-view'
import { useLoyalty } from './useLoyalty'

type Status = {
  requestedAt: string
  restoreUntil: string
  deleteBy: string
  canRestore: boolean
} | null

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Yekaterinburg',
  })

/**
 * «Удалить кабинет» в профиле (152-ФЗ ст. 21 ч. 5; решение заказчика 19.12.2026): после запроса
 * все сеансы закрываются; 25 дней можно войти и восстановить кабинет, потом театр удаляет его —
 * не позже 30 дней с запроса (src/modules/accounts/deletion.ts).
 */
export function AccountDeletion() {
  const [status, setStatus] = useState<Status | undefined>(undefined)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const router = useRouter()
  const loyalty = useLoyalty()
  // Остаток сертификатов не сгорает при удалении: предупреждаем, что он останется за кодом.
  const kept =
    loyalty.status === 'ready' ? certificatesKeptOnDeletion(loyalty.data.certificates) : []
  const keptNote = kept.length > 0 && (
    <p>
      {kept.map((c) =>
        c.refundRequested ? (
          <span key={`${c.serial}-${c.last4}`}>
            По сертификату {c.serial} (••••{c.last4}) подано заявление на возврат остатка{' '}
            {formatRub(c.remainingKopecks)} — оно останется в работе у театра и после удаления
            кабинета.{' '}
          </span>
        ) : (
          <span key={`${c.serial}-${c.last4}`}>
            На сертификате {c.serial} (••••{c.last4}) остаётся {formatRub(c.remainingKopecks)} — его
            можно будет активировать заново по коду сертификата до {formatDate(c.expiresAt)}.{' '}
          </span>
        ),
      )}
      Сохраните номер сертификата: после удаления кабинета театр не сможет его подсказать.
    </p>
  )

  useEffect(() => {
    let alive = true
    fetch('/api/account/deletion', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { deletion: Status } | null) => alive && setStatus(data ? data.deletion : null))
      .catch(() => alive && setStatus(null))
    return () => {
      alive = false
    }
  }, [])

  const send = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/account/deletion', { method, credentials: 'same-origin' })
      if (res.status === 409) {
        setError('Срок восстановления прошёл: кабинет будет удалён.')
        return
      }
      if (!res.ok) throw new Error(String(res.status))
      const data = (await res.json()) as { deletion: Status }
      if (method === 'POST') {
        // Сеансы закрыты — выходим; восстановить можно, войдя снова.
        await endSession()
        router.push('/login?next=/account')
        return
      }
      setStatus(data.deletion)
    } catch {
      setError('Не получилось. Проверьте связь и попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  if (status === undefined) return null

  return (
    <div>
      <dt>Удаление кабинета</dt>
      <dd className={styles.security}>
        {status ? (
          <div className={styles.securityForm} role="group" aria-label="Кабинет будет удалён">
            {status.canRestore ? (
              <>
                <p>
                  Вы попросили удалить кабинет. Восстановить его можно до {day(status.restoreUntil)}
                  , потом театр удалит его вместе с бонусами.
                </p>
                {keptNote}
                <div className={styles.securityActions}>
                  <Button isPending={busy} onPress={() => void send('DELETE')}>
                    {busy ? 'Восстанавливаем…' : 'Восстановить кабинет'}
                  </Button>
                </div>
              </>
            ) : (
              <p>
                Вы попросили удалить кабинет, срок восстановления прошёл. Театр удалит кабинет
                вместе с бонусами до {day(status.deleteBy)}.
              </p>
            )}
          </div>
        ) : !confirm ? (
          <Button variant="ghost" size="sm" onPress={() => setConfirm(true)}>
            Удалить кабинет
          </Button>
        ) : (
          <div className={styles.securityForm} role="group" aria-label="Подтверждение удаления">
            <p>
              Кабинет закроется на всех устройствах. 25 дней его можно восстановить — просто войдите
              снова. Потом театр удалит кабинет (не позже 30 дней с запроса): имя, почту, пароль,
              привязку Яндекс ID и бонусы. Билеты и чеки по уже оплаченным заказам театр хранит, как
              требует закон. Остаток подарочных сертификатов не сгорает — он останется за кодом
              сертификата.
            </p>
            {keptNote}
            {error && (
              <p className={styles.securityError} role="alert">
                {error}
              </p>
            )}
            <div className={styles.securityActions}>
              <Button variant="danger" isPending={busy} onPress={() => void send('POST')}>
                {busy ? 'Удаляем…' : 'Удалить кабинет'}
              </Button>
              <Button variant="ghost" onPress={() => setConfirm(false)}>
                Отмена
              </Button>
            </div>
          </div>
        )}
        {status && error && (
          <p className={styles.securityError} role="alert">
            {error}
          </p>
        )}
      </dd>
    </div>
  )
}
