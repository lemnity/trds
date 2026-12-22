'use client'

import { Button, useListQuery } from '@payloadcms/ui'
import { useEffect } from 'react'

import { listQueryFor, modeOf, PERFORMANCES_PAGE, type PerformancesListMode } from './listQuery'
import { ListBulkBar } from '../list/ListBulkBar'
import styles from './performancesList.module.css'

const TABS: { mode: PerformancesListMode; label: string }[] = [
  { mode: 'upcoming', label: 'Предстоящие' },
  { mode: 'past', label: 'Прошедшие' },
  { mode: 'all', label: 'Все' },
]

/**
 * Над таблицей «Показов»: вкладки «Предстоящие / Прошедшие / Все», справа — действия с
 * отмеченными строками. Список открывается на предстоящих — ближайший показ первым.
 */
export function PerformancesListTabs() {
  const { query, refineListData } = useListQuery()
  const mode = modeOf(query.where)

  useEffect(() => {
    if (mode === null)
      void refineListData({
        ...listQueryFor('upcoming', new Date()),
        page: 1,
        limit: PERFORMANCES_PAGE,
      })
  }, [mode, refineListData])

  return (
    <div className={styles.row}>
      <div className={styles.tabs} role="group" aria-label="Какие показы показать">
        {TABS.map((tab) => (
          <Button
            key={tab.mode}
            buttonStyle={tab.mode === (mode ?? 'upcoming') ? 'primary' : 'secondary'}
            size="small"
            margin={false}
            aria-pressed={tab.mode === (mode ?? 'upcoming')}
            onClick={() =>
              void refineListData({
                ...listQueryFor(tab.mode, new Date()),
                page: 1,
                limit: PERFORMANCES_PAGE,
              })
            }
          >
            {tab.label}
          </Button>
        ))}
      </div>
      <ListBulkBar />
    </div>
  )
}
