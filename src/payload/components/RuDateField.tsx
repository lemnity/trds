'use client'

import { DateTimeField } from '@payloadcms/ui'
import type { DateFieldClientProps } from 'payload'

/**
 * Поле даты Payload с понятным календарём: прошедшие дни приглушены (класс turdus-day--past,
 * стили — src/app/(payload)/custom.scss), колонка времени подписана «Время». Функцию классов
 * дня нельзя передать из серверного конфига (не сериализуется), поэтому — обёртка в браузере.
 * Подключение: admin.components.Field = RU_DATE_FIELD (src/payload/fields.ts).
 */
export function RuDateField(props: DateFieldClientProps) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const { admin } = props.field
  // Тип date — объединение вариантов Payload; нам нужны только overrides.
  const date = (admin?.date ?? {}) as { overrides?: Record<string, unknown> } & Record<
    string,
    unknown
  >
  const field: DateFieldClientProps['field'] = {
    ...props.field,
    admin: {
      ...admin,
      date: {
        ...date,
        overrides: {
          ...date.overrides,
          timeCaption: 'Время',
          dayClassName: (day: Date) => (day < today ? 'turdus-day--past' : ''),
        },
      },
    } as DateFieldClientProps['field']['admin'],
  }
  return <DateTimeField {...props} field={field} />
}
