import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  COOKIE_CONSENT_NAME,
  COOKIE_CONSENT_VERSION,
  serializeCookieConsent,
} from '@/modules/consent'
import { utmFromSearch, widgetUrlWithAttribution } from '@/modules/shows'

const TC =
  'https://ticketscloud.com/v1/widgets/common?event=6af6f3eb1a599ecdb0331450&token=t&lang=ru'

describe('Ticketscloud widget attribution (как tcwidget.js)', () => {
  it('reads only non-empty UTM tags', () => {
    expect(utmFromSearch('?utm_source=yandex&utm_medium=cpc&utm_term=&yclid=1&x=2')).toEqual({
      utm_source: 'yandex',
      utm_medium: 'cpc',
    })
  })

  it('adds the Metrika visitor id and UTM tags to the widget URL', () => {
    const url = new URL(
      widgetUrlWithAttribution(TC, {
        ymUid: '1733840000123456789',
        utm: { utm_source: 'yandex', utm_campaign: 'snow queen' },
      }),
    )
    expect(url.searchParams.get('event')).toBe('6af6f3eb1a599ecdb0331450')
    expect(url.searchParams.get('ym-uid')).toBe('1733840000123456789')
    expect(url.searchParams.get('utm_source')).toBe('yandex')
    expect(url.searchParams.get('utm_campaign')).toBe('snow queen')
  })

  it('keeps tags the editor put into the link and ignores a malformed ym-uid', () => {
    const url = new URL(
      widgetUrlWithAttribution(`${TC}&utm_source=site`, {
        ymUid: 'x"><script>',
        utm: { utm_source: 'yandex' },
      }),
    )
    expect(url.searchParams.get('utm_source')).toBe('site')
    expect(url.searchParams.has('ym-uid')).toBe(false)
  })

  it('leaves other ticket systems and broken links untouched', () => {
    const other = 'https://tickets.example.test/widget?event=42'
    expect(widgetUrlWithAttribution(other, { ymUid: '1', utm: { utm_source: 'y' } })).toBe(other)
    expect(widgetUrlWithAttribution('not a url', { ymUid: '1' })).toBe('not a url')
  })

  it('adds nothing without Metrika consent and without ads tags', () => {
    expect(widgetUrlWithAttribution(TC, { ymUid: null, utm: {} })).toBe(new URL(TC).toString())
  })
})

// Браузерная часть (components/show/widget-attribution): UTM в sessionStorage и ym-uid в виджет —
// только при действующем согласии на аналитику (баннер cookie).
describe('attribution in the browser follows the analytics consent', () => {
  const consentCookie = (analytics: boolean) =>
    `${COOKIE_CONSENT_NAME}=${serializeCookieConsent({
      version: COOKIE_CONSENT_VERSION,
      analytics,
      at: new Date('2026-12-01T10:00:00Z'),
    })}`

  const page = (cookie: string, search = '?utm_source=yandex&utm_campaign=winter') => {
    const storage = new Map<string, string>()
    vi.stubGlobal('document', { cookie })
    vi.stubGlobal('window', {
      location: { search },
      sessionStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    })
    return storage
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  const load = () => import('../../src/components/show/widget-attribution')

  it('does not store UTM tags without a decision or after «Только необходимые»', async () => {
    for (const cookie of ['', consentCookie(false)]) {
      const storage = page(cookie)
      const { rememberLandingUtm } = await load()
      rememberLandingUtm()
      expect(storage.size).toBe(0)
      vi.resetModules()
    }
  })

  it('stores UTM tags with consent, and keeps the landing tags until consent is given', async () => {
    const storage = page('')
    const { rememberLandingUtm } = await load()
    rememberLandingUtm()
    expect(storage.size).toBe(0)
    // Зритель перешёл на другую страницу (метки из адреса пропали) и принял аналитику.
    ;(window as unknown as { location: { search: string } }).location.search = ''
    ;(document as unknown as { cookie: string }).cookie = consentCookie(true)
    rememberLandingUtm()
    expect(JSON.parse(storage.get('turdus:utm') ?? '{}')).toEqual({
      utm_source: 'yandex',
      utm_campaign: 'winter',
    })
  })

  it('forgets stored UTM tags when analytics is withdrawn', async () => {
    const storage = page(consentCookie(true))
    const { rememberLandingUtm } = await load()
    rememberLandingUtm()
    expect(storage.size).toBe(1)
    ;(document as unknown as { cookie: string }).cookie = consentCookie(false)
    rememberLandingUtm()
    expect(storage.size).toBe(0)
  })

  it('passes the Metrika visitor id only with consent', async () => {
    const ym = '_ym_uid=1733840000123456789'
    page(`${ym}; ${consentCookie(false)}`, '')
    let { attributedWidgetUrl } = await load()
    expect(new URL(attributedWidgetUrl(TC)).searchParams.has('ym-uid')).toBe(false)
    vi.resetModules()
    page(`${ym}; ${consentCookie(true)}`, '')
    ;({ attributedWidgetUrl } = await load())
    expect(new URL(attributedWidgetUrl(TC)).searchParams.get('ym-uid')).toBe('1733840000123456789')
  })
})
