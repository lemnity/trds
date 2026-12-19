'use client'

import { useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import { RouterProvider } from 'react-aria-components'

import { rememberLandingUtm } from '@/components/show/widget-attribution'
import { COOKIE_CONSENT_CHANGE_EVENT } from '@/components/site/CookieConsent'

declare module 'react-aria-components' {
  interface RouterConfig {
    routerOptions: NonNullable<Parameters<ReturnType<typeof useRouter>['push']>[1]>
  }
}

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? ''

/**
 * Ссылки компонентов HeroUI (react-aria) переходят через роутер Next без перезагрузки,
 * а в атрибут href попадает префикс GitHub Pages (/trds).
 */
export function Providers({ children }: { children: ReactNode }) {
  const router = useRouter()
  // Метки рекламы со страницы входа — для привязки покупки в виджете Ticketscloud к Директу.
  // Пишутся только с согласием на аналитику: решение в баннере — повторная попытка (или стирание).
  useEffect(() => {
    rememberLandingUtm()
    const onConsent = () => rememberLandingUtm('')
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, onConsent)
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, onConsent)
  }, [])
  return (
    <RouterProvider
      navigate={(href, options) => router.push(href, options)}
      useHref={(href) => (href.startsWith('/') ? `${basePath}${href}` : href)}
    >
      {children}
    </RouterProvider>
  )
}
