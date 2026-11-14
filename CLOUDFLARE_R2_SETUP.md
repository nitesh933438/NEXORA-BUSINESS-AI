# Nexora Business AI — Cloudflare R2 Setup Guide

## Prerequisites
- A Cloudflare account with R2 enabled (Free tier: 10 GB storage per month, zero egress fees).

## Environment Variables Required
Set the following environment variables in your production hosting environment (e.g. Render / Cloud Run):
- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET_NAME`
- `R2_SIGNED_URL_EXPIRES_SECONDS` (Optional. Configures presigned URL lifetime in seconds, between 60 and 900. Defaults to 900 seconds / 15 minutes).

Never commit credentials to version control or expose them to client browsers.
