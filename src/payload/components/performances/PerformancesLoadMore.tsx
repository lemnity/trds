'use client'

import { Button, useListQuery } from '@payloadcms/ui'

import { nextLimit } from './listQuery'
import styles from './performancesList.module.css'

/** Под таблицей «Показов» вместо страниц: «Загрузить ещё» — следующие 20 строк в том же списке. */
export function PerformancesLoadMore() {
  const { data, query, refineListData } = useListQuery()
  const shown = data?.docs.length ?? 0
  const total = data?.totalDocs ?? 0
  if (total === 0) return null
  return (
    <div className={styles.more}>
      <p className={styles.count}>
        Показано {shown} из {total}
      </p>
      {shown < total && (
        <Button
          buttonStyle="secondary"
          margin={false}
          onClick={() => void refineListData({ limit: nextLimit(query.limit), page: 1 })}
        >
          Загрузить ещё
        </Button>
      )}
    </div>
  )
}
