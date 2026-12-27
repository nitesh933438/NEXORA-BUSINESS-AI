import React, { useState } from 'react';
import { CheckCircle2, Download, PlusSquare, Share, Smartphone } from 'lucide-react';
import { usePWA } from '../../hooks/usePWA.ts';
import { Modal } from './Modal.tsx';
import { Button } from './Button.tsx';

export interface PWAInstallButtonProps {
  variant?: 'compact' | 'drawer' | 'card';
  className?: string;
}

/**
 * Cross-platform PWA installation button:
 * - Automatically hides when already running in installed standalone mode (except in 'card' Settings view).
 * - Uses native `beforeinstallprompt` on Android/Chrome/Edge Desktop.
 * - Opens an accessible step-by-step "Add to Home Screen" modal guide on iOS Safari.
 */
export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  className = '',
}) => {
  const { isStandalone, installMode, canInstall, isInstalling, installApp } = usePWA();
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const handleInstallClick = async () => {
    if (installMode === 'ios') {
      setIosGuideOpen(true);
      return;
    }
    if (installMode === 'prompt') {
      await installApp();
    }
  };

  const iosGuideModal = (
    <Modal
      isOpen={iosGuideOpen}
      onClose={() => setIosGuideOpen(false)}
      title="Install NEXORA on iOS"
      subtitle="Add NEXORA BUSINESS AI to your iPhone or iPad Home Screen"
      icon={<Smartphone className="w-4 h-4" />}
      size="sm"
      footer={
        <Button variant="primary" size="sm" onClick={() => setIosGuideOpen(false)}>
          Got It
        </Button>
      }
    >
      <ol className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
        <li className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <span className="w-6 h-6 rounded-md bg-violet-600/15 text-violet-700 dark:text-violet-300 font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
            1
          </span>
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>Tap the Share button in Safari</span>
              <Share className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Located in Safari&apos;s bottom toolbar on iPhone or top address bar on iPad.
            </p>
          </div>
        </li>
        <li className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <span className="w-6 h-6 rounded-md bg-violet-600/15 text-violet-700 dark:text-violet-300 font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
            2
          </span>
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>Select &ldquo;Add to Home Screen&rdquo;</span>
              <PlusSquare className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Scroll down in the share sheet if needed to locate the Add to Home Screen action.
            </p>
          </div>
        </li>
        <li className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <span className="w-6 h-6 rounded-md bg-violet-600/15 text-violet-700 dark:text-violet-300 font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
            3
          </span>
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-white">
              Tap &ldquo;Add&rdquo; to launch in standalone mode
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              NEXORA will open full-screen directly from your Home Screen with native safe-area layout.
            </p>
          </div>
        </li>
      </ol>
    </Modal>
  );

  if (variant === 'card') {
    return (
      <>
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800 ${className}`}
        >
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              <span>Install Desktop &amp; Mobile App (PWA)</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {isStandalone
                ? 'NEXORA BUSINESS AI is currently running in installed standalone app mode.'
                : installMode === 'prompt'
                  ? 'Install NEXORA directly to your device for faster launch and full-screen workspace focus.'
                  : installMode === 'ios'
                    ? 'Add NEXORA to your iOS Home Screen via Safari Share for a native app experience.'
                    : 'Use your browser address bar or menu ("Install App" / "Add to Home Screen") to install NEXORA when supported.'}
            </p>
          </div>

          {isStandalone ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 shrink-0 self-start sm:self-center">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Installed</span>
            </span>
          ) : canInstall ? (
            <Button
              variant="secondary"
              size="sm"
              loading={isInstalling}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              onClick={() => void handleInstallClick()}
              className="shrink-0"
            >
              {installMode === 'ios' ? 'iOS Install Guide' : 'Install App'}
            </Button>
          ) : (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              Available in supported browsers
            </span>
          )}
        </div>
        {iosGuideModal}
      </>
    );
  }

  // In header/drawer variants, hide completely if already standalone or install is unavailable
  if (isStandalone || !canInstall) {
    return null;
  }

  if (variant === 'drawer') {
    return (
      <>
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          disabled={isInstalling}
          className={`w-full min-h-[44px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold bg-violet-600/10 text-violet-700 dark:text-violet-300 border border-violet-500/25 hover:bg-violet-600/15 transition-colors cursor-pointer disabled:opacity-50 ${className}`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Download className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {installMode === 'ios' ? 'Add NEXORA to Home Screen' : 'Install NEXORA App'}
            </span>
          </span>
          <span className="font-mono text-[10px] uppercase shrink-0">PWA</span>
        </button>
        {iosGuideModal}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        disabled={isInstalling}
        aria-label={installMode === 'ios' ? 'Install NEXORA on iOS' : 'Install NEXORA app'}
        title={installMode === 'ios' ? 'Add NEXORA to Home Screen' : 'Install NEXORA App'}
        className={`min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] px-2 sm:px-2.5 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-600/10 dark:bg-violet-500/15 border border-violet-500/30 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-600/15 dark:hover:bg-violet-500/25 transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${className}`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden xl:inline">Install App</span>
      </button>
      {iosGuideModal}
    </>
  );
};
