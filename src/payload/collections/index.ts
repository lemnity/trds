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

import type { CollectionConfig } from 'payload'

const BULK_BAR = '/payload/components/list/ListBulkBar#ListBulkBar'

/**
 * Действия с отмеченными строками («Редактировать», «Удалить»…) — над таблицей списка, видны
 * всегда. У «Показов» они в ряду с вкладками «Предстоящие / Прошедшие» (PerformancesListTabs).
 */
const withBulkBar = (c: CollectionConfig): CollectionConfig =>
  c === Performances
    ? c
    : {
        ...c,
        admin: {
          ...c.admin,
          components: {
            ...c.admin?.components,
            beforeListTable: [...(c.admin?.components?.beforeListTable ?? []), BULK_BAR],
          },
        },
      }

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
].map(withBulkBar)
