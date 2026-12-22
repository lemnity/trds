'use client'

import { ListSelection, useAuth, useConfig, useListQuery, useSelection } from '@payloadcms/ui'

import styles from './listBulkBar.module.css'

/**
 * Действия с отмеченными строками — в ряду над таблицей и видны всегда: пока ничего не отмечено,
 * те же кнопки-иконки неактивны и подсказка «Отметьте строки»; отметили — работает панель Payload
 * (подтверждения, «Выбрать все», права на удаление — её же). Копия в шапке списка скрыта, вид кнопок
 * и облачка с названием при наведении — в custom.scss (.list-selection).
 */
export function ListBulkBar() {
  const { count } = useSelection()
  const { collectionSlug } = useListQuery()
  const { getEntityConfig } = useConfig()
  const { permissions } = useAuth()
  const collection = getEntityConfig({ collectionSlug })
  if (!collection || !('slug' in collection)) return null
  // У «Показов» панель в ряду с вкладками; в остальных разделах — в строке заголовка, справа.
  const bar = collection.slug === 'performances' ? styles.bar : `${styles.bar} ${styles.inHeader}`

  if (count > 0) {
    const plural = collection.labels?.plural
    return (
      <div className={bar}>
        <ListSelection
          collectionConfig={collection}
          label={typeof plural === 'string' ? plural : collection.slug}
        />
      </div>
    )
  }

  const drafts = Boolean(
    collection.versions && typeof collection.versions === 'object' && collection.versions.drafts,
  )
  const canUpdate = Boolean(permissions?.collections?.[collection.slug]?.update)
  const canDelete = Boolean(permissions?.collections?.[collection.slug]?.delete)
  if (!canUpdate && !canDelete) return null
  const actions = [
    canUpdate && 'Редактировать',
    canUpdate && drafts && 'Публиковать',
    canUpdate && drafts && 'Отменить публикацию',
  ].filter((a): a is string => Boolean(a))

  // Разметка как у ListSelection Payload — чтобы неактивная панель выглядела точно так же.
  return (
    <div className={`${bar} ${styles.idle}`}>
      <div className="list-selection">
        <span>Отметьте строки</span>
        <div className="list-selection__actions">
          {actions.map((label) => (
            <button
              key={label}
              type="button"
              className="btn list-selection__button"
              aria-label={label}
              disabled
            >
              {label}
            </button>
          ))}
          {canDelete && (
            <button
              type="button"
              className="btn list-selection__button delete-documents__toggle"
              aria-label="Удалить"
              disabled
            >
              Удалить
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
