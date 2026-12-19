import config from '@payload-config'
import { createHmac, randomUUID } from 'node:crypto'
import { getPayload } from 'payload'

import { CONSENT_DOCUMENTS, type ConsentDocument, type CookieDecision } from '@/modules/consent'
import { codeEmail, getEmailProvider } from '@/modules/email'

import { consentEntry, type ConsentMeta } from './consent'
import { createDeletionService, pgDeletionStore, type DeletionService } from './deletion'
import { pgAuthStore, recordAnonymousConsent, recordConsent, recordCookieConsent } from './pgStore'
import { createAuthService, memoryAuthStore, type AuthService } from './service'

export {
  OTP_RULES,
  PASSWORD_MAX,
  type Customer,
  type ExternalProfile,
  type IdentityProvider,
  type LinkResult,
  type PasswordChangeResult,
  type RequestResult,
  type VerifyResult,
} from './service'
export {
  OAUTH_COOKIE,
  OAUTH_COOKIE_PATH,
  OAUTH_TTL_SEC,
  SIGNUP_COOKIE,
  SIGNUP_TTL_SEC,
  YANDEX,
  checkCallback,
  fetchYandexProfile,
  safeNext,
  seal,
  startOAuth,
  unseal,
  yandexConfig,
  type CallbackError,
  type OAuthMode,
  type OAuthState,
  type PendingSignup,
  type YandexConfig,
} from './yandex'
export { EmailNotConfiguredError } from '@/modules/email'
export {
  DELETION_DEADLINE_DAYS,
  DELETION_RESTORE_DAYS,
  deleteByOf,
  restoreUntilOf,
  type DeletionService,
  type DueDeletion,
} from './deletion'

/** Имя cookie сессии кабинета (HttpOnly). */
export const SESSION_COOKIE = 'turdus_session'

export type { ConsentMeta } from './consent'

/** Версия документа «Согласие на обработку ПД», под которой даётся согласие. */
export const CONSENT_VERSION = CONSENT_DOCUMENTS['personal-data'].version

const memoryStore = globalThis as typeof globalThis & {
  __turdusAccounts?: ReturnType<typeof memoryAuthStore>
}

let service:
  | Promise<{
      auth: AuthService
      /** Удаление кабинета по просьбе покупателя; без базы (dev в памяти) — нет. */
      deletion: DeletionService | null
      consent: (
        email: string,
        context: string,
        document?: ConsentDocument,
        meta?: ConsentMeta,
      ) => Promise<void>
      /**
       * Согласие человека, не оставившего контакт (обращение без почты): журнал без ПД,
       * ссылка на объект — `subjectRef` (например `support:<uuid>`).
       */
      anonymousConsent: (
        subjectRef: string,
        context: string,
        document?: ConsentDocument,
      ) => Promise<void>
      /** Решение о файлах cookie: версия текста, выбор, время, IP, браузер — без почты. */
      cookieConsent: (decision: CookieDecision, meta?: ConsentMeta) => Promise<void>
    }>
  | undefined

/**
 * Сервис входа и сессий на PostgreSQL (соединение Payload). Секрет кодов выводится из
 * PAYLOAD_SECRET отдельной меткой — отдельная переменная не нужна, секрет не уходит в клиент.
 */
export function getAccounts() {
  service ??= (async () => {
    // Разработка без базы: ACCOUNTS_STORE=memory — коды и сессии в памяти процесса.
    // В production не работает: там только PostgreSQL.
    if (process.env.NODE_ENV !== 'production' && process.env.ACCOUNTS_STORE === 'memory') {
      const email = getEmailProvider()
      const auth = createAuthService({
        // Один экземпляр на процесс: API-маршруты и страницы Next собирает отдельными модулями.
        store: (memoryStore.__turdusAccounts ??= memoryAuthStore()),
        secret: createHmac('sha256', process.env.PAYLOAD_SECRET || 'dev')
          .update('turdus:otp')
          .digest('hex'),
        sendCode: async ({ email: to, code, purpose }) =>
          email.send({ to, ...codeEmail(code, purpose) }),
      })
      return {
        auth,
        deletion: null,
        consent: async () => undefined,
        anonymousConsent: async () => undefined,
        cookieConsent: async () => undefined,
      }
    }
    const payload = await getPayload({ config })
    const db = payload.db.drizzle as unknown as Parameters<typeof pgAuthStore>[0]
    const secret = createHmac('sha256', process.env.PAYLOAD_SECRET ?? '')
      .update('turdus:otp')
      .digest('hex')
    const email = getEmailProvider()
    const store = pgAuthStore(db)
    const auth = createAuthService({
      store,
      secret,
      sendCode: async ({ email: to, code, purpose }) =>
        email.send({ to, ...codeEmail(code, purpose) }),
    })
    const consent = (
      to: string,
      context: string,
      document: ConsentDocument = 'personal-data',
      meta: ConsentMeta = {},
    ) =>
      recordConsent(
        db,
        consentEntry({ id: randomUUID(), email: to, context, document, meta, at: new Date() }),
      )
    const anonymousConsent = (
      subjectRef: string,
      context: string,
      document: ConsentDocument = 'personal-data',
    ) =>
      recordAnonymousConsent(db, {
        id: randomUUID(),
        document,
        version: CONSENT_DOCUMENTS[document].version,
        context,
        subjectRef,
        givenAt: new Date(),
      })
    const cookieConsent = (decision: CookieDecision, meta: ConsentMeta = {}) =>
      recordCookieConsent(db, {
        id: randomUUID(),
        ...decision,
        decidedAt: new Date(),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      })
    const deletion = createDeletionService({
      store: pgDeletionStore(db),
      revokeSessions: (customerId, at) => store.revokeCustomerSessions(customerId, at),
    })
    return { auth, deletion, consent, anonymousConsent, cookieConsent }
  })()
  // Не запоминаем неудачу (база была недоступна) — следующий запрос попробует снова.
  service.catch(() => {
    service = undefined
  })
  return service
}
