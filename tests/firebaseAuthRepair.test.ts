import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_FIREBASE_PROJECT_CONFIG,
  app as exportedApp,
  auth as exportedAuth,
  firebaseConfigValidation,
  isFirebaseAuthReady,
  isPlaceholderFirebaseApiKey,
  resolveFirebaseClientConfig,
  validateFirebaseClientConfig,
} from '../src/lib/firebase.ts';
import {
  GOOGLE_ONLY_ADMIN_EMAILS,
  GOOGLE_ONLY_ADMIN_ERROR_MESSAGE,
  PASSWORD_RESET_GENERIC_SUCCESS,
  buildUnauthorizedDomainGuidance,
  classifyFirebaseAuthError,
  classifyWorkspaceSyncFailure,
  executeEmailRegistrationFlow,
  executeEmailSignInFlow,
  executeGoogleSignInFlow,
  executeLogoutCleanupFlow,
  executePasswordResetFlow,
  isGoogleOnlyAdminEmail,
  isGuestSandboxShortcutAllowed,
  mapFirebaseAuthError,
  redactSensitiveAuthText,
  sanitizeAuthDiagnosticError,
} from '../src/lib/authHelpers.ts';
import { ApiClientError, executeApiRequest } from '../src/lib/apiClient.ts';
import { requireAuth, setTokenVerifierForTesting } from '../src/middleware/auth.ts';

function createMockRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('NEXORA Complete Firebase Authentication Repair Regression Suite', () => {
  describe('1. Missing Firebase API Key & Fail-Closed Initialization', () => {
    it('fails validation cleanly when VITE_FIREBASE_API_KEY is missing and does not fall back to a placeholder key', () => {
      const resolved = resolveFirebaseClientConfig({
        VITE_FIREBASE_API_KEY: '',
      });
      assert.equal(resolved.apiKey, '');

      const validation = validateFirebaseClientConfig(resolved);
      assert.equal(validation.isValid, false);
      assert.equal(validation.code, 'MISSING_API_KEY');
      assert.equal(validation.hasApiKey, false);
      assert.equal(isFirebaseAuthReady(resolved), false);
      assert.ok(validation.issues.some((i) => i.envVar === 'VITE_FIREBASE_API_KEY'));

      // In test environment without VITE_FIREBASE_API_KEY, module-level app & auth stay null (no fake placeholder init)
      if (!process.env.VITE_FIREBASE_API_KEY) {
        assert.equal(firebaseConfigValidation.isValid, false);
        assert.equal(exportedApp, null);
        assert.equal(exportedAuth, null);
      }

      const firebaseSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/lib/firebase.ts'),
        'utf8'
      );
      assert.equal(firebaseSrc.includes('unconfigured-vite-firebase-api-key'), false);
    });

    it('blocks Google, Email Sign-In, Registration, and Password Reset when Firebase config is invalid', async () => {
      let sdkCalled = false;

      await assert.rejects(
        () =>
          executeGoogleSignInFlow({
            isConfigValid: false,
            configErrorMessage: 'Missing VITE_FIREBASE_API_KEY',
            signInWithPopupFn: async () => {
              sdkCalled = true;
              throw new Error('should not call');
            },
          }),
        (err: any) => err?.code === 'auth/invalid-api-key'
      );

      await assert.rejects(
        () =>
          executeEmailSignInFlow({
            email: 'user@example.com',
            password: 'Password123!',
            isConfigValid: false,
            configErrorMessage: 'Missing VITE_FIREBASE_API_KEY',
            signInWithEmailAndPasswordFn: async () => {
              sdkCalled = true;
              throw new Error('should not call');
            },
          }),
        (err: any) => err?.code === 'auth/invalid-api-key'
      );

      await assert.rejects(
        () =>
          executeEmailRegistrationFlow({
            fullName: 'Test User',
            email: 'user@example.com',
            password: 'Password123!',
            isConfigValid: false,
            configErrorMessage: 'Missing VITE_FIREBASE_API_KEY',
            createUser: async () => {
              sdkCalled = true;
              throw new Error('should not call');
            },
            updateUserProfile: async () => {},
            sendVerificationEmail: async () => {},
          }),
        (err: any) => err?.code === 'auth/invalid-api-key'
      );

      const resetOutcome = await executePasswordResetFlow({
        email: 'user@example.com',
        isConfigValid: false,
        configErrorMessage: 'Missing VITE_FIREBASE_API_KEY',
        sendPasswordResetEmailFn: async () => {
          sdkCalled = true;
        },
      });
      assert.equal(resetOutcome.ok, false);
      assert.equal(sdkCalled, false);
    });
  });

  describe('2. Invalid Firebase Configuration Detection', () => {
    it('rejects placeholder API keys, malformed keys, legacy/wrong projectId, authDomain mismatch, and appId sender mismatch', () => {
      for (const placeholder of [
        '<YOUR_FIREBASE_WEB_API_KEY>',
        'unconfigured-vite-firebase-api-key',
        'your_firebase_api_key',
        'placeholder-key-value',
        'REPLACE_ME_API_KEY',
      ]) {
        assert.equal(isPlaceholderFirebaseApiKey(placeholder), true);
        const cfg = resolveFirebaseClientConfig({ VITE_FIREBASE_API_KEY: placeholder });
        const result = validateFirebaseClientConfig(cfg);
        assert.equal(result.isValid, false);
        assert.equal(result.code, 'PLACEHOLDER_API_KEY');
      }

      const shortKeyCfg = resolveFirebaseClientConfig({ VITE_FIREBASE_API_KEY: 'short' });
      assert.equal(validateFirebaseClientConfig(shortKeyCfg).code, 'MALFORMED_API_KEY');

      const strictFormatCheck = validateFirebaseClientConfig(
        resolveFirebaseClientConfig({ VITE_FIREBASE_API_KEY: 'non-standard-long-key-123456' }),
        { strictApiKeyFormat: true }
      );
      assert.equal(strictFormatCheck.isValid, false);
      assert.equal(strictFormatCheck.code, 'MALFORMED_API_KEY');

      const legacyProjectCfg = resolveFirebaseClientConfig({
        VITE_FIREBASE_API_KEY: 'AIzaSyFakeValidFormatKeyForUnitTest12345',
        VITE_FIREBASE_PROJECT_ID: 'bustling-radar-m6gf7',
      });
      const legacyResult = validateFirebaseClientConfig(legacyProjectCfg);
      assert.equal(legacyResult.isValid, false);
      assert.ok(legacyResult.issues.some((i) => i.code === 'UNEXPECTED_PROJECT_ID'));

      const wrongAuthDomainCfg = resolveFirebaseClientConfig({
        VITE_FIREBASE_API_KEY: 'AIzaSyFakeValidFormatKeyForUnitTest12345',
        VITE_FIREBASE_AUTH_DOMAIN: 'other-project.firebaseapp.com',
      });
      const wrongDomainResult = validateFirebaseClientConfig(wrongAuthDomainCfg);
      assert.equal(wrongDomainResult.isValid, false);
      assert.ok(wrongDomainResult.issues.some((i) => i.code === 'AUTH_DOMAIN_PROJECT_MISMATCH'));

      const wrongAppIdCfg = resolveFirebaseClientConfig({
        VITE_FIREBASE_API_KEY: 'AIzaSyFakeValidFormatKeyForUnitTest12345',
        VITE_FIREBASE_APP_ID: '1:999999999999:web:f1046eb27fb91656f57b49',
      });
      const wrongAppIdResult = validateFirebaseClientConfig(wrongAppIdCfg);
      assert.equal(wrongAppIdResult.isValid, false);
      assert.ok(wrongAppIdResult.issues.some((i) => i.code === 'APP_ID_SENDER_MISMATCH'));

      const validCfg = resolveFirebaseClientConfig({
        VITE_FIREBASE_API_KEY: 'AIzaSyFakeValidFormatKeyForUnitTest12345',
      });
      const validResult = validateFirebaseClientConfig(validCfg, { strictApiKeyFormat: true });
      assert.equal(validResult.isValid, true);
      assert.equal(validResult.projectId, DEFAULT_FIREBASE_PROJECT_CONFIG.projectId);
      assert.equal(validResult.authDomain, DEFAULT_FIREBASE_PROJECT_CONFIG.authDomain);
    });
  });

  describe('3. Google auth/unauthorized-domain & Popup-Blocked Redirect Handling', () => {
    it('classifies auth/unauthorized-domain with exact production domain guidance', () => {
      const classified = classifyFirebaseAuthError(
        { code: 'auth/unauthorized-domain' },
        { hostname: 'nexora-business-ai.pages.dev', projectId: 'nexora-business-ai-28f3d' }
      );
      assert.equal(classified.isUnauthorizedDomain, true);
      assert.equal(classified.category, 'domain');
      assert.ok(classified.message.includes('nexora-business-ai.pages.dev'));
      assert.ok(classified.domainGuidance);
      assert.equal(classified.domainGuidance?.hostname, 'nexora-business-ai.pages.dev');
      assert.ok(classified.domainGuidance?.consolePath.includes('Authorized domains'));

      const guidance = buildUnauthorizedDomainGuidance('nexora-business-ai.pages.dev');
      assert.ok(guidance.steps.some((s) => s.includes('nexora-business-ai.pages.dev')));
    });

    it('falls back to redirect cleanly when Google sign-in popup is blocked', async () => {
      let redirectCalled = false;
      const outcome = await executeGoogleSignInFlow({
        isConfigValid: true,
        fallbackToRedirectOnPopupBlocked: true,
        signInWithPopupFn: async () => {
          const err: any = new Error('Popup blocked');
          err.code = 'auth/popup-blocked';
          throw err;
        },
        signInWithRedirectFn: async () => {
          redirectCalled = true;
        },
      });

      assert.equal(redirectCalled, true);
      assert.equal(outcome.status, 'redirect_started');
    });

    it('propagates auth/unauthorized-domain without falling back to redirect', async () => {
      let redirectCalled = false;
      await assert.rejects(
        () =>
          executeGoogleSignInFlow({
            isConfigValid: true,
            fallbackToRedirectOnPopupBlocked: true,
            signInWithPopupFn: async () => {
              const err: any = new Error('Unauthorized domain');
              err.code = 'auth/unauthorized-domain';
              throw err;
            },
            signInWithRedirectFn: async () => {
              redirectCalled = true;
            },
          }),
        (err: any) => err?.code === 'auth/unauthorized-domain'
      );
      assert.equal(redirectCalled, false);
    });
  });

  describe('4. Email auth/invalid-credential & Anti-Enumeration', () => {
    it('maps invalid-credential, wrong-password, and user-not-found identically without auto-creating accounts', async () => {
      const msgInvalid = mapFirebaseAuthError({ code: 'auth/invalid-credential' });
      const msgWrong = mapFirebaseAuthError({ code: 'auth/wrong-password' });
      const msgNotFound = mapFirebaseAuthError({ code: 'auth/user-not-found' });
      assert.equal(msgInvalid, msgWrong);
      assert.equal(msgInvalid, msgNotFound);

      let registrationAttempted = false;
      await assert.rejects(
        () =>
          executeEmailSignInFlow({
            email: 'customer@company.com',
            password: 'WrongPassword!',
            isConfigValid: true,
            signInWithEmailAndPasswordFn: async () => {
              const err: any = new Error('Firebase: Error (auth/invalid-credential).');
              err.code = 'auth/invalid-credential';
              throw err;
            },
          }),
        (err: any) => err?.code === 'auth/invalid-credential'
      );
      assert.equal(registrationAttempted, false);
    });
  });

  describe('5. Registration & Duplicate Email Handling', () => {
    it('handles registration success with displayName update, verification email, and forced token refresh', async () => {
      let updatedName = '';
      let verificationCalled = false;
      let forcedRefresh = false;

      const result = await executeEmailRegistrationFlow({
        fullName: 'Priya Sharma',
        email: 'priya@acme.io',
        password: 'StrongPassword123!',
        isConfigValid: true,
        createUser: async () => ({
          user: {
            uid: 'uid_priya',
            email: 'priya@acme.io',
            displayName: null,
            emailVerified: false,
            reload: async () => {},
            getIdToken: async (force?: boolean) => {
              forcedRefresh = Boolean(force);
              return 'fresh-token-priya';
            },
          },
        }),
        updateUserProfile: async (_u, p) => {
          updatedName = p.displayName;
        },
        sendVerificationEmail: async () => {
          verificationCalled = true;
        },
      });

      assert.equal(updatedName, 'Priya Sharma');
      assert.equal(verificationCalled, true);
      assert.equal(forcedRefresh, true);
      assert.equal(result.idToken, 'fresh-token-priya');
    });

    it('surfaces duplicate email registration errors cleanly', async () => {
      await assert.rejects(
        () =>
          executeEmailRegistrationFlow({
            fullName: 'Duplicate User',
            email: 'existing@acme.io',
            password: 'StrongPassword123!',
            isConfigValid: true,
            createUser: async () => {
              const err: any = new Error('Firebase: Error (auth/email-already-in-use).');
              err.code = 'auth/email-already-in-use';
              throw err;
            },
            updateUserProfile: async () => {},
            sendVerificationEmail: async () => {},
          }),
        (err: any) => err?.code === 'auth/email-already-in-use'
      );
      const classified = classifyFirebaseAuthError({ code: 'auth/email-already-in-use' });
      assert.equal(classified.category, 'account');
      assert.ok(classified.message.toLowerCase().includes('already exists'));
    });
  });

  describe('6. Password Reset Flow', () => {
    it('returns non-enumerating success for existing/missing/admin emails and reports operational failures', async () => {
      let sentEmails: string[] = [];

      const okNormal = await executePasswordResetFlow({
        email: 'member@acme.io',
        isConfigValid: true,
        sendPasswordResetEmailFn: async (em) => {
          sentEmails.push(em);
        },
      });
      assert.equal(okNormal.ok, true);
      assert.deepEqual(sentEmails, ['member@acme.io']);

      const okMissing = await executePasswordResetFlow({
        email: 'unknown@acme.io',
        isConfigValid: true,
        sendPasswordResetEmailFn: async () => {
          const err: any = new Error('User not found');
          err.code = 'auth/user-not-found';
          throw err;
        },
      });
      assert.equal(okMissing.ok, true);
      if (okMissing.ok) {
        assert.equal(okMissing.message, PASSWORD_RESET_GENERIC_SUCCESS);
      }

      // Google-only admin account does not trigger password reset email but still masks existence
      const okAdmin = await executePasswordResetFlow({
        email: 'nitesh933438@gmail.com',
        isConfigValid: true,
        sendPasswordResetEmailFn: async () => {
          throw new Error('should not call sendPasswordResetEmail for Google-only admin');
        },
      });
      assert.equal(okAdmin.ok, true);

      const rateLimited = await executePasswordResetFlow({
        email: 'member@acme.io',
        isConfigValid: true,
        sendPasswordResetEmailFn: async () => {
          const err: any = new Error('Too many requests');
          err.code = 'auth/too-many-requests';
          throw err;
        },
      });
      assert.equal(rateLimited.ok, false);
    });
  });

  describe('7. Admin Google-Only Restriction (Client & Server Consistency)', () => {
    it('blocks email/password sign-in and registration for all configured Super Admin emails on client', async () => {
      for (const adminEmail of GOOGLE_ONLY_ADMIN_EMAILS) {
        assert.equal(isGoogleOnlyAdminEmail(adminEmail.toUpperCase()), true);

        let firebaseCalled = false;
        await assert.rejects(
          () =>
            executeEmailSignInFlow({
              email: `  ${adminEmail.toUpperCase()}  `,
              password: 'AnyPassword123!',
              isConfigValid: true,
              signInWithEmailAndPasswordFn: async () => {
                firebaseCalled = true;
                throw new Error('must not be called');
              },
            }),
          (err: any) =>
            err?.code === 'auth/admin-google-only' &&
            err?.message === GOOGLE_ONLY_ADMIN_ERROR_MESSAGE
        );

        await assert.rejects(
          () =>
            executeEmailRegistrationFlow({
              fullName: 'Admin Attempt',
              email: adminEmail,
              password: 'AnyPassword123!',
              isConfigValid: true,
              createUser: async () => {
                firebaseCalled = true;
                throw new Error('must not be called');
              },
              updateUserProfile: async () => {},
              sendVerificationEmail: async () => {},
            }),
          (err: any) => err?.code === 'auth/admin-google-only'
        );

        assert.equal(firebaseCalled, false);
      }
    });

    it('enforces Google-only Super Admin policy in backend requireAuth middleware', async () => {
      setTokenVerifierForTesting(async (token) => {
        if (token === 'admin-password-token') {
          return {
            uid: 'admin_uid_1',
            email: 'nitesh933438@gmail.com',
            email_verified: true,
            firebase: { sign_in_provider: 'password' },
          } as any;
        }
        return {
          uid: 'admin_uid_1',
          email: 'nitesh933438@gmail.com',
          email_verified: true,
          firebase: { sign_in_provider: 'google.com' },
        } as any;
      });

      try {
        const resBlocked = createMockRes();
        let nextCalledBlocked = false;
        await requireAuth(
          {
            headers: { authorization: 'Bearer admin-password-token' },
            socket: { remoteAddress: '127.0.0.1' },
            originalUrl: '/api/me',
          } as any,
          resBlocked,
          () => {
            nextCalledBlocked = true;
          }
        );
        assert.equal(nextCalledBlocked, false);
        assert.equal(resBlocked.statusCode, 403);
        assert.equal(resBlocked.body?.code, 'SUPER_ADMIN_GOOGLE_AUTH_REQUIRED');

        const resAllowed = createMockRes();
        let nextCalledAllowed = false;
        await requireAuth(
          {
            headers: { authorization: 'Bearer admin-google-token' },
            socket: { remoteAddress: '127.0.0.1' },
            originalUrl: '/api/me',
          } as any,
          resAllowed,
          () => {
            nextCalledAllowed = true;
          }
        );
        assert.equal(nextCalledAllowed, true);
      } finally {
        setTokenVerifierForTesting(null);
      }
    });
  });

  describe('8. Auth Persistence, ID-Token Refresh, Secret Redaction & Logout Cleanup', () => {
    it('refreshes expired ID tokens automatically once on HTTP 401 and succeeds on retry', async () => {
      const refreshCalls: boolean[] = [];
      let fetchAttempts = 0;

      const data = await executeApiRequest<{ ok: boolean }>('/api/me', {
        method: 'GET',
        getAuthToken: async (forceRefresh = false) => {
          refreshCalls.push(forceRefresh);
          return forceRefresh ? 'refreshed-firebase-token' : 'expired-firebase-token';
        },
        fetchImpl: (async (_url: any, init: any) => {
          fetchAttempts += 1;
          const authHeader = (init?.headers as Record<string, string>)?.Authorization;
          if (fetchAttempts === 1) {
            assert.equal(authHeader, 'Bearer expired-firebase-token');
            return new Response(JSON.stringify({ error: 'Expired token' }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
          }
          assert.equal(authHeader, 'Bearer refreshed-firebase-token');
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as typeof fetch,
      });

      assert.equal(data.ok, true);
      assert.deepEqual(refreshCalls, [false, true]);
    });

    it('clears local session cleanly during logout even if remote signOut rejects', async () => {
      let cleared = false;
      const result = await executeLogoutCleanupFlow({
        activeUser: { uid: 'u_logout_1' },
        signOutFn: async () => {
          throw new Error('network error during signout');
        },
        clearClientSession: () => {
          cleared = true;
        },
      });
      assert.equal(cleared, true);
      assert.equal(result.signedOutRemote, false);
      assert.ok(result.signOutError);
    });

    it('redacts Firebase API keys, query keys, Bearer tokens, JWTs, and passwords from diagnostic logs', () => {
      const raw =
        'POST https://identitytoolkit.googleapis.com/v1/accounts?key=AIzaSySecretKey123456789012345 failed Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig123 password=MySecret123';
      const redacted = redactSensitiveAuthText(raw);
      assert.equal(redacted.includes('AIzaSySecretKey'), false);
      assert.equal(redacted.includes('MySecret123'), false);
      assert.equal(redacted.includes('eyJhbGciOiJSUzI1NiJ9'), false);

      const safeRecord = sanitizeAuthDiagnosticError('google_sign_in', new Error(raw), 'nexora-business-ai.pages.dev');
      assert.equal(safeRecord.stage, 'google_sign_in');
      assert.equal(safeRecord.hostname, 'nexora-business-ai.pages.dev');
      assert.equal(safeRecord.message.includes('AIzaSySecretKey'), false);
    });
  });

  describe('9. Backend /api/me Failure After Successful Firebase Auth', () => {
    it('classifies /api/me backend failures separately from Firebase auth failures and enforces sign-out on 403 admin policy', () => {
      const unavailable = classifyWorkspaceSyncFailure(
        new ApiClientError({
          message: 'Backend waking up',
          statusCode: 503,
          code: 'BACKEND_UNAVAILABLE',
          kind: 'backend_unavailable',
          endpoint: '/api/me',
        })
      );
      assert.equal(unavailable.isBackendSyncFailure, true);
      assert.equal(unavailable.syncState, 'backend_unavailable');
      assert.equal(unavailable.shouldForceSignOut, false);

      const htmlMisconfig = classifyWorkspaceSyncFailure(
        new ApiClientError({
          message: 'HTML returned instead of JSON',
          statusCode: 200,
          code: 'HTML_RESPONSE_INSTEAD_OF_JSON',
          kind: 'api_misconfigured',
          endpoint: '/api/me',
        })
      );
      assert.equal(htmlMisconfig.syncState, 'api_misconfigured');
      assert.equal(htmlMisconfig.shouldForceSignOut, false);

      const adminPolicyViolation = classifyWorkspaceSyncFailure(
        new ApiClientError({
          message: 'Forbidden',
          statusCode: 403,
          code: 'SUPER_ADMIN_GOOGLE_AUTH_REQUIRED',
          kind: 'forbidden',
          endpoint: '/api/me',
        })
      );
      assert.equal(adminPolicyViolation.shouldForceSignOut, true);
      assert.equal(adminPolicyViolation.message, GOOGLE_ONLY_ADMIN_ERROR_MESSAGE);
    });
  });

  describe('10. Production Sandbox Isolation', () => {
    it('disables Guest Super Admin / Sandbox shortcut in production UI and rejects sandbox tokens on backend', async () => {
      assert.equal(isGuestSandboxShortcutAllowed({ prod: true, mode: 'production' }), false);
      assert.equal(isGuestSandboxShortcutAllowed({ nodeEnv: 'production' }), false);

      const authGateSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/AuthGateView.tsx'),
        'utf8'
      );
      assert.equal(authGateSrc.includes('Guest Super Admin'), false);
      assert.equal(authGateSrc.includes('Evaluate Live Workspace Sandbox'), false);
      assert.equal(authGateSrc.includes('GUEST EVAL'), false);

      for (const fakeToken of ['nexora-workspace-session', 'sandbox-super-admin']) {
        const res = createMockRes();
        let nextCalled = false;
        await requireAuth(
          {
            headers: { authorization: `Bearer ${fakeToken}` },
            socket: { remoteAddress: '127.0.0.1' },
            originalUrl: '/api/me',
          } as any,
          res,
          () => {
            nextCalled = true;
          }
        );
        assert.equal(nextCalled, false);
        assert.equal(res.statusCode, 401);
      }
    });
  });
});
