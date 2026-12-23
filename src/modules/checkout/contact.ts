import { z } from 'zod'

export const PAYMENT_METHODS = ['card', 'sbp'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

const contactSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: 'Проверьте адрес электронной почты' })),
  payment: z.enum(PAYMENT_METHODS, { error: 'Выберите способ оплаты' }),
  consent: z.literal(true, { error: 'Нужно согласие на обработку персональных данных' }),
  rulesAccepted: z.literal(true, { error: 'Нужно согласиться с правилами продажи и возврата' }),
})

export type Contact = { email: string; payment: PaymentMethod }
type Field = 'email' | 'payment' | 'consent' | 'rulesAccepted'
export type ContactErrors = Partial<Record<Field, string>>
const FIELDS = new Set<string>(['email', 'payment', 'consent', 'rulesAccepted'])

/**
 * Покупатель указывает только email (docs/rules.md §4): на него приходят билеты и чек. Имя и телефон
 * не спрашиваем — заказ их не хранит, а лишние персональные данные не собираем (152-ФЗ ст. 5
 * ч. 5). Посторонние поля запроса (старые клиенты) отбрасываются схемой.
 */
export const parseContact = (
  input: unknown,
): { ok: true; contact: Contact } | { ok: false; errors: ContactErrors } => {
  const result = contactSchema.safeParse(input)
  if (result.success) {
    const { email, payment } = result.data
    return { ok: true, contact: { email, payment } }
  }
  const errors: ContactErrors = {}
  for (const issue of result.error.issues) {
    const field = String(issue.path[0])
    if (FIELDS.has(field) && !errors[field as Field]) errors[field as Field] = issue.message
  }
  return { ok: false, errors }
}
