import { notFound } from 'next/navigation'

import { staticExportOnly } from '@/app/(frontend)/site-data'

/**
 * Любой адрес, которому нет страницы, — русская 404 сайта (`(frontend)/not-found.tsx`) в шапке и
 * подвале. Без этого Next.js отдаёт свою английскую страницу: корневого layout у приложения нет
 * (у сайта и админки свои), и `not-found.tsx` группы на несовпавшие адреса не срабатывает.
 */
export default function UnknownPage() {
  notFound()
}

// Статическому превью нужен хотя бы один адрес; на сервере маршрут целиком динамический.
export const generateStaticParams = staticExportOnly(() => [{ rest: ['not-found'] }])
