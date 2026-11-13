/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { AppShell } from './components/AppShell.tsx';

const NexoraRoot: React.FC = () => {
  const { viewMode } = useWorkspace();
  return viewMode === 'landing' ? <LandingPage /> : <AppShell />;
};

export default function App() {
  return (
    <WorkspaceProvider>
      <NexoraRoot />
    </WorkspaceProvider>
  );
}
