/** Время события для таблиц и статусов админки: в поясе театра, без значения — «—». */
export const adminDateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('ru-RU', { timeZone: 'Asia/Yekaterinburg' }) : '—'
