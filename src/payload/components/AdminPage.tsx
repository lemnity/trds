import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import { redirect } from 'next/navigation'
import type { AdminViewServerProps } from 'payload'
import type { ReactNode } from 'react'

import { ADMIN_USERS_SLUG, activeStaff, hasRole, type StaffRole } from '../access/roles'
import ui from './adminUi.module.css'

/**
 * Обёртка своих разделов админки (канбан, сертификаты): стандартный шаблон Payload с меню и
 * проверка роли на сервере. Без нужной роли раздел не рендерится; API под ним закрыт отдельно
 * (src/payload/endpoints) — экран только удобство. Шапка (название и одна строка «зачем этот
 * экран») у всех разделов одинаковая; содержимое — в общей сетке adminUi.module.css.
 */
export function AdminPage({
  props,
  roles,
  path,
  title,
  description,
  children,
}: {
  props: AdminViewServerProps
  roles: readonly StaffRole[]
  /** Путь раздела внутри /admin — для возврата после входа. */
  path: string
  /** Название раздела — заголовок страницы. */
  title: string
  /** Одна строка простыми словами: для чего экран. */
  description?: ReactNode
  children: (ctx: { apiUrl: string }) => ReactNode
}) {
  const { initPageResult, params, searchParams } = props
  const { req } = initPageResult
  const { routes, serverURL } = req.payload.config
  const user = req.user as { collection?: string } | null
  if (!user || user.collection !== ADMIN_USERS_SLUG)
    redirect(`${routes.admin}/login?redirect=${encodeURIComponent(`${routes.admin}${path}`)}`)
  // Второй фактор не пройден — сначала экран MFA (права до него не действуют).
  if (!activeStaff(req)) redirect(`${routes.admin}/mfa`)
  const allowed = hasRole(req, roles)
  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={initPageResult.locale}
      params={params}
      payload={req.payload}
      permissions={initPageResult.permissions}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={initPageResult.visibleEntities}
    >
      <Gutter>
        <div className={ui.page}>
          <header className={ui.header}>
            <div className={ui.headerText}>
              <h1 className={ui.title}>{title}</h1>
              {description && <p className={ui.lead}>{description}</p>}
            </div>
          </header>
          {allowed ? (
            children({ apiUrl: `${serverURL}${routes.api}` })
          ) : (
            <p role="alert" className={ui.denied}>
              Раздел доступен администратору театра.
            </p>
          )}
        </div>
      </Gutter>
    </DefaultTemplate>
  )
}
