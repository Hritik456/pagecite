#!/usr/bin/env bash
# Migration + backup/restore drill (P5C), entirely in SCRATCH containers.
#   bash scripts/restore_drill.sh
# The dev stack is only read (one mysqldump, the same command as deploy/backup.sh). Nothing is written
# to the dev MySQL or the dev Redis. Steps:
#   1. mysqldump the dev DB (read-only, --single-transaction)
#   2. scratch mysql:8.4 + redis:8.4 on their own network and ports (33306 / 36379)
#   3. restore drill: restore into scratch db `restored`, reindex --all into the scratch Redis, then the
#      chunk count per tenant must equal between MySQL and Redis, and equal the dev DB's
#   4. migration V4 -> V5 on a copy: restore into scratch db `v4copy`, remove V5 there (drop api_keys,
#      delete its history row), flyway migrate -> V5, rows intact
#   5. V1 -> V5 on an empty scratch db + flyway validate
# Exit 0 only if every check passes. Scratch containers are removed at the end.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
NET=pagecite-drill
ROOTPW=drill-root
DUMP="$(mktemp -d)/dev.sql"
fail=0
check() { if [ "$2" = "$3" ]; then echo "  [PASS] $1 ($2)"; else echo "  [FAIL] $1: got '$2', expected '$3'"; fail=1; fi; }

cleanup() {
  docker rm -f pc-drill-mysql pc-drill-redis >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -f "$DUMP"
}
trap cleanup EXIT

echo "== 1. dump the dev DB (read-only)"
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -uroot --single-transaction --quick \
  --routines --events --no-tablespaces --set-gtid-purged=OFF "$MYSQL_DATABASE"' > "$DUMP"
echo "  dump: $(wc -c < "$DUMP") bytes"
dev_counts="$(docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -N -uroot "$MYSQL_DATABASE" -e \
  "SELECT c.tenant_id, COUNT(*) FROM chunks c JOIN documents d ON d.id=c.document_id WHERE c.version=d.active_version GROUP BY c.tenant_id ORDER BY 1"' | tr -d '\r')"

echo "== 2. scratch mysql + redis"
docker network create "$NET" >/dev/null
docker run -d --name pc-drill-mysql --network "$NET" -p 33306:3306 -e MYSQL_ROOT_PASSWORD="$ROOTPW" mysql:8.4 >/dev/null
docker run -d --name pc-drill-redis --network "$NET" -p 36379:6379 redis:8.4 >/dev/null
for _ in $(seq 1 60); do docker exec pc-drill-mysql mysqladmin ping -h 127.0.0.1 -uroot -p"$ROOTPW" --silent 2>/dev/null && break; sleep 2; done
sleep 3
sq() { docker exec -i -e MYSQL_PWD="$ROOTPW" pc-drill-mysql mysql -N -uroot "$@"; }

echo "== 3. restore drill"
sq -e "CREATE DATABASE restored; CREATE DATABASE v4copy; CREATE DATABASE empty_db;"
sq restored < "$DUMP"
restored_counts="$(sq restored -e "SELECT c.tenant_id, COUNT(*) FROM chunks c JOIN documents d ON d.id=c.document_id WHERE c.version=d.active_version GROUP BY c.tenant_id ORDER BY 1" | tr -d '\r')"
check "restored chunk counts per tenant equal the dev DB" "$restored_counts" "$dev_counts"
DATABASE_URL="mysql+pymysql://root:$ROOTPW@127.0.0.1:33306/restored" REDIS_URL="redis://127.0.0.1:36379/0" \
  uv run flask --app apps.api reindex --all > /tmp/pc-drill-reindex.txt
redis_counts="$(DATABASE_URL="mysql+pymysql://root:$ROOTPW@127.0.0.1:33306/restored" REDIS_URL="redis://127.0.0.1:36379/0" uv run python - <<'EOF'
from sqlalchemy import create_engine, text
from apps.api.config import Settings
from apps.api.search_index import count_tenant, index_config, make_redis
s = Settings()
r, cfg = make_redis(s.redis_url), index_config(s)
with create_engine(s.database_url).connect() as conn:
    tenants = [t for (t,) in conn.execute(text("SELECT DISTINCT tenant_id FROM chunks ORDER BY 1"))]
import sys  # raw bytes: on Windows print() would write CRLF and break the comparison
sys.stdout.buffer.write("\n".join(f"{t}\t{count_tenant(r, cfg, t)}" for t in tenants).encode())
EOF
)"
check "scratch Redis (rebuilt by reindex --all) equals restored MySQL per tenant" "$redis_counts" "$restored_counts"

echo "== 4. migration V4 -> V5 on a copy"
sq v4copy < "$DUMP"
before="$(sq v4copy -e "SELECT COUNT(*) FROM chunks")"
sq v4copy -e "DROP TABLE api_keys; DELETE FROM flyway_schema_history WHERE version = '5';"
check "copy is at V4" "$(sq v4copy -e "SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1")" "4"
docker run --rm --network "$NET" -v "$PWD/db/migrations:/flyway/migrations:ro" flyway/flyway:11 \
  "-url=jdbc:mysql://pc-drill-mysql:3306/v4copy?allowPublicKeyRetrieval=true&useSSL=false" -user=root -password="$ROOTPW" \
  -locations=filesystem:/flyway/migrations migrate 2>&1 | grep -E "Successfully applied|Migrating schema" | sed 's/^/  /'
check "copy is at V5 after migrate" "$(sq v4copy -e "SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1")" "5"
check "api_keys exists after migrate" "$(sq v4copy -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='v4copy' AND table_name='api_keys'")" "1"
check "rows intact through V4 -> V5" "$(sq v4copy -e "SELECT COUNT(*) FROM chunks")" "$before"

echo "== 5. V1 -> V5 on an empty DB + validate"
docker run --rm --network "$NET" -v "$PWD/db/migrations:/flyway/migrations:ro" flyway/flyway:11 \
  "-url=jdbc:mysql://pc-drill-mysql:3306/empty_db?allowPublicKeyRetrieval=true&useSSL=false" -user=root -password="$ROOTPW" \
  -locations=filesystem:/flyway/migrations migrate validate 2>&1 | grep -E "Successfully (applied|validated)" | sed 's/^/  /'
check "empty DB migrated to V5" "$(sq empty_db -e "SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1")" "5"

[ "$fail" = 0 ] && echo "PASS" || echo "FAIL"
exit "$fail"
