#!/usr/bin/env bash
# Создаёт .env со случайными секретами. Запуск: ./setup.sh
set -euo pipefail
cd "$(dirname "$0")"

if [ -f .env ]; then
  echo ".env уже существует — ничего не меняю."
  exit 0
fi

command -v openssl >/dev/null || { echo "Нужен openssl (или заполните .env вручную по .env.example)"; exit 1; }
ADMIN_PASSWORD="$(openssl rand -hex 8)"

cat > .env <<ENV
POSTGRES_USER=helpdesk
POSTGRES_PASSWORD=$(openssl rand -hex 16)
POSTGRES_DB=helpdesk
JWT_SECRET=$(openssl rand -hex 32)
ADMIN_EMAIL=admin@university.ru
ADMIN_PASSWORD=${ADMIN_PASSWORD}
SEED_DEMO=true
DEMO_PASSWORD=demo12345
CORS_ORIGIN=
ENV
chmod 600 .env

echo "Готово. Создан .env"
echo "  Администратор: admin@university.ru / ${ADMIN_PASSWORD}"
echo "  Демо:          staff@university.ru и student@university.ru / demo12345"
echo "Дальше: docker compose up --build   →   http://localhost:8000"
