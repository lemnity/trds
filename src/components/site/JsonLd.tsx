/**
 * Структурированные данные schema.org для поисковиков и ИИ-ассистентов (@/modules/structured-data).
 * `<` экранируется: текст из CMS не может закрыть тег script.
 */
export function JsonLd({ data }: { data: object | object[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  )
}
