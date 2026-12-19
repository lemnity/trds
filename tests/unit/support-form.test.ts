import { describe, expect, it } from 'vitest'

import { parseSupport } from '../../src/modules/support'

const valid = { topic: 'error', message: 'Кнопка не нажимается', consent: true }

describe('обращение в техподдержку', () => {
  it('принимается с согласием на обработку персональных данных', () => {
    expect(parseSupport({ ...valid, email: ' a@b.ru ', page: '/afisha' })).toEqual({
      ok: true,
      value: { topic: 'error', message: 'Кнопка не нажимается', email: 'a@b.ru', page: '/afisha' },
    })
  })

  it('без согласия отклоняется — и с почтой, и без неё', () => {
    for (const consent of [undefined, false, 'true'])
      for (const email of ['', 'a@b.ru'])
        expect(parseSupport({ ...valid, email, consent })).toEqual({
          ok: false,
          errors: { consent: 'Нужно согласие на обработку персональных данных.' },
        })
  })
})
