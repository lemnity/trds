'use client'

import type { DefaultCellComponentProps } from 'payload'

import styles from './boolCell.module.css'

/** Ячейка «да / нет» в списках: «да» — тёмная плашка с галочкой, «нет» — серый текст. */
export function BoolCell({ cellData }: DefaultCellComponentProps) {
  return cellData ? (
    <span className={`${styles.bool} ${styles.yes}`}>да</span>
  ) : (
    <span className={`${styles.bool} ${styles.no}`}>нет</span>
  )
}
