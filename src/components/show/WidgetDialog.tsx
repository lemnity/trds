'use client'

import { buttonVariants } from '@heroui/styles'
import { Button, Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from 'react-aria-components'

import { TicketIcon } from '../ui/TicketIcon'
import styles from './WidgetDialog.module.css'

/**
 * «Купить билет» для показа с продажей через виджет билетной системы (CMS «Виджет по ссылке»):
 * окно с виджетом поверх страницы. Диалог react-aria: фокус внутри, Escape закрывает.
 */
export function WidgetDialog({ url, title }: { url: string; title: string }) {
  return (
    <DialogTrigger>
      <Button className={buttonVariants({ fullWidth: true })}>
        <TicketIcon /> Купить билет
      </Button>
      <ModalOverlay isDismissable className={styles.overlay}>
        <Modal className={styles.modal}>
          <Dialog className={styles.dialog} aria-label={`Билеты: ${title}`}>
            {({ close }) => (
              <>
                <div className={styles.head}>
                  <Heading slot="title" className={styles.title}>
                    {title}
                  </Heading>
                  <Button
                    className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                    onPress={close}
                  >
                    Закрыть
                  </Button>
                </div>
                <iframe
                  src={url}
                  title={`Покупка билетов: ${title}`}
                  className={styles.frame}
                  allow="payment"
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  )
}
