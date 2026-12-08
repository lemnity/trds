import { getFieldsToSign, jwtSign } from 'payload'
import type { Endpoint, PayloadRequest, TypedUser } from 'payload'
import { addSessionToUser, generatePayloadCookie } from 'payload/shared'
import { z } from 'zod'

import { sharedRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import type { AuthService } from '@/modules/accounts/service'

import { ADMIN_USERS_SLUG } from '../access/roles'
import { writeCmsAudit, type CmsAuditWriter } from '../audit'
import { publicError } from '../errors'
import { json, readBody, sameOrigin } from '../endpoints/http'
import { mfaVerifiedCookie } from './endpoints'
import { createMfaService, mfaKeysFromEnv } from './mfa'
import { payloadMfaStore } from './mfaStore'
import {
  checkSuperAdminPassword,
  createSuperAdminVerifier,
  superAdminFromEnv,
  type SuperAdminConfig,
} from './superAdmin'

/**
 * Вход сотрудника без пароля: почта → код из письма (здесь) → код из приложения (экран /admin/mfa,
 * src/payload/auth/endpoints.ts). Пароль Payload не используется: вход по нему закрыт хуком
 * `blockPasswordLogin` (кроме создания первого пользователя). Сессию выдаём теми же функциями,
 * что и обычный вход Payload, — дальше всё (MfaGate, выход, отзыв сессий) работает как раньше.
 *
 *   POST /api/cms/auth/code   { email }        → 200 { ok } (одинаково для любой почты)
 *   POST /api/cms/auth/login  { email, code }  → 200 { ok } + cookie сессии; 400 invalid_code
 *
 * Супер-админ из .env (src/payload/auth/superAdmin.ts): письмо ему не отправляется, а в /login
 * вместо кода из письма он вводит код из приложения — и сразу получает сессию с пройденным
 * вторым фактором. Ответы /code одинаковые, по ним почту супер-админа не узнать.
 */

export type StaffDoc = TypedUser & { id: number | string; email: string }

export type CodeLoginDeps = {
  accounts: () => Promise<Pick<AuthService, 'requestCode' | 'verifyStaffCode'>>
  findStaff: (req: PayloadRequest, email: string) => Promise<StaffDoc | null>
  /** Начать сессию Payload; вернуть заголовок Set-Cookie и id сессии. */
  issueSession: (req: PayloadRequest, user: StaffDoc) => Promise<{ cookie: string; sid: string }>
  audit: CmsAuditWriter
  superAdmin: () => SuperAdminConfig | null
  /** Код из приложения супер-админа (с защитой от повтора). */
  verifySuperAdminCode: (config: SuperAdminConfig, code: string) => boolean
  /** Код из приложения, привязанного сотрудником на /admin/mfa (по QR). */
  verifyEnrolledCode: (req: PayloadRequest, userId: string, code: string) => Promise<boolean>
  /** Найти сотрудника супер-админа или создать его (администратор театра + системный). */
  ensureSuperAdmin: (req: PayloadRequest, email: string) => Promise<StaffDoc>
  /** Set-Cookie «второй фактор пройден». */
  mfaCookie: (userId: string, sid: string) => string
  /**
   * Неверные коды/пароли супер-админа с одного IP: 5 за 15 минут. Ключ по IP, чтобы посторонний
   * не мог одними неверными попытками заблокировать вход владельцу с его адреса.
   */
  superAdminFailures: RateLimiter
  /** Общий потолок неверных попыток супер-админа со всех IP (против перебора с многих адресов). */
  superAdminFailuresTotal: RateLimiter
  requestsByIp: RateLimiter
  loginsByIp: RateLimiter
}

const clientIp = (req: PayloadRequest) =>
  req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'

const emailSchema = z.string().trim().toLowerCase().pipe(z.email())
// 6 цифр — код из письма или приложения; до 12 — постоянный код супер-админа.
const loginSchema = z.object({ email: emailSchema, code: z.string().regex(/^\d{6,12}$/) })
const passwordSchema = z.object({ email: emailSchema, password: z.string().min(1).max(256) })

const defaultDeps: CodeLoginDeps = {
  // Динамический импорт: модуль аккаунтов тянет payload.config (цикл с конфигом).
  accounts: async () => (await (await import('@/modules/accounts')).getAccounts()).auth,
  findStaff: async (req, email) => {
    const doc = (await req.payload.db.findOne({
      collection: ADMIN_USERS_SLUG,
      req,
      where: { email: { equals: email } },
    })) as (StaffDoc & { hash?: unknown; salt?: unknown }) | null
    if (!doc) return null
    // Как во входе Payload: хеш и соль пароля не попадают в документ сессии.
    const user = { ...doc }
    delete user.hash
    delete user.salt
    return user
  },
  issueSession: async (req, user) => {
    const collectionConfig = req.payload.collections[ADMIN_USERS_SLUG].config
    const { sid } = await addSessionToUser({ collectionConfig, payload: req.payload, req, user })
    const { token } = await jwtSign({
      fieldsToSign: getFieldsToSign({ collectionConfig, email: user.email, sid, user }),
      secret: req.payload.secret,
      tokenExpiration: collectionConfig.auth.tokenExpiration,
    })
    const cookie = generatePayloadCookie({
      collectionAuthConfig: collectionConfig.auth,
      cookiePrefix: req.payload.config.cookiePrefix,
      token,
    }) as string
    // Без sid второй фактор не к чему привязать (roles.ts: mfaVerified).
    if (!sid) throw new Error('payload sessions are disabled for admin users')
    return { cookie, sid }
  },
  audit: writeCmsAudit,
  superAdmin: superAdminFromEnv,
  verifySuperAdminCode: createSuperAdminVerifier(),
  ensureSuperAdmin: async (req, email) => {
    const found = await defaultDeps.findStaff(req, email)
    if (found) return found
    // Без пользователя в req хуки считают это доверенным серверным кодом; пароль задаст
    // beforeValidate (случайный — вход по паролю всё равно закрыт).
    await req.payload.create({
      collection: ADMIN_USERS_SLUG,
      data: { email, role: 'admin', systemAdmin: true },
      overrideAccess: true,
    })
    const created = await defaultDeps.findStaff(req, email)
    if (!created) throw new Error('super admin was not created')
    return created
  },
  verifyEnrolledCode: async (req, userId, code) => {
    const mfa = createMfaService({ store: payloadMfaStore(req.payload), keys: mfaKeysFromEnv() })
    return (await mfa.verify(userId, { code })).ok
  },
  mfaCookie: (userId, sid) => mfaVerifiedCookie(userId, sid),
  superAdminFailures: sharedRateLimiter({
    name: 'cms.superadmin.fail.ip',
    limit: 5,
    windowMs: 15 * 60_000,
  }),
  superAdminFailuresTotal: sharedRateLimiter({
    name: 'cms.superadmin.fail.total',
    limit: 100,
    windowMs: 15 * 60_000,
  }),
  requestsByIp: sharedRateLimiter({
    name: 'cms.code_request.ip',
    limit: 20,
    windowMs: 10 * 60_000,
  }),
  loginsByIp: sharedRateLimiter({ name: 'cms.code_login.ip', limit: 30, windowMs: 10 * 60_000 }),
}

const INVALID_CODE = { code: 'invalid_code', message: 'Неверный или устаревший код.' }
const INVALID_PASSWORD = { code: 'invalid_credentials', message: 'Неверная почта или пароль.' }
const TOO_MANY = { code: 'too_many', message: 'Слишком много попыток. Попробуйте позже.' }
const FORBIDDEN = { code: 'forbidden', message: 'Запрещено.' }

export function codeLoginEndpoints(overrides: Partial<CodeLoginDeps> = {}): Endpoint[] {
  const deps = { ...defaultDeps, ...overrides }

  /** Можно ли ещё пробовать вход супер-админа с этого IP. */
  const superAdminAllowed = async (req: PayloadRequest) =>
    (await deps.superAdminFailures.allowed(`ip:${clientIp(req)}`)) &&
    (await deps.superAdminFailuresTotal.allowed('all'))

  const superAdminFailed = async (req: PayloadRequest) => {
    await deps.superAdminFailures.hit(`ip:${clientIp(req)}`)
    await deps.superAdminFailuresTotal.hit('all')
  }

  const superAdminAudit =
    (req: PayloadRequest, action: string) => (result: 'ok' | 'denied', entityId: string) =>
      deps.audit(req, { action, entity: ADMIN_USERS_SLUG, entityId, result })

  /** Сессия супер-админа сразу с пройденным вторым фактором. */
  const grantSuperAdmin = async (
    req: PayloadRequest,
    config: SuperAdminConfig,
    existing: StaffDoc | null,
    audit: (result: 'ok', entityId: string) => Promise<void>,
  ) => {
    const staff = existing ?? (await deps.ensureSuperAdmin(req, config.email))
    const session = await deps.issueSession(req, staff)
    await audit('ok', String(staff.id))
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    headers.append('Set-Cookie', session.cookie)
    headers.append('Set-Cookie', deps.mfaCookie(String(staff.id), session.sid))
    return Response.json({ ok: true }, { headers })
  }

  const superAdminLogin = async (req: PayloadRequest, config: SuperAdminConfig, code: string) => {
    const audit = superAdminAudit(req, 'cms.login.superadmin')
    if (!(await superAdminAllowed(req))) return json(TOO_MANY, 429)
    // Подходит код от ключа из .env или из приложения, привязанного на /admin/mfa по QR.
    const existing = await deps.findStaff(req, config.email)
    const valid =
      deps.verifySuperAdminCode(config, code) ||
      (!!existing &&
        /^\d{6}$/.test(code) &&
        (await deps.verifyEnrolledCode(req, String(existing.id), code)))
    if (!valid) {
      await superAdminFailed(req)
      await audit('denied', existing ? String(existing.id) : 'superadmin')
      return json(INVALID_CODE, 400)
    }
    return grantSuperAdmin(req, config, existing, audit)
  }

  return [
    {
      path: '/cms/auth/code',
      method: 'post',
      handler: async (req) => {
        if (!sameOrigin(req)) return json(FORBIDDEN, 403)
        if (!(await deps.requestsByIp.hit(clientIp(req)))) return json(TOO_MANY, 429)
        const email = emailSchema.safeParse((await readBody(req)).email)
        if (!email.success) return json({ code: 'invalid', message: 'Проверьте почту.' }, 400)
        // Супер-админ входит по коду из приложения — письмо не нужно.
        if (deps.superAdmin()?.email === email.data) return json({ ok: true })
        // Письмо — только сотруднику; ответ одинаковый, чтобы по нему нельзя было подобрать почты.
        if (!(await deps.findStaff(req, email.data))) return json({ ok: true })
        const auth = await deps.accounts()
        const result = await auth.requestCode({ email: email.data, purpose: 'staff' })
        if (!result.ok)
          return json(
            {
              code: result.error,
              message: result.error === 'cooldown' ? 'Код уже отправлен.' : 'Слишком много писем.',
              retryAfter: result.retryAfter,
            },
            429,
          )
        return json({ ok: true })
      },
    },
    {
      path: '/cms/auth/login',
      method: 'post',
      handler: async (req) => {
        if (!sameOrigin(req)) return json(FORBIDDEN, 403)
        if (!(await deps.loginsByIp.hit(clientIp(req)))) return json(TOO_MANY, 429)
        const input = loginSchema.safeParse(await readBody(req))
        if (!input.success) return json(INVALID_CODE, 400)
        const { email, code } = input.data
        const superAdmin = deps.superAdmin()
        if (superAdmin?.email === email) return superAdminLogin(req, superAdmin, code)
        const staff = await deps.findStaff(req, email)
        const valid = staff ? await (await deps.accounts()).verifyStaffCode({ email, code }) : false
        if (!staff || !valid) {
          if (staff)
            await deps.audit(req, {
              action: 'cms.login.email_code',
              entity: ADMIN_USERS_SLUG,
              entityId: String(staff.id),
              result: 'denied',
            })
          return json(INVALID_CODE, 400)
        }
        const { cookie } = await deps.issueSession(req, staff)
        await deps.audit(req, {
          action: 'cms.login.email_code',
          entity: ADMIN_USERS_SLUG,
          entityId: String(staff.id),
          result: 'ok',
        })
        return Response.json(
          { ok: true },
          { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie } },
        )
      },
    },
    {
      // Вход супер-админа «почта + пароль» (SUPERADMIN_PASSWORD в .env). Другим сотрудникам
      // пароль не подходит никогда — у них вход только по кодам.
      path: '/cms/auth/password',
      method: 'post',
      handler: async (req) => {
        if (!sameOrigin(req)) return json(FORBIDDEN, 403)
        if (!(await deps.loginsByIp.hit(clientIp(req)))) return json(TOO_MANY, 429)
        const input = passwordSchema.safeParse(await readBody(req))
        if (!input.success) return json(INVALID_PASSWORD, 400)
        const config = deps.superAdmin()
        if (!config?.password || input.data.email !== config.email)
          return json(INVALID_PASSWORD, 400)
        const audit = superAdminAudit(req, 'cms.login.superadmin_password')
        if (!(await superAdminAllowed(req))) return json(TOO_MANY, 429)
        const existing = await deps.findStaff(req, config.email)
        if (!checkSuperAdminPassword(config, input.data.password)) {
          await superAdminFailed(req)
          await audit('denied', existing ? String(existing.id) : 'superadmin')
          return json(INVALID_PASSWORD, 400)
        }
        return grantSuperAdmin(req, config, existing, audit)
      },
    },
  ]
}

export const PASSWORD_LOGIN_DISABLED =
  'Вход по паролю отключён: войдите по коду из письма и коду из приложения.'

const requestPath = (req: PayloadRequest) => {
  try {
    return new URL(req.url ?? '', 'http://local').pathname
  } catch {
    return ''
  }
}

/**
 * Хук `beforeValidate` сотрудников: создание первого пользователя через /admin/create-first-user.
 * Пока в базе нет сотрудников, Payload пускает туда любого — и тот становится администратором.
 * На проде закрыто: супер-админ из .env создаётся сам при первом входе (ensureSuperAdmin).
 * Открыть разово — CMS_ALLOW_FIRST_REGISTER=1.
 */
export const blockFirstRegister = ({ req }: { req: PayloadRequest }) => {
  if (!requestPath(req).endsWith('/first-register')) return
  if (process.env.NODE_ENV !== 'production' || process.env.CMS_ALLOW_FIRST_REGISTER === '1') return
  throw publicError('Создание первого пользователя отключено.', 403)
}

/**
 * Хук `beforeOperation` сотрудников: «забыли пароль» закрыто — пароля у сотрудников нет, а
 * открытый адрес позволял бы слать письма на любые почты сотрудников. Без токена из письма
 * reset-password тоже не работает.
 */
export const blockForgotPassword = ({ operation }: { operation: string }) => {
  if (operation === 'forgotPassword') throw publicError(PASSWORD_LOGIN_DISABLED, 403)
}

/**
 * Хук `beforeLogin` сотрудников: вход по паролю закрыт. Исключение — создание первого
 * пользователя (Payload сразу входит им по паролю, иначе пустую админку не запустить).
 */
export const blockPasswordLogin = ({ req }: { req: PayloadRequest }) => {
  if (requestPath(req).endsWith('/first-register')) return
  throw publicError(PASSWORD_LOGIN_DISABLED, 403)
}
