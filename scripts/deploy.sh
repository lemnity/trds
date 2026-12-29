#!/usr/bin/env bash
# Выкладка готовых образов из GitHub Container Registry (.github/workflows/image.yml) на сервер:
#
#   cd /opt/trds && scripts/deploy.sh sha-1a2b3c4      # тег из сводки запуска Image в GitHub
#
# Порядок: скачать образы (сайт продолжает работать) → бэкап базы → записать тег в .env →
# `docker compose up -d --no-build` (миграции — сервис migrate, как при обычном запуске) →
# дождаться healthy. Откат — тот же скрипт с прежним тегом (он печатается в начале).
# В .env должны быть TRDS_APP_IMAGE и TRDS_MIGRATE_IMAGE (docs/runbook.md, «Выкладка»).
set -euo pipefail

tag="${1:-}"
if [[ ! "$tag" =~ ^[a-z0-9][a-z0-9._-]{0,127}$ ]]; then
  echo "Использование: scripts/deploy.sh <тег образа, например sha-1a2b3c4>" >&2
  exit 2
fi

cd "$(dirname "$0")/.."
[[ -f .env ]] || { echo ".env не найден в $(pwd)" >&2; exit 1; }
for var in TRDS_APP_IMAGE TRDS_MIGRATE_IMAGE; do
  grep -q "^${var}=." .env || { echo "В .env не задан ${var}" >&2; exit 1; }
done

backup_dir="${DEPLOY_BACKUP_DIR:-/root/manual-backups}"
previous="$(grep '^TRDS_TAG=' .env | tail -1 | cut -d= -f2- || true)"
echo "deploy: ${previous:-local} → ${tag}"
[[ -n "$previous" ]] && echo "deploy: откат при проблеме — scripts/deploy.sh ${previous}"

# 1. Образы — до любых изменений: если реестр недоступен, сайт работает на прежней версии.
TRDS_TAG="$tag" docker compose pull migrate app worker

# 2. Бэкап базы перед миграциями новой версии.
mkdir -p "$backup_dir"
dump="${backup_dir}/before-deploy-${tag}-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > "$dump"
echo "deploy: бэкап базы ${dump}"

# 3. Тег в .env — им пользуются и последующие `docker compose` без переменных.
if grep -q '^TRDS_TAG=' .env; then
  sed -i "s/^TRDS_TAG=.*/TRDS_TAG=${tag}/" .env
else
  echo "TRDS_TAG=${tag}" >> .env
fi

# 4. Перезапуск: migrate применяет миграции, app и worker стартуют после него.
docker compose up -d --no-build

# 5. Ждём healthy (healthcheck app — /api/health).
for _ in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q app)" 2>/dev/null || true)"
  if [[ "$status" == "healthy" ]]; then
    echo "deploy: готово, работает ${tag}"
    # Старые версии образов (~3 ГБ на выкладку) иначе копятся на диске: оставляем текущую и
    # прежнюю — для отката; остальные при нужде скачиваются из реестра заново.
    for var in TRDS_APP_IMAGE TRDS_MIGRATE_IMAGE; do
      repo="$(grep "^${var}=" .env | tail -1 | cut -d= -f2-)"
      docker images "$repo" --format '{{.Tag}}' | while read -r old; do
        [[ "$old" == "$tag" || "$old" == "${previous:-}" || "$old" == "<none>" ]] && continue
        docker rmi "${repo}:${old}" > /dev/null || true
      done
    done
    docker image prune -f > /dev/null
    exit 0
  fi
  sleep 3
done

echo "deploy: app не стал healthy за 3 минуты — смотрите 'docker compose logs --since 10m app migrate'" >&2
[[ -n "$previous" ]] && echo "deploy: откат — scripts/deploy.sh ${previous}" >&2
exit 1
