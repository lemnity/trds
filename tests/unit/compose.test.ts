import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// T-012: свойства production-окружения, которые нельзя потерять при правках compose.
type Service = {
  image?: string
  build?: unknown
  command?: string | string[]
  ports?: unknown[]
  networks?: string[]
  healthcheck?: unknown
  depends_on?: Record<string, { condition: string }>
  environment?: Record<string, string>
  entrypoint?: string[]
  volumes?: string[]
  logging?: { driver?: string; options?: Record<string, string> }
}
type Compose = {
  services: Record<string, Service>
  networks: Record<string, { internal?: boolean } | null>
}

const root = path.resolve(import.meta.dirname, '../..')
// merge: раскрывать `<<: *app-env`, как это делает docker compose.
const compose = parse(readFileSync(path.join(root, 'docker-compose.yml'), 'utf8'), {
  merge: true,
}) as Compose
const service = (name: string) => {
  const s = compose.services[name]
  if (!s) throw new Error(`service ${name} is missing`)
  return s
}

describe('docker-compose.yml', () => {
  it('defines app, worker, migrate, postgres, caddy, backup and mailrelay', () => {
    expect(Object.keys(compose.services).sort()).toEqual([
      'app',
      'backup',
      'caddy',
      'mailrelay',
      'migrate',
      'postgres',
      'worker',
    ])
  })

  it('applies migrations before app and worker start', () => {
    const migrate = service('migrate')
    expect(migrate.networks).toEqual(['backend'])
    expect(migrate.depends_on?.postgres?.condition).toBe('service_healthy')
    for (const name of ['app', 'worker']) {
      expect(service(name).depends_on?.migrate?.condition).toBe('service_completed_successfully')
    }
  })

  it('passes integrations to app and worker and keeps media on a backed-up volume', () => {
    for (const name of ['app', 'worker']) {
      const env = service(name).environment ?? {}
      for (const key of ['EMAIL_PROVIDER', 'SMTP_HOST', 'PAYMENT_PROVIDER', 'YANDEX_CLIENT_ID']) {
        expect(env, `${name}.${key}`).toHaveProperty(key)
      }
      expect(env.MEDIA_DIR).toBe('/app/media')
    }
    expect(service('app').volumes).toContain('media:/app/media')
    expect(service('backup').volumes).toContain('media:/media:ro')
    expect(service('backup').environment?.MEDIA_DIR).toBe('/media')
  })

  it('keeps PostgreSQL unreachable from outside', () => {
    const postgres = service('postgres')
    expect(postgres.ports).toBeUndefined()
    expect(postgres.networks).toEqual(['backend'])
    expect(compose.networks.backend?.internal).toBe(true)
  })

  it('publishes ports only through caddy', () => {
    for (const name of ['app', 'worker', 'postgres', 'backup', 'mailrelay']) {
      expect(service(name).ports).toBeUndefined()
    }
    expect(service('caddy').ports?.length).toBeGreaterThan(0)
  })

  it('pins third-party images by digest', () => {
    for (const name of ['postgres', 'caddy', 'backup', 'mailrelay']) {
      expect(service(name).image).toMatch(/:[\w.-]+@sha256:[0-9a-f]{64}$/)
    }
  })

  it('runs app and worker from the same project image', () => {
    expect(service('app').image).toBe(service('worker').image)
    expect(service('app').build).toBeDefined()
    expect(service('worker').command).toEqual(['node', 'worker.mjs'])
  })

  it('starts app and worker only after a healthy database', () => {
    for (const name of ['app', 'worker']) {
      expect(service(name).depends_on?.postgres?.condition).toBe('service_healthy')
    }
    expect(service('postgres').healthcheck).toBeDefined()
    expect(service('app').healthcheck).toBeDefined()
  })

  it('takes secrets only from the environment, never inline', () => {
    for (const [name, s] of Object.entries(compose.services)) {
      for (const [key, value] of Object.entries(s.environment ?? {})) {
        // Обязательные — с проверкой `:?`; необязательные интеграции — пустые по умолчанию `:-}`.
        if (/PASSWORD|SECRET|DATABASE_URL/.test(key)) {
          expect(value, `${name}.${key}`).toMatch(/\$\{[A-Z_]+(:\?|:-\})/)
        }
      }
    }
  })

  // T-014/T-015: бэкап и файлы состояния для /api/health.
  it('runs daily backups with the same PostgreSQL image, inside the backend network only', () => {
    const backup = service('backup')
    expect(backup.image).toBe(service('postgres').image)
    expect(backup.networks).toEqual(['backend'])
    expect(backup.entrypoint).toEqual(['bash', '/scripts/backup-scheduler.sh'])
    expect(backup.depends_on?.postgres?.condition).toBe('service_healthy')
    expect(backup.volumes).toEqual(
      expect.arrayContaining(['./scripts:/scripts:ro', 'backups:/backups', 'ops-state:/app/state']),
    )
  })

  it('shares worker heartbeat and backup status with the app read-only', () => {
    expect(service('worker').volumes).toContain('ops-state:/app/state')
    expect(service('app').volumes).toContain('ops-state:/app/state:ro')
    for (const name of ['app', 'worker']) {
      expect(service(name).environment?.WORKER_HEARTBEAT_FILE).toBe(
        '/app/state/worker-heartbeat.json',
      )
    }
    expect(service('app').environment?.BACKUP_STATUS_FILE).toBe(
      service('backup').environment?.BACKUP_STATUS_FILE,
    )
  })

  // 152-ФЗ ст. 5 ч. 7: логи контейнеров не копятся бесконечно.
  it('rotates container logs of every service (json-file, max-size, max-file)', () => {
    for (const [name, s] of Object.entries(compose.services)) {
      expect(s.logging?.driver, name).toBe('json-file')
      expect(s.logging?.options?.['max-size'], name).toMatch(/^\d+m$/)
      expect(Number(s.logging?.options?.['max-file']), name).toBeGreaterThan(0)
    }
  })

  it('lets the worker override retention periods from .env', () => {
    const env = service('worker').environment ?? {}
    expect(env).toHaveProperty('LEADS_RETENTION_DAYS')
    expect(env).toHaveProperty('OUTBOX_RETENTION_DAYS')
  })
})
