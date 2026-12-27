import React, { useEffect, useState } from 'react';
import {
  Lock,
  ShieldCheck,
  Eye,
  EyeOff,
  ArrowLeft,
  Mail,
  User,
  AlertTriangle,
  Globe,
  Wrench,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { ThemeModeSelector } from './ui/ThemeModeSelector.tsx';
import { firebaseConfigValidation as defaultFirebaseConfigValidation } from '../lib/firebase.ts';
import {
  AuthMode,
  authModeToRoutePath,
  buildUrlWithParams,
  resolveRouteFromLocation,
  routeKindToAuthMode,
} from '../lib/router.ts';
import {
  ClassifiedAuthError,
  PASSWORD_RESET_GENERIC_SUCCESS,
  buildUnauthorizedDomainGuidance,
  classifyFirebaseAuthError,
  classifyPasswordResetError,
  validatePasswordResetInput,
  validateRegistrationInput,
  validateSignInInput,
} from '../lib/authHelpers.ts';

export const AuthGateView: React.FC = () => {
  const {
    routeKind,
    navigateToPath,
    setViewMode,
    error: workspaceError,
    clearAuthError,
    firebaseConfigValidation: contextConfigValidation,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    sendPasswordReset,
    theme,
    resolvedTheme,
    setTheme,
  } = useWorkspace();

  const configValidation = contextConfigValidation || defaultFirebaseConfigValidation;
  const isFirebaseConfigured = configValidation.isValid;
  const currentHostname =
    typeof window !== 'undefined' && window.location.hostname
      ? window.location.hostname
      : 'nexora-business-ai.pages.dev';

  const [mode, setMode] = useState<AuthMode>(() => routeKindToAuthMode(routeKind));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [classifiedError, setClassifiedError] = useState<ClassifiedAuthError | null>(null);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);

  // Keep visible auth view synchronized with URL route changes (direct links, refresh, Back/Forward)
  useEffect(() => {
    const nextMode = routeKindToAuthMode(routeKind);
    setMode(nextMode);
    setLocalError(null);
    setClassifiedError(null);
    setResetSuccessMessage(null);
  }, [routeKind]);

  const switchAuthMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    setClassifiedError(null);
    setResetSuccessMessage(null);
    clearAuthError?.();

    if (navigateToPath) {
      const currentRoute =
        typeof window !== 'undefined'
          ? resolveRouteFromLocation(window.location.pathname, window.location.search)
          : resolveRouteFromLocation('/login', '');
      const targetUrl = buildUrlWithParams(authModeToRoutePath(nextMode), {
        redirectTo: currentRoute.redirectTo,
        inviteToken: currentRoute.inviteToken,
      });
      navigateToPath(targetUrl);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !isFirebaseConfigured) return;
    setLocalError(null);
    setClassifiedError(null);
    setResetSuccessMessage(null);
    clearAuthError?.();

    const validationError = validateSignInInput(email, password);
    if (validationError) {
      setLocalError(validationError);
      return;
    }

    setLoading(true);
    try {
      await signInWithEmail(email.trim(), password);
    } catch (err: unknown) {
      const classified = classifyFirebaseAuthError(err, {
        hostname: currentHostname,
        projectId: configValidation.projectId,
      });
      setClassifiedError(classified);
      setLocalError(classified.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !isFirebaseConfigured) return;
    setLocalError(null);
    setClassifiedError(null);
    setResetSuccessMessage(null);
    clearAuthError?.();

    const validationError = validateRegistrationInput(fullName, email, password, confirmPassword);
    if (validationError) {
      setLocalError(validationError);
      return;
    }

    setLoading(true);
    try {
      await registerWithEmail(fullName.trim(), email.trim(), password);
    } catch (err: unknown) {
      const classified = classifyFirebaseAuthError(err, {
        hostname: currentHostname,
        projectId: configValidation.projectId,
      });
      setClassifiedError(classified);
      setLocalError(classified.message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || !isFirebaseConfigured) return;
    setLocalError(null);
    setClassifiedError(null);
    setResetSuccessMessage(null);
    clearAuthError?.();

    const validationError = validatePasswordResetInput(email);
    if (validationError) {
      setLocalError(validationError);
      return;
    }

    setLoading(true);
    try {
      await sendPasswordReset(email.trim());
      setResetSuccessMessage(PASSWORD_RESET_GENERIC_SUCCESS);
    } catch (err: unknown) {
      const outcome = classifyPasswordResetError(err);
      if (outcome.ok) {
        setResetSuccessMessage(outcome.message);
      } else {
        setClassifiedError(
          classifyFirebaseAuthError(err, {
            hostname: currentHostname,
            projectId: configValidation.projectId,
          })
        );
        setLocalError(outcome.error);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleClick = async () => {
    if (loading || !isFirebaseConfigured) return;
    setLocalError(null);
    setClassifiedError(null);
    setResetSuccessMessage(null);
    clearAuthError?.();
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const classified = classifyFirebaseAuthError(err, {
        hostname: currentHostname,
        projectId: configValidation.projectId,
      });
      setClassifiedError(classified);
      setLocalError(classified.message);
    } finally {
      setLoading(false);
    }
  };

  const displayedError = localError || workspaceError;
  const isDomainAuthError = Boolean(
    classifiedError?.isUnauthorizedDomain ||
      (displayedError &&
        (displayedError.toLowerCase().includes('not authorized') ||
          displayedError.toLowerCase().includes('authorized domains')))
  );
  const domainGuidance = isDomainAuthError
    ? classifiedError?.domainGuidance ||
      buildUnauthorizedDomainGuidance(currentHostname, configValidation.projectId)
    : null;

  return (
    <div className="nx-page min-h-screen flex items-center justify-center relative overflow-hidden bg-slate-50 dark:bg-[#070A12] text-slate-900 dark:text-slate-100 p-4 sm:p-6 sm:py-12 transition-colors duration-200">
      {/* Ambient Enterprise Background Glows */}
      <div
        aria-hidden="true"
        className="absolute -top-36 left-1/2 -translate-x-1/2 w-[600px] h-[340px] bg-gradient-to-br from-violet-600/20 via-indigo-600/10 to-transparent blur-3xl pointer-events-none rounded-full"
      />
      <div
        aria-hidden="true"
        className="absolute -bottom-28 -right-28 w-80 h-80 bg-blue-600/10 dark:bg-violet-900/15 blur-3xl pointer-events-none rounded-full"
      />
      <div
        aria-hidden="true"
        className="absolute -bottom-28 -left-28 w-80 h-80 bg-indigo-600/10 dark:bg-indigo-950/20 blur-3xl pointer-events-none rounded-full"
      />

      {/* Main Authentication Card */}
      <div className="nx-surface relative z-10 max-w-[440px] w-full rounded-2xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800/80 p-6 sm:p-8 space-y-5 shadow-2xl shadow-slate-900/10 dark:shadow-black/60 transition-all">
        {/* Brand Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-mono text-xs font-bold inline-flex items-center justify-center shadow-xs transition-transform hover:scale-105">
              NX
            </span>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
              NEXORA BUSINESS AI
            </span>
          </div>
          <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-violet-600 dark:text-violet-400">
            <Lock className="w-4 h-4" />
          </div>
        </div>

        {/* View Title & Description */}
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mb-1.5 tracking-tight">
            {mode === 'signin'
              ? 'Sign In to Workspace'
              : mode === 'register'
                ? 'Create New Account'
                : 'Reset Password'}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {mode === 'signin'
              ? 'Continue with your verified Google account or enter your workspace credentials.'
              : mode === 'register'
                ? 'Register with your name, work email, and a secure password to set up your account.'
                : 'Enter your account email address and we will send you a secure password reset link.'}
          </p>
        </div>

        {/* Fail-Closed Firebase Configuration Diagnostic Banner */}
        {!isFirebaseConfigured && (
          <div
            role="alert"
            aria-live="assertive"
            className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-200 space-y-2"
          >
            <div className="font-semibold flex items-center gap-1.5">
              <Wrench className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>Firebase Authentication Not Configured</span>
            </div>
            <p className="leading-relaxed">
              Sign-in is safely disabled because this deployment is missing valid Firebase Web SDK
              configuration for project{' '}
              <span className="font-mono font-semibold">{configValidation.expectedProjectId}</span>.
            </p>
            <ul className="list-disc pl-4 space-y-1 text-[11px]">
              {configValidation.issues.map((issue) => (
                <li key={`${issue.code}-${issue.field}`}>
                  <span className="font-mono font-semibold">{issue.envVar}</span>: {issue.message}
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-amber-700/90 dark:text-amber-300/90 pt-1 border-t border-amber-500/20">
              Set the required <span className="font-mono">VITE_FIREBASE_*</span> environment
              variables in Cloudflare Pages and trigger a fresh frontend deployment.
            </p>
          </div>
        )}

        {/* Primary Google Sign-In Card (Elevated & Super-Admin Verified) */}
        <div className="p-3.5 sm:p-4 rounded-xl bg-gradient-to-b from-violet-50/80 to-violet-50/30 dark:from-violet-950/30 dark:to-violet-950/10 border border-violet-200/80 dark:border-violet-800/60 space-y-2.5 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-violet-900 dark:text-violet-300 uppercase tracking-wider">
              Recommended Method
            </span>
            <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
              Verified OAuth
            </span>
          </div>

          <button
            type="button"
            onClick={handleGoogleClick}
            disabled={loading || !isFirebaseConfigured}
            className="w-full min-h-[46px] py-2.5 px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 hover:border-violet-300 dark:hover:border-violet-700 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs transition-all cursor-pointer flex items-center justify-center gap-2.5 group"
          >
            <svg
              className="w-4 h-4 shrink-0 transition-transform group-hover:scale-105"
              viewBox="0 0 24 24"
            >
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.19v3.15C3.17 21.32 7.23 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.19C.43 8.13 0 9.89 0 12s.43 3.87 1.19 5.42l4.09-3.15z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.23 0 3.17 2.68 1.19 6.58l4.09 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
              />
            </svg>
            <span>Continue with Google Account</span>
          </button>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-tight">
            Required for verified Platform Super Admin & Workspace Owner authority.
          </p>
        </div>

        {/* Divider */}
        <div className="relative flex py-0.5 items-center">
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          <span className="flex-shrink mx-3 text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
            Or Use Password Credentials
          </span>
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
        </div>

        {/* Tab switcher */}
        {mode !== 'forgot' ? (
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/50 text-xs font-medium">
            <button
              type="button"
              onClick={() => switchAuthMode('signin')}
              className={`min-h-[38px] py-2 rounded-lg transition-all cursor-pointer ${
                mode === 'signin'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchAuthMode('register')}
              className={`min-h-[38px] py-2 rounded-lg transition-all cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Create Account
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => switchAuthMode('signin')}
              className="inline-flex items-center gap-1.5 text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer min-h-[38px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Sign In</span>
            </button>
          </div>
        )}

        {displayedError && (
          <div
            role="alert"
            className={`p-3.5 rounded-xl border text-xs leading-relaxed space-y-2 ${
              isDomainAuthError || classifiedError?.isConfigurationError
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
                : 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400'
            }`}
          >
            <div className="font-semibold flex items-center gap-1.5">
              {isDomainAuthError ? (
                <Globe className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isDomainAuthError
                  ? 'Firebase Authorized Domain Required'
                  : classifiedError?.title || 'Authentication Error'}
              </span>
            </div>
            <p className="break-words">{displayedError}</p>
            {domainGuidance && (
              <div className="pt-2 text-[11px] space-y-1.5 border-t border-amber-500/20 text-amber-900/90 dark:text-amber-200/90">
                <div className="font-semibold">
                  Required Firebase Console action for{' '}
                  <span className="font-mono">{domainGuidance.hostname}</span>:
                </div>
                <ol className="list-decimal pl-4 space-y-0.5">
                  {domainGuidance.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}

        {resetSuccessMessage && (
          <div
            role="status"
            className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400 leading-relaxed"
          >
            {resetSuccessMessage}
          </div>
        )}

        {/* Forms */}
        {mode === 'signin' && (
          <form onSubmit={handleSignInSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Work Email Address *
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  disabled={!isFirebaseConfigured || loading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@nexora.ai"
                  className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Password *
                </label>
                <button
                  type="button"
                  onClick={() => switchAuthMode('forgot')}
                  className="text-xs text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  disabled={!isFirebaseConfigured || loading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !isFirebaseConfigured}
              className="w-full min-h-[46px] py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-md shadow-violet-600/20 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              {loading ? 'Signing In...' : 'Sign In with Email & Password'}
            </button>
          </form>
        )}

        {mode === 'register' && (
          <form onSubmit={handleRegisterSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Full Name *
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  required
                  autoComplete="name"
                  disabled={!isFirebaseConfigured || loading}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Marcus Sterling"
                  className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Work Email Address *
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  disabled={!isFirebaseConfigured || loading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="m.sterling@vanguard.io"
                  className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Password * (at least 6 characters)
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  disabled={!isFirebaseConfigured || loading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Confirm Password *
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  disabled={!isFirebaseConfigured || loading}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !isFirebaseConfigured}
              className="w-full min-h-[46px] py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-md shadow-violet-600/20 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              {loading ? 'Creating Account...' : 'Create Account & Continue'}
            </button>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={handleForgotSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Account Email Address *
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  disabled={!isFirebaseConfigured || loading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@nexora.ai"
                  className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-60 transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !isFirebaseConfigured}
              className="w-full min-h-[46px] py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-md shadow-violet-600/20 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              {loading ? 'Sending Reset Link...' : 'Send Password Reset Email'}
            </button>
          </form>
        )}

        {/* Public Navigation */}
        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setViewMode('landing')}
            className="w-full min-h-[40px] py-2 px-4 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors cursor-pointer text-center"
          >
            ← Return to Public Landing Page
          </button>
        </div>

        {/* Appearance Mode Setting */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Appearance Mode
          </span>
          <ThemeModeSelector
            theme={theme}
            resolvedTheme={resolvedTheme}
            onChange={setTheme}
            ariaLabel="Auth screen theme preference selector"
            size="sm"
          />
        </div>

        {/* Footnote */}
        <div className="pt-1 flex items-center justify-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 text-center">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span>Protected by Firebase Auth & PostgreSQL Tenant Isolation</span>
        </div>
      </div>
    </div>
  );
};
