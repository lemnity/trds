import { COOKIE_CONSENT_NAME, parseCookieConsent, readCookie } from '@/modules/consent'
import { utmFromSearch, widgetUrlWithAttribution, type Utm } from '@/modules/shows'

/**
 * Привязка покупки в виджете Ticketscloud к визиту (в браузере). Метки рекламы запоминаются на
 * странице входа: зритель приходит из Директа на главную, а билет покупает со страницы спектакля.
 * Хранилище — sessionStorage вкладки (только UTM, без данных зрителя). И запоминание меток, и
 * ym-uid Метрики в адресе виджета — только при действующем согласии на аналитику (баннер cookie).
 */
const KEY = 'turdus:utm'

/** Метки адреса, с которого зритель пришёл на сайт: ждут согласия, пока вкладка открыта. */
let landingUtm: Utm | null = null

const analyticsAllowed = () =>
  Boolean(parseCookieConsent(readCookie(document.cookie, COOKIE_CONSENT_NAME))?.analytics)

/**
 * Запомнить UTM-метки адреса входа; новый переход по рекламе заменяет прежние. Без согласия на
 * аналитику — ничего не пишем (а отзыв стирает записанное); вызов после согласия (баннер шлёт
 * событие) запишет метки страницы входа, даже если зритель уже ушёл с неё.
 */
export function rememberLandingUtm(search: string = window.location.search) {
  const utm = utmFromSearch(search)
  if (Object.keys(utm).length > 0) landingUtm = utm
  try {
    if (!analyticsAllowed()) {
      window.sessionStorage.removeItem(KEY)
      return
    }
    if (landingUtm) window.sessionStorage.setItem(KEY, JSON.stringify(landingUtm))
  } catch {
    // Хранилище недоступно (приватный режим) — метки возьмутся из текущего адреса.
  }
}

function storedUtm(): Utm {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Utm) : {}
  } catch {
    return {}
  }
}

/** Адрес виджета для текущего зрителя: ym-uid Метрики и сохранённые UTM — только с согласием. */
export function attributedWidgetUrl(url: string): string {
  const allowed = analyticsAllowed()
  return widgetUrlWithAttribution(url, {
    ymUid: allowed ? readCookie(document.cookie, '_ym_uid') : null,
    utm: { ...(allowed ? storedUtm() : {}), ...utmFromSearch(window.location.search) },
  })
}
