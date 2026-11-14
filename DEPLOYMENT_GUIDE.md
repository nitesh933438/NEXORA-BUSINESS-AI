# Nexora Business AI — Production Deployment Guide

**Target Runtime:** Node.js 22 LTS  
**Framework:** Express + Vite (SPA frontend served from Node.js server)  

---

## 1. System Requirements
- **Node.js:** v22.x LTS or higher
- **Database:** PostgreSQL 16+ (or compatible managed SQL database such as Google Cloud SQL, AWS RDS, Neon, or Supabase)
- **Memory:** Minimum 1GB RAM recommended for production container instances.

---

## 2. Build & Start Commands
- **Install Dependencies:** `npm install`
- **Type Check:** `npm run check`
- **Build Application:** `npm run build`
- **Start Production Server:** `npm start` (executes `node server.ts` via tsx or compiled node bundle)

---

## 3. Environment Variable Configuration
The following environment variables must be securely configured in the hosting environment (never hardcoded and never committed to version control):

| Variable Name | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string (`postgresql://user:pass@host:port/dbname`) |
| `DB_SSL` | Yes | Set to `"true"` if connecting to a secure TLS/SSL database (e.g. Cloud SQL / RDS) |
| `PORT` | No | Server port (defaults to `3000`) |
| `NODE_ENV` | Yes | Set to `production` |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project identifier for authentication |
| `META_APP_SECRET` | No | Secret signature verification key for Meta/WhatsApp webhooks |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` | No | 32-byte hex key for encrypting stored WhatsApp integration tokens |
| `RAZORPAY_WEBHOOK_SECRET` | No | Webhook signature verification secret for payment processing |

---

## 4. Reverse Proxy & Security Headers
- **TLS Termination:** Deploy behind a trusted reverse proxy or load balancer (e.g. Nginx, Cloud Run, AWS ALB) terminating TLS.
- **Trust Proxy:** The Express app is configured with `app.set('trust proxy', 1)` to correctly read client IP addresses behind secure load balancers.
- **Security Headers:** The application automatically injects HSTS, `nosniff`, `SAMEORIGIN`, `Referrer-Policy`, and disables legacy XSS filters for modern browser safety.

---

## 5. Health Probes
- **Liveness Probe:** `GET /healthz` — Returns status 200 with uptime and timestamp.
- **Readiness Probe:** `GET /readyz` — Queries database health and returns status 200 if healthy, or 503 if database connectivity fails.

---

## 6. Graceful Shutdown
The Node.js server handles `SIGTERM` and `SIGINT` signals by closing active database pools and draining HTTP connections gracefully before exiting.
