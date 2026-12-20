import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  CertificateActivationTerms,
  CertificateTerms,
} from '../../src/components/account/CertificateTerms'
import { CheckoutCertificate } from '../../src/components/checkout/CheckoutBonus'
import {
  certificateStatusText,
  certificatesKeptOnDeletion,
} from '../../src/components/account/loyalty-view'
import { contacts, legalDocuments } from '../../src/modules/content'

/**
 * Тексты о сертификате в кабинете и при активации — дословно, как решил театр после
 * юридической проверки: сертификат — предоплата, остаток — на следующие билеты, по заявлению
 * неиспользованная сумма возвращается деньгами. Ссылка — на правила сертификатов.
 */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|[\u00a0\u202f]/g, ' ')
    .replace(/&quot;/g, '"')

const cert = (expiresAt: string) => ({
  serial: 'С-000001',
  last4: 'ABCD',
  amountKopecks: 300_000,
  remainingKopecks: 100_000,
  activatedAt: '2026-12-01T10:00:00.000Z',
  expiresAt,
})

describe('certificate texts', () => {
  it('activation form: lifetime from CERTIFICATE_RULES, no cash, rest stays, link to the rules', () => {
    const html = renderToStaticMarkup(createElement(CertificateActivationTerms))
    expect(text(html)).toBe(
      'После активации сертификат действует до даты, указанной на нём, или 365 дней, если дата не указана. Его нельзя обменять на наличные. Если билеты стоят меньше номинала, разница остаётся на сертификате для следующих покупок. Активируя сертификат, вы принимаете Правила использования подарочных сертификатов.',
    )
    expect(html).toContain(
      '<a href="/documents/certificates">Правила использования подарочных сертификатов</a>',
    )
  })

  it('cabinet: one certificate — its date in the text; the theatre email from contacts', () => {
    const html = renderToStaticMarkup(
      createElement(CertificateTerms, {
        certificates: [cert('2027-12-01T12:00:00.000Z')],
        email: contacts.email,
      }),
    )
    expect(text(html)).toBe(
      'Сертификат — это предоплата за билеты, а не деньги: им можно оплатить до 100 % стоимости билетов, сервисный сбор оплачивается картой, а остаток остаётся на сертификате до 01.12.2027. Если решите не пользоваться сертификатом, неиспользованную сумму можно вернуть по заявлению на rechevik@inbox.ru — Правила сертификатов.',
    )
    expect(html).toContain(`href="mailto:${contacts.email}"`)
    expect(html).toContain('<a href="/documents/certificates">Правила сертификатов</a>')
  })

  it('cabinet: several certificates — the common text once, each term in its own line', () => {
    const certificates = [cert('2027-12-01T12:00:00.000Z'), cert('2027-06-01T12:00:00.000Z')]
    const html = text(
      renderToStaticMarkup(createElement(CertificateTerms, { certificates, email: 'x@y.ru' })),
    )
    expect(html.match(/предоплата/g)).toHaveLength(1)
    expect(html).toContain('до окончания срока, указанного у каждого сертификата.')
    expect(certificates.map((c) => certificateStatusText(c).replace(/\u00a0/g, ' '))).toEqual([
      'Остаток 1 000 ₽ можно потратить на следующие билеты до 01.12.2027',
      'Остаток 1 000 ₽ можно потратить на следующие билеты до 01.06.2027',
    ])
    expect(
      renderToStaticMarkup(createElement(CertificateTerms, { certificates: [], email: 'x' })),
    ).toBe('')
  })

  it('a certificate with a refund claim says so instead of the term; deletion keeps the claim', () => {
    const c = { ...cert('2026-12-01T12:00:00.000Z'), expired: true, refundRequested: true }
    expect(certificateStatusText(c)).toBe('Подано заявление на возврат остатка')
    expect(certificatesKeptOnDeletion([c])).toHaveLength(1)
    expect(certificatesKeptOnDeletion([{ ...c, refundRequested: false }])).toHaveLength(0)
    expect(
      certificateStatusText({
        ...c,
        refundRequested: false,
        cashRefunded: true,
        remainingKopecks: 0,
      }),
    ).toBe('Остаток возвращён деньгами по заявлению')
  })

  it('the cabinet uses both texts; the rules page exists as a legal document', async () => {
    const section = await readFile('src/components/account/CertificateSection.tsx', 'utf8')
    expect(section).toContain('<CertificateActivationTerms')
    expect(section).toContain('<CertificateTerms')
    const page = await readFile('src/app/(frontend)/account/page.tsx', 'utf8')
    expect(page).toContain('<CertificateSection email={contacts.email} />')
    expect(legalDocuments.map((d) => d.slug)).toContain('certificates')
  })

  it('checkout says why a claimed certificate cannot pay', async () => {
    const html = renderToStaticMarkup(
      createElement(CheckoutCertificate, {
        account: {
          status: 'ready',
          balanceKopecks: 0,
          certificateBalanceKopecks: 0,
          certificateRefundRequested: true,
          demo: false,
        },
        certificate: { spentKopecks: 0, maxKopecks: 0 },
        isSelected: false,
        onChange: () => {},
      }),
    )
    expect(html).toContain('Подано заявление на возврат остатка')
    expect(html).not.toContain('Оплатить сертификатом')
  })
})
