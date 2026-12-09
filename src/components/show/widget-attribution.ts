import { utmFromSearch, widgetUrlWithAttribution, type Utm } from '@/modules/shows'

/**
 * Привязка покупки в виджете Ticketscloud к визиту (в браузере). Метки рекламы запоминаются на
 * странице входа: зритель приходит из Директа на главную, а билет покупает со страницы спектакля.
 * Хранилище — sessionStorage вкладки (только UTM, без данных зрителя).
 */
const KEY = 'turdus:utm'

/** Запомнить UTM-метки адреса входа; новый переход по рекламе заменяет прежние. */
export function rememberLandingUtm(search: string = window.location.search) {
  const utm = utmFromSearch(search)
  if (Object.keys(utm).length === 0) return
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(utm))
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

const cookie = (name: string) =>
  document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? null

/** Адрес виджета для текущего зрителя: ym-uid Метрики (есть только после согласия) и UTM. */
export function attributedWidgetUrl(url: string): string {
  return widgetUrlWithAttribution(url, {
    ymUid: cookie('_ym_uid'),
    utm: { ...storedUtm(), ...utmFromSearch(window.location.search) },
  })
}
