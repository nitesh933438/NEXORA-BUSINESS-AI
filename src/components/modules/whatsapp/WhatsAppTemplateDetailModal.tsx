import React from 'react';
import { Copy, Info } from 'lucide-react';
import {
  EnrichedWhatsAppTemplate,
  formatTemplateStatusLabel,
} from '../../../lib/whatsappModule.ts';
import { AlertBanner, Button, Card, Modal, StatusBadge } from '../../ui/index.ts';
import {
  formatWhatsAppDate,
  getTemplateStatusTone,
  TemplateStatusIcon,
} from './WhatsAppStatusBadges.tsx';

export interface WhatsAppTemplateDetailModalProps {
  template: EnrichedWhatsAppTemplate | null;
  onClose: () => void;
  onCopyTemplate: (template: EnrichedWhatsAppTemplate) => void;
}

export const WhatsAppTemplateDetailModal: React.FC<WhatsAppTemplateDetailModalProps> = ({
  template,
  onClose,
  onCopyTemplate,
}) => {
  return (
    <Modal
      isOpen={Boolean(template)}
      onClose={onClose}
      title={template?.templateName || 'Template Details'}
      subtitle={
        template
          ? `${template.category} · ${template.language} · Created ${formatWhatsAppDate(template.createdAt)}`
          : undefined
      }
      size="lg"
      footer={
        template ? (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<Copy className="w-3.5 h-3.5" />}
              onClick={() => onCopyTemplate(template)}
            >
              Copy Template Text
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        ) : undefined
      }
    >
      {template && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusBadge tone={getTemplateStatusTone(template.status)}>
              <TemplateStatusIcon status={template.status} />
              <span>{formatTemplateStatusLabel(template.status)}</span>
            </StatusBadge>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Account #{template.whatsappAccountId}
              {' · '}
              {template.isAccountConnected ? 'Account Connected' : 'Local DB Record'}
            </span>
          </div>

          {/* Template Preview */}
          <Card>
            <div className="text-xs font-bold text-slate-900 dark:text-white mb-2">
              Message Preview
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs">
              {template.components.headerText && (
                <div className="font-bold text-slate-900 dark:text-white">
                  {template.components.headerText}
                </div>
              )}
              <div className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {template.components.bodyText || template.previewText}
              </div>
              {template.components.footerText && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                  {template.components.footerText}
                </div>
              )}
              {template.components.buttons.length > 0 && (
                <div className="pt-2 flex flex-wrap gap-2">
                  {template.components.buttons.map((btnLabel, idx) => (
                    <span
                      key={`${btnLabel}-${idx}`}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-violet-700 dark:text-violet-300"
                    >
                      {btnLabel}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Detected Variables */}
          <Card>
            <div className="text-xs font-bold text-slate-900 dark:text-white mb-1.5">
              Detected Template Variables
            </div>
            {template.variables.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No dynamic placeholder variables found in this template.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                {template.variables.map((v) => (
                  <code
                    key={v}
                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
                  >
                    {v}
                  </code>
                ))}
              </div>
            )}
          </Card>

          <AlertBanner tone="info" title="Template Governance & Meta Approval Scope">
            <span className="inline-flex items-start gap-1">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                This view reads persisted rows from `whatsapp_templates`. Status values reflect
                stored application records only—live Meta template synchronization, editing,
                creation, and deletion routes are not exposed by the current backend API.
              </span>
            </span>
          </AlertBanner>
        </div>
      )}
    </Modal>
  );
};
