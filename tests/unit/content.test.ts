import { describe, expect, it } from 'vitest'

import { aboutTheatre, legalDocuments, news, partners, reviews } from '../../src/modules/content'
import { demoShowsData } from '../../src/modules/shows'

describe('home content', () => {
  it('links news only to existing shows or internal pages', () => {
    const slugs = new Set(demoShowsData.shows.map((s) => s.slug))
    for (const item of news) {
      expect(item.href.startsWith('/'), item.id).toBe(true)
      const show = /^\/shows\/([^/?#]+)/.exec(item.href)?.[1]
      if (show) expect(slugs.has(show), item.id).toBe(true)
    }
  })

  it('uses unique news ids and partner names', () => {
    expect(new Set(news.map((n) => n.id)).size).toBe(news.length)
    expect(new Set(partners.map((p) => p.name)).size).toBe(partners.length)
  })

  it('has about text and photos for the about page', () => {
    expect(aboutTheatre.paragraphs.length).toBeGreaterThan(0)
    // Фото перенесены с Тильды в public/legacy: сайт не зависит от CDN старого сайта.
    expect(aboutTheatre.photos.every((u) => u.startsWith('/legacy/'))).toBe(true)
  })
})

describe('legalDocuments', () => {
  it('has unique, URL-safe slugs and titles for every footer document', () => {
    const slugs = legalDocuments.map((d) => d.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const doc of legalDocuments) {
      expect(doc.slug).toMatch(/^[a-z0-9-]+$/)
      expect(doc.title.length).toBeGreaterThan(0)
    }
  })

  it('names the policy as 152-ФЗ does (ст. 18.1), not «политика конфиденциальности»', () => {
    expect(legalDocuments.find((d) => d.slug === 'privacy')?.title).toBe(
      'Политика в отношении обработки персональных данных',
    )
  })

  it('has a separate health-data consent (152-ФЗ ст. 10) the refund form links to', async () => {
    expect(legalDocuments.find((d) => d.slug === 'health-data')).toEqual({
      slug: 'health-data',
      title: 'Согласие на обработку сведений о состоянии здоровья',
    })
    const { readFile } = await import('node:fs/promises')
    const form = await readFile('src/components/account/TicketRefund.tsx', 'utf8')
    expect(form).toContain('href="/documents/health-data"')
  })
})

describe('certificate rules document', () => {
  it('follows «Возврат и претензии» and has no invented text yet («Документ готовится»)', () => {
    const slugs = legalDocuments.map((d) => d.slug)
    expect(slugs.indexOf('certificates')).toBe(slugs.indexOf('refunds') + 1)
    expect(legalDocuments.find((d) => d.slug === 'certificates')).toEqual({
      slug: 'certificates',
      title: 'Правила использования подарочных сертификатов',
    })
  })

  it('stands right after refunds in the footer order', async () => {
    const { readFile } = await import('node:fs/promises')
    const footer = await readFile('src/components/site/SiteFooter.tsx', 'utf8')
    const order = footer.slice(
      footer.indexOf('DOC_PRIORITY = ['),
      footer.indexOf(']', footer.indexOf('DOC_PRIORITY = [')),
    )
    expect(order.indexOf("'certificates'")).toBeGreaterThan(order.indexOf("'refunds'"))
    expect(order.indexOf("'certificates'")).toBeLessThan(order.indexOf("'requisites'"))
  })
})

describe('reviews', () => {
  it('keeps every review attributed: unique id, non-empty quote, author and role', () => {
    expect(reviews.length).toBeGreaterThan(0)
    expect(new Set(reviews.map((r) => r.id)).size).toBe(reviews.length)
    for (const r of reviews) {
      expect(r.quote.trim().length).toBeGreaterThan(20)
      expect(r.author.trim()).not.toBe('')
      expect(r.role.trim()).not.toBe('')
    }
  })

  it('takes every pull-quote verbatim from its review', () => {
    for (const r of reviews) {
      expect(r.lead.length).toBeGreaterThan(10)
      expect(r.quote).toContain(r.lead)
    }
  })
})
