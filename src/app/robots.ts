import type { MetadataRoute } from 'next'

import { IS_PREVIEW, SITE_URL } from '@/lib/site'

export const dynamic = 'force-static'

/** Служебное — кабинет, оформление заказа, вход, админка и API — не индексируется. */
const PRIVATE = ['/admin', '/api', '/account', '/checkout', '/exchange', '/login', '/register']

/**
 * ИИ-поиск и ассистенты (ChatGPT, Claude, Perplexity, Gemini, Алиса/YandexGPT): разрешены явно,
 * чтобы театр, афиша и спектакли попадали в их ответы. Робот, нашедший свою группу, правила `*`
 * не читает, поэтому закрытые разделы повторяем.
 */
const AI_BOTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'Claude-SearchBot',
  'Claude-User',
  'ClaudeBot',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'YandexAdditional',
]

/** Яндекс: метки рекламы и рассылок — один адрес, а не дубли страниц (Clean-param). */
const CLEAN_PARAM =
  'utm_source&utm_medium&utm_campaign&utm_content&utm_term&yclid&ysclid&gclid&fbclid&from'

/** Превью закрыто целиком; на сайте — открыто всё, кроме служебного. */
export default function robots(): MetadataRoute.Robots {
  if (IS_PREVIEW) return { rules: { userAgent: '*', disallow: '/' } }
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: PRIVATE },
      { userAgent: 'Yandex', allow: '/', disallow: PRIVATE, other: { 'Clean-param': CLEAN_PARAM } },
      { userAgent: AI_BOTS, allow: '/', disallow: PRIVATE },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
