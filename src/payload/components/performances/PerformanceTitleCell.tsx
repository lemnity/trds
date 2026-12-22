'use client'

import Link from 'next/link'

import { useConfig } from '@payloadcms/ui'
import type { DefaultCellComponentProps } from 'payload'

/**
 * Колонка «Название» в списке «Показов»: только спектакль. Дата и площадка — в своих колонках,
 * а в сохранённом названии («спектакль · дата · площадка») они остаются для поиска и ссылок.
 */
export function PerformanceTitleCell({ cellData, rowData, link }: DefaultCellComponentProps) {
  const {
    config: {
      routes: { admin },
    },
  } = useConfig()
  const full = typeof cellData === 'string' ? cellData : ''
  const name = full.split(' · ')[0] || `Показ ${String(rowData?.id ?? '')}`
  if (!link || rowData?.id == null) return <span>{name}</span>
  return <Link href={`${admin}/collections/performances/${rowData.id}`}>{name}</Link>
}
