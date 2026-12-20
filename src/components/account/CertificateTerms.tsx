import Link from 'next/link'

import { CERTIFICATE_RULES } from '@/modules/loyalty'

import { formatDate, type LoyaltyCertificate } from './loyalty-view'

/** Страница правил сертификатов (раздел документов сайта). */
export const CERTIFICATE_RULES_HREF = '/documents/certificates'

/**
 * Условия при активации сертификата (решение театра после юридической проверки): срок, обмен
 * на наличные, разница на следующие покупки, согласие с правилами. Без состояния — покрыто тестом.
 */
export function CertificateActivationTerms({ className }: { className?: string }) {
  return (
    <p className={className}>
      После активации сертификат действует до даты, указанной на нём, или{' '}
      {CERTIFICATE_RULES.lifetimeDays} дней, если дата не указана. Его нельзя обменять на наличные.
      Если билеты стоят меньше номинала, разница остаётся на сертификате для следующих покупок.
      Активируя сертификат, вы принимаете{' '}
      <Link href={CERTIFICATE_RULES_HREF}>Правила использования подарочных сертификатов</Link>.
    </p>
  )
}

/**
 * Общий текст под сертификатами кабинета: сертификат — предоплата, остаток — до конца срока,
 * неиспользованную сумму можно вернуть по заявлению (ЗоЗПП ст. 32). Если сертификат один — его
 * срок прямо в тексте; если несколько — срок у каждого в его строке, а здесь ссылка на неё.
 */
export function CertificateTerms({
  certificates,
  email,
  className,
}: {
  certificates: readonly Pick<LoyaltyCertificate, 'expiresAt'>[]
  /** Почта театра для заявлений — из контактов сайта. */
  email: string
  className?: string
}) {
  if (certificates.length === 0) return null
  const until =
    certificates.length === 1
      ? formatDate(certificates[0]!.expiresAt)
      : 'окончания срока, указанного у каждого сертификата'
  return (
    <p className={className}>
      Сертификат — это предоплата за билеты, а не деньги: им можно оплатить до 100&nbsp;% стоимости
      билетов, сервисный сбор оплачивается картой, а остаток остаётся на сертификате до {until}.
      Если решите не пользоваться сертификатом, неиспользованную сумму можно вернуть по заявлению на{' '}
      <a href={`mailto:${email}`}>{email}</a> —{' '}
      <Link href={CERTIFICATE_RULES_HREF}>Правила сертификатов</Link>.
    </p>
  )
}
