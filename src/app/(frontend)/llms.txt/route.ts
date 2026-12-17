import { getSiteContent, getSiteShows } from '@/app/(frontend)/site-data'
import { SITE_URL } from '@/lib/site'
import { llmsTxt } from '@/modules/structured-data'

// Как sitemap: при сборке — из демо-набора, на сервере — из CMS раз в час.
export const dynamic = 'force-static'
export const revalidate = 3600

/** Справка о театре для ИИ-ассистентов (llmstxt.org). */
export async function GET() {
  const [data, content] = await Promise.all([getSiteShows(), getSiteContent()])
  const body = llmsTxt(
    SITE_URL,
    { data, contacts: content.contacts, about: content.aboutTheatre },
    new Date(),
  )
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
