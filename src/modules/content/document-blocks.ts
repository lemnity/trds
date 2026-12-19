/**
 * Разметка юридического документа из CMS. Абзацы документа (`LegalDocument.paragraphs`) — простой
 * текст с небольшим подмножеством Markdown, которое понимает редактор без обучения:
 * `## Заголовок`, `- пункт`, `1. пункт`, таблица `| a | b |`, `**жирный**`, `[текст](/адрес)`.
 * HTML не принимается: всё выводится как текст, ссылки — только на свой сайт, https и почту.
 * Метка `[[…]]` (недозаполненное место черновика) выделяется, чтобы её было видно до публикации.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'mark'; text: string }
  | { type: 'link'; text: string; href: string }

export type DocumentBlock =
  | { type: 'heading'; level: 2 | 3 | 4; text: Inline[] }
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }

const SAFE_HREF = /^(\/[^\s]*|https:\/\/[^\s]+|mailto:[^\s]+|tel:\+?[\d-]+)$/

// Порядок важен: метка [[…]] раньше ссылки [..](..), жирный — отдельно.
const INLINE =
  /\[\[([^\]]+)\]\]|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https:\/\/[^\s)]+[^\s).,;:!?»])|`([^`]+)`/g

export function parseInline(source: string): Inline[] {
  const out: Inline[] = []
  const push = (node: Inline) => {
    const last = out[out.length - 1]
    if (node.type === 'text' && last?.type === 'text') last.text += node.text
    else if (node.type !== 'text' || node.text) out.push(node)
  }
  let at = 0
  for (const m of source.matchAll(INLINE)) {
    push({ type: 'text', text: source.slice(at, m.index) })
    const [whole, mark, strong, linkText, linkHref, url, code] = m
    if (mark !== undefined) push({ type: 'mark', text: mark })
    else if (strong !== undefined) push({ type: 'strong', text: strong })
    else if (linkText !== undefined)
      push(
        linkHref && SAFE_HREF.test(linkHref)
          ? { type: 'link', text: linkText, href: linkHref }
          : { type: 'text', text: linkText },
      )
    else if (url !== undefined) push({ type: 'link', text: url, href: url })
    else if (code !== undefined) push({ type: 'text', text: code })
    else push({ type: 'text', text: whole })
    at = m.index + whole.length
  }
  push({ type: 'text', text: source.slice(at) })
  return out
}

const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^[-*]\s+(.*)$/
const ORDERED = /^\d+[.)]\s+(.*)$/
const RULE = /^(-{3,}|\*{3,}|_{3,})$/
const TABLE_DIVIDER = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => parseInline(c.trim()))

const isTableStart = (lines: string[], i: number) =>
  (lines[i] ?? '').trim().startsWith('|') && TABLE_DIVIDER.test((lines[i + 1] ?? '').trim())

/** Блоки документа. `title` — заголовок страницы: совпадающий первый заголовок не повторяется. */
export function documentBlocks(paragraphs: string[], title?: string): DocumentBlock[] {
  const lines = paragraphs.join('\n\n').replace(/\r\n?/g, '\n').split('\n')
  const raw = (k: number) => lines[k] ?? ''
  const at = (k: number) => raw(k).trim()
  const blocks: DocumentBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = at(i)
    if (!line || RULE.test(line)) {
      i++
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const text = (heading[2] ?? '').trim()
      const repeatsTitle =
        blocks.length === 0 && !!title && text.toLowerCase() === title.trim().toLowerCase()
      if (!repeatsTitle) {
        const level = Math.min(Math.max((heading[1] ?? '').length, 2), 4) as 2 | 3 | 4
        blocks.push({ type: 'heading', level, text: parseInline(text) })
      }
      i++
      continue
    }
    if (isTableStart(lines, i)) {
      const head = cells(line)
      const rows: Inline[][][] = []
      i += 2
      while (i < lines.length && at(i).startsWith('|')) rows.push(cells(raw(i++)))
      blocks.push({ type: 'table', head, rows })
      continue
    }
    const listKind = BULLET.test(line) ? BULLET : ORDERED.test(line) ? ORDERED : null
    if (listKind) {
      const items: Inline[][] = []
      while (i < lines.length) {
        const item = listKind.exec(at(i))
        const last = items[items.length - 1]
        if (item) items.push(parseInline(item[1] ?? ''))
        else if (at(i) && /^\s{2,}/.test(raw(i)) && last)
          last.push({ type: 'text', text: ' ' }, ...parseInline(at(i)))
        else break
        i++
      }
      blocks.push({ type: 'list', ordered: listKind === ORDERED, items })
      continue
    }
    const para: Inline[][] = []
    while (i < lines.length) {
      const l = at(i)
      if (!l || HEADING.test(l) || RULE.test(l) || BULLET.test(l) || ORDERED.test(l)) break
      if (isTableStart(lines, i)) break
      para.push(parseInline(l.replace(/^>\s?/, '')))
      i++
    }
    blocks.push({ type: 'paragraph', lines: para })
  }
  return blocks
}
