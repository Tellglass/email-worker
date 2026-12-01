# Tellglass Email Worker

Cloudflare Email Worker that receives phishing mail at `submit@tellglass.org`, extracts the original content, and `POST`s it to the Tellglass API.

Fork of the Sting9 email worker (MIT).

## Flow

```
submit@tellglass.org  →  Cloudflare Email Routing  →  this worker  →  POST /api/v1/submissions
```

## Config (`wrangler.toml`)

| Var | Default |
| --- | --- |
| `API_BASE_URL` | `https://api.tellglass.org` |
| `MAX_EMAIL_SIZE_MB` | `10` |
| `RATE_LIMIT_PER_HOUR` | `10` |

Health check used by the worker: `GET {API_BASE_URL}/api/v1/health` (implemented on the CI4 API).

## Local

```bash
pnpm install
pnpm type-check
pnpm test
pnpm dev
```

Point staging at a local API:

```toml
[vars]
API_BASE_URL = "http://localhost:8080"
```

## Cloudflare cutover

1. Deploy worker: `pnpm deploy`
2. Enable Email Routing on `tellglass.org`
3. Route `submit@tellglass.org` → `tellglass-email-worker`
4. Confirm API `GET /api/v1/health` returns `{ "status": "healthy" }`
5. Send a test phishing sample to `submit@tellglass.org`
