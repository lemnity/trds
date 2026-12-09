import { describe, expect, it } from 'vitest'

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
