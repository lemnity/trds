import {
  ValidationError,
  type CollectionBeforeValidateHook,
  type Field,
  type TextFieldSingleValidation,
} from 'payload'

import { personSlug } from '@/modules/people'
import { CAST_ROLE } from '@/modules/shows/types'

/**
 * Общие поля коллекций контента. Тексты — обычные строки (абзацы через пустую строку), без
 * HTML: сайт выводит их как текст, санитизация на границе CMS не нужна (docs/rules.md §4).
 */

/**
 * Дата и время в админке: react-datepicker разбирает ввод тем же форматом, что и показывает,
 * поэтому без displayFormat ручной ввод «15.03.2027 19:00» не принимался (формат по умолчанию — американский 12-часовой).
 */
export const RU_DATE_TIME = {
  pickerAppearance: 'dayAndTime',
  displayFormat: 'dd.MM.yyyy HH:mm',
  timeFormat: 'HH:mm',
  timeIntervals: 15,
} as const

/** Календарь с приглушёнными прошедшими днями и подписью «Время» (components/RuDateField). */
export const RU_DATE_FIELD = { Field: '/payload/components/RuDateField#RuDateField' } as const

/** Только дата (без времени): тот же русский формат отображения и ввода. */
export const RU_DATE_ONLY = {
  pickerAppearance: 'dayOnly',
  displayFormat: 'dd.MM.yyyy',
} as const

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const validSlug: TextFieldSingleValidation = (value) =>
  !value || SLUG_PATTERN.test(value) || 'Только латиница, цифры и дефис: «crime-punishment»'

/** Адрес страницы: латиница; пусто — из названия (транслитерация, как у людей театра). */
export const slugField = (from = 'title', label = 'Адрес страницы', base = '/shows'): Field => ({
  name: 'slug',
  type: 'text',
  label,
  unique: true,
  index: true,
  validate: validSlug,
  admin: {
    position: 'sidebar',
    description: `Часть адреса: ${base}/<адрес>. Пусто — заполнится из названия.`,
  },
  hooks: {
    beforeValidate: [
      ({ value, siblingData }) =>
        value || (typeof siblingData?.[from] === 'string' ? personSlug(siblingData[from]) : value),
    ],
  },
})

/** Стабильный ключ записи (id показа, площадки, категории) — на него ссылаются заказы. */
export const codeField = (
  description: string,
  { required = true, immutable = false }: { required?: boolean; immutable?: boolean } = {},
): Field => ({
  name: 'code',
  type: 'text',
  label: 'Ключ',
  required,
  unique: true,
  index: true,
  validate: validSlug,
  ...(immutable && { access: { update: () => false } }),
  admin: { position: 'sidebar', description },
})

/** Абзацы текста: пустая строка — новый абзац. */
export const paragraphsField = (name: string, label: string, required = false): Field => ({
  name,
  type: 'textarea',
  label,
  required,
  admin: { description: 'Новый абзац — через пустую строку.', rows: 8 },
})

/**
 * Изображение: файл из «Медиа» или временный адрес на CDN старого сайта (до переноса медиа,
 * T-024). Сайт берёт файл, если он есть.
 */
export const imageFields = (name: string, label: string, description?: string): Field[] => [
  {
    name,
    type: 'upload',
    relationTo: 'media',
    label,
    admin: description ? { description } : undefined,
  },
  {
    name: `${name}Url`,
    type: 'text',
    label: `${label}: адрес на старом сайте`,
    admin: {
      // Наследие переноса с Тильды: новые картинки загружают файлом, пустое поле не показываем.
      condition: (_, sibling) => Boolean(sibling?.[`${name}Url`]),
      description:
        'Только до загрузки файла в «Медиа»: https://static.tildacdn.com/… или /posters/…',
    },
    validate: (value: string | null | undefined) =>
      !value || /^(https:\/\/|\/)[^\s]+$/.test(value) || 'Адрес https://… или /путь',
  },
]

/**
 * Галерея: `<name>Files` — файлы из «Медиа»; `<name>` — прежние строки с адресами старого сайта.
 * В админке обе части показывает одна сетка миниатюр (components/gallery/GalleryField):
 * «Добавить фото» (сразу несколько), «Заменить», «Удалить». Сайт — сначала файлы, потом адреса.
 */
export const galleryField = (name = 'gallery', label = 'Фото'): Field[] => [
  {
    name: `${name}Files`,
    type: 'upload',
    relationTo: 'media',
    hasMany: true,
    label,
    admin: { components: { Field: '/payload/components/gallery/GalleryField#GalleryField' } },
  },
  {
    name,
    type: 'array',
    label: `${label} со старого сайта`,
    labels: { singular: 'Фото', plural: 'Фото' },
    admin: { hidden: true },
    fields: imageFields('image', 'Файл'),
  },
]

export const seoField: Field = {
  name: 'seo',
  type: 'group',
  label: 'SEO',
  fields: [
    { name: 'title', type: 'text', label: 'Заголовок для поиска', maxLength: 70 },
    { name: 'description', type: 'textarea', label: 'Описание для поиска', maxLength: 300 },
    { name: 'image', type: 'upload', relationTo: 'media', label: 'Картинка для ссылки' },
  ],
}

/** Заголовок строки: значение `field`, иначе имена из `people`, иначе «<fallback> 01». */
const rowLabel = (fallback: string, { field, people }: { field?: string; people?: string }) => ({
  RowLabel: {
    path: '/payload/components/FieldRowLabel#FieldRowLabel',
    clientProps: { field, people, fallback },
  },
})

const peopleField = (description: string): Field => ({
  name: 'people',
  type: 'relationship',
  relationTo: 'people',
  hasMany: true,
  required: true,
  label: 'Люди',
  admin: { description },
})

/**
 * Создатели: должность («Режиссёр», «Художник по свету») → люди.
 * Поле `credits` и вложенный `entries` — прежняя схема «Состава»; персонажи отсюда
 * перенесены в `cast` (миграция 20261124_cast_split), поле `character` видно только у старых записей.
 */
export const creditsField: Field = {
  name: 'credits',
  type: 'array',
  label: 'Создатели',
  labels: { singular: 'Должность', plural: 'Создатели' },
  admin: {
    description: 'Режиссёр, автор, художники, хореограф — на сайте идут первым блоком.',
    components: rowLabel('Должность', { field: 'role' }),
  },
  fields: [
    {
      name: 'role',
      type: 'text',
      label: 'Должность',
      required: true,
      admin: {
        placeholder: 'Например: Режиссёр',
        description: 'Так подпись будет выглядеть на странице спектакля.',
      },
    },
    {
      name: 'entries',
      type: 'array',
      label: 'Кто',
      labels: { singular: 'Человек', plural: 'Люди' },
      minRows: 1,
      admin: { components: rowLabel('Человек', { field: 'character', people: 'people' }) },
      fields: [
        {
          name: 'character',
          type: 'text',
          label: 'Персонаж',
          admin: {
            condition: (_, sibling) => Boolean(sibling?.character),
            description: 'Устарело: персонажей заводите в «Действующие лица и исполнители».',
          },
        },
        peopleField('Можно выбрать нескольких.'),
      ],
    },
  ],
}

/** Действующие лица: персонаж → исполнители (несколько — играют в очередь). */
export const castField: Field = {
  name: 'cast',
  type: 'array',
  label: CAST_ROLE,
  labels: { singular: 'Роль', plural: 'Роли' },
  admin: {
    description: 'На сайте идут после создателей, карточками с фото.',
    components: rowLabel('Роль', { field: 'character', people: 'people' }),
  },
  fields: [
    {
      name: 'character',
      type: 'text',
      label: 'Персонаж',
      admin: {
        placeholder: 'Например: Габи',
        description: 'Пусто — актёр без указания роли.',
      },
    },
    peopleField('Несколько человек — играют в очередь.'),
  ],
}

export const sortOrderField: Field = {
  name: 'sortOrder',
  type: 'number',
  label: 'Порядок',
  defaultValue: 0,
  admin: { position: 'sidebar', description: 'Меньше — выше в списке.' },
}

/**
 * Опубликовать без картинки нельзя: карточки, слайдер и ссылка в мессенджере без неё пустые.
 * Черновик сохраняется и без афиши.
 */
export const requireImageOnPublish =
  (collection: string, name: string, label: string): CollectionBeforeValidateHook =>
  ({ data, originalDoc, req }) => {
    const merged = { ...originalDoc, ...data }
    if (merged._status === 'published' && !merged[name] && !merged[`${name}Url`])
      throw new ValidationError(
        {
          collection,
          errors: [{ path: name, label, message: `${label}: загрузите файл или укажите адрес` }],
          req,
        },
        req.t,
      )
    return data
  }

/**
 * Кнопки «Назад» / «Далее» внизу каждой вкладки (TabNav): по форме из нескольких вкладок
 * можно пройти по порядку, не возвращаясь к заголовкам наверху. Поле ui — в БД не попадает.
 */
export const withTabNav = <T extends { label: string; fields: Field[] }>(tabs: T[]): T[] =>
  tabs.map((tab, index) => ({
    ...tab,
    fields: [
      ...tab.fields,
      {
        name: `tabNav${index}`,
        type: 'ui',
        admin: {
          components: {
            Field: {
              path: '/payload/components/TabNav#TabNav',
              clientProps: {
                index,
                ...(tabs[index - 1] && { prevLabel: tabs[index - 1]!.label }),
                ...(tabs[index + 1] && { nextLabel: tabs[index + 1]!.label }),
              },
            },
          },
        },
      } satisfies Field,
    ],
  }))
