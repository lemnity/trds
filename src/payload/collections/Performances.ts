import type { CollectionBeforeValidateHook, CollectionConfig } from 'payload'

import { HALL_PLAN_OPTIONS, validateSeatPricing } from '@/modules/seating'
import { THEATRE_TIME_ZONE, isWidgetUrl } from '@/modules/shows'

import { contentAccess, fieldTheatreAdmins, theatreAdmins } from '../access/roles'
import { RU_DATE_FIELD, RU_DATE_TIME, codeField } from '../fields'
import {
  PERFORMANCES_SLUG,
  TICKET_TYPES_SLUG,
  guardPerformanceDelete,
  syncPerformanceSeating,
} from '../hooks/inventorySync'
import { keepPerformanceCancellation } from '../hooks/performanceCancellation'
import { setPerformanceTitle } from '../hooks/performanceTitle'

const dayTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: THEATRE_TIME_ZONE,
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Ключ показа по умолчанию: «guests-1101-1800» (адрес спектакля, дата и время театра). */
const defaultCode: CollectionBeforeValidateHook = async ({ data, req, operation }) => {
  if (operation !== 'create' || !data || data.code || !data.show || !data.startsAt) return data
  const show = await req.payload.findByID({
    collection: 'shows',
    id: data.show as number,
    depth: 0,
    draft: true,
    overrideAccess: true,
    req,
  })
  const parts = Object.fromEntries(
    dayTime.formatToParts(new Date(data.startsAt as string)).map((p) => [p.type, p.value]),
  )
  return {
    ...data,
    code: `${show.slug}-${parts.month}${parts.day}-${parts.hour}${parts.minute}`,
  }
}

/**
 * Показы (T-021). Дата хранится в UTC, на сайте — время театра. Редактор ставит спектакль,
 * площадку и дату; окно продаж, схему зала и цены мест — только администратор театра.
 * Цены и квоты категорий — коллекция «Категории билетов».
 */
export const Performances: CollectionConfig = {
  slug: PERFORMANCES_SLUG,
  labels: { singular: 'Показ', plural: 'Показы' },
  admin: {
    group: 'Афиша',
    useAsTitle: 'title',
    defaultColumns: ['title', 'startsAt', 'venue', '_status'],
    // По 20 строк; вместо страниц — «Загрузить ещё», сверху вкладки «Предстоящие / Прошедшие».
    pagination: { defaultLimit: 20, limits: [20] },
    components: {
      beforeListTable: [
        '/payload/components/performances/PerformancesListTabs#PerformancesListTabs',
      ],
      afterListTable: [
        '/payload/components/performances/PerformancesLoadMore#PerformancesLoadMore',
      ],
    },
  },
  access: { ...contentAccess, delete: theatreAdmins },
  versions: { drafts: true, maxPerDoc: 30 },
  defaultSort: 'startsAt',
  hooks: {
    beforeValidate: [defaultCode],
    beforeChange: [setPerformanceTitle, keepPerformanceCancellation],
    afterChange: [syncPerformanceSeating()],
    beforeDelete: [guardPerformanceDelete()],
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      label: 'Название',
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'Собирается само: спектакль · дата и время · площадка.',
        // В списке — только спектакль: дата и площадка стоят своими колонками.
        components: {
          Cell: '/payload/components/performances/PerformanceTitleCell#PerformanceTitleCell',
        },
      },
    },
    {
      name: 'readiness',
      type: 'ui',
      admin: {
        position: 'sidebar',
        components: { Field: '/payload/components/performances/ReadinessPanel#ReadinessPanel' },
      },
    },
    codeField('Не меняется: на него ссылаются заказы и билеты. Пусто — заполнится сам.', {
      required: false,
      immutable: true,
    }),
    { name: 'show', type: 'relationship', relationTo: 'shows', label: 'Спектакль', required: true },
    {
      name: 'venue',
      type: 'relationship',
      relationTo: 'venues',
      label: 'Площадка',
      required: true,
    },
    {
      name: 'startsAt',
      type: 'date',
      label: 'Начало',
      required: true,
      index: true,
      admin: {
        date: RU_DATE_TIME,
        components: RU_DATE_FIELD,
        description: 'Время — екатеринбургское (часовой пояс браузера должен совпадать).',
      },
    },
    {
      name: 'saleMode',
      type: 'radio',
      label: 'Как продаём билеты',
      defaultValue: 'site',
      options: [
        { label: 'Продажа на сайте', value: 'site' },
        { label: 'Виджет по ссылке', value: 'widget' },
      ],
      admin: {
        layout: 'horizontal',
        description:
          '«Виджет по ссылке» — кнопка «Купить билет» на сайте откроет окно с виджетом билетной системы; схема зала и категории не нужны.',
      },
    },
    {
      name: 'widgetUrl',
      type: 'text',
      label: 'Ссылка на виджет',
      validate: (
        value: string | null | undefined,
        { siblingData }: { siblingData?: { saleMode?: string | null } },
      ) => {
        if (siblingData?.saleMode !== 'widget') return true
        if (!value?.trim()) return 'Вставьте ссылку на виджет'
        return isWidgetUrl(value) || 'Нужна ссылка, начинающаяся с https://'
      },
      admin: {
        condition: (_, siblingData) => siblingData?.saleMode === 'widget',
        placeholder: 'https://…',
        description: 'Адрес виджета продажи билетов на этот показ (из билетной системы).',
      },
    },
    {
      name: 'seating',
      type: 'group',
      label: 'Схема зала и цены мест',
      access: { create: fieldTheatreAdmins, update: fieldTheatreAdmins },
      admin: {
        condition: (data) => data?.saleMode !== 'widget',
        description:
          'Выберите площадку — появится её зал. Выделите места и назначьте им ценовую зону. Только администратор театра.',
      },
      fields: [
        {
          name: 'planId',
          type: 'select',
          label: 'Схема',
          options: HALL_PLAN_OPTIONS,
          admin: {
            description: 'Подставляется из площадки. Пусто — продажа по категориям без мест.',
          },
        },
        {
          name: 'pricesPlaceholder',
          type: 'checkbox',
          label: 'Цены не утверждены театром (на сайте — «предварительно»)',
        },
        {
          name: 'pricing',
          type: 'json',
          label: 'Цены по схеме зала',
          validate: (
            value: unknown,
            { siblingData }: { siblingData?: { planId?: string | null } },
          ) => validateSeatPricing(value, siblingData?.planId),
          admin: {
            components: {
              Field: {
                path: '/payload/components/seating/SeatPricingField#SeatPricingField',
                clientProps: {
                  planPath: 'seating.planId',
                  venuePath: 'venue',
                  closedPath: 'seating.unavailableSeatIds',
                  templates: true,
                },
              },
            },
          },
        },
        {
          name: 'unavailableSeatIds',
          type: 'text',
          hasMany: true,
          label: 'Закрытые места',
          admin: {
            hidden: true,
            description: 'Отмечаются на схеме: «Закрыть с продажи».',
          },
        },
      ],
    },
    {
      // Вместимость показа без схемы зала (раньше — у спектакля: зависит от площадки, а не от
      // спектакля). Даёт кнопку «Добавить входной билет на N мест» (CategoriesHint).
      name: 'entrySeats',
      type: 'number',
      label: 'Мест на показ (без схемы зала)',
      min: 1,
      access: { create: fieldTheatreAdmins, update: fieldTheatreAdmins },
      validate: (value: number | null | undefined) =>
        value == null || Number.isInteger(value) || 'Укажите целое число',
      admin: {
        step: 1,
        condition: (data) => data?.saleMode !== 'widget' && !data?.seating?.planId,
        description:
          'Сколько зрителей вмещает площадка на этом показе. Ниже появится кнопка «Добавить входной билет» на это число мест; цену задаёте в билете.',
      },
    },
    {
      name: 'ticketTypesHint',
      type: 'ui',
      admin: {
        condition: (data) => data?.saleMode !== 'widget',
        components: { Field: '/payload/components/tickets/CategoriesHint#CategoriesHint' },
      },
    },
    {
      name: 'ticketTypes',
      type: 'join',
      collection: TICKET_TYPES_SLUG,
      on: 'performance',
      label: 'Билеты (категории)',
      admin: {
        allowCreate: true,
        defaultColumns: ['title', 'priceKopecks', 'capacity'],
        condition: (data) => data?.saleMode !== 'widget',
      },
    },
    {
      type: 'collapsible',
      label: 'Продажи',
      admin: {
        description:
          'Только администратор театра. Вместимость нельзя поставить ниже уже проданного и забронированного — сохранение будет отклонено.',
      },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'salesStartAt',
              type: 'date',
              label: 'Продажи с',
              access: { create: fieldTheatreAdmins, update: fieldTheatreAdmins },
              admin: { date: RU_DATE_TIME, components: RU_DATE_FIELD },
            },
            {
              name: 'salesEndAt',
              type: 'date',
              label: 'Продажи до',
              access: { create: fieldTheatreAdmins, update: fieldTheatreAdmins },
              admin: {
                date: RU_DATE_TIME,
                components: RU_DATE_FIELD,
                description: 'Пусто — до начала показа.',
              },
            },
          ],
        },
      ],
    },
    // Отмена показа театром (ст. 52.1 Закона о культуре): ставит только действие «Отменить показ
    // и вернуть деньги всем» (администратор театра) — вместе с массовым возвратом. Руками поля не
    // правятся: отмену нельзя ни «снять» сохранением формы, ни поставить формой, API или
    // дублированием мимо очереди возвратов (хук keepPerformanceCancellation).
    {
      name: 'cancellation',
      type: 'group',
      label: 'Отмена показа',
      // Никто не пишет отмену через форму или API: только действие отмены (overrideAccess и флаг
      // контекста, writePerformanceCancellation) — вместе с очередью возвратов.
      access: { create: () => false, update: () => false },
      admin: {
        condition: (data) => data?.cancellation?.status === 'cancelled',
        description:
          'Показ снят с продажи, на сайте помечен «Отменён». Деньги возвращаются всем автоматически — прогресс ниже.',
      },
      fields: [
        {
          name: 'status',
          type: 'select',
          label: 'Статус показа',
          defaultValue: 'scheduled',
          options: [
            { label: 'Идёт по плану', value: 'scheduled' },
            { label: 'Показ отменён', value: 'cancelled' },
          ],
          admin: { readOnly: true },
        },
        {
          name: 'cancelledAt',
          type: 'date',
          label: 'Когда отменён',
          admin: { readOnly: true, date: RU_DATE_TIME, components: RU_DATE_FIELD },
        },
        {
          name: 'reason',
          type: 'text',
          label: 'Причина отмены (видна зрителям)',
          admin: { readOnly: true },
        },
        {
          name: 'publicNote',
          type: 'textarea',
          label: 'Текст для зрителей',
          admin: { readOnly: true },
        },
      ],
    },
    {
      name: 'cancellationPanel',
      type: 'ui',
      admin: {
        components: {
          Field: '/payload/components/performances/CancellationPanel#CancellationPanel',
        },
      },
    },
    // Другие даты этого спектакля: по строке «дата и время + площадка» → показы-черновики.
    {
      name: 'moreDates',
      type: 'ui',
      admin: { components: { Field: '/payload/components/performances/MoreDates#MoreDates' } },
    },
  ],
}
