import type { Metadata } from 'next'

import { NewsList } from '@/components/home/NewsCard'
import { PageCrumbs } from '@/components/ui/PageCrumbs'
import { getSiteContent } from '@/app/(frontend)/site-data'

import head from '../page-head.module.css'

export const metadata: Metadata = {
  alternates: { canonical: '/news' },
  title: 'Новости театра TURDUS',
  description:
    'Новости модного театра TURDUS в Екатеринбурге: премьеры, анонсы спектаклей, новые площадки и события театра. Архив всех публикаций.',
}

/** Архив новостей: все опубликованные анонсы театра (до CMS — из modules/content). */
export default async function NewsArchivePage() {
  const { news } = await getSiteContent()
  return (
    <div className="container">
      <header className={head.head}>
        <PageCrumbs items={[{ label: 'Главная', href: '/' }, { label: 'Архив новостей' }]} />
        <h1 className={head.title}>Архив новостей</h1>
        <p className={head.lead}>Премьеры и анонсы театра.</p>
      </header>
      <NewsList items={news} />
    </div>
  )
}
