/* Создан Payload; POST/PATCH обёрнуты проверкой сессии для загрузок (src/payload/uploadGuard.ts). */
import config from '@payload-config'
import '@payloadcms/next/css'
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from '@payloadcms/next/routes'
import { getPayload } from 'payload'

import { guardUploads, type UploadAuth } from '@/payload/uploadGuard'

const staffAuth = async (): Promise<UploadAuth> => {
  const payload = await getPayload({ config })
  return async (headers) => (await payload.auth({ headers })).user
}

export const GET = REST_GET(config)
export const POST = guardUploads(REST_POST(config), staffAuth)
export const DELETE = REST_DELETE(config)
export const PATCH = guardUploads(REST_PATCH(config), staffAuth)
export const PUT = guardUploads(REST_PUT(config), staffAuth)
export const OPTIONS = REST_OPTIONS(config)
