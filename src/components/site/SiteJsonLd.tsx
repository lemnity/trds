import { getSiteContent } from '@/app/(frontend)/site-data'
import { SITE_URL } from '@/lib/site'
import { demoSiteContent } from '@/modules/content'
import { theatreJsonLd, websiteJsonLd } from '@/modules/structured-data'

import { JsonLd } from './JsonLd'

/** Театр и сайт — на каждой странице: контакты из CMS, сбой CMS — контакты по умолчанию. */
export async function SiteJsonLd() {
  const contacts = await getSiteContent().then(
    (c) => c.contacts,
    () => demoSiteContent.contacts,
  )
  return (
    <JsonLd
      data={[theatreJsonLd(SITE_URL, contacts, '/apple-icon.png'), websiteJsonLd(SITE_URL)]}
    />
  )
}
