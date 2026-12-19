'use client'

import { useLayoutEffect, type RefObject } from 'react'

type Fields = {
  /** Текстовые поля: name поля → сеттер состояния. */
  text?: Record<string, (value: string) => void>
  /** Флажки: name поля → сеттер состояния. */
  checked?: Record<string, (checked: boolean) => void>
  /** Переключатели (radio): name группы → сеттер выбранного значения. */
  radio?: Record<string, (value: string) => void>
}

/**
 * Забирает в состояние то, что ввели в форму до гидратации.
 *
 * Поля отрисованы сервером, и на медленной сети в них печатают (или их заполняет автозаполнение
 * браузера) раньше, чем загрузится JS. React при гидратации DOM не трогает (initInput с
 * isHydrating), но состояние остаётся начальным — и первая же перерисовка приводит контролируемое
 * поле к нему: введённое стирается. useLayoutEffect выполняется сразу после гидратации, до любой
 * перерисовки, — значения ещё в DOM. После обычного (клиентского) монтирования поля пустые, и хук
 * ничего не меняет.
 *
 * Поля находятся по атрибуту name внутри формы (`form.elements`).
 */
export function useTypedBeforeHydration(
  form: RefObject<HTMLFormElement | null>,
  { text = {}, checked = {}, radio = {} }: Fields,
) {
  useLayoutEffect(() => {
    const elements = form.current?.elements
    if (!elements) return
    for (const [name, set] of Object.entries(text)) {
      const field = elements.namedItem(name)
      if (
        (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
        field.value
      )
        set(field.value)
    }
    for (const [name, set] of Object.entries(checked)) {
      const field = elements.namedItem(name)
      if (field instanceof HTMLInputElement && field.checked) set(true)
    }
    for (const [name, set] of Object.entries(radio)) {
      const field = elements.namedItem(name)
      const value =
        field instanceof RadioNodeList
          ? field.value
          : field instanceof HTMLInputElement && field.checked
            ? field.value
            : ''
      if (value) set(value)
    }
    // Только сразу после монтирования формы: дальше поля ведёт состояние.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
