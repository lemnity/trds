import { describe, expect, it } from 'vitest'

import { documentBlocks, parseInline } from '../../src/modules/content/document-blocks'

describe('documentBlocks', () => {
  it('заголовки, абзацы, списки и таблица; первый заголовок, равный названию, не повторяется', () => {
    const blocks = documentBlocks(
      [
        '# Реквизиты\n\nРедакция от 01.01.2027\nВерсия: 2027-01\n\n---\n\n## 1. Продавец',
        '- ИП Аксёнов\n- ИНН 660402643447\n\n1. первый\n2. второй',
        '| Имя | Срок |\n|---|---|\n| `turdus_session` | 30 дней |',
      ],
      'Реквизиты',
    )
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'heading', 'list', 'list', 'table'])
    expect(blocks[0]).toEqual({
      type: 'paragraph',
      lines: [
        [{ type: 'text', text: 'Редакция от 01.01.2027' }],
        [{ type: 'text', text: 'Версия: 2027-01' }],
      ],
    })
    expect(blocks[1]).toMatchObject({ type: 'heading', level: 2 })
    expect(blocks[2]).toMatchObject({ type: 'list', ordered: false })
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true })
    expect(blocks[4]).toEqual({
      type: 'table',
      head: [[{ type: 'text', text: 'Имя' }], [{ type: 'text', text: 'Срок' }]],
      rows: [[[{ type: 'text', text: 'turdus_session' }], [{ type: 'text', text: '30 дней' }]]],
    })
  })

  it('пункт «1.1. Текст» — абзац, а не список', () => {
    expect(documentBlocks(['1.1. Эти правила описывают возврат.'])[0]?.type).toBe('paragraph')
  })
})

describe('parseInline', () => {
  it('жирный, метка черновика, безопасные ссылки', () => {
    expect(parseInline('**Важно**: [[ЗАПОЛНИТЬ: банк]] см. [правила](/documents/refunds)')).toEqual(
      [
        { type: 'strong', text: 'Важно' },
        { type: 'text', text: ': ' },
        { type: 'mark', text: 'ЗАПОЛНИТЬ: банк' },
        { type: 'text', text: ' см. ' },
        { type: 'link', text: 'правила', href: '/documents/refunds' },
      ],
    )
  })

  it('ссылка на javascript: остаётся текстом; голый https-адрес — ссылка без точки в конце', () => {
    expect(parseInline('[жми](javascript:void)')).toEqual([{ type: 'text', text: 'жми' }])
    expect(parseInline('Сайт: https://teatrturdus.ru.')).toEqual([
      { type: 'text', text: 'Сайт: ' },
      { type: 'link', text: 'https://teatrturdus.ru', href: 'https://teatrturdus.ru' },
      { type: 'text', text: '.' },
    ])
  })
})
