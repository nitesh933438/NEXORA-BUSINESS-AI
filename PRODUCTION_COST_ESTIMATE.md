# NEXORA BUSINESS AI — PRODUCTION COST ESTIMATE (IN INR)

**Workspace:** `/app/applet`  
**Audit Mode:** STRICT READ-ONLY  
**Scope:** Realistic monthly operating cost projections for initial commercial SaaS launch (approx. 500–2,000 active workspace users).

---

## 1. Estimated Monthly Cost Breakdown (INR)

| Component / Service | Tier / Provider | Estimated Monthly Cost (INR) |
| :--- | :--- | :--- |
| **Compute (Backend + Static Frontend)** | Render Team / Cloud Run (2 vCPU, 4GB RAM) | ₹2,500 – ₹4,500 |
| **Database (PostgreSQL)** | Neon Pro / Supabase Pro (Managed, PITR backups) | ₹1,700 – ₹3,500 |
| **Object Storage (Cloudflare R2)** | 100 GB Storage + Zero Egress | ₹150 – ₹400 |
| **Authentication (Firebase)** | Spark (Free) / Blaze Pay-as-you-go | ₹0 – ₹800 |
| **AI Workflows (Gemini API)** | Pay-per-token / Flash model usage | ₹800 – ₹2,500 |
| **Domain & DNS / SSL** | Custom domain (Cloudflare / Namecheap) | ₹100 – ₹200 |
| **SMS / WhatsApp / SMTP** | Twilio / WhatsApp Cloud API / Resend | ₹500 – ₹2,000 |
| **Total Estimated Monthly Budget** | — | **₹5,750 – ₹13,900 / month** |

---

## 2. Cost Optimization Recommendations
- Utilize free tiers for initial staging and testing (Neon free tier, Render free tier).
- Transition to paid managed tiers only upon onboarding paying commercial customer organizations.
