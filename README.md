# Tellglass Email Worker

Cloudflare Email Worker that receives phishing emails forwarded to `submit@tellglass.org` (also designed for `submit@sting9.org`), extracts the original phishing content, and submits it to the API (`https://api.tellglass.org`).

## Features

- ✉️ **Email Parsing**: Uses `postal-mime` to parse complex email structures
- 🔍 **Smart Extraction**: Detects and extracts original phishing emails from forwarded messages
- 🛡️ **Multiple Formats**: Handles Gmail, Outlook, Apple Mail, and generic forwarding styles
- 📎 **Attachment Support**: Processes `.eml` attachments and lists attachment names
- 🔗 **URL Extraction**: Automatically finds and reports suspicious URLs
- 💾 **Raw Archive**: Every inbound message is saved as `.eml` to private R2 before processing gates
- ⚡ **Rate Limiting**: In-memory rate limiting (10 submissions/hour per sender)
- 🔄 **Retry Logic**: Automatic retry with exponential backoff for transient failures
- 📝 **No Replies**: Silent processing - no confirmation emails sent

## Architecture

```
┌─────────────┐
│   User      │
│  Forwards   │
│   Email     │
└──────┬──────┘
       │
       ▼
┌─────────────────────────┐
│  Cloudflare Email Worker │
│  (submit@tellglass.org) │
├─────────────────────────┤
│ 1. Receive + buffer raw │
│ 2. Archive .eml to R2   │
│ 3. Size / rate checks   │
│ 4. Parse + extract      │
│ 5. Submit to API        │
└──────┬──────────────────┘
       │
       ├──────────────────┐
       ▼                  ▼
┌─────────────────┐  ┌─────────────────────────┐
│ R2 (private)    │  │ Tellglass API           │
│ tellglass-      │  │ /api/v1/submissions     │
│ email-raw       │  │                         │
└─────────────────┘  └─────────────────────────┘
```

Raw MIME is archived **before** size/rate checks so skipped messages are still available for download later. The API continues to receive extracted submission content only (not the R2 archive).

## Project Structure

```
email-worker/
├── src/
│   ├── index.ts          # Main worker handler
│   ├── parser.ts         # Email parsing with postal-mime
│   ├── extractor.ts      # Forwarded email extraction logic
│   ├── api-client.ts     # Tellglass API submission client
│   ├── raw-store.ts      # R2 archive helper for raw .eml
│   ├── types.ts          # TypeScript type definitions
│   └── utils.ts          # Helper utilities
├── test/
│   └── fixtures/         # Sample .eml files for testing
│       ├── gmail-forward.eml
│       ├── outlook-forward.eml
│       └── simple-phishing.eml
├── wrangler.toml         # Cloudflare Worker configuration
├── package.json          # Dependencies
├── tsconfig.json         # TypeScript config
└── README.md            # This file
```

## Installation

### Prerequisites

- Node.js 18+
- npm or pnpm
- Cloudflare account (for deployment)

### Setup

1. **Install dependencies:**

```bash
cd email-worker
npm install
```

2. **Configure environment variables:**

Edit `wrangler.toml` if needed to customize:
- `API_BASE_URL`: API endpoint (default: `https://api.tellglass.org`)
- `MAX_EMAIL_SIZE_MB`: Maximum email size in MB (default: `10`)
- `RATE_LIMIT_PER_HOUR`: Max submissions per sender per hour (default: `10`)

`POST /api/v1/submissions` success is the CI4 flat body (`id`, `type`, `status`, …). The worker also still accepts the older `{ success, data.submission_id }` envelope.

3. **Authenticate with Cloudflare:**

```bash
npx wrangler login
```

4. **Create the private raw-email R2 bucket** (once per account):

```bash
npx wrangler r2 bucket create tellglass-email-raw
npx wrangler r2 bucket create tellglass-email-raw-preview   # for `wrangler dev --remote`
```

The worker binds this bucket as `EMAIL_BUCKET` in `wrangler.toml`. Keep it **private** (no public access / custom domain) — objects may contain PII and full phishing payloads.

## Local Development & Testing

### Start Development Server

```bash
npm run dev
```

This starts a local server at `http://localhost:8787` that simulates the Cloudflare Email Worker environment.

### Test with Sample Emails

Use `curl` to send test emails to the local worker:

**Test 1: Gmail-style forward**
```bash
curl -X POST 'http://localhost:8787/cdn-cgi/handler/email' \
  --url-query 'from=user@example.com' \
  --url-query 'to=submit@sting9.org' \
  --data-binary @test/fixtures/gmail-forward.eml
```

**Test 2: Outlook-style forward**
```bash
curl -X POST 'http://localhost:8787/cdn-cgi/handler/email' \
  --url-query 'from=jane@company.com' \
  --url-query 'to=submit@sting9.org' \
  --data-binary @test/fixtures/outlook-forward.eml
```

**Test 3: Simple phishing email**
```bash
curl -X POST 'http://localhost:8787/cdn-cgi/handler/email' \
  --url-query 'from=victim@example.com' \
  --url-query 'to=submit@sting9.org' \
  --data-binary @test/fixtures/simple-phishing.eml
```

### Check Logs

Watch the console output for detailed processing logs:

```
📧 Received email: { from: 'user@example.com', to: 'submit@sting9.org', size: 1234 }
📖 Parsing email...
📝 Parsed email: { subject: 'Fwd: Urgent...', from: 'user@example.com', hasAttachments: false }
🔍 Extracting phishing email...
✅ Extracted phishing email: { isForwarded: true, from: 'security@paypaI.com', urlCount: 2 }
📤 Submitting to API...
✅ Submission successful: { submissionId: 'sub_abc123', processingTime: 245 }
```

## Deployment

### Deploy to Cloudflare

```bash
npm run deploy
```

Or deploy to a specific environment:

```bash
# Deploy to staging
npx wrangler deploy --env staging

# Deploy to production
npx wrangler deploy --env production
```

### Configure Email Routing

After deployment, configure email routing in your Cloudflare dashboard:

1. Go to **Email Routing** in your Cloudflare dashboard
2. Enable Email Routing for your domain (`tellglass.org`)
3. Add a custom address: `submit@tellglass.org`
4. Route it to your deployed worker: `tellglass-email-worker`

**Current production (Tellglass):** Email Routing is enabled on `tellglass.org`. Rule priority 0 sends `submit@tellglass.org` to `tellglass-email-worker`; the catch-all still forwards other addresses to the account mailbox.

## Email Forwarding Formats Supported

The worker intelligently detects and extracts original phishing emails from various forwarding formats:

### Gmail
```
---------- Forwarded message ---------
From: scammer@phish.com
Date: Mon, Jan 14, 2025 at 9:15 AM
Subject: Phishing Subject
To: victim@example.com

[Email body...]
```

### Outlook / Apple Mail
```
Begin forwarded message:

From: scammer@phish.com
Date: January 15, 2025 at 2:05:15 PM GMT
Subject: Phishing Subject
To: victim@example.com

[Email body...]
```

### .eml Attachments
Some email clients attach the original email as a `.eml` file. The worker detects and parses these automatically.

### Generic Format
The worker also attempts to extract emails with standard headers:
```
From: scammer@phish.com
Subject: Phishing Subject
Date: Mon, 14 Jan 2025 10:00:00 -0500

[Email body...]
```

## Raw email archive (R2)

Every inbound message is written to the private bucket `tellglass-email-raw` as soon as it is received.

| Item | Value |
| --- | --- |
| Bucket | `tellglass-email-raw` (private) |
| Binding | `EMAIL_BUCKET` |
| Key layout | `raw/YYYY/MM/DD/{isoTimestamp}-{shortId}.eml` |
| Content-Type | `message/rfc822` |
| Metadata | `from`, `to`, `rawSize`, plus `subject` / `messageId` when present |

Archive failures are logged and do **not** block API submission. Size and rate limits still skip processing, but the `.eml` remains in R2.

### Download archived `.eml` files later

There is no public URL. Ops can download via:

**Cloudflare Dashboard:** R2 → `tellglass-email-raw` → browse `raw/YYYY/MM/DD/` → download

**Wrangler CLI:**

```bash
# List objects under a day prefix
npx wrangler r2 object list tellglass-email-raw --prefix raw/2026/03/12/

# Download one object
npx wrangler r2 object get tellglass-email-raw/raw/2026/03/12/<file>.eml --file=./that.eml
```

## Rate Limiting

Built-in rate limiting prevents abuse:

- **Limit**: 10 submissions per hour per sender email address
- **Storage**: In-memory (resets on worker restart)
- **Behavior**: Silently drops emails exceeding the limit

To adjust the limit, modify `RATE_LIMIT_PER_HOUR` in `wrangler.toml`.

## Error Handling

The worker handles errors gracefully:

- **Parsing errors**: Logged and skipped
- **API failures**: Retried up to 2 times with exponential backoff
- **Network timeouts**: Retried automatically
- **Validation errors**: Logged but not retried
- **Rate limits**: Silently dropped (no retry)

All errors are logged to Cloudflare Workers logs for debugging.

## API Integration

The worker submits to the Tellglass API endpoint:

**Endpoint:** `POST /api/v1/submissions`

**Payload:**
```json
{
  "type": "email",
  "content": "Full email content including headers...",
  "metadata": {
    "from": "scammer@phish.com",
    "subject": "Phishing Subject",
    "date": "2025-01-14T14:30:00Z",
    "urls": ["https://suspicious-link.com"],
    "attachments": ["invoice.pdf"]
  },
  "client_info": {
    "platform": "Cloudflare Email Worker",
    "app_version": "1.0.0"
  }
}
```

## Monitoring

### View Logs

**Development:**
```bash
npm run dev
# Logs appear in console
```

**Production:**
```bash
npx wrangler tail
# Live tail production logs
```

**Cloudflare Dashboard:**
1. Go to Workers & Pages
2. Select `tellglass-email-worker`
3. Open **Observability** → **Logs** / **Traces** / **Issues** (configured under `[observability]` in `wrangler.toml`)

Workers Logs are retained for a limited period (typically a few days on Free, about a week on Paid). Raw `.eml` archives in R2 are the long-term record.

### Key Metrics to Monitor

- 💾 Raw archive: Look for `💾 Raw email archived`
- ✅ Successful submissions: Look for `✅ Submission successful`
- ❌ Failed submissions: Look for `❌ Submission failed`
- ⚠️ Rate limits: Look for `⚠️ Rate limit exceeded`
- 💥 Processing errors: Look for `💥 Email processing error`

## Troubleshooting

### Email not being processed

**Check:**
1. Email routing is configured correctly in Cloudflare
2. Worker is deployed and running
3. Sender hasn't exceeded rate limit
4. Email size is under 10MB
5. Check worker logs for errors

### API submission failing

**Check:**
1. `API_BASE_URL` is correct in `wrangler.toml`
2. API is healthy: https://api.tellglass.org/api/v1/health
3. Check worker logs for API error details
4. Verify email content meets minimum length (10 chars)

### Forwarded email not extracted correctly

**Debug:**
1. Check the raw email format in logs
2. Test locally with the actual .eml file
3. Check if it matches supported forwarding patterns
4. File an issue with the email format example

## Development

### Type Checking

```bash
npm run type-check
```

### Format Code

```bash
npm run format
```

### Lint Code

```bash
npm run lint
```

## Environment Variables

Configure in `wrangler.toml`:

| Variable | Default | Description |
|----------|---------|-------------|
| `API_BASE_URL` | `https://api.tellglass.org` |

Create submission accepts the CI4 flat body `{ id, type, status, ... }` (and the older `{ success, data.submission_id }` envelope). API base URL |
| `MAX_EMAIL_SIZE_MB` | `10` | Maximum email size in MB |
| `RATE_LIMIT_PER_HOUR` | `10` | Max submissions per sender per hour |

## Security Considerations

- **No Reply Emails**: Worker never sends replies to protect against spoofing
- **URL Safety**: URLs are extracted but never visited/fetched
- **Attachment Handling**: Only filenames extracted for API metadata; full MIME retained only in private R2
- **Private R2 Archive**: Raw `.eml` storage has no public access; download via Dashboard or Wrangler only
- **Rate Limiting**: Prevents spam and abuse
- **Input Validation**: All inputs validated before API submission
- **Size Limits**: Oversized emails are still archived, then skipped for API processing

## Dependencies

- **postal-mime** (^2.3.2): Email parsing library
- **@cloudflare/workers-types** (^4.x): TypeScript types for Workers
- **wrangler** (^3.x): Cloudflare Workers CLI
- **typescript** (^5.x): TypeScript compiler

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test locally with `npm run dev`
5. Submit a pull request

## License

MIT License - See LICENSE file for details

## Support

- **Issues**: GitHub Issues
- **Email**: support@sting9.org
- **Documentation**: https://sting9.org/docs

## Related Projects

- **Tellglass API**: Backend submission API
- **Tellglass Web**: Public submission portal

---

**Built for the Tellglass Research Initiative**

*Making digital deception obsolete, one submission at a time.*
