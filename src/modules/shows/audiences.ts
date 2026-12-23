/**
 * Группы «Для кого» в афише (фильтр — filterPerformances в queries.ts). Отдельный файл без
 * зависимостей: список нужен меню шапки на каждой странице, а queries.ts тянет схемы залов.
 */
export const AUDIENCES = [
  { id: 'kids', label: 'Детям' },
  { id: 'youth', label: 'Молодёжи' },
  { id: 'students', label: 'Студентам' },
  { id: 'adults', label: 'Взрослым' },
] as const

export type Audience = (typeof AUDIENCES)[number]['id']
