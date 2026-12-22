import type { SeatLayout } from '@/modules/seating'

export type VenueKind = 'bar' | 'restaurant' | 'loft' | 'apartment' | 'stage' | 'city'

export type Venue = {
  id: string
  title: string
  address: string
  kind: VenueKind
}

export type TicketType = {
  id: string
  title: string
  priceKopecks: number
  capacity: number
  /** Цена-заглушка до утверждения театром: в интерфейсе помечается как предварительная. */
  placeholder?: boolean
  /** Акционный билет: по правилам возврата не возвращается (кроме уважительных причин). */
  promo?: boolean
  /**
   * Занято (продано + в брони). На сервере с базой — из ядра продаж (`applyStock`), в демо-наборе
   * и на статическом превью — демо-значение для показа индикаторов.
   */
  sold?: number
}

/**
 * Тизер спектакля. `file` — видео из «Медиа» на нашем сервере; `embed` — плеер сервиса по адресу
 * из `videoEmbedUrl`, `service` — кто он (для подписи: сервис получит IP зрителя после нажатия).
 */
export type ShowTeaser =
  { kind: 'file'; src: string; mimeType: string } | { kind: 'embed'; src: string; service: string }

export type CreditEntry = {
  /** Персонаж (для актёров), например «Габи». */
  character?: string
  /** Имена; несколько — состав в очередь (играют попеременно). */
  people: string[]
}

export type Credit = {
  role: string
  entries: CreditEntry[]
}

/** Заголовок актёрского состава на сайте; в CMS — отдельный блок `cast`. */
export const CAST_ROLE = 'Действующие лица и исполнители'

export type EventType = 'spectacle' | 'immersive' | 'performance' | 'concert' | 'promenade'

export type Show = {
  slug: string
  title: string
  genre: string | null
  ageLimit: number | null
  durationMinutes: number | null
  /** В спектакле есть антракт (галочка рядом с длительностью в CMS). */
  intermission?: boolean
  lead: string
  description: string[]
  credits: Credit[]
  eventType: EventType
  /** Премьера — по пометке театра. */
  premiere?: boolean
  /** «Показывать на слайде»: в слайдере главной вместе с премьерами. */
  heroSlide?: boolean
  /** Статус на слайде («Скоро», «Последний показ»); пусто — «Премьера» у премьеры. */
  heroBadge?: string
  /**
   * Дата анонса (YYYY-MM-DD) — чем новее, тем раньше спектакль в слайдере главной.
   * В CMS — дата создания записи.
   */
  announcedAt?: string
  /** Можно купить по Пушкинской карте — подтверждает театр. */
  pushkinCard?: boolean
  /** Есть студенческие условия (скидка, места по студенческому). Подтверждает театр. */
  studentOffer?: boolean
  /** Фото спектакля (не афиши) для баннера, коллажа и галереи. */
  gallery: string[]
  posterUrl: string
  /** Обложка наверху страницы спектакля; нет — первое фото галереи, иначе афиша. */
  coverUrl?: string
  /** Точка фокуса обложки (CSS object-position), если главное не в центре кадра. */
  coverFocus?: string
  /** Превью для карточек (368×250); нет — карточка берёт афишу `posterUrl`. */
  previewUrl?: string
  /** SEO из CMS; нет — заголовок и анонс спектакля. */
  seo?: { title?: string; description?: string; imageUrl?: string }
  /** Тизер: файл из «Медиа» или плеер сервиса (VK Видео, Rutube, YouTube); нет — видео нет. */
  teaser?: ShowTeaser
  /** Снят галочкой в админке «Репертуар»: нет в «Действующих» на /repertoire, страница остаётся. */
  hiddenFromRepertoire?: boolean
  status: 'published' | 'draft'
}

export type Performance = {
  id: string
  showSlug: string
  venueId: string
  /** ISO 8601 со смещением театра, например 2026-10-20T19:00:00+05:00 */
  startsAt: string
  /** Пусто — продажи на сайте ещё не открыты (для площадок без схемы зала). */
  ticketTypes: TicketType[]
  /** Продажа по местам на схеме зала (Дом актёра). Без цен категорий места не продаются. */
  seating?: {
    planId: string
    pricesKopecks: Record<string, number>
    /** Цены-заглушки до утверждения театром. */
    pricesPlaceholder?: boolean
    unavailableSeatIds: string[]
    /** Ценовые зоны показа поверх схемы (админка «Схема зала»); нет — категории схемы. */
    layout?: SeatLayout
  }
  /** Зонная схема зала (Хлебозавод): зоны продаются как категории `ticketTypes`. */
  zonePlanId?: string
  /** Цвета зон этого показа (админка «Зоны и цены»), поверх цветов схемы. */
  zoneColors?: Record<string, string>
  /** Окно продаж (CMS): до начала окна и после конца — продажи на сайте закрыты. */
  salesStartsAt?: string
  salesEndsAt?: string
  /**
   * Продажа через виджет билетной системы (CMS «Виджет по ссылке»): кнопка «Купить билет»
   * открывает этот адрес в окне; категории и схема зала не используются.
   */
  widgetUrl?: string
  /**
   * Остаток билетов в билетной системе виджета (Ticketscloud, `applyWidgetStock`): свободно и
   * всего. Нет — остаток неизвестен, на сайте «Билеты в продаже».
   */
  widgetStock?: { capacity: number; available: number }
  /**
   * Показ отменён театром (CMS «Показ отменён»): снят с продажи, на сайте помечен «Отменён» с
   * причиной, деньги возвращаются автоматически (`@/modules/performance-cancellations`).
   */
  cancelled?: PerformanceCancellation
}

/** Отмена показа для зрителей: когда, почему и текст театра. */
export type PerformanceCancellation = {
  /** ISO 8601. */
  at: string | null
  reason: string
  note: string | null
}

/** Прошедшая постановка (архив сайта театра): без показов и продаж, только состав. */
export type ArchivedShow = {
  slug: string
  title: string
  genre: string | null
  posterUrl: string
  credits: Credit[]
}

export type ShowsData = {
  venues: Venue[]
  shows: Show[]
  performances: Performance[]
  archive?: ArchivedShow[]
  /**
   * Сервисный сбор за билет, копейки (`resolveServiceFee` из `@/modules/checkout`: настройка CMS →
   * SERVICE_FEE_PER_TICKET_RUB → 0). Нет — сбора нет.
   */
  serviceFeeKopecks?: number
}

export type AvailabilityLevel = 'many' | 'few' | 'none'

/** Остаток на сайте: квоты и схема зала минус занятое (`applyStock`, на превью — демо). */
export type Availability = {
  available: number
  capacity: number
  level: AvailabilityLevel
}

export type PerformanceView = {
  id: string
  startsAt: string
  show: Pick<Show, 'slug' | 'title' | 'ageLimit' | 'genre' | 'eventType' | 'announcedAt'> & {
    premiere: boolean
    heroSlide?: boolean
    heroBadge?: string
    pushkinCard: boolean
    studentOffer: boolean
    /** Превью: фото спектакля, если есть, иначе превью карточки, иначе афиша. */
    imageUrl: string
  }
  venue: Venue
  minPriceKopecks: number | null
  /** Хотя бы одна цена — заглушка, не утверждённая театром. */
  pricePlaceholder: boolean
  /** Сервисный сбор за билет сверх цены, копейки; 0 — сбора нет (строк про сбор не показываем). */
  serviceFeeKopecks: number
  salesOpen: boolean
  /** null — продажа на сайте не открыта, остаток неизвестен. */
  availability: Availability | null
  /** Показ отменён театром: продажи нет, на сайте — «Отменён» с причиной. */
  cancelled: PerformanceCancellation | null
}

/** Актёрская строка старого «Состава»: «В ролях» / «Действующие лица» или с персонажами. */
export const isCastCredit = (c: Credit) =>
  /в ролях|действующие лица|исполнители/i.test(c.role) || c.entries.some((e) => e.character)
