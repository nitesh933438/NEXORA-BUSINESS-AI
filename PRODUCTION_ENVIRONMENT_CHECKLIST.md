# Nexora Business AI — Production Environment Checklist

Use this checklist prior to promoting any Release Candidate to a production environment.

## 1. Environment Variables & Secrets
- [ ] `NODE_ENV` set to `production`.
- [ ] `DATABASE_URL` configured with production credentials and TLS parameters.
- [ ] `DB_SSL` set to `true` for cloud-hosted PostgreSQL databases.
- [ ] Firebase project configuration and credentials securely bound.
- [ ] Webhook secrets (`RAZORPAY_WEBHOOK_SECRET`, `META_APP_SECRET`) configured securely.
- [ ] No secret values stored in git or `.env` files within production containers.

## 2. Infrastructure & Networking
- [ ] HTTPS enforced with valid TLS certificate and HSTS enabled.
- [ ] Reverse proxy / load balancer configured with `trust proxy`.
- [ ] Database inbound access restricted to application container IPs only.
- [ ] Rate limiters active (`MAX_BUCKETS = 5000` with sliding windows).

## 3. Health & Monitoring
- [ ] Liveness probe (`/healthz`) responding with 200 OK.
- [ ] Readiness probe (`/readyz`) verifying database health successfully.
- [ ] Error logging capturing correlation IDs (`x-request-id`) without logging sensitive PII or secrets.

## 4. Security & Compliance
- [ ] Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`, `Referrer-Policy`) verified in HTTP responses.
- [ ] Tenant isolation and RBAC verified via test suite.
- [ ] Automated CI/CD pipeline passing all 60 tests and typechecks.
