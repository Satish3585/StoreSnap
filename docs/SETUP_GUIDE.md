# StoreSnap — Setup Guide (Windows PowerShell & Docker)

## Prerequisites
- **Node.js** 20+ (verified on `v24.15.0`) and **npm** (`11.x`)
- **MongoDB** 6+ / 7+ configured as a **replica set (`rs0`)** for multi-document transactions (`orders`, `public checkout`, `sync push`)
- **Redis** 7+ (optional in local dev; required for distributed rate limiting in production)
- **Docker Desktop** (optional — easiest way to run MongoDB `rs0` + Redis + API + Nginx together)

---

## Option A — Docker Compose (Recommended Full Stack)

```powershell
Set-Location e:\StoreSnap
docker compose up --build -d
# Check container health
docker compose ps
# Optional: seed sample fixture data (store_ankali_01)
docker compose exec backend npm run seed
```

- Frontend (Nginx): `http://localhost:8080`
- Backend API (proxied): `http://localhost:8080/api/health`

To stop:

```powershell
docker compose down
```

---

## Option B — Local Development (Windows PowerShell)

### 1. Start MongoDB (Replica Set) & Redis
Ensure MongoDB is running with `--replSet rs0` and initialized (`rs.initiate()`), and optionally start Redis on `127.0.0.1:6379`.

### 2. Configure & Run Backend

```powershell
Set-Location e:\StoreSnap\Backend
Copy-Item .env.example .env
# Edit .env and set strong JWT_SECRET / JWT_REFRESH_SECRET (>= 32 chars) and MONGO_URI
npm install
npm test
npm run dev
```

Optional sample seed fixture (idempotent for `store_ankali_01`, demo login `owner@storesnap.in` / `StoreSnap@2026`):

```powershell
Set-Location e:\StoreSnap\Backend
npm run seed
```

### 3. Configure & Run Frontend

In a second PowerShell window:

```powershell
Set-Location e:\StoreSnap\Frontend
Copy-Item .env.example .env
# Verify VITE_API_BASE_URL=http://localhost:5000/api
npm install
npm run build
npm run dev
```

Open `http://localhost:5173`.

---

## Key Environment Variables

### `Backend/.env`
- `NODE_ENV`: `development` or `production`
- `PORT`: default `5000`
- `MONGO_URI`: e.g. `mongodb://127.0.0.1:27017/storesnap?replicaSet=rs0`
- `REDIS_URL`: optional in dev, e.g. `redis://127.0.0.1:6379`
- `JWT_SECRET` / `JWT_REFRESH_SECRET`: **required strong secrets (>= 32 chars) in production**
- `CORS_ORIGIN`: comma-separated allowed origins (no `*` in production)
- `ENFORCE_AUTH`: defaults to `true` in production (`false` in dev if unset)
- `REQUIRE_TRANSACTIONS`: defaults to `true` in production
- `BCRYPT_COST`: minimum `12`
- `MAX_UPLOAD_BYTES`: default `5242880` (5 MB)
- `UPLOADS_DIR`: optional override for `Backend/uploads/`
- `PAYMENT_GATEWAY_PROVIDER` / `PAYMENT_WEBHOOK_SECRET`: optional HMAC webhook gateway
- `OCR_API_URL` / `OCR_API_KEY`: optional server-side Vision OCR API

### `Frontend/.env`
- `VITE_API_BASE_URL`: e.g. `http://localhost:5000/api`
- `VITE_STORE_ID`: optional initial workspace ID (never hardcode a town name)

---

## Automated Checks & Build Commands

```powershell
# Backend unit & in-process HTTP tests
Set-Location e:\StoreSnap\Backend
npm test

# Frontend production bundle
Set-Location e:\StoreSnap\Frontend
npm run build

# Optional Playwright smoke suite (requires running app + browsers installed)
npx playwright test
```

---

## Troubleshooting

- **API unreachable banner in UI:** Verify `Backend` is running on port `5000`, `GET http://localhost:5000/api/health` returns `{ "ok": true }`, and `CORS_ORIGIN` includes your Vite origin (`http://localhost:5173`).
- **Transaction error on order creation / sync push:** Confirm MongoDB is running as replica set `rs0` (standalone `mongod` does not support multi-document transactions). In local dev only, keep `REQUIRE_TRANSACTIONS=false`.
- **401 errors after switching accounts:** Clear `localStorage` keys (`storesnap_token`, `storesnap_user`, `storesnap_store_id`, `storesnap_store_profile`) or sign out via the account menu.
- **Camera or microphone blocked:** Browsers require `https://` or `localhost` for `getUserMedia` and Web Speech API. Use the gallery photo picker or manual text inputs as fallback.
- **Rate limiter hits `429`:** Wait for `Retry-After` seconds or raise `RATE_LIMIT_MAX` in dev `.env`.
