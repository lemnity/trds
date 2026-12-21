import { describe, expect, it } from 'vitest'

import { videoEmbedUrl } from '../../src/modules/content/embed'

describe('videoEmbedUrl', () => {
  it.each([
    [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
    [
      'https://youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    ['https://vk.com/video-12345_67890', 'https://vkvideo.ru/video_ext.php?oid=-12345&id=67890'],
    [
      'https://vkvideo.ru/video-12345_67890?list=x',
      'https://vkvideo.ru/video_ext.php?oid=-12345&id=67890',
    ],
    [
      'https://rutube.ru/video/0123456789abcdef0123456789abcdef/',
      'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef',
    ],
  ])('%s → плеер', (url, embed) => {
    expect(videoEmbedUrl(url)).toBe(embed)
  })

  it('адрес плеера (кнопка «Встроить») — тот же плеер, повторный разбор ничего не меняет', () => {
    for (const embed of [
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      'https://vkvideo.ru/video_ext.php?oid=21476450&id=456239587',
      'https://vkvideo.ru/video_ext.php?oid=-12345&id=67890',
      'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef',
    ])
      expect(videoEmbedUrl(embed)).toBe(embed)
    expect(videoEmbedUrl('https://vk.com/video_ext.php?oid=1&id=2&hash=x')).toBe(
      'https://vkvideo.ru/video_ext.php?oid=1&id=2',
    )
    expect(videoEmbedUrl('https://vkvideo.ru/video_ext.php?oid=1&id=x')).toBeNull()
    expect(videoEmbedUrl('https://vkvideo.ru/video_ext.php?oid=abc&id=2')).toBeNull()
  })

  it.each([
    'https://example.com/video.mp4',
    'javascript:alert(1)',
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.ru/watch?v=dQw4w9WgXcQ',
    'не ссылка',
    '',
  ])('%s → null (не поддерживается)', (url) => {
    expect(videoEmbedUrl(url)).toBeNull()
  })
})

describe('videoService', () => {
  it('names the service of every known player; only YouTube is foreign', async () => {
    const { videoService } = await import('../../src/modules/content/embed')
    expect(videoService('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')).toEqual({
      name: 'YouTube (Google LLC, США)',
      foreign: true,
    })
    expect(videoService('https://vkvideo.ru/video_ext.php?oid=-1&id=2')).toEqual({
      name: 'VK Видео (ООО «ВК»)',
      foreign: false,
    })
    expect(videoService('https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef')).toEqual({
      name: 'Rutube (ООО «Руформ»)',
      foreign: false,
    })
  })

  it('knows nothing about other addresses', async () => {
    const { videoService } = await import('../../src/modules/content/embed')
    expect(videoService('https://example.com/embed/1')).toBeNull()
  })
})
