import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveRouteFromLocation,
  computeAuthNavigationDecision,
  routeKindToAuthMode,
  authModeToRoutePath,
  isAuthRouteKind,
  buildUrlWithParams,
  sanitizeInternalRedirectPath,
  MODULE_ROUTE_PREFIX,
} from '../src/lib/router.ts';
import {
  PASSWORD_RESET_GENERIC_SUCCESS,
  mapFirebaseAuthError,
  classifyPasswordResetError,
  validateSignInInput,
  validateRegistrationInput,
  validatePasswordResetInput,
  executeEmailRegistrationFlow,
  executeEmailVerificationRefreshFlow,
  evaluateInvitationAutoJoin,
  executeLogoutCleanupFlow,
  extractFirebaseErrorCode,
} from '../src/lib/authHelpers.ts';

describe('Phase 2D-4: Authentication & Routing Bug Fix Suite', () => {
  describe('1. URL Route Resolution & Canonical Paths', () => {
    it('resolves public landing page at "/"', () => {
      const route = resolveRouteFromLocation('/', '');
      assert.equal(route.kind, 'landing');
      assert.equal(route.canonicalPath, '/');
      assert.equal(route.activeModule, 'overview');
    });

    it('resolves authentication route "/login"', () => {
      const route = resolveRouteFromLocation('/login', '');
      assert.equal(route.kind, 'login');
      assert.equal(route.canonicalPath, '/login');
      assert.equal(isAuthRouteKind(route.kind), true);
    });

    it('resolves authentication route "/register"', () => {
      const route = resolveRouteFromLocation('/register', '');
      assert.equal(route.kind, 'register');
      assert.equal(route.canonicalPath, '/register');
      assert.equal(isAuthRouteKind(route.kind), true);
    });

    it('resolves authentication route "/forgot-password"', () => {
      const route = resolveRouteFromLocation('/forgot-password', '');
      assert.equal(route.kind, 'forgot_password');
      assert.equal(route.canonicalPath, '/forgot-password');
      assert.equal(isAuthRouteKind(route.kind), true);
    });

    it('resolves authenticated overview routes "/app" and "/dashboard"', () => {
      const appRoute = resolveRouteFromLocation('/app', '');
      assert.equal(appRoute.kind, 'workspace');
      assert.equal(appRoute.canonicalPath, '/app');
      assert.equal(appRoute.activeModule, 'overview');

      const dashRoute = resolveRouteFromLocation('/dashboard', '');
      assert.equal(dashRoute.kind, 'workspace');
      assert.equal(dashRoute.canonicalPath, '/app');
      assert.equal(dashRoute.activeModule, 'overview');
    });

    it('resolves all business module routes under /app/:moduleId', () => {
      const crmRoute = resolveRouteFromLocation('/app/crm', '');
      assert.equal(crmRoute.kind, 'workspace');
      assert.equal(crmRoute.canonicalPath, '/app/crm');
      assert.equal(crmRoute.activeModule, 'crm');

      const billingRoute = resolveRouteFromLocation('/app/subscription-billing', '');
      assert.equal(billingRoute.kind, 'workspace');
      assert.equal(billingRoute.canonicalPath, '/app/subscription-billing');
      assert.equal(billingRoute.activeModule, 'subscription-billing');

      const aiRoute = resolveRouteFromLocation('/app/ai-assistant', '');
      assert.equal(aiRoute.kind, 'workspace');
      assert.equal(aiRoute.canonicalPath, '/app/ai-assistant');
      assert.equal(aiRoute.activeModule, 'ai-assistant');
    });

    it('resolves unknown routes to not_found', () => {
      const notFoundRoute = resolveRouteFromLocation('/unknown-page', '');
      assert.equal(notFoundRoute.kind, 'not_found');
      assert.equal(notFoundRoute.canonicalPath, '/unknown-page');

      const invalidModuleRoute = resolveRouteFromLocation('/app/fake-nonexistent-module', '');
      assert.equal(invalidModuleRoute.kind, 'not_found');
    });
  });

  describe('2. Query Parameter Handling, Sanitization & Preservation', () => {
    it('extracts and sanitizes safe internal redirect from ?redirect=', () => {
      const route = resolveRouteFromLocation('/login', '?redirect=%2Fapp%2Fcrm');
      assert.equal(route.redirectTo, '/app/crm');
    });

    it('extracts and sanitizes safe internal redirect from ?redirectTo=', () => {
      const route = resolveRouteFromLocation('/register', '?redirectTo=%2Fapp%2Fleads');
      assert.equal(route.redirectTo, '/app/leads');
    });

    it('rejects external and dangerous URLs in redirect parameters', () => {
      assert.equal(sanitizeInternalRedirectPath('https://evil.com'), null);
      assert.equal(sanitizeInternalRedirectPath('http://malicious.org/phish'), null);
      assert.equal(sanitizeInternalRedirectPath('//attacker.site/bypass'), null);
      assert.equal(sanitizeInternalRedirectPath('javascript:alert(1)'), null);
      assert.equal(sanitizeInternalRedirectPath('data:text/html,evil'), null);
      assert.equal(sanitizeInternalRedirectPath(''), null);
    });

    it('preserves invite tokens across all route resolutions', () => {
      const route = resolveRouteFromLocation('/login', '?invite=inv_xyz123&redirect=%2Fapp');
      assert.equal(route.inviteToken, 'inv_xyz123');
      assert.equal(route.redirectTo, '/app');

      const registerRoute = resolveRouteFromLocation('/register', '?invite=team_org_token');
      assert.equal(registerRoute.inviteToken, 'team_org_token');
    });

    it('builds URL with parameters preserving invite and redirect', () => {
      const url = buildUrlWithParams('/login', {
        redirectTo: '/app/crm',
        inviteToken: 'inv_abc',
      });
      assert.ok(url.includes('/login?'));
      assert.ok(url.includes('redirect=%2Fapp%2Fcrm') || url.includes('redirect=/app/crm'));
      assert.ok(url.includes('invite=inv_abc'));
    });
  });

  describe('3. Auth Mode & Route Mapping Synchronization', () => {
    it('maps routeKind to correct AuthMode', () => {
      assert.equal(routeKindToAuthMode('login'), 'signin');
      assert.equal(routeKindToAuthMode('register'), 'register');
      assert.equal(routeKindToAuthMode('forgot_password'), 'forgot');
      assert.equal(routeKindToAuthMode('landing'), 'signin');
      assert.equal(routeKindToAuthMode('workspace'), 'signin');
      assert.equal(routeKindToAuthMode('not_found'), 'signin');
    });

    it('maps AuthMode to canonical route paths', () => {
      assert.equal(authModeToRoutePath('signin'), '/login');
      assert.equal(authModeToRoutePath('register'), '/register');
      assert.equal(authModeToRoutePath('forgot'), '/forgot-password');
    });
  });

  describe('4. Navigation Decisions & Unauthenticated Protection', () => {
    it('redirects unauthenticated user accessing protected /app to /login with redirect param', () => {
      const route = resolveRouteFromLocation('/app/crm', '');
      const decision = computeAuthNavigationDecision({
        isAuthenticated: false,
        authInitializing: false,
        route,
      });

      assert.equal(decision.shouldReplaceUrl, true);
      assert.equal(decision.targetUrl, '/login?redirect=%2Fapp%2Fcrm');
      assert.equal(decision.nextRouteKind, 'login');
    });

    it('redirects unauthenticated user accessing /app/crm with invite token preserving both', () => {
      const route = resolveRouteFromLocation('/app/crm', '?invite=tok_123');
      const decision = computeAuthNavigationDecision({
        isAuthenticated: false,
        authInitializing: false,
        route,
      });

      assert.equal(decision.shouldReplaceUrl, true);
      assert.ok(decision.targetUrl.includes('/login?'));
      assert.ok(decision.targetUrl.includes('redirect=%2Fapp%2Fcrm'));
      assert.ok(decision.targetUrl.includes('invite=tok_123'));
    });

    it('allows unauthenticated access to /login, /register, and /forgot-password without redirection', () => {
      for (const path of ['/login', '/register', '/forgot-password']) {
        const route = resolveRouteFromLocation(path, '');
        const decision = computeAuthNavigationDecision({
          isAuthenticated: false,
          authInitializing: false,
          route,
        });
        assert.equal(decision.shouldReplaceUrl, false);
        assert.equal(decision.nextRouteKind, route.kind);
      }
    });

    it('redirects authenticated user on /login to validated redirectTo or /app', () => {
      const routeWithRedirect = resolveRouteFromLocation('/login', '?redirect=%2Fapp%2Fleads');
      const decisionWithRedirect = computeAuthNavigationDecision({
        isAuthenticated: true,
        authInitializing: false,
        route: routeWithRedirect,
      });
      assert.equal(decisionWithRedirect.shouldReplaceUrl, true);
      assert.equal(decisionWithRedirect.targetUrl, '/app/leads');
      assert.equal(decisionWithRedirect.nextRouteKind, 'workspace');

      const routeNoRedirect = resolveRouteFromLocation('/login', '');
      const decisionNoRedirect = computeAuthNavigationDecision({
        isAuthenticated: true,
        authInitializing: false,
        route: routeNoRedirect,
      });
      assert.equal(decisionNoRedirect.shouldReplaceUrl, true);
      assert.equal(decisionNoRedirect.targetUrl, '/app');
      assert.equal(decisionNoRedirect.nextRouteKind, 'workspace');
    });

    it('redirects authenticated user on /register or /forgot-password to /app', () => {
      const regRoute = resolveRouteFromLocation('/register', '');
      const regDecision = computeAuthNavigationDecision({
        isAuthenticated: true,
        authInitializing: false,
        route: regRoute,
      });
      assert.equal(regDecision.shouldReplaceUrl, true);
      assert.equal(regDecision.targetUrl, '/app');

      const forgotRoute = resolveRouteFromLocation('/forgot-password', '');
      const forgotDecision = computeAuthNavigationDecision({
        isAuthenticated: true,
        authInitializing: false,
        route: forgotRoute,
      });
      assert.equal(forgotDecision.shouldReplaceUrl, true);
      assert.equal(forgotDecision.targetUrl, '/app');
    });

    it('allows authenticated user to remain on protected workspace modules', () => {
      const route = resolveRouteFromLocation('/app/quotations-invoices', '');
      const decision = computeAuthNavigationDecision({
        isAuthenticated: true,
        authInitializing: false,
        route,
      });
      assert.equal(decision.shouldReplaceUrl, false);
      assert.equal(decision.nextRouteKind, 'workspace');
      assert.equal(decision.nextActiveModule, 'quotations-invoices');
    });
  });

  describe('5. Form Input Validations', () => {
    it('validates sign-in inputs', () => {
      assert.equal(validateSignInInput('', 'password123'), 'Please enter your email address.');
      assert.equal(validateSignInInput('invalid-email', 'password123'), 'Please enter a valid email address format.');
      assert.equal(validateSignInInput('user@example.com', ''), 'Please enter your password.');
      assert.equal(validateSignInInput('user@example.com', 'validpass123'), null);
    });

    it('validates registration inputs including password strength and confirmation match', () => {
      assert.equal(
        validateRegistrationInput('A', 'user@example.com', 'Pass1234', 'Pass1234'),
        'Please enter your full name (at least 2 characters).'
      );
      assert.equal(
        validateRegistrationInput('Alice Smith', 'bad-email', 'Pass1234', 'Pass1234'),
        'Please enter a valid email address format.'
      );
      assert.equal(
        validateRegistrationInput('Alice Smith', 'user@example.com', '123', '123'),
        'Password must be at least 6 characters long.'
      );
      assert.equal(
        validateRegistrationInput('Alice Smith', 'user@example.com', 'Pass1234', 'Different1234'),
        'Passwords do not match. Please re-enter.'
      );
      assert.equal(
        validateRegistrationInput('Alice Smith', 'user@example.com', 'SecurePass123', 'SecurePass123'),
        null
      );
    });

    it('validates password reset inputs', () => {
      assert.equal(validatePasswordResetInput(''), 'Please enter your email address.');
      assert.equal(validatePasswordResetInput('not-an-email'), 'Please enter a valid email address format.');
      assert.equal(validatePasswordResetInput('valid.user@company.com'), null);
    });
  });

  describe('6. Firebase Error Mapping & User-Facing Safety', () => {
    it('maps authentication errors to actionable user messages', () => {
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/invalid-credential' }),
        'Invalid email address or password. Please check your credentials and try again.'
      );
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/email-already-in-use' }),
        'An account with this email address already exists. Please sign in instead.'
      );
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/weak-password' }),
        'Password should be at least 6 characters long.'
      );
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' }),
        'Google sign-in was cancelled before completion. Please try again.'
      );
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/popup-blocked' }),
        'The Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.'
      );
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/network-request-failed' }),
        'Unable to reach the authentication service. Please check your internet connection and try again.'
      );
      assert.equal(
        mapFirebaseAuthError({ code: 'auth/too-many-requests' }),
        'Too many requests. Access is temporarily limited — please wait a moment and try again.'
      );
    });

    it('extracts error codes reliably from objects or error message strings', () => {
      assert.equal(extractFirebaseErrorCode({ code: 'auth/user-disabled' }), 'auth/user-disabled');
      assert.equal(
        extractFirebaseErrorCode(new Error('Firebase: Error (auth/invalid-email).')),
        'auth/invalid-email'
      );
      assert.equal(extractFirebaseErrorCode('random string'), null);
    });
  });

  describe('7. Password Reset & Anti-Enumeration Classification', () => {
    it('returns generic success message for auth/user-not-found to prevent account enumeration', () => {
      const outcome = classifyPasswordResetError({ code: 'auth/user-not-found' });
      assert.equal(outcome.ok, true);
      assert.equal(outcome.message, PASSWORD_RESET_GENERIC_SUCCESS);
    });

    it('returns friendly error for invalid email format', () => {
      const outcome = classifyPasswordResetError({ code: 'auth/invalid-email' });
      assert.equal(outcome.ok, false);
      assert.equal(outcome.error, 'Please enter a valid email address format.');
    });

    it('returns operational error for network failures without concealing service disruption', () => {
      const outcome = classifyPasswordResetError({ code: 'auth/network-request-failed' });
      assert.equal(outcome.ok, false);
      assert.equal(
        outcome.error,
        'Unable to reach the authentication service. Please check your internet connection and try again.'
      );
    });
  });

  describe('8. Registration Flow with updateProfile & Forced Token Refresh', () => {
    it('executes registration, sets displayName, and forces token refresh with getIdToken(true)', async () => {
      let profileUpdatedName = '';
      let forcedRefreshCalled = false;
      let emailVerificationSent = false;

      const mockUser = {
        uid: 'user_reg_123',
        email: 'newuser@example.com',
        displayName: null as string | null,
        getIdToken: async (forceRefresh?: boolean) => {
          if (forceRefresh === true) {
            forcedRefreshCalled = true;
            return 'refreshed-jwt-token-with-display-name';
          }
          return 'stale-jwt-token';
        },
      };

      const mockAuth = {} as any;
      const mockCreateUser = async () => ({
        user: mockUser,
      });
      const mockUpdateProfile = async (user: any, profile: { displayName?: string }) => {
        profileUpdatedName = profile.displayName || '';
        user.displayName = profile.displayName;
      };
      const mockSendVerification = async () => {
        emailVerificationSent = true;
      };

      const result = await executeEmailRegistrationFlow({
        fullName: 'Jane Doe',
        email: 'newuser@example.com',
        password: 'Password123!',
        createUser: mockCreateUser as any,
        updateUserProfile: mockUpdateProfile as any,
        sendVerificationEmail: mockSendVerification as any,
      });

      assert.equal(result.user.uid, 'user_reg_123');
      assert.equal(profileUpdatedName, 'Jane Doe');
      assert.equal(forcedRefreshCalled, true);
      assert.equal(result.idToken, 'refreshed-jwt-token-with-display-name');
      assert.equal(emailVerificationSent, true);
    });
  });

  describe('9. Invitation Auto-Join Gating & Email Verification Reload', () => {
    it('does not auto-join when user is not signed in', () => {
      const decision = evaluateInvitationAutoJoin({
        inviteToken: 'tok_abc',
        user: null,
        viewMode: 'app',
        attemptedKeys: new Set(),
      });
      assert.equal(decision.action, 'none');
    });

    it('requires email verification when user is signed in but emailVerified is false', () => {
      const mockUser = {
        uid: 'u_unverified',
        email: 'unverified@example.com',
        emailVerified: false,
      } as any;

      const decision = evaluateInvitationAutoJoin({
        inviteToken: 'tok_invite_1',
        user: mockUser,
        viewMode: 'app',
        attemptedKeys: new Set(),
      });
      assert.equal(decision.action, 'require_verification');
    });

    it('permits invitation auto-join when emailVerified is true', () => {
      const mockUser = {
        uid: 'u_verified',
        email: 'verified@example.com',
        emailVerified: true,
      } as any;

      const attempted = new Set<string>();
      const decision = evaluateInvitationAutoJoin({
        inviteToken: 'tok_invite_1',
        user: mockUser,
        viewMode: 'app',
        attemptedKeys: attempted,
      });

      assert.equal(decision.action, 'attempt_accept');
      assert.equal(decision.attemptKey, 'u_verified:tok_invite_1');

      // Deduplicates subsequent attempts with the same token
      attempted.add(decision.attemptKey!);
      const repeatDecision = evaluateInvitationAutoJoin({
        inviteToken: 'tok_invite_1',
        user: mockUser,
        viewMode: 'app',
        attemptedKeys: attempted,
      });
      assert.equal(repeatDecision.action, 'already_attempted');
    });

    it('reloads user and refreshes token in executeEmailVerificationRefreshFlow', async () => {
      let reloadCalled = false;
      let tokenRefreshed = false;

      const mockUser = {
        uid: 'u_refresh',
        emailVerified: true,
        reload: async () => {
          reloadCalled = true;
        },
        getIdToken: async (force?: boolean) => {
          if (force) tokenRefreshed = true;
          return 'new-verified-token';
        },
      } as any;

      const result = await executeEmailVerificationRefreshFlow(mockUser);
      assert.equal(reloadCalled, true);
      assert.equal(tokenRefreshed, true);
      assert.equal(result.verified, true);
      assert.equal(result.idToken, 'new-verified-token');
    });
  });

  describe('10. Logout Session Cleanup Flow', () => {
    it('signs out from Firebase auth and invokes state cleanup callbacks', async () => {
      let signOutCalled = false;
      let stateResetCalled = false;

      await executeLogoutCleanupFlow({
        activeUser: { uid: 'u1' },
        signOutFn: async () => {
          signOutCalled = true;
        },
        clearClientSession: () => {
          stateResetCalled = true;
        },
      });

      assert.equal(signOutCalled, true);
      assert.equal(stateResetCalled, true);
    });
  });

  describe('11. New Firebase Project Integration (nexora-business-ai-28f3d)', () => {
    it('resolves nexora-business-ai-28f3d configuration and removes legacy project ID', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const {
        DEFAULT_FIREBASE_PROJECT_CONFIG,
        resolveFirebaseClientConfig,
        isFirebaseAuthReady,
        initOptionalFirebaseAnalytics,
        initOptionalFirebaseMessaging,
      } = await import('../src/lib/firebase.ts');

      const rawJson = fs.readFileSync(
        path.resolve(process.cwd(), 'firebase-applet-config.json'),
        'utf8'
      );
      assert.equal(rawJson.includes('bustling-radar-m6gf7'), false);
      const parsedJson = JSON.parse(rawJson);
      assert.equal(parsedJson.projectId, 'nexora-business-ai-28f3d');
      assert.equal(parsedJson.authDomain, 'nexora-business-ai-28f3d.firebaseapp.com');
      assert.equal(parsedJson.storageBucket, 'nexora-business-ai-28f3d.firebasestorage.app');
      assert.equal(parsedJson.messagingSenderId, '1048338897260');
      assert.equal(parsedJson.appId, '1:1048338897260:web:f1046eb27fb91656f57b49');
      assert.equal(parsedJson.measurementId, 'G-MGTTS0F2LG');
      assert.equal(parsedJson.apiKey, '');

      const defaultResolved = resolveFirebaseClientConfig({});
      assert.equal(defaultResolved.projectId, DEFAULT_FIREBASE_PROJECT_CONFIG.projectId);
      assert.equal(defaultResolved.authDomain, DEFAULT_FIREBASE_PROJECT_CONFIG.authDomain);
      assert.equal(defaultResolved.storageBucket, DEFAULT_FIREBASE_PROJECT_CONFIG.storageBucket);
      assert.equal(defaultResolved.messagingSenderId, DEFAULT_FIREBASE_PROJECT_CONFIG.messagingSenderId);
      assert.equal(defaultResolved.appId, DEFAULT_FIREBASE_PROJECT_CONFIG.appId);
      assert.equal(defaultResolved.measurementId, DEFAULT_FIREBASE_PROJECT_CONFIG.measurementId);

      const withApiKey = resolveFirebaseClientConfig({
        VITE_FIREBASE_API_KEY: 'test-env-firebase-api-key',
      });
      assert.equal(withApiKey.apiKey, 'test-env-firebase-api-key');
      assert.equal(isFirebaseAuthReady(withApiKey), true);
      assert.equal(isFirebaseAuthReady({ ...withApiKey, apiKey: '' }), false);

      // Optional Analytics and FCM return null safely in Node / unsupported environments
      const analyticsInstance = await initOptionalFirebaseAnalytics();
      assert.equal(analyticsInstance, null);
      const messagingInstance = await initOptionalFirebaseMessaging();
      assert.equal(messagingInstance, null);
    });

    it('resolves Firebase Admin SDK credentials across discrete env vars, JSON env var, and default projectId', async () => {
      const {
        DEFAULT_FIREBASE_ADMIN_PROJECT_ID,
        normalizeFirebasePrivateKey,
        resolveFirebaseAdminConfig,
      } = await import('../src/lib/firebase-admin.ts');

      assert.equal(DEFAULT_FIREBASE_ADMIN_PROJECT_ID, 'nexora-business-ai-28f3d');

      const defaultAdmin = resolveFirebaseAdminConfig({});
      assert.equal(defaultAdmin.projectId, 'nexora-business-ai-28f3d');
      assert.equal(defaultAdmin.credentialSource, 'application_default_or_project_id');

      const discreteAdmin = resolveFirebaseAdminConfig({
        FIREBASE_PROJECT_ID: 'nexora-business-ai-28f3d',
        FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@nexora-business-ai-28f3d.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: '"-----BEGIN PRIVATE KEY-----\\nABCDEF\\n-----END PRIVATE KEY-----\\n"',
      });
      assert.equal(discreteAdmin.projectId, 'nexora-business-ai-28f3d');
      assert.equal(discreteAdmin.credentialSource, 'service_account_env');
      assert.equal(
        discreteAdmin.clientEmail,
        'firebase-adminsdk@nexora-business-ai-28f3d.iam.gserviceaccount.com'
      );
      assert.ok(discreteAdmin.privateKey?.includes('\nABCDEF\n'));

      const jsonAdmin = resolveFirebaseAdminConfig({
        FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
          project_id: 'nexora-business-ai-28f3d',
          client_email: 'json-admin@nexora-business-ai-28f3d.iam.gserviceaccount.com',
          private_key: '-----BEGIN PRIVATE KEY-----\\nXYZ123\\n-----END PRIVATE KEY-----',
        }),
      });
      assert.equal(jsonAdmin.projectId, 'nexora-business-ai-28f3d');
      assert.equal(jsonAdmin.credentialSource, 'service_account_json');
      assert.equal(
        jsonAdmin.clientEmail,
        'json-admin@nexora-business-ai-28f3d.iam.gserviceaccount.com'
      );
      assert.equal(
        normalizeFirebasePrivateKey('-----BEGIN PRIVATE KEY-----\\nLINE\\n-----END PRIVATE KEY-----'),
        '-----BEGIN PRIVATE KEY-----\nLINE\n-----END PRIVATE KEY-----'
      );
    });
  });
});


