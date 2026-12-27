/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Compass, ArrowLeft, LayoutDashboard } from 'lucide-react';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { AppShell } from './components/AppShell.tsx';
import { PWABanners } from './components/ui/PWABanners.tsx';

const NotFoundView: React.FC = () => {
  const { requestedPath, setViewMode, setActiveModule, firebaseUser } = useWorkspace();

  return (
    <div className="nx-page min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
      <div className="nx-surface max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
            NEXORA BUSINESS AI
          </span>
          <Compass className="w-5 h-5 text-violet-600 dark:text-violet-400" />
        </div>

        <div className="space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400">
            Error 404 · Route Not Found
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Page or Workspace Module Not Found
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            The requested address{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-slate-800 dark:text-slate-200">
              {requestedPath || '/'}
            </code>{' '}
            does not match an active NEXORA page or business module.
          </p>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => setActiveModule('overview')}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>{firebaseUser ? 'Go to Workspace Overview' : 'Sign In to Workspace'}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('landing')}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Public Landing Page</span>
          </button>
        </div>
      </div>
    </div>
  );
};

const NexoraRoot: React.FC = () => {
  const { viewMode, routeKind } = useWorkspace();
  if (routeKind === 'not_found') {
    return <NotFoundView />;
  }
  return viewMode === 'landing' ? <LandingPage /> : <AppShell />;
};

export default function App() {
  return (
    <WorkspaceProvider>
      <NexoraRoot />
      <PWABanners />
    </WorkspaceProvider>
  );
}
