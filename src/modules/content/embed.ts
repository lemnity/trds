/**
 * Видео по ссылке в тексте новости: адрес страницы с видео → адрес встраиваемого плеера.
 * Только https и только известные площадки (YouTube, VK Видео, Rutube) — в iframe попадает
 * адрес, собранный здесь из id, а не то, что вставил редактор. Понимает и адрес самого плеера
 * (кнопка «Встроить» на площадке): результат функции на её же выходе не меняется.
 */

const YOUTUBE_ID = /^[\w-]{11}$/
const VK_ID = /^video(-?\d+)_(\d+)$/
const VK_NUM = /^-?\d+$/
const RUTUBE_ID = /^[0-9a-f]{32}$/

const parse = (raw: string): URL | null => {
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

const host = (url: URL) => url.hostname.replace(/^(www|m)\./, '')

export function videoEmbedUrl(raw: string): string | null {
  const url = parse(raw)
  if (!url) return null
  const parts = url.pathname.split('/').filter(Boolean)

  switch (host(url)) {
    case 'youtube.com':
    case 'youtube-nocookie.com': {
      const id =
        parts[0] === 'shorts' || parts[0] === 'embed' ? parts[1] : url.searchParams.get('v')
      return id && YOUTUBE_ID.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null
    }
    case 'youtu.be': {
      const id = parts[0]
      return id && YOUTUBE_ID.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null
    }
    case 'vk.com':
    case 'vkvideo.ru': {
      if (parts[0] === 'video_ext.php') {
        const oid = url.searchParams.get('oid') ?? ''
        const id = url.searchParams.get('id') ?? ''
        return VK_NUM.test(oid) && /^\d+$/.test(id)
          ? `https://vkvideo.ru/video_ext.php?oid=${oid}&id=${id}`
          : null
      }
      const match = VK_ID.exec(parts[0] ?? '')
      return match ? `https://vkvideo.ru/video_ext.php?oid=${match[1]}&id=${match[2]}` : null
    }
    case 'rutube.ru': {
      const id =
        parts[0] === 'video'
          ? parts[1]
          : parts[0] === 'play' && parts[1] === 'embed'
            ? parts[2]
            : null
      return id && RUTUBE_ID.test(id) ? `https://rutube.ru/play/embed/${id}` : null
    }
    default:
      return null
  }
}

/** Сервис, с которого грузится плеер: название (с правообладателем) для заглушки. */
export type VideoService = {
  name: string
  /** Сервис за рубежом — загрузка плеера означает трансграничную передачу (152-ФЗ ст. 12). */
  foreign: boolean
}

/**
 * Сервис плеера по адресу из `videoEmbedUrl`; неизвестный адрес — null. Любой плеер грузится
 * только по нажатию: при загрузке браузер передаёт сервису IP и данные браузера (а он может
 * поставить свои cookie), поэтому зритель сначала видит, кому уйдут данные.
 */
export function videoService(embedUrl: string): VideoService | null {
  if (embedUrl.startsWith('https://www.youtube-nocookie.com/'))
    return { name: 'YouTube (Google LLC, США)', foreign: true }
  if (embedUrl.startsWith('https://vkvideo.ru/'))
    return { name: 'VK Видео (ООО «ВК»)', foreign: false }
  if (embedUrl.startsWith('https://rutube.ru/'))
    return { name: 'Rutube (ООО «Руформ»)', foreign: false }
  return null
}
