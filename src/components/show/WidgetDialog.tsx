'use client'

import { buttonVariants } from '@heroui/styles'
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from 'react-aria-components'

import { TicketIcon } from '../ui/TicketIcon'
import { attributedWidgetUrl } from './widget-attribution'
import styles from './WidgetDialog.module.css'

/**
 * «Купить билет» для показа с продажей через виджет билетной системы (CMS «Виджет по ссылке»):
 * окно с виджетом поверх страницы. Диалог react-aria: фокус внутри, Escape закрывает.
 */
export function WidgetDialog({ url, title }: { url: string; title: string }) {
  return (
    <DialogTrigger>
      <Button className={buttonVariants({ fullWidth: true, size: 'lg', className: styles.buy })}>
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
                <WidgetFrame url={url} title={title} onClose={close} />
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  )
}

const TC_ORIGIN = /^https:\/\/([\w-]+\.)*ticketscloud\.(com|ru|org)$/

/**
 * Окно виджета. Адрес собирается при открытии — с ym-uid и UTM (attributedWidgetUrl), как у
 * tcwidget.js. Сообщения виджета (только с доменов Ticketscloud): `getDomain` — ответить адресом
 * сайта, `closeBooking` — крестик внутри виджета закрывает наше окно.
 */
function WidgetFrame({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const [src] = useState(() => attributedWidgetUrl(url))
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!TC_ORIGIN.test(event.origin) || event.source !== frame.current?.contentWindow) return
      let data: { action?: unknown } | null = null
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
      } catch {
        return
      }
      if (data?.action === 'getDomain')
        frame.current?.contentWindow?.postMessage(
          JSON.stringify({ action: 'setDomain', domain: window.location.hostname }),
          event.origin,
        )
      else if (data?.action === 'closeBooking') onClose()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onClose])

  return (
    <iframe
      ref={frame}
      src={src}
      title={`Покупка билетов: ${title}`}
      className={styles.frame}
      allow="payment"
      // Виджет чужой: скрипты, формы и окна оплаты разрешены, но увести саму страницу
      // театра на другой адрес (top-navigation) он не может.
      sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="strict-origin-when-cross-origin"
    />
  )
}
