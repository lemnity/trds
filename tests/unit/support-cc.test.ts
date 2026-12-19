import { describe, expect, it } from 'vitest'

import { SUPPORT_EMAIL_CC, supportCcFrom } from '../../src/modules/support'

describe('копия обращений в техподдержку', () => {
  it('по умолчанию — адрес из кода', () => {
    expect(supportCcFrom(undefined)).toEqual(SUPPORT_EMAIL_CC)
    expect(SUPPORT_EMAIL_CC).toEqual(['euboy@yandex.ru'])
  })

  it('SUPPORT_EMAIL_CC: список через запятую, пустая строка — без копии', () => {
    expect(supportCcFrom(' a@x.ru, b@y.ru ,')).toEqual(['a@x.ru', 'b@y.ru'])
    expect(supportCcFrom('')).toEqual([])
  })
})
