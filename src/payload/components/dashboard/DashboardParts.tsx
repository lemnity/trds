'use client'

import { useAuth, useConfig } from '@payloadcms/ui'
import Link from 'next/link'

import { MENU } from '../AdminNav'
import { dashboardGroups, otherCollections, quickActions, type Viewer } from './menuModel'
import styles from './dashboard.module.css'

/*
 * Быстрые действия и разделы стартовой страницы. Клиентские: права и роль — из useAuth, как в
 * AdminNav, чтобы стартовая и меню показывали одно и то же.
 */

/** Частые действия — крупные кнопки наверху. */
export function DashboardActions() {
  const { user, permissions } = useAuth<NonNullable<Viewer>>()
  const { config } = useConfig()
  const actions = quickActions({ admin: config.routes.admin, user, perms: permissions })
  if (actions.length === 0) return null
  return (
    <section className={styles.block} aria-labelledby="dash-actions">
      <h2 id="dash-actions" className={styles.blockTitle}>
        Частые действия
      </h2>
      <ul className={styles.actions}>
        {actions.map((a) => (
          <li key={a.key}>
            <Link href={a.href} className={styles.action}>
              <span className={styles.actionLabel}>{a.label}</span>
              <span className={styles.actionHint}>{a.hint}</span>
              <span className={styles.actionArrow} aria-hidden="true">
                →
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Все разделы в группах меню, с пояснением и «Создать». */
export function DashboardSections() {
  const { user, permissions } = useAuth<NonNullable<Viewer>>()
  const { config } = useConfig()
  const groups = dashboardGroups(MENU, {
    admin: config.routes.admin,
    user,
    perms: permissions,
    other: otherCollections(MENU, config.collections, permissions),
  })

  return (
    <>
      {groups.map((g, gi) => (
        <section key={g.label} className={styles.block} aria-labelledby={`dash-group-${gi}`}>
          <h2 id={`dash-group-${gi}`} className={styles.blockTitle}>
            {g.label}
          </h2>
          <ul className={styles.cards}>
            {g.links.map((l) => (
              <li key={l.key} className={styles.card}>
                <Link href={l.href} className={styles.cardMain}>
                  <span className={styles.cardTitle}>{l.label}</span>
                  {l.description && <span className={styles.cardText}>{l.description}</span>}
                </Link>
                {l.createHref && (
                  <Link
                    href={l.createHref}
                    className={styles.cardCreate}
                    aria-label={`Создать: ${l.label}`}
                  >
                    <span aria-hidden="true">+</span> Создать
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
