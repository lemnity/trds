import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { PageCrumbs } from '@/components/ui/PageCrumbs'
import { cardClass } from '@/components/ui/card'
import { documentBlocks, type DocumentBlock, type Inline } from '@/modules/content'
import { getSiteContent, staticExportOnly, staticSiteContent } from '@/app/(frontend)/site-data'

import head from '../../page-head.module.css'
import styles from '../documents.module.css'

type Params = { slug: string }

// Статическая сборка — документы демо-набора; на сервере — по запросу, из CMS.
export const generateStaticParams = staticExportOnly((): Params[] => {
  return (staticSiteContent()?.legalDocuments ?? []).map(({ slug }) => ({ slug }))
})

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params
  const doc = (await getSiteContent()).legalDocuments.find((d) => d.slug === slug)
  if (!doc) notFound()
  return { title: doc.title, robots: { index: false, follow: true } }
}

/**
 * Текст документа — из CMS (только переданный театром). Пока его нет — честная страница-заглушка,
 * без выдуманного текста. Справа — закреплённая колонка: оглавление, контакты, другие документы.
 */
export default async function DocumentPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params
  const content = await getSiteContent()
  const doc = content.legalDocuments.find((d) => d.slug === slug)
  if (!doc) notFound()
  const all = doc.paragraphs?.length ? documentBlocks(doc.paragraphs, doc.title) : []
  // Шапка документа («Редакция от …», «Версия: …») — под заголовком страницы, а не в тексте.
  const first = all[0]
  const meta =
    first?.type === 'paragraph' && /^Редакция/i.test(plainText(first.lines[0] ?? []))
      ? first.lines
      : null
  const blocks = meta ? all.slice(1) : all
  const sections = blocks.flatMap((b) =>
    b.type === 'heading' && b.level === 2 ? [plainText(b.text)] : [],
  )
  let section = 0

  return (
    <div className="container">
      <header className={head.head}>
        <PageCrumbs items={[{ label: 'Главная', href: '/' }, { label: doc.title }]} />
        <h1 className={`${head.title} ${styles.docTitle}`}>{doc.title}</h1>
        {meta && (
          <p className={styles.meta}>
            {meta.map((line, i) => (
              <span key={i}>
                <Text nodes={line} />
              </span>
            ))}
          </p>
        )}
      </header>
      <div className={styles.layout}>
        {blocks.length ? (
          <div className={cardClass(`${styles.card} ${styles.doc}`)}>
            {blocks.map((block, i) => (
              <Block
                key={i}
                block={block}
                id={
                  block.type === 'heading' && block.level === 2 ? `section-${++section}` : undefined
                }
              />
            ))}
          </div>
        ) : (
          <div className={cardClass(styles.card)} role="status">
            <p className={styles.title}>Документ готовится</p>
            <p>
              Текст появится здесь после согласования с театром. Если он нужен вам сейчас, напишите
              на <a href={`mailto:${content.contacts.email}`}>{content.contacts.email}</a> или
              позвоните <a href={content.contacts.phone.href}>{content.contacts.phone.display}</a>.
            </p>
          </div>
        )}
        <aside className={styles.aside} aria-label="О документе">
          {sections.length >= 3 && (
            <nav className={cardClass(styles.panel)} aria-label="Содержание">
              <p className={styles.panelTitle}>Содержание</p>
              <ol className={styles.toc}>
                {sections.map((title, i) => (
                  <li key={i}>
                    <a href={`#section-${i + 1}`}>{title.replace(/^\d+\.\s*/, '')}</a>
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <section className={cardClass(styles.panel)}>
            <p className={styles.panelTitle}>Вопросы по документу</p>
            <p>
              <a href={`mailto:${content.contacts.email}`}>{content.contacts.email}</a>
              <br />
              <a href={content.contacts.phone.href}>{content.contacts.phone.display}</a>
            </p>
            <p className={styles.muted}>
              {content.contacts.office.hours}
              <br />
              {content.contacts.office.address}
            </p>
          </section>
          {content.legalDocuments.length > 1 && (
            <nav className={cardClass(styles.panel)} aria-label="Другие документы">
              <p className={styles.panelTitle}>Другие документы</p>
              <ul className={styles.docList}>
                {content.legalDocuments
                  .filter((d) => d.slug !== doc.slug)
                  .map((d) => (
                    <li key={d.slug}>
                      <Link href={`/documents/${d.slug}`}>{d.title}</Link>
                    </li>
                  ))}
              </ul>
            </nav>
          )}
        </aside>
      </div>
    </div>
  )
}

const plainText = (nodes: Inline[]) => nodes.map((n) => n.text).join('')

function Text({ nodes }: { nodes: Inline[] }) {
  return nodes.map((n, i) => {
    if (n.type === 'strong') return <strong key={i}>{n.text}</strong>
    // Метка черновика [[…]] — видна сразу, чтобы недозаполненный текст не ушёл в публикацию.
    if (n.type === 'mark') return <mark key={i}>{n.text}</mark>
    if (n.type === 'link')
      return n.href.startsWith('https://') ? (
        <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
          {n.text}
        </a>
      ) : (
        <a key={i} href={n.href}>
          {n.text}
        </a>
      )
    return n.text
  })
}

function Block({ block, id }: { block: DocumentBlock; id?: string }) {
  switch (block.type) {
    case 'heading': {
      const Tag = `h${block.level}` as const
      return (
        <Tag id={id}>
          <Text nodes={block.text} />
        </Tag>
      )
    }
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul'
      return (
        <Tag>
          {block.items.map((item, i) => (
            <li key={i}>
              <Text nodes={item} />
            </li>
          ))}
        </Tag>
      )
    }
    case 'table':
      return (
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                {block.head.map((cell, i) => (
                  <th key={i} scope="col">
                    <Text nodes={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i}>
                      <Text nodes={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    default:
      return (
        <p>
          {block.lines.map((line, i) => (
            <span key={i}>
              {i > 0 && <br />}
              <Text nodes={line} />
            </span>
          ))}
        </p>
      )
  }
}
