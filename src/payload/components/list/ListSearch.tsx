'use client'

import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

import { SearchFilter, useListQuery } from '@payloadcms/ui'

import styles from './listSearch.module.css'

/**
 * Поиск по списку — в верхней строке админки, напротив аватарки, и всегда на месте при прокрутке.
 * Логика та же, что у поля Payload (SearchFilter + handleSearchChange); его собственное поле на
 * широком экране скрыто (custom.scss), подсказка («Поиск: Название») берётся у него же.
 * На телефоне остаётся поле Payload над списком.
 */
const noSubscribe = () => () => {}
const headerSlot = () => document.querySelector<HTMLElement>('.app-header__actions')
const ownPlaceholder = () =>
  document.querySelector<HTMLInputElement>(
    '.template-default .collection-list .search-filter__input',
  )?.placeholder || 'Поиск'

export function ListSearch() {
  const { handleSearchChange, query } = useListQuery()
  // Шапка и поле Payload уже в DOM при гидратации; на сервере портала нет.
  const target = useSyncExternalStore(noSubscribe, headerSlot, () => null)
  const label = useSyncExternalStore(noSubscribe, ownPlaceholder, () => 'Поиск')

  if (!target) return null
  return createPortal(
    <div className={styles.search} role="search">
      <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </svg>
      <SearchFilter
        handleChange={handleSearchChange}
        label={label}
        searchQueryParam={typeof query?.search === 'string' ? query.search : undefined}
      />
    </div>,
    target,
  )
}
