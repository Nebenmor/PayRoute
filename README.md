# PayRoute — Cross-Border Payment Processing

A simplified cross-border payment processing service for Nigerian businesses sending payments to foreign suppliers. Built with Node.js/Express, React, and PostgreSQL.

---

## Stack

| Layer    | Tech                          |
|----------|-------------------------------|
| Backend  | Node.js + Express             |
| Frontend | React + Vite + Tailwind CSS   |
| Database | PostgreSQL 16                 |
| Infra    | Docker + Docker Compose       |

---

## Project Structure

```
payroute/
├── .env.example                  # Environment variable template
├── .gitignore                    # Ignores node_modules, .env, logs
├── docker-compose.yml            # Starts postgres + backend + frontend
├── README.md                     # Setup instructions + API reference
├── ANALYSIS.md                   # Written analysis (Parts 4A, 4B, 4C)
│
├── backend/
│   ├── Dockerfile                # Node.js container
│   ├── package.json
│   ├── migrations/
│   │   ├── 001_schema.sql        # All tables, indexes, views
│   │   └── 002_seed.sql          # Test accounts with NGN balances
│   └── src/
│       ├── index.js              # Express app entry point
│       ├── db/
│       │   ├── index.js          # pg connection pool + withTransaction()
│       │   └── migrate.js        # Migration runner
│       ├── middleware/
│       │   └── idempotency.js    # Idempotency key check and store
│       ├── routes/
│       │   ├── payments.js       # POST /payments, GET /payments, GET /payments/:id
│       │   ├── webhooks.js       # POST /webhooks/provider
│       │   └── fx.js             # POST /fx/quote
│       ├── services/
│       │   ├── fxService.js      # Simulated FX rates + quote creation
│       │   ├── ledgerService.js  # Double-entry bookkeeping helpers
│       │   └── providerService.js# Simulated provider + HMAC verification
│       └── tests/
│           └── payments.test.js  # Payment lifecycle + webhook tests
│
└── frontend/
    ├── Dockerfile                # Multi-stage build + nginx
    ├── nginx.conf                # Proxies /payments /fx /webhooks to backend
    ├── index.html                # HTML entry point
    ├── package.json
    ├── vite.config.js            # Vite + dev proxy config
    ├── tailwind.config.js        # Tailwind + IBM Plex fonts
    ├── postcss.config.js
    └── src/
        ├── main.jsx              # React entry point
        ├── App.jsx               # Router + sidebar layout
        ├── index.css             # Tailwind directives + global styles
        ├── api/
        │   └── client.js         # Axios wrapper for all API calls
        ├── components/
        │   ├── StatusBadge.jsx   # Colour-coded status pill
        │   └── PageHeader.jsx    # Reusable page header with action slot
        └── pages/
            ├── TransactionList.jsx   # Table + status filters + pagination
            ├── NewPayment.jsx        # Payment form + live FX preview
            └── TransactionDetail.jsx # Summary + timeline + ledger entries
```

---

## Quick Start (Docker)

**Prerequisites:** Docker Desktop installed and running.

### 1. Clone the repo

```bash
git clone <your-repo-url>
cd payroute
```

### 2. Create your `.env` file

```bash
# Windows
copy .env.example .env

# Mac/Linux
cp .env.example .env
```

You don't need to change anything — the defaults work with Docker Compose.

### 3. Start everything

```bash
docker-compose up --build
```

This will:
- Start PostgreSQL and wait for it to be healthy
- Run all database migrations automatically
- Seed test accounts with NGN balances
- Start the backend API on port 4000
- Build and serve the React frontend on port 3000

### 4. Open the app

- **Dashboard:** http://localhost:3000
- **API:** http://localhost:4000
- **Health check:** http://localhost:4000/health

To stop: `Ctrl+C`, then `docker-compose down`
To wipe the database: `docker-compose down -v`

---

## Running Without Docker (Local Development)

### Prerequisites
- Node.js 20+
- PostgreSQL 16 running locally

### Backend

```bash
cd backend
npm install
# Edit .env with your local DB credentials
npm run migrate     # runs migrations + seed
npm run dev         # starts on port 4000
```

### Frontend

```bash
cd frontend
npm install
npm run dev         # starts on port 3000
```

---

## Test Accounts (Seeded)

| Account | Owner | NGN Balance |
|---------|-------|-------------|
| `aaaaaaaa-0000-0000-0000-000000000001` | Adekunle Fashola Imports Ltd | 500,000 NGN |
| `aaaaaaaa-0000-0000-0000-000000000002` | Ngozi Tech Solutions | 250,000 NGN |
| `aaaaaaaa-0000-0000-0000-000000000003` | Emeka & Sons Trading | 50,000 NGN |

Supported destination currencies: `USD`, `GBP`, `EUR`, `KES`, `GHS`

---

## API Reference

### POST /payments
Initiate a cross-border payment.

**Headers:** `Idempotency-Key: <unique-string>`

```json
{
  "sender_account_id": "aaaaaaaa-0000-0000-0000-000000000001",
  "recipient_name": "Acme Supplies Ltd",
  "recipient_account_no": "GB29NWBK60161331926819",
  "recipient_country": "GB",
  "source_currency": "NGN",
  "dest_currency": "GBP",
  "source_amount": 5000000
}
```
`source_amount` is in **minor units** (kobo for NGN: 5000000 = 50,000 NGN).

### GET /payments
List transactions with optional filters: `?status=processing&from=2024-01-01&to=2024-12-31&page=1&limit=20`

### GET /payments/:id
Full transaction detail including ledger entries and status timeline.

### POST /fx/quote
Get a locked FX rate before initiating a payment.

```json
{
  "source_currency": "NGN",
  "dest_currency": "USD",
  "source_amount": 1000000
}
```

### POST /webhooks/provider
Receive outcome webhooks from the downstream provider.

**Headers:** `X-Webhook-Signature: <hmac-sha256-hex>`

```json
{
  "event_id": "evt_abc123",
  "reference": "PRV-1234567890-ABCD",
  "status": "completed"
}
```

Valid statuses: `completed`, `failed`

**Testing webhooks locally:**
```bash
docker exec payroute_backend node -e "
const crypto = require('crypto');
const body = JSON.stringify({event_id:'evt-test-1', reference:'PRV-REPLACE-ME', status:'completed'});
const sig = crypto.createHmac('sha256','dev_webhook_secret').update(body).digest('hex');
const http = require('http');
const req = http.request({hostname:'localhost',port:4000,path:'/webhooks/provider',method:'POST',headers:{'Content-Type':'application/json','x-webhook-signature':sig,'Content-Length':Buffer.byteLength(body)}},r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>console.log(d))});
req.write(body);req.end();
"
```

---

## Running Tests

Tests require a running PostgreSQL instance with the schema migrated.

```bash
cd backend
npm install
npm run migrate
npm test
```

---

## Key Design Decisions

**Amounts in minor units (integer):** All monetary values are stored and transmitted as integers representing the smallest currency unit (kobo for NGN, cents for USD). This eliminates floating-point rounding errors that can silently create or destroy fractions of currency.

**Double-entry bookkeeping:** Every balance change produces two ledger entries (debit + credit) that always sum to zero. The `ledger_balance_check` view lets you verify at any time that stored balances match the sum of ledger entries.

**`SELECT FOR UPDATE` for overdraft prevention:** Balance reads during payment initiation lock the row, serialising concurrent payments from the same account. No application-level locking needed.

**Webhook idempotency at DB level:** The `UNIQUE (provider_event_id)` constraint on `webhook_events` means duplicate webhook delivery can never cause double-crediting, regardless of concurrent delivery.

**Raw body captured before processing:** The webhook handler stores the raw event to `webhook_events` before attempting any business logic. Even if processing crashes, the event is preserved for manual replay.

---

## Assumptions

1. FX rates are simulated with a ±0.3% random spread. In production, replace `fxService.js` with a live API call.
2. The downstream provider is simulated. `providerService.js` returns a fake `provider_reference`. In production, this would be an HTTP call with its own retry logic.
3. Amounts are always in the base currency's minor units. The frontend divides by 100 for display.
4. Recipient accounts seeded in the database are internal — they receive the dest-currency credit automatically. External recipients (no `recipient_account_id`) use the FX suspense account as a placeholder until the provider confirms.