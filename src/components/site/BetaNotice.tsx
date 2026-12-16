'use client'

import { buttonVariants } from '@heroui/styles'
import { useState, useSyncExternalStore } from 'react'
import { Button, Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'

import { SUPPORT_EMAIL } from '@/modules/support'

import styles from './BetaNotice.module.css'

const SEEN_KEY = 'turdus:beta-notice-seen'

const noopSubscribe = () => () => {}

const readSeen = () => {
  try {
    return Boolean(sessionStorage.getItem(SEEN_KEY))
  } catch {
    return false
  }
}

/**
 * Предупреждение на главной: сайт в бета-версии. Показывается один раз за сессию браузера
 * (sessionStorage); «Помощь» — письмо разработчику
 * (адрес техподдержки) с готовой темой.
 */
export function BetaNotice() {
  // На сервере окна нет (snapshot «уже видел»), в браузере — по sessionStorage.
  const seenBefore = useSyncExternalStore(noopSubscribe, readSeen, () => true)
  const [dismissed, setDismissed] = useState(false)
  const isOpen = !seenBefore && !dismissed

  const onOpenChange = (open: boolean) => {
    if (open) return
    setDismissed(true)
    try {
      sessionStorage.setItem(SEEN_KEY, '1')
    } catch {
      // приватный режим — покажем снова, не страшно
    }
  }

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className={styles.betaOverlay}
    >
      <Modal className={styles.betaModal}>
        <Dialog className={styles.betaDialog}>
          {({ close }) => (
            <>
              <p className={styles.betaKicker}>Бета-версия</p>
              <Heading slot="title" className={styles.betaTitle}>
                Сайт работает в тестовом режиме
              </Heading>
              <p className={styles.betaText}>
                Мы ещё дорабатываем новый сайт, поэтому многие функции могут работать неправильно.
                Если что-то пошло не так — напишите нам, поможем.
              </p>
              <div className={styles.betaActions}>
                <Button className={buttonVariants({ variant: 'primary' })} onPress={close}>
                  Понятно, продолжить
                </Button>
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Помощь: проблема на сайте')}`}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  Помощь
                </a>
              </div>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
