'use client'

import { Button } from '@heroui/react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import { endSession } from '../auth/session'
import styles from './Account.module.css'

type Status = { requestedAt: string; deleteAfter: string } | null

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Yekaterinburg',
  })

/**
 * «Удалить кабинет» в профиле (152-ФЗ ст. 21 ч. 5; решение заказчика 19.12.2026): после запроса
 * все сеансы закрываются; 30 дней можно войти и восстановить кабинет, потом его удаляет театр.
 */
export function AccountDeletion() {
  const [status, setStatus] = useState<Status | undefined>(undefined)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const router = useRouter()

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
            <p>
              Вы попросили удалить кабинет. Если не восстановить его до {day(status.deleteAfter)},
              театр удалит его вместе с бонусами.
            </p>
            <div className={styles.securityActions}>
              <Button isPending={busy} onPress={() => void send('DELETE')}>
                {busy ? 'Восстанавливаем…' : 'Восстановить кабинет'}
              </Button>
            </div>
          </div>
        ) : !confirm ? (
          <Button variant="ghost" size="sm" onPress={() => setConfirm(true)}>
            Удалить кабинет
          </Button>
        ) : (
          <div className={styles.securityForm} role="group" aria-label="Подтверждение удаления">
            <p>
              Кабинет закроется на всех устройствах. 30 дней его можно восстановить — просто войдите
              снова. Потом театр удалит кабинет: имя, почту, пароль, привязку Яндекс ID и бонусы.
              Билеты и чеки по уже оплаченным заказам театр хранит, как требует закон.
            </p>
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
