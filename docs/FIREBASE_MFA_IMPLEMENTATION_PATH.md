# Firebase Authentication Multi-Factor Authentication (MFA) — Implementation Path

> **Current Status:** In-app Multi-Factor Authentication (MFA / 2FA) is **NOT enabled** in this release of NEXORA BUSINESS AI (`nexora-business-ai-28f3d`). Do not represent in-app MFA as active until the steps below are implemented, deployed, and verified end-to-end.
>
> **Interim Guidance:** Users signing in with Google OAuth (including all Super Admin accounts, which already require verified Google Sign-In) should enable Google 2-Step Verification on their Google Account immediately.

---

## 1. Prerequisites in Firebase / Google Cloud (`nexora-business-ai-28f3d`)

Firebase Authentication MFA requires **Google Cloud Identity Platform** (Firebase Authentication with Identity Platform):

1. Open **Firebase Console → Project `nexora-business-ai-28f3d` → Authentication → Settings → Multi-factor authentication**.
2. Upgrade Firebase Authentication to **Firebase Authentication with Identity Platform** (requires a Blaze pay-as-you-go billing account on the project; Identity Platform includes a generous monthly active user free tier, while SMS MFA incurs per-SMS carrier fees).
3. Enable **TOTP (Time-Based One-Time Password / Authenticator App)** as the primary second factor (strongly preferred over SMS for commercial B2B accounts because TOTP has no SIM-swap risk and no per-SMS telecom billing).
4. Optionally configure **SMS** only if regional SMS quotas, billing alerts, and abuse protection (App Check / reCAPTCHA) are explicitly approved.

---

## 2. Recommended Implementation Architecture

### A. Frontend Enrollment Flow (React + Firebase Web SDK v10+)
In `AccountSecuritySection.tsx` (only for verified email users):
1. Re-authenticate the user first (`reauthenticateWithCredential` or `reauthenticateWithPopup`).
2. Start a multi-factor session:
   ```ts
   import { multiFactor, TotpMultiFactorGenerator } from 'firebase/auth';

   const multiFactorSession = await multiFactor(user).getSession();
   const totpSecret = await TotpMultiFactorGenerator.generateSecret(multiFactorSession);
   const qrUri = totpSecret.generateQrCodeUrl(user.email!, 'NEXORA BUSINESS AI');
   ```
3. Display the QR code and manual secret key to the user, collect the 6-digit verification code from their authenticator app, and finalize enrollment:
   ```ts
   const assertion = TotpMultiFactorGenerator.assertionForEnrollment(totpSecret, verificationCode);
   await multiFactor(user).enroll(assertion, 'Authenticator App');
   ```

### B. Frontend Sign-In Challenge Handling
In `LoginView.tsx` / `WorkspaceContext.tsx`:
- Catch `error.code === 'auth/multi-factor-auth-required'`.
- Resolve the challenge with `getMultiFactorResolver(auth, error)`.
- Prompt the user for their 6-digit TOTP code and call:
  ```ts
  const assertion = TotpMultiFactorGenerator.assertionForSignIn(selectedHint.uid, verificationCode);
  const credential = await resolver.resolveSignIn(assertion);
  ```

### C. Backend Enforcement (`src/middleware/auth.ts`)
- Firebase ID tokens issued after MFA completion include the claim:
  `decodedToken.firebase.sign_in_second_factor` (e.g., `'totp'` or `'phone'`).
- Once MFA enrollment is deployed and verified:
  - Expose `mfaEnrolled` / `secondFactor` on `GET /api/account/session-info` (already prepared with `secondFactor: decodedToken.firebase?.sign_in_second_factor ?? null`).
  - Optionally enforce MFA for Super Admin routes or Owner-configured organizations via an organization security policy toggle (`requireMfaForAdmins`), returning HTTP `403 MFA_REQUIRED` when `sign_in_second_factor` is absent.
  - Pair with `FIREBASE_CHECK_REVOKED=true` and Firebase Admin service account credentials (`roles/firebaseauth.viewer` or `roles/firebaseauth.admin`) so revoked sessions are immediately rejected.

---

## 3. Recovery & Operational Safeguards Required Before Enabling MFA
Before rolling MFA out to paying customers, implement:
- **Account recovery procedure:** Documented operator identity verification flow for unenrolling a lost authenticator factor via Firebase Admin SDK (`adminAuth.updateUser(uid, { multiFactor: { enrolledFactors: [] } })`) with full audit logging.
- **Staged rollout:** Enable opt-in TOTP MFA for internal operators first, verify login + token refresh + revocation + recovery on staging, then enable org-wide opt-in for beta customers.
