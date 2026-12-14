# Hotel Booking

Учебный проект для бронирования гостиничных номеров. Backend написан на NestJS, данные хранятся в PostgreSQL через Prisma, frontend — на Next.js.

## Запуск всего проекта через Docker

Из корневой папки проекта выполни:

```bash
docker compose up --build
```

Docker запустит PostgreSQL, backend и frontend, применит миграции и добавит тестовые данные. Сайт будет доступен на `http://localhost:8989`, backend — на `http://localhost:3101`. Порты можно изменить в корневом `.env`. Для развёртывания на сервере укажи там публичные адреса, например `FRONTEND_URL=http://<адрес-сервера>:8989` и `NEXT_PUBLIC_API_URL=http://<адрес-сервера>:3101`, затем пересобери контейнеры командой `docker compose up --build`. Убедись, что нужные порты разрешены в firewall сервера. Для остановки нажми `Ctrl+C` или выполни `docker compose down`; данные PostgreSQL сохраняются в Docker volume.

Для отправки кодов по email в Docker заполни SMTP-переменные в `backend/.env` (создай его из `backend/.env.example`, если файла ещё нет) и пересоздай backend командой `docker compose up -d backend`. При обычном запуске через Render настройки задаются отдельно в панели Render.

## Запуск

### Backend

```bash
cd backend
npm install
cp .env.example .env
```

Заполни `DATABASE_URL` и `JWT_SECRET` в `.env`. Для отправки кодов подтверждения по email также настрой `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` и `SMTP_FROM`.

Примени миграции, добавь начальные данные и запусти сервер:

```bash
npx prisma migrate deploy
npx prisma db seed
npm run start:dev
```

Seed добавляет категории, номера, а также 50 тестовых пользователей и бронирований. Повторный запуск не создаёт дубликаты. Backend по умолчанию запускается на `http://localhost:4044`.

### Frontend

В отдельном терминале:

```bash
cd frontend
npm install
npm run dev
```

Frontend по умолчанию обращается к backend на `http://localhost:4044`. При необходимости адрес можно задать переменной `NEXT_PUBLIC_API_URL`.

## Возможности

- Регистрация и вход с подтверждением email-кодом.
- Просмотр и бронирование номеров, управление бронированиями и профилем.
- Административная панель для управления номерами, пользователями и бронированиями.
- Поиск, сортировка и фильтрация записей.
- Аналитика загрузки, выручки, отмен, тарифов питания и популярных номеров.
- Скачивание отчёта аналитики в формате SVG.
- Уведомления о бронированиях в реальном времени.

## Проверки

В папке `backend`:

```bash
npm test
npm run build
npm run lint
```

В папке `frontend`:

```bash
npm run lint
npx tsc --noEmit
npm run build
```
