import { ADMIN_USERS_SLUG } from './access/roles'

/**
 * Загрузки в «Медиа» идут без ограничения размера (payload.config.ts, Caddyfile), а Payload
 * читает тело запроса во временный файл раньше, чем проверяет права коллекции. Без этой
 * проверки любой посторонний мог бы слать многогигабайтные тела и забить диск. Поэтому
 * сессию сотрудника проверяем до того, как кто-либо прочитает тело: по заголовкам, тело
 * не трогаем. Права на саму запись по-прежнему проверяет коллекция Media.
 */
const UPLOAD_PATH = /^\/api\/media(?:\/|$)/

export type UploadAuth = (headers: Headers) => Promise<{ collection?: string } | null>

type Handler<A> = (req: Request, args: A) => Promise<Response>

export function guardUploads<A>(handler: Handler<A>, auth: () => Promise<UploadAuth>): Handler<A> {
  return async (req, args) => {
    if (UPLOAD_PATH.test(new URL(req.url).pathname)) {
      const user = await (await auth())(req.headers)
      if (user?.collection !== ADMIN_USERS_SLUG)
        return Response.json({ errors: [{ message: 'Запрещено.' }] }, { status: 403 })
    }
    return handler(req, args)
  }
}
