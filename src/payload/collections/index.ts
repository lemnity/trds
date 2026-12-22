import { AdminMfa, AdminMfaRecoveryCodes } from './AdminMfa'
import { AdminUsers } from './AdminUsers'
import { Archive } from './Archive'
import { Documents } from './Documents'
import { Media } from './Media'
import { News } from './News'
import { Pages } from './Pages'
import { Partners } from './Partners'
import { People } from './People'
import { Performances } from './Performances'
import { Reviews } from './Reviews'
import { SeatPriceTemplates } from './SeatPriceTemplates'
import { Shows } from './Shows'
import { TicketTypes } from './TicketTypes'
import { Venues } from './Venues'

import type { CollectionConfig, Field } from 'payload'

const BULK_BAR = '/payload/components/list/ListBulkBar#ListBulkBar'
const LIST_SEARCH = '/payload/components/list/ListSearch#ListSearch'
const BOOL_CELL = '/payload/components/list/BoolCell#BoolCell'

/**
 * Колонки-галочки в списках («Премьера», «Показывать на слайде»…): «да» заметно, «нет» — тихо.
 * Обходит строки, сворачиваемые блоки и вкладки без имени — их поля тоже бывают колонками.
 */
const withBoolCells = (fields: Field[]): Field[] =>
  fields.map((f) => {
    if (f.type === 'checkbox' && !f.admin?.components?.Cell) {
      return {
        ...f,
        admin: { ...f.admin, components: { ...f.admin?.components, Cell: BOOL_CELL } },
      }
    }
    if ((f.type === 'row' || f.type === 'collapsible') && f.fields) {
      return { ...f, fields: withBoolCells(f.fields) }
    }
    if (f.type === 'tabs') {
      return {
        ...f,
        tabs: f.tabs.map((t) =>
          'name' in t && t.name ? t : { ...t, fields: withBoolCells(t.fields) },
        ),
      }
    }
    return f
  })

/**
 * Действия с отмеченными строками («Редактировать», «Удалить»…) — над таблицей списка, видны
 * всегда. У «Показов» они в ряду с вкладками «Предстоящие / Прошедшие» (PerformancesListTabs).
 */
const withListDefaults = (c: CollectionConfig): CollectionConfig => ({
  ...c,
  fields: withBoolCells(c.fields),
  admin: {
    ...c.admin,
    components: {
      ...c.admin?.components,
      // Поиск — в верхней строке (ListSearch); у «Показов» действия в ряду с вкладками.
      beforeListTable: [
        LIST_SEARCH,
        ...(c.admin?.components?.beforeListTable ?? []),
        ...(c === Performances ? [] : [BULK_BAR]),
      ],
    },
  },
})

/** Порядок — порядок в меню админки внутри групп. */
export const collections = [
  Shows,
  Performances,
  Archive,
  Venues,
  SeatPriceTemplates,
  TicketTypes,
  People,
  News,
  Reviews,
  Partners,
  Pages,
  Documents,
  Media,
  AdminUsers,
  AdminMfa,
  AdminMfaRecoveryCodes,
].map(withListDefaults)
