import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Bot,
  Check,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  FileCode,
  History,
  Layers,
  LayoutGrid,
  List,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Workflow,
  XCircle,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  PREBUILT_WORKFLOW_TEMPLATES,
  SUPPORTED_EVENT_TRIGGERS,
  SUPPORTED_TIME_TRIGGERS,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeCategory,
} from '../../types/automation.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  Modal,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
  Tabs,
  Textarea,
  ToastNotification,
} from '../ui/index.ts';
import type { TabItem } from '../ui/index.ts';
import {
  analyzeAiWorkflowDraft,
  AutomationTabId,
  buildExecutionsCsv,
  buildWorkflowsCsv,
  computeAutomationOverviewMetrics,
  EnrichedExecutionRecord,
  EnrichedWorkflowRecord,
  EXECUTION_STATUSES,
  ExecutionSortKey,
  ExecutionStatusId,
  filterAndSortExecutions,
  filterAndSortWorkflows,
  filterApprovals,
  filterDeadLetterJobs,
  getTriggerMeta,
  resolveAutomationPermissions,
  scopeAutomationDataByOrg,
  validateWorkflowDraftClient,
  WORKFLOW_STATUSES,
  WorkflowLifecycleStatus,
  WorkflowSortKey,
} from '../../lib/automationModule.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import {
  ApprovalStatusBadge,
  DlqStatusBadge,
  ExecutionStatusBadge,
  formatDurationMs,
  formatTimestampShort,
  triggerCsvDownload,
  WorkflowStatusBadge,
} from './automation/AutomationHelpers.tsx';
import { WorkflowDetailDrawer } from './automation/WorkflowDetailDrawer.tsx';
import { WorkflowBuilderWorkspace } from './automation/WorkflowBuilderWorkspace.tsx';

const DEFAULT_TEST_PAYLOAD = JSON.stringify(
  {
    name: 'Acme Global',
    email: 'contact@acme.com',
    company: 'Acme Industries',
    estimatedValue: 75000,
  },
  null,
  2
);

const DEFAULT_AI_PROMPT =
  'When an invoice becomes overdue by more than 3 days, send a WhatsApp reminder to the customer and notify the finance team.';

export const AutomationModuleView: React.FC = () => {
  const { activeOrg, apiRequest, bundle, effectiveRole, setActiveModule } = useWorkspace();
  const orgId = activeOrg?.id ?? null;

  const perms = useMemo(
    () => resolveAutomationPermissions(effectiveRole, bundle?.permissions),
    [effectiveRole, bundle?.permissions]
  );

  const [activeTab, setActiveTab] = useState<AutomationTabId>('overview');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; message: string } | null>(
    null
  );
  const [serverBundle, setServerBundle] = useState<any | null>(null);

  const latestFetchRef = useRef(0);

  // Workflows Directory Filters & Pagination
  const [wfSearch, setWfSearch] = useState('');
  const [wfStatusFilter, setWfStatusFilter] = useState<'all' | WorkflowLifecycleStatus>('all');
  const [wfModuleFilter, setWfModuleFilter] = useState('all');
  const [wfCategoryFilter, setWfCategoryFilter] = useState<'all' | 'event' | 'schedule'>('all');
  const [wfSortBy, setWfSortBy] = useState<WorkflowSortKey>('updated_desc');
  const [wfViewMode, setWfViewMode] = useState<'table' | 'cards'>('table');
  const [wfPage, setWfPage] = useState(1);

  // Executions Filters & Pagination
  const [execSearch, setExecSearch] = useState('');
  const [execStatusFilter, setExecStatusFilter] = useState<'all' | ExecutionStatusId>('all');
  const [execWorkflowFilter, setExecWorkflowFilter] = useState<string>('all');
  const [execSortBy, setExecSortBy] = useState<ExecutionSortKey>('started_desc');
  const [execPage, setExecPage] = useState(1);

  // Approvals & DLQ Filters
  const [approvalSearch, setApprovalSearch] = useState('');
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>(
    'all'
  );
  const [dlqSearch, setDlqSearch] = useState('');
  const [dlqStatusFilter, setDlqStatusFilter] = useState('all');

  // Templates Filter
  const [tplSearch, setTplSearch] = useState('');
  const [tplCategory, setTplCategory] = useState('all');

  // Drawers & Modals
  const [detailWorkflowId, setDetailWorkflowId] = useState<number | null>(null);
  const [inspectedExecution, setInspectedExecution] = useState<EnrichedExecutionRecord | null>(null);

  // Builder State
  const [editingWorkflow, setEditingWorkflow] = useState<EnrichedWorkflowRecord | null>(null);
  const [builderName, setBuilderName] = useState('New Customer Welcome Workflow');
  const [builderDescription, setBuilderDescription] = useState(
    'Automated onboarding flow for new customer registrations.'
  );
  const [builderTrigger, setBuilderTrigger] = useState('customer.created');
  const [builderNodes, setBuilderNodes] = useState<WorkflowNode[]>([]);
  const [builderEdges, setBuilderEdges] = useState<WorkflowEdge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [savingWorkflow, setSavingWorkflow] = useState(false);

  // Mutation Lock States (Duplicate Submit Prevention)
  const [mutatingWorkflowId, setMutatingWorkflowId] = useState<number | null>(null);
  const [instantiatingTemplateKey, setInstantiatingTemplateKey] = useState<string | null>(null);
  const [processingApprovalId, setProcessingApprovalId] = useState<number | null>(null);
  const [processingExecId, setProcessingExecId] = useState<number | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<number, string>>({});

  // Confirm Dialog State
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // AI Workflow Generator State
  const [aiPrompt, setAiPrompt] = useState(DEFAULT_AI_PROMPT);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiSavingDraft, setAiSavingDraft] = useState(false);
  const [aiGeneratedDraft, setAiGeneratedDraft] = useState<any | null>(null);

  // Settings State
  const [settingsWfId, setSettingsWfId] = useState<number | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    maxExecutionsPerHour: 100,
    timeoutSeconds: 60,
    retryLimit: 3,
  });

  // Manual Trigger Modal State
  const [testTriggerModalOpen, setTestTriggerModalOpen] = useState(false);
  const [testEventType, setTestEventType] = useState('customer.created');
  const [testSourceId, setTestSourceId] = useState('');
  const [testPayloadJson, setTestPayloadJson] = useState(DEFAULT_TEST_PAYLOAD);
  const [testPayloadError, setTestPayloadError] = useState<string | null>(null);
  const [dispatchingTest, setDispatchingTest] = useState(false);

  const fetchAutomationData = useCallback(async () => {
    if (!orgId || !perms.canView) {
      setServerBundle(null);
      setLoadError(null);
      return;
    }
    const fetchToken = ++latestFetchRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation`);
      if (fetchToken !== latestFetchRef.current) return;
      setServerBundle(res);
    } catch (err: any) {
      if (fetchToken !== latestFetchRef.current) return;
      setLoadError(err?.message || 'Failed to load automation workflows and execution history.');
    } finally {
      if (fetchToken === latestFetchRef.current) {
        setLoading(false);
      }
    }
  }, [apiRequest, orgId, perms.canView]);

  useEffect(() => {
    setDetailWorkflowId(null);
    setInspectedExecution(null);
    setAiGeneratedDraft(null);
    setSettingsWfId(null);
    fetchAutomationData();
  }, [fetchAutomationData, orgId]);

  const scoped = useMemo(
    () => scopeAutomationDataByOrg(serverBundle, bundle, orgId),
    [serverBundle, bundle, orgId]
  );

  const metrics = useMemo(() => computeAutomationOverviewMetrics(scoped), [scoped]);

  const detailWorkflow = useMemo(
    () => scoped.workflows.find((w) => w.id === detailWorkflowId) || null,
    [scoped.workflows, detailWorkflowId]
  );

  const filteredWorkflows = useMemo(
    () =>
      filterAndSortWorkflows(scoped.workflows, {
        search: wfSearch,
        status: wfStatusFilter,
        module: wfModuleFilter,
        triggerCategory: wfCategoryFilter,
        sortBy: wfSortBy,
      }),
    [scoped.workflows, wfSearch, wfStatusFilter, wfModuleFilter, wfCategoryFilter, wfSortBy]
  );

  const wfPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredWorkflows.length,
        currentPage: wfPage,
        pageSize: 10,
      }),
    [filteredWorkflows.length, wfPage]
  );

  const paginatedWorkflows = useMemo(
    () => filteredWorkflows.slice(wfPagination.startIndex, wfPagination.endIndex),
    [filteredWorkflows, wfPagination.startIndex, wfPagination.endIndex]
  );

  const filteredExecutions = useMemo(
    () =>
      filterAndSortExecutions(scoped.executions, {
        search: execSearch,
        status: execStatusFilter,
        workflowId: execWorkflowFilter,
        sortBy: execSortBy,
      }),
    [scoped.executions, execSearch, execStatusFilter, execWorkflowFilter, execSortBy]
  );

  const execPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredExecutions.length,
        currentPage: execPage,
        pageSize: 10,
      }),
    [filteredExecutions.length, execPage]
  );

  const paginatedExecutions = useMemo(
    () => filteredExecutions.slice(execPagination.startIndex, execPagination.endIndex),
    [filteredExecutions, execPagination.startIndex, execPagination.endIndex]
  );

  const filteredApprovals = useMemo(
    () =>
      filterApprovals(scoped.approvals, {
        search: approvalSearch,
        status: approvalStatusFilter,
      }),
    [scoped.approvals, approvalSearch, approvalStatusFilter]
  );

  const filteredDlq = useMemo(
    () =>
      filterDeadLetterJobs(scoped.deadLetterJobs, {
        search: dlqSearch,
        status: dlqStatusFilter,
      }),
    [scoped.deadLetterJobs, dlqSearch, dlqStatusFilter]
  );

  const templateCategories = useMemo(
    () => Array.from(new Set(PREBUILT_WORKFLOW_TEMPLATES.map((t) => t.category))),
    []
  );

  const filteredTemplates = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    return PREBUILT_WORKFLOW_TEMPLATES.filter((t) => {
      if (tplCategory !== 'all' && t.category !== tplCategory) return false;
      if (q) {
        const hay = `${t.name} ${t.description} ${t.category} ${t.triggerEvent} ${t.actionSummary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tplSearch, tplCategory]);

  const aiSafetyReport = useMemo(
    () => (aiGeneratedDraft ? analyzeAiWorkflowDraft(aiGeneratedDraft, scoped.workflows) : null),
    [aiGeneratedDraft, scoped.workflows]
  );

  const availableModules = useMemo(
    () => Array.from(new Set(scoped.workflows.map((w) => w.triggerModule))).sort(),
    [scoped.workflows]
  );

  // Builder initialization helpers
  const openWorkflowInBuilder = useCallback((wf: any) => {
    const nodes = Array.isArray(wf.nodes) ? JSON.parse(JSON.stringify(wf.nodes)) : [];
    const edges = Array.isArray(wf.edges) ? JSON.parse(JSON.stringify(wf.edges)) : [];
    setEditingWorkflow(wf.id ? wf : null);
    setBuilderName(wf.name || 'Untitled Workflow');
    setBuilderDescription(wf.description || '');
    setBuilderTrigger(wf.triggerEvent || wf.trigger || 'customer.created');
    setBuilderNodes(nodes);
    setBuilderEdges(edges);
    setSelectedNodeId(nodes[0]?.id || null);
    setActiveTab('builder');
  }, []);

  const createNewWorkflow = useCallback(() => {
    const ts = Date.now();
    const trigId = `node_trig_${ts}`;
    const actId = `node_act_${ts + 1}`;
    const compId = `node_comp_${ts + 2}`;
    const nodes: WorkflowNode[] = [
      {
        id: trigId,
        type: 'trigger',
        label: 'When Customer Created',
        position: { x: 100, y: 180 },
        config: { triggerEvent: 'customer.created', triggerType: 'event' },
      },
      {
        id: actId,
        type: 'action',
        label: 'Send Welcome Notification',
        position: { x: 420, y: 180 },
        config: {
          actionType: 'create_notification',
          messageTemplate: 'Welcome new customer {{name}} from {{company}}!',
        },
      },
      {
        id: compId,
        type: 'completion',
        label: 'Workflow Complete',
        position: { x: 740, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Welcome sequence complete.' },
      },
    ];
    const edges: WorkflowEdge[] = [
      { id: `e_${ts}`, source: trigId, target: actId, branch: 'default' },
      { id: `e_${ts + 1}`, source: actId, target: compId, branch: 'default' },
    ];
    setEditingWorkflow(null);
    setBuilderName('New Customer Welcome Workflow');
    setBuilderDescription('Automated onboarding flow for new customer registrations.');
    setBuilderTrigger('customer.created');
    setBuilderNodes(nodes);
    setBuilderEdges(edges);
    setSelectedNodeId(trigId);
    setActiveTab('builder');
  }, []);

  // Seed default builder canvas on initial mount if empty
  useEffect(() => {
    if (builderNodes.length === 0) {
      const trigId = 'node_trig_init';
      const actId = 'node_act_init';
      const compId = 'node_comp_init';
      setBuilderNodes([
        {
          id: trigId,
          type: 'trigger',
          label: 'When Customer Created',
          position: { x: 100, y: 180 },
          config: { triggerEvent: 'customer.created', triggerType: 'event' },
        },
        {
          id: actId,
          type: 'action',
          label: 'Send Welcome Notification',
          position: { x: 420, y: 180 },
          config: {
            actionType: 'create_notification',
            messageTemplate: 'Welcome new customer {{name}}!',
          },
        },
        {
          id: compId,
          type: 'completion',
          label: 'Workflow Complete',
          position: { x: 740, y: 180 },
          config: { completionStatus: 'completed', summaryMessage: 'Completed.' },
        },
      ]);
      setBuilderEdges([
        { id: 'e_init_1', source: trigId, target: actId, branch: 'default' },
        { id: 'e_init_2', source: actId, target: compId, branch: 'default' },
      ]);
      setSelectedNodeId(trigId);
    }
  }, [builderNodes.length]);

  const addNodeToBuilder = (category: WorkflowNodeCategory) => {
    const newId = `node_${category}_${Date.now()}`;
    const xPos = 120 + (builderNodes.length % 5) * 220;
    const yPos = 120 + Math.floor(builderNodes.length / 5) * 140;

    let label = 'New Step';
    let config: WorkflowNode['config'] = {};

    switch (category) {
      case 'trigger':
        label = 'Event Trigger';
        config = { triggerEvent: builderTrigger || 'customer.created', triggerType: 'event' };
        break;
      case 'condition':
        label = 'Condition Check';
        config = {
          logic: 'AND',
          conditions: [{ field: 'estimatedValue', operator: 'greater_than', value: 1000 }],
        };
        break;
      case 'action':
        label = 'Execute Action';
        config = {
          actionType: 'create_notification',
          messageTemplate: 'Action executed for {{name}}.',
        };
        break;
      case 'delay':
        label = 'Wait Delay';
        config = { delaySeconds: 0, delayMinutes: 15, delayUnit: 'minutes', delayValue: 15 };
        break;
      case 'approval':
        label = 'Approval Gate';
        config = {
          approverRole: 'manager',
          approvalInstructions: 'Please review and approve before continuing.',
        };
        break;
      case 'completion':
        label = 'Workflow Complete';
        config = { completionStatus: 'completed', summaryMessage: 'Workflow completed.' };
        break;
    }

    setBuilderNodes((prev) => [
      ...prev,
      { id: newId, type: category, label, position: { x: xPos, y: yPos }, config },
    ]);
    setSelectedNodeId(newId);
  };

  const deleteNodeFromBuilder = (nodeId: string) => {
    setBuilderNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setBuilderEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  const persistBuilderWorkflow = async (desiredStatus: 'draft' | 'active') => {
    if (!orgId || !perms.canEdit || savingWorkflow) return;
    setSavingWorkflow(true);
    try {
      const payload = {
        workflowId: editingWorkflow?.id,
        name: builderName.trim(),
        description: builderDescription.trim(),
        triggerEvent: builderTrigger,
        status: desiredStatus,
        isActive: desiredStatus === 'active',
        nodes: builderNodes,
        edges: builderEdges,
      };

      const res = editingWorkflow?.id
        ? await apiRequest(`/api/organizations/${orgId}/automation/workflows/${editingWorkflow.id}`, {
            method: 'PUT',
            body: payload,
          })
        : await apiRequest(`/api/organizations/${orgId}/automation/workflows`, {
            method: 'POST',
            body: payload,
          });

      setToast({
        tone: 'success',
        message: `Workflow "${res.workflow.name}" saved as ${String(res.workflow.status).toUpperCase()}.`,
      });
      setEditingWorkflow(res.workflow);
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to save workflow.' });
    } finally {
      setSavingWorkflow(false);
    }
  };

  const handleSaveWorkflowRequest = (desiredStatus: 'draft' | 'active') => {
    const validation = validateWorkflowDraftClient({
      name: builderName,
      triggerEvent: builderTrigger,
      nodes: builderNodes,
      edges: builderEdges,
    });
    if (desiredStatus === 'active' && !validation.valid) {
      setToast({
        tone: 'error',
        message: `Cannot activate workflow: ${validation.errors[0]}`,
      });
      return;
    }

    const hasExternal = builderNodes.some(
      (n) =>
        n.type === 'action' &&
        ['send_email', 'send_whatsapp_message', 'send_whatsapp_template'].includes(
          String(n.config?.actionType || '')
        )
    );

    if (desiredStatus === 'active' && hasExternal) {
      setConfirmAction({
        title: 'Activate Workflow with Communication Actions',
        description:
          'This workflow contains email or WhatsApp messaging steps. Activating it enables automated execution whenever its trigger fires.',
        confirmLabel: 'Activate Workflow',
        onConfirm: async () => {
          setConfirmAction(null);
          await persistBuilderWorkflow('active');
        },
      });
      return;
    }

    void persistBuilderWorkflow(desiredStatus);
  };

  const executeStatusChange = async (
    wf: EnrichedWorkflowRecord,
    nextStatus: 'draft' | 'active' | 'paused' | 'archived'
  ) => {
    if (!orgId || !perms.canEdit || mutatingWorkflowId !== null) return;
    setMutatingWorkflowId(wf.id);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/workflows/${wf.id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      setToast({
        tone: 'success',
        message: `Workflow "${res.workflow.name}" is now ${String(res.workflow.status).toUpperCase()}.`,
      });
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to update workflow status.' });
    } finally {
      setMutatingWorkflowId(null);
    }
  };

  const handleToggleWorkflowStatus = (
    wf: EnrichedWorkflowRecord,
    nextStatus: 'draft' | 'active' | 'paused' | 'archived'
  ) => {
    if (!perms.canEdit) return;
    if (nextStatus === 'archived') {
      setConfirmAction({
        title: `Archive "${wf.name}"?`,
        description:
          'Archiving disables this workflow without deleting its historical execution traces. You can restore it to Draft later.',
        confirmLabel: 'Archive Workflow',
        danger: true,
        onConfirm: async () => {
          setConfirmAction(null);
          await executeStatusChange(wf, 'archived');
        },
      });
      return;
    }
    if (nextStatus === 'active' && (wf.hasExternalActions || wf.hasSensitiveActions)) {
      setConfirmAction({
        title: `Activate "${wf.name}"?`,
        description:
          'This workflow contains external communication or sensitive approval steps. Confirm activation for this organization.',
        confirmLabel: 'Activate Workflow',
        onConfirm: async () => {
          setConfirmAction(null);
          await executeStatusChange(wf, 'active');
        },
      });
      return;
    }
    void executeStatusChange(wf, nextStatus);
  };

  const handleDuplicateWorkflow = async (wfId: number) => {
    if (!orgId || !perms.canEdit || mutatingWorkflowId !== null) return;
    setMutatingWorkflowId(wfId);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/workflows/${wfId}/duplicate`, {
        method: 'POST',
      });
      setToast({
        tone: 'success',
        message: `Created draft copy "${res.workflow.name}".`,
      });
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to duplicate workflow.' });
    } finally {
      setMutatingWorkflowId(null);
    }
  };

  const handleInstantiateTemplate = async (templateKey: string) => {
    if (!orgId || !perms.canEdit || instantiatingTemplateKey !== null) return;
    setInstantiatingTemplateKey(templateKey);
    try {
      const res = await apiRequest(
        `/api/organizations/${orgId}/automation/templates/${templateKey}/instantiate`,
        { method: 'POST' }
      );
      setToast({
        tone: 'success',
        message: `Draft "${res.workflow.name}" created from template.`,
      });
      await fetchAutomationData();
      openWorkflowInBuilder(res.workflow);
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to instantiate template.' });
    } finally {
      setInstantiatingTemplateKey(null);
    }
  };

  const handleGenerateAiWorkflow = async () => {
    if (!orgId || !perms.canEdit || !aiPrompt.trim() || aiGenerating) return;
    setAiGenerating(true);
    setAiGeneratedDraft(null);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/ai/generate`, {
        method: 'POST',
        body: { prompt: aiPrompt.trim() },
      });
      setAiGeneratedDraft(res);
      setToast({
        tone: 'info',
        message: 'AI synthesized a draft workflow preview. Review steps before saving.',
      });
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'AI workflow synthesis failed.' });
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSaveAiDraftToWorkspace = async () => {
    if (!orgId || !perms.canEdit || !aiGeneratedDraft || aiSavingDraft) return;
    setAiSavingDraft(true);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/workflows`, {
        method: 'POST',
        body: {
          name: aiGeneratedDraft.name,
          description: aiGeneratedDraft.description,
          triggerEvent: aiGeneratedDraft.triggerEvent,
          actionSummary: aiGeneratedDraft.actionSummary,
          status: 'draft',
          isActive: false,
          nodes: aiGeneratedDraft.nodes,
          edges: aiGeneratedDraft.edges,
        },
      });
      setToast({
        tone: 'success',
        message: `Saved AI draft "${res.workflow.name}" as disabled DRAFT.`,
      });
      setAiGeneratedDraft(null);
      await fetchAutomationData();
      openWorkflowInBuilder(res.workflow);
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to save AI draft.' });
    } finally {
      setAiSavingDraft(false);
    }
  };

  const handleDecideApproval = async (approvalId: number, decision: 'approved' | 'rejected') => {
    if (!orgId || !perms.canEdit || processingApprovalId !== null) return;
    setProcessingApprovalId(approvalId);
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: {
          decision,
          decisionNote: decisionNotes[approvalId]?.trim() || `${decision.toUpperCase()} by ${effectiveRole}`,
        },
      });
      setToast({
        tone: 'success',
        message: `Approval request ${decision}.`,
      });
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to record approval decision.' });
    } finally {
      setProcessingApprovalId(null);
    }
  };

  const handleRetryExecution = async (executionId: number) => {
    if (!orgId || !perms.canEdit || processingExecId !== null) return;
    setProcessingExecId(executionId);
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/executions/${executionId}/retry`, {
        method: 'POST',
      });
      setToast({ tone: 'success', message: `Execution #${executionId} requeued.` });
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to requeue execution.' });
    } finally {
      setProcessingExecId(null);
    }
  };

  const handleCancelExecution = async (executionId: number) => {
    if (!orgId || !perms.canEdit || processingExecId !== null) return;
    setProcessingExecId(executionId);
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/executions/${executionId}/cancel`, {
        method: 'POST',
      });
      setToast({ tone: 'info', message: `Execution #${executionId} cancelled.` });
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to cancel execution.' });
    } finally {
      setProcessingExecId(null);
    }
  };

  const handleDispatchTestEvent = async () => {
    if (!orgId || !perms.canEdit || dispatchingTest) return;
    setTestPayloadError(null);
    let parsedPayload: Record<string, any> = {};
    try {
      parsedPayload = JSON.parse(testPayloadJson);
    } catch {
      setTestPayloadError('Payload must be valid JSON.');
      return;
    }
    setDispatchingTest(true);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/events`, {
        method: 'POST',
        body: {
          eventType: testEventType,
          sourceId: testSourceId.trim() || undefined,
          payload: parsedPayload,
        },
      });
      setToast({
        tone: 'success',
        message: `Event "${testEventType}" dispatched. Triggered ${res.triggeredCount || 0} workflow(s).`,
      });
      setTestTriggerModalOpen(false);
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to publish event.' });
    } finally {
      setDispatchingTest(false);
    }
  };

  const openWorkflowPolicySettings = (wf: EnrichedWorkflowRecord) => {
    setSettingsWfId(wf.id);
    setSettingsForm({
      maxExecutionsPerHour: wf.maxExecutionsPerHour,
      timeoutSeconds: wf.timeoutSeconds,
      retryLimit: wf.retryLimit,
    });
    setActiveTab('settings');
  };

  const handleSavePolicySettings = async () => {
    const targetWf = scoped.workflows.find((w) => w.id === settingsWfId);
    if (!orgId || !perms.canEdit || !targetWf || settingsSaving) return;
    setSettingsSaving(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/workflows/${targetWf.id}`, {
        method: 'PUT',
        body: {
          name: targetWf.name,
          description: targetWf.description,
          triggerEvent: targetWf.triggerEvent,
          status: targetWf.status,
          isActive: targetWf.isActive,
          nodes: targetWf.nodes,
          edges: targetWf.edges,
          maxExecutionsPerHour: Math.max(1, Math.min(1000, Number(settingsForm.maxExecutionsPerHour || 100))),
          timeoutSeconds: Math.max(5, Math.min(300, Number(settingsForm.timeoutSeconds || 60))),
          retryLimit: Math.max(1, Math.min(5, Number(settingsForm.retryLimit || 3))),
        },
      });
      setToast({ tone: 'success', message: `Updated execution policies for "${targetWf.name}".` });
      await fetchAutomationData();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to save workflow policies.' });
    } finally {
      setSettingsSaving(false);
    }
  };

  const tabs: TabItem<AutomationTabId>[] = [
    { id: 'overview', label: 'Overview', icon: <Layers className="w-3.5 h-3.5" /> },
    {
      id: 'workflows',
      label: 'Rules & Workflows',
      icon: <Workflow className="w-3.5 h-3.5" />,
      badge: metrics.totalWorkflows,
    },
    { id: 'builder', label: 'Workflow Builder', icon: <Edit2 className="w-3.5 h-3.5" /> },
    {
      id: 'templates',
      label: 'Templates',
      icon: <FileCode className="w-3.5 h-3.5" />,
      badge: PREBUILT_WORKFLOW_TEMPLATES.length,
    },
    {
      id: 'executions',
      label: 'Execution History',
      icon: <History className="w-3.5 h-3.5" />,
      badge: metrics.totalExecutions,
    },
    {
      id: 'approvals',
      label: 'Approval Queue',
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
      badge: metrics.pendingApprovalsCount > 0 ? metrics.pendingApprovalsCount : undefined,
    },
    {
      id: 'failed_jobs',
      label: 'Dead-Letter Queue',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
      badge: metrics.deadLetterCount > 0 ? metrics.deadLetterCount : undefined,
    },
    { id: 'ai_generator', label: 'AI Generator', icon: <Bot className="w-3.5 h-3.5" /> },
    { id: 'settings', label: 'Policies', icon: <Settings className="w-3.5 h-3.5" /> },
  ];

  // Fail-closed RBAC gate
  if (!perms.canView) {
    return (
      <div className="space-y-6">
        <ErrorState
          title="Access Restricted"
          message="Your current workspace role does not have permission to view AI Automation & Workflow Management."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Module Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
            <span>Growth & Automation</span>
            <span>/</span>
            <span className="text-slate-900 dark:text-white font-medium">
              AI Automation & Workflows
            </span>
          </div>
          <h1 className="font-display text-xl md:text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
            <Workflow className="w-6 h-6 text-violet-600 dark:text-violet-400 shrink-0" />
            <span className="truncate">AI Automation & Workflow Management</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Structured rule builder, durable PostgreSQL job queue, approval gates, and execution audit telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {perms.canEdit && (
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Zap className="w-3.5 h-3.5" />}
              onClick={() => {
                setTestPayloadError(null);
                setTestTriggerModalOpen(true);
              }}
            >
              Simulate Event
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void fetchAutomationData()}
          >
            Refresh
          </Button>
          {perms.canEdit && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={createNewWorkflow}
            >
              New Workflow
            </Button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <Tabs<AutomationTabId>
        tabs={tabs}
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Automation workspace sections"
      />

      {loadError && !loading && (
        <ErrorState
          title="Unable to load automation workspace"
          message={loadError}
          onRetry={() => void fetchAutomationData()}
        />
      )}

      {loading && !serverBundle && scoped.workflows.length === 0 && (
        <SkeletonLoader rows={5} />
      )}

      {/* ==================================================================== */}
      {/* 1. OVERVIEW DASHBOARD                                                */}
      {/* ==================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <AlertBanner tone="info" title="Backend Execution Scope & Event Hooks">
            Event hooks auto-emit for <span className="font-mono">customer.created</span>,{' '}
            <span className="font-mono">leave.submitted</span>, and{' '}
            <span className="font-mono">leave.decided</span>. Other catalog events can be triggered via manual event dispatch (authorized editors), and queued/delayed jobs process on automation refresh or event dispatch (no standalone idle cron daemon).
          </AlertBanner>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Workflows"
              value={metrics.totalWorkflows}
              subtext={`${metrics.activeWorkflows} active • ${metrics.draftWorkflows} draft`}
              icon={<Workflow className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
              onClick={() => setActiveTab('workflows')}
            />
            <KpiCard
              label="Successful Runs"
              value={metrics.successfulExecutions}
              subtext={
                metrics.successRatePct !== null
                  ? `${metrics.successRatePct}% completion rate`
                  : 'No completed runs yet'
              }
              icon={<Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
              onClick={() => setActiveTab('executions')}
            />
            <KpiCard
              label="Failed / Retrying"
              value={metrics.failedExecutions}
              subtext={`${metrics.totalRetries} retries • ${metrics.deadLetterCount} in DLQ`}
              icon={<AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />}
              onClick={() => setActiveTab('failed_jobs')}
            />
            <KpiCard
              label="Pending Approvals"
              value={metrics.pendingApprovalsCount}
              subtext={`${metrics.pendingOrRunningJobs} queued jobs • avg ${formatDurationMs(metrics.averageExecutionDurationMs)}`}
              icon={<ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
              onClick={() => setActiveTab('approvals')}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Lifecycle & Trigger Breakdown */}
            <Card>
              <CardHeader
                title="Workflow Lifecycle & Module Distribution"
                subtitle="Real counts scoped to the active organization"
              />
              <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    By Lifecycle Status
                  </div>
                  {metrics.statusDistribution.map((item) => (
                    <div
                      key={item.status}
                      className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs"
                    >
                      <WorkflowStatusBadge status={item.status} />
                      <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {item.count} ({item.pct}%)
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    By Trigger Module
                  </div>
                  {metrics.triggerModuleDistribution.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400 py-4">
                      No workflows configured yet.
                    </div>
                  ) : (
                    metrics.triggerModuleDistribution.slice(0, 6).map((item) => (
                      <div
                        key={item.module}
                        className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs"
                      >
                        <span className="font-medium capitalize text-slate-700 dark:text-slate-300">
                          {item.module}
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                          {item.count} ({item.pct}%)
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </Card>

            {/* Recent Executions Card */}
            <Card>
              <CardHeader
                title="Recent Execution Activity"
                subtitle="Latest workflow runs and completion durations"
                actions={
                  <Button variant="outline" size="sm" onClick={() => setActiveTab('executions')}>
                    View All
                  </Button>
                }
              />
              <div className="pt-4 space-y-2">
                {scoped.executions.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                    No executions recorded yet. Activate a workflow or simulate an event to inspect runs.
                  </div>
                ) : (
                  scoped.executions.slice(0, 5).map((exec) => (
                    <div
                      key={exec.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                            #{exec.id}
                          </span>
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {exec.workflowName}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                          {exec.triggerEvent} • {formatDurationMs(exec.durationMs)} •{' '}
                          {formatTimestampShort(exec.startedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <ExecutionStatusBadge status={exec.status} />
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setInspectedExecution(exec)}
                        >
                          Trace
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          {/* Permission-Gated Cross-Module Integrations */}
          {(() => {
            const allLinks: Array<{ id: ModuleId; label: string }> = [
              { id: 'crm', label: 'CRM' },
              { id: 'leads', label: 'Leads' },
              { id: 'sales-orders', label: 'Sales & Orders' },
              { id: 'quotations-invoices', label: 'Quotations & Invoices' },
              { id: 'income-expenses', label: 'Income & Expenses' },
              { id: 'products-inventory', label: 'Products & Inventory' },
              { id: 'employees-hr', label: 'Employees & HR' },
              { id: 'attendance', label: 'Attendance & Leave' },
              { id: 'projects-tasks', label: 'Projects & Tasks' },
              { id: 'marketing-campaigns', label: 'Marketing' },
              { id: 'whatsapp', label: 'WhatsApp' },
              { id: 'notifications', label: 'Notifications' },
              { id: 'analytics-reports', label: 'Analytics & Reports' },
            ];
            const moduleLinks = allLinks.filter((item) => perms.crossModuleView[item.id]);

            if (moduleLinks.length === 0) return null;

            return (
              <Card>
                <CardHeader
                  title="Connected Business Modules"
                  subtitle="Permission-gated shortcuts to modules referenced by automation triggers and actions"
                />
                <div className="pt-4 flex flex-wrap gap-2">
                  {moduleLinks.map((m) => (
                    <Button
                      key={m.id}
                      variant="outline"
                      size="sm"
                      rightIcon={<ExternalLink className="w-3 h-3" />}
                      onClick={() => setActiveModule(m.id)}
                    >
                      {m.label}
                    </Button>
                  ))}
                </div>
              </Card>
            );
          })()}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 2. RULES & WORKFLOWS DIRECTORY                                       */}
      {/* ==================================================================== */}
      {activeTab === 'workflows' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 flex-1">
                <SearchInput
                  label="Search Workflows"
                  value={wfSearch}
                  onChange={(e) => {
                    setWfSearch(e.target.value);
                    setWfPage(1);
                  }}
                  onClear={() => {
                    setWfSearch('');
                    setWfPage(1);
                  }}
                  placeholder="Name, trigger, action..."
                />
                <Select
                  label="Status"
                  value={wfStatusFilter}
                  onChange={(e) => {
                    setWfStatusFilter(e.target.value as 'all' | WorkflowLifecycleStatus);
                    setWfPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  {WORKFLOW_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st.toUpperCase()}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Module"
                  value={wfModuleFilter}
                  onChange={(e) => {
                    setWfModuleFilter(e.target.value);
                    setWfPage(1);
                  }}
                >
                  <option value="all">All Modules</option>
                  {availableModules.map((mod) => (
                    <option key={mod} value={mod}>
                      {mod}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Trigger Type"
                  value={wfCategoryFilter}
                  onChange={(e) => {
                    setWfCategoryFilter(e.target.value as 'all' | 'event' | 'schedule');
                    setWfPage(1);
                  }}
                >
                  <option value="all">Event & Schedule</option>
                  <option value="event">Business Events</option>
                  <option value="schedule">Time / Schedule</option>
                </Select>
                <Select
                  label="Sort By"
                  value={wfSortBy}
                  onChange={(e) => setWfSortBy(e.target.value as WorkflowSortKey)}
                >
                  <option value="updated_desc">Recently Updated</option>
                  <option value="name_asc">Name (A-Z)</option>
                  <option value="version_desc">Highest Version</option>
                  <option value="steps_desc">Most Steps</option>
                </Select>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant={wfViewMode === 'table' ? 'secondary' : 'outline'}
                  size="sm"
                  aria-label="Table view"
                  onClick={() => setWfViewMode('table')}
                >
                  <List className="w-4 h-4" />
                </Button>
                <Button
                  variant={wfViewMode === 'cards' ? 'secondary' : 'outline'}
                  size="sm"
                  aria-label="Card view"
                  onClick={() => setWfViewMode('cards')}
                >
                  <LayoutGrid className="w-4 h-4" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  disabled={filteredWorkflows.length === 0}
                  onClick={() => {
                    triggerCsvDownload('nexora-workflows.csv', buildWorkflowsCsv(filteredWorkflows));
                    setToast({ tone: 'success', message: 'Exported workflows CSV.' });
                  }}
                >
                  Export CSV
                </Button>
              </div>
            </div>
          </Card>

          {filteredWorkflows.length === 0 ? (
            <EmptyState
              title="No matching workflows"
              description="Try clearing search filters, instantiating a prebuilt template, or creating a new workflow."
              action={
                perms.canEdit ? (
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setActiveTab('templates')}>
                      Browse Templates
                    </Button>
                    <Button variant="primary" size="sm" onClick={createNewWorkflow}>
                      New Workflow
                    </Button>
                  </div>
                ) : undefined
              }
            />
          ) : wfViewMode === 'cards' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {paginatedWorkflows.map((wf) => (
                  <Card key={wf.id} className="flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <WorkflowStatusBadge status={wf.status} />
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          v{wf.currentVersion} • {wf.nodes.length} steps
                        </span>
                      </div>
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                        {wf.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {wf.description || wf.actionSummary}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <StatusBadge tone="neutral">{wf.triggerEvent}</StatusBadge>
                        {!wf.autoEmittedByBackend && (
                          <StatusBadge tone="warning">Manual/Queue</StatusBadge>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                        onClick={() => setDetailWorkflowId(wf.id)}
                      >
                        Details
                      </Button>
                      {perms.canEdit && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openWorkflowInBuilder(wf)}
                          >
                            Edit
                          </Button>
                          {wf.status === 'active' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              loading={mutatingWorkflowId === wf.id}
                              onClick={() => handleToggleWorkflowStatus(wf, 'paused')}
                            >
                              Pause
                            </Button>
                          ) : wf.status !== 'archived' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              loading={mutatingWorkflowId === wf.id}
                              onClick={() => handleToggleWorkflowStatus(wf, 'active')}
                            >
                              Activate
                            </Button>
                          ) : null}
                        </>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
              <TablePagination
                currentPage={wfPagination.currentPage}
                totalItems={filteredWorkflows.length}
                pageSize={10}
                onPageChange={setWfPage}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <TableContainer>
                <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 uppercase text-[10px] font-semibold tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Workflow</th>
                    <th className="px-4 py-3">Trigger Event</th>
                    <th className="px-4 py-3">Steps</th>
                    <th className="px-4 py-3">Version</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Updated</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginatedWorkflows.map((wf) => (
                    <tr
                      key={wf.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setDetailWorkflowId(wf.id)}
                          className="text-left group cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white group-hover:text-violet-600 dark:group-hover:text-violet-400">
                            {wf.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                            {wf.description || wf.actionSummary}
                          </div>
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {wf.triggerEvent}
                          </span>
                          {!wf.autoEmittedByBackend && (
                            <StatusBadge tone="warning">Manual/Queue</StatusBadge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {wf.nodes.length}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        v{wf.currentVersion}
                      </td>
                      <td className="px-4 py-3">
                        <WorkflowStatusBadge status={wf.status} />
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatTimestampShort(wf.updatedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setDetailWorkflowId(wf.id)}
                          >
                            View
                          </Button>
                          {perms.canEdit && (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openWorkflowInBuilder(wf)}
                              >
                                Edit
                              </Button>
                              {wf.status === 'active' ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Pause ${wf.name}`}
                                  loading={mutatingWorkflowId === wf.id}
                                  onClick={() => handleToggleWorkflowStatus(wf, 'paused')}
                                >
                                  <Pause className="w-3.5 h-3.5" />
                                </Button>
                              ) : wf.status !== 'archived' ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Activate ${wf.name}`}
                                  loading={mutatingWorkflowId === wf.id}
                                  onClick={() => handleToggleWorkflowStatus(wf, 'active')}
                                >
                                  <Play className="w-3.5 h-3.5" />
                                </Button>
                              ) : null}
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Duplicate ${wf.name}`}
                                loading={mutatingWorkflowId === wf.id}
                                onClick={() => void handleDuplicateWorkflow(wf.id)}
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </Button>
                              {wf.status !== 'archived' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Archive ${wf.name}`}
                                  loading={mutatingWorkflowId === wf.id}
                                  onClick={() => handleToggleWorkflowStatus(wf, 'archived')}
                                >
                                  <Archive className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </TableContainer>
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                <TablePagination
                  currentPage={wfPagination.currentPage}
                  totalItems={filteredWorkflows.length}
                  pageSize={10}
                  onPageChange={setWfPage}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 3. WORKFLOW BUILDER                                                  */}
      {/* ==================================================================== */}
      {activeTab === 'builder' && (
        <WorkflowBuilderWorkspace
          workflowId={editingWorkflow?.id ?? null}
          workflowVersion={editingWorkflow?.currentVersion ?? null}
          workflowStatus={editingWorkflow?.status ?? null}
          name={builderName}
          description={builderDescription}
          triggerEvent={builderTrigger}
          nodes={builderNodes}
          edges={builderEdges}
          selectedNodeId={selectedNodeId}
          savingWorkflow={savingWorkflow}
          permissions={perms}
          onChangeName={setBuilderName}
          onChangeDescription={setBuilderDescription}
          onChangeTrigger={setBuilderTrigger}
          onChangeNodes={setBuilderNodes}
          onChangeEdges={setBuilderEdges}
          onSelectNode={setSelectedNodeId}
          onAddNode={addNodeToBuilder}
          onDeleteNode={deleteNodeFromBuilder}
          onSaveWorkflow={handleSaveWorkflowRequest}
        />
      )}

      {/* ==================================================================== */}
      {/* 4. TEMPLATES GALLERY                                                 */}
      {/* ==================================================================== */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Prebuilt Automation Templates
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  All templates instantiate as disabled drafts for inspection before activation.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full sm:w-auto sm:min-w-[380px]">
                <SearchInput
                  value={tplSearch}
                  onChange={(e) => setTplSearch(e.target.value)}
                  onClear={() => setTplSearch('')}
                  placeholder="Search templates..."
                />
                <Select
                  aria-label="Filter template category"
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value)}
                >
                  <option value="all">All Categories</option>
                  {templateCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredTemplates.map((tpl) => {
              const trigMeta = getTriggerMeta(tpl.triggerEvent);
              return (
                <Card key={tpl.key} className="flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge tone="info">{tpl.category}</StatusBadge>
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {tpl.triggerEvent}
                      </span>
                    </div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {tpl.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {tpl.description}
                    </p>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {tpl.actionSummary}
                    </div>
                    {!trigMeta.autoEmittedByBackend && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">
                        Note: Trigger fires via Simulate Event / API dispatch.
                      </div>
                    )}
                  </div>

                  {perms.canEdit && (
                    <Button
                      variant="secondary"
                      size="sm"
                      fullWidth
                      loading={instantiatingTemplateKey === tpl.key}
                      onClick={() => void handleInstantiateTemplate(tpl.key)}
                    >
                      Create Draft from Template
                    </Button>
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 5. EXECUTION HISTORY                                                 */}
      {/* ==================================================================== */}
      {activeTab === 'executions' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1">
                <SearchInput
                  label="Search Executions"
                  value={execSearch}
                  onChange={(e) => {
                    setExecSearch(e.target.value);
                    setExecPage(1);
                  }}
                  onClear={() => {
                    setExecSearch('');
                    setExecPage(1);
                  }}
                  placeholder="ID, workflow, trigger, error..."
                />
                <Select
                  label="Status"
                  value={execStatusFilter}
                  onChange={(e) => {
                    setExecStatusFilter(e.target.value as 'all' | ExecutionStatusId);
                    setExecPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  {EXECUTION_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st.replace(/_/g, ' ').toUpperCase()}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Workflow"
                  value={execWorkflowFilter}
                  onChange={(e) => {
                    setExecWorkflowFilter(e.target.value);
                    setExecPage(1);
                  }}
                >
                  <option value="all">All Workflows</option>
                  {scoped.workflows.map((wf) => (
                    <option key={wf.id} value={String(wf.id)}>
                      {wf.name}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Sort By"
                  value={execSortBy}
                  onChange={(e) => setExecSortBy(e.target.value as ExecutionSortKey)}
                >
                  <option value="started_desc">Newest First</option>
                  <option value="duration_desc">Longest Duration</option>
                  <option value="status_asc">Status</option>
                </Select>
              </div>

              <Button
                variant="outline"
                size="sm"
                leftIcon={<Download className="w-3.5 h-3.5" />}
                disabled={filteredExecutions.length === 0}
                onClick={() => {
                  triggerCsvDownload(
                    'nexora-automation-executions.csv',
                    buildExecutionsCsv(filteredExecutions)
                  );
                  setToast({ tone: 'success', message: 'Exported execution logs CSV.' });
                }}
              >
                Export CSV
              </Button>
            </div>
          </Card>

          {filteredExecutions.length === 0 ? (
            <EmptyState
              title="No execution runs found"
              description="Execution logs appear here after workflows run via workspace hooks or Simulate Event."
            />
          ) : (
            <div className="space-y-3">
              <TableContainer>
                <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 uppercase text-[10px] font-semibold tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Run / Trigger</th>
                    <th className="px-4 py-3">Workflow</th>
                    <th className="px-4 py-3">Steps</th>
                    <th className="px-4 py-3">Retries</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Started</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginatedExecutions.map((exec) => (
                    <tr
                      key={exec.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          #{exec.id}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {exec.triggerEvent}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {exec.workflowName}
                        </div>
                        {exec.errorMessage && (
                          <div className="text-[11px] text-red-600 dark:text-red-400 truncate max-w-xs">
                            {exec.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {exec.steps.length}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {exec.retryCount}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {formatDurationMs(exec.durationMs)}
                      </td>
                      <td className="px-4 py-3">
                        <ExecutionStatusBadge status={exec.status} />
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatTimestampShort(exec.startedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => setInspectedExecution(exec)}
                          >
                            Trace
                          </Button>
                          {perms.canEdit && exec.status === 'failed' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={processingExecId === exec.id}
                              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                              onClick={() => void handleRetryExecution(exec.id)}
                            >
                              Retry
                            </Button>
                          )}
                          {perms.canEdit &&
                            (exec.status === 'running' ||
                              exec.status === 'pending' ||
                              exec.status === 'waiting_approval' ||
                              exec.status === 'delayed') && (
                              <Button
                                variant="danger"
                                size="sm"
                                loading={processingExecId === exec.id}
                                leftIcon={<XCircle className="w-3.5 h-3.5" />}
                                onClick={() => void handleCancelExecution(exec.id)}
                              >
                                Cancel
                              </Button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </TableContainer>
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                <TablePagination
                  currentPage={execPagination.currentPage}
                  totalItems={filteredExecutions.length}
                  pageSize={12}
                  onPageChange={setExecPage}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 6. APPROVAL QUEUE                                                    */}
      {/* ==================================================================== */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Human-in-the-Loop Approval Queue
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Sensitive actions and approval gates pause execution here until an authorized reviewer decides.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full sm:w-auto sm:min-w-[380px]">
                <SearchInput
                  value={approvalSearch}
                  onChange={(e) => setApprovalSearch(e.target.value)}
                  onClear={() => setApprovalSearch('')}
                  placeholder="Search approvals..."
                />
                <Select
                  aria-label="Filter approval status"
                  value={approvalStatusFilter}
                  onChange={(e) =>
                    setApprovalStatusFilter(
                      e.target.value as 'all' | 'pending' | 'approved' | 'rejected'
                    )
                  }
                >
                  <option value="all">All Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </Select>
              </div>
            </div>
          </Card>

          {filteredApprovals.length === 0 ? (
            <EmptyState
              title="No approval requests"
              description="Approval requests generated by approval gates or sensitive workflow actions will appear here."
            />
          ) : (
            <div className="space-y-3">
              {filteredApprovals.map((appr) => (
                <Card key={appr.id}>
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {appr.workflowName}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Execution #{appr.executionId}
                        </span>
                        <ApprovalStatusBadge status={appr.status} />
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {appr.actionSummary}
                      </p>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        Requested by {appr.requestedByEmail} • Step {appr.stepNodeId} •{' '}
                        {formatTimestampShort(appr.createdAt)}
                      </div>
                    </div>

                    {appr.status === 'pending' && perms.canEdit ? (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                        <Input
                          aria-label={`Decision note for approval ${appr.id}`}
                          placeholder="Decision note..."
                          value={decisionNotes[appr.id] || ''}
                          onChange={(e) =>
                            setDecisionNotes((prev) => ({ ...prev, [appr.id]: e.target.value }))
                          }
                          containerClassName="sm:w-52"
                        />
                        <Button
                          variant="danger"
                          size="sm"
                          loading={processingApprovalId === appr.id}
                          onClick={() => void handleDecideApproval(appr.id, 'rejected')}
                        >
                          Reject
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={processingApprovalId === appr.id}
                          leftIcon={<Check className="w-3.5 h-3.5" />}
                          onClick={() => void handleDecideApproval(appr.id, 'approved')}
                        >
                          Approve
                        </Button>
                      </div>
                    ) : (
                      <div className="text-left lg:text-right text-xs text-slate-500 dark:text-slate-400 shrink-0">
                        <div>
                          {appr.status === 'pending'
                            ? 'Awaiting authorized reviewer'
                            : `Decided by ${appr.decidedByEmail || 'Reviewer'}`}
                        </div>
                        {appr.decisionNote && (
                          <div className="font-mono text-[11px] mt-0.5">{appr.decisionNote}</div>
                        )}
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 7. DEAD-LETTER QUEUE                                                 */}
      {/* ==================================================================== */}
      {activeTab === 'failed_jobs' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Dead-Letter Queue (DLQ)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Failed background jobs that exhausted exponential retry limits. Inspect errors and requeue executions.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full sm:w-auto sm:min-w-[380px]">
                <SearchInput
                  value={dlqSearch}
                  onChange={(e) => setDlqSearch(e.target.value)}
                  onClear={() => setDlqSearch('')}
                  placeholder="Search DLQ jobs..."
                />
                <Select
                  aria-label="Filter DLQ status"
                  value={dlqStatusFilter}
                  onChange={(e) => setDlqStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  <option value="dead_letter">Dead Letter</option>
                  <option value="requeued">Requeued</option>
                  <option value="resolved">Resolved</option>
                </Select>
              </div>
            </div>
          </Card>

          {filteredDlq.length === 0 ? (
            <EmptyState
              title="Dead-letter queue is clear"
              description="No failed jobs match the current filter."
            />
          ) : (
            <div className="space-y-3">
              {filteredDlq.map((dlq) => (
                <Card key={dlq.id}>
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {dlq.workflowName}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Execution #{dlq.executionId} • {dlq.attempts} attempts
                        </span>
                        <DlqStatusBadge status={dlq.status} />
                      </div>
                      <p className="font-mono text-xs text-red-600 dark:text-red-400 break-words">
                        {dlq.failureReason}
                      </p>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Failed {formatTimestampShort(dlq.failedAt)}
                        {dlq.requeuedAt ? ` • Requeued ${formatTimestampShort(dlq.requeuedAt)}` : ''}
                      </div>
                    </div>

                    {perms.canEdit && (
                      <Button
                        variant="danger"
                        size="sm"
                        loading={processingExecId === dlq.executionId}
                        leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={() => void handleRetryExecution(dlq.executionId)}
                      >
                        Requeue Job
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 8. AI WORKFLOW GENERATOR                                             */}
      {/* ==================================================================== */}
      {activeTab === 'ai_generator' && (
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="AI Workflow Synthesizer"
              subtitle="Describe your desired automation rule. Generated workflows are always saved as disabled drafts for human review."
              icon={<Bot className="w-4 h-4" />}
            />

            <div className="pt-4 space-y-3">
              <Textarea
                rows={4}
                label="Workflow Description Prompt"
                disabled={!perms.canEdit}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="E.g., When stock drops below threshold, notify the inventory manager and create a high-priority restock task."
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Safety rule: AI synthesis never activates rules or triggers live execution automatically.
                </span>
                {perms.canEdit && (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={aiGenerating}
                    disabled={!aiPrompt.trim() || aiGenerating}
                    leftIcon={<Bot className="w-3.5 h-3.5" />}
                    onClick={() => void handleGenerateAiWorkflow()}
                  >
                    {aiGenerating ? 'Synthesizing Draft...' : 'Generate Draft Preview'}
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {aiGeneratedDraft && aiSafetyReport && (
            <Card className="space-y-4">
              <CardHeader
                title={aiGeneratedDraft.name}
                subtitle={aiGeneratedDraft.explanation}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="info">DRAFT ONLY</StatusBadge>
                    {perms.canEdit && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openWorkflowInBuilder(aiGeneratedDraft)}
                        >
                          Inspect in Builder
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={aiSavingDraft}
                          onClick={() => void handleSaveAiDraftToWorkspace()}
                        >
                          Save Disabled Draft
                        </Button>
                      </>
                    )}
                  </div>
                }
              />

              {aiSafetyReport.conflictingWorkflows.length > 0 && (
                <AlertBanner tone="warning" title="Existing Active Rule Conflict Check">
                  {aiSafetyReport.conflictingWorkflows.length} active workflow(s) already listen to{' '}
                  <span className="font-mono">{aiSafetyReport.triggerKey}</span>:{' '}
                  {aiSafetyReport.conflictingWorkflows.map((c) => c.name).join(', ')}.
                </AlertBanner>
              )}

              {aiSafetyReport.duplicateNameMatch && (
                <AlertBanner tone="warning" title="Duplicate Workflow Name">
                  A workflow named &quot;{aiGeneratedDraft.name}&quot; already exists in this workspace.
                </AlertBanner>
              )}

              {!aiSafetyReport.autoEmittedByBackend && (
                <AlertBanner tone="info" title="Trigger Dispatch Notice">
                  Trigger <span className="font-mono">{aiSafetyReport.triggerKey}</span> fires via manual Event Dispatch until live CRUD hooks emit it.
                </AlertBanner>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {(aiGeneratedDraft.nodes || []).map((node: WorkflowNode, idx: number) => (
                  <div
                    key={node.id || idx}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge tone="neutral">{String(node.type).toUpperCase()}</StatusBadge>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        Step {idx + 1}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {node.label}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {node.config?.triggerEvent ||
                        node.config?.actionType ||
                        node.config?.conditions?.[0]?.field ||
                        node.config?.summaryMessage ||
                        'Step configured'}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 9. EXECUTION POLICIES & SETTINGS                                     */}
      {/* ==================================================================== */}
      {activeTab === 'settings' && (
        <div className="max-w-2xl space-y-4">
          <Card>
            <CardHeader
              title="Workflow Execution Policies & Quotas"
              subtitle="Tune per-workflow rate limits, step timeouts, and retry thresholds before DLQ escalation."
              icon={<Settings className="w-4 h-4" />}
            />

            <div className="pt-4 space-y-4">
              <Select
                label="Select Workflow"
                value={settingsWfId ? String(settingsWfId) : ''}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  const found = scoped.workflows.find((w) => w.id === id) || null;
                  setSettingsWfId(found ? found.id : null);
                  if (found) {
                    setSettingsForm({
                      maxExecutionsPerHour: found.maxExecutionsPerHour,
                      timeoutSeconds: found.timeoutSeconds,
                      retryLimit: found.retryLimit,
                    });
                  }
                }}
              >
                <option value="">-- Select a workflow --</option>
                {scoped.workflows.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.name} (v{w.currentVersion} • {w.status.toUpperCase()})
                  </option>
                ))}
              </Select>

              {settingsWfId && (
                <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <Input
                    type="number"
                    mono
                    min={1}
                    max={1000}
                    label="Max Executions Per Hour (Quota Safeguard)"
                    description="Prevents infinite loops or burst traffic from exceeding workspace quotas (1–1000)."
                    disabled={!perms.canEdit}
                    value={settingsForm.maxExecutionsPerHour}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        maxExecutionsPerHour: Number(e.target.value || 1),
                      }))
                    }
                  />
                  <Input
                    type="number"
                    mono
                    min={5}
                    max={300}
                    label="Execution Timeout (Seconds)"
                    description="Maximum wall-clock runtime allowed per execution attempt (5–300s)."
                    disabled={!perms.canEdit}
                    value={settingsForm.timeoutSeconds}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        timeoutSeconds: Number(e.target.value || 5),
                      }))
                    }
                  />
                  <Input
                    type="number"
                    mono
                    min={1}
                    max={5}
                    label="Retry Limit Before Dead-Letter Queue"
                    description="Failed attempts use exponential backoff up to this limit (1–5)."
                    disabled={!perms.canEdit}
                    value={settingsForm.retryLimit}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        retryLimit: Number(e.target.value || 1),
                      }))
                    }
                  />

                  {perms.canEdit && (
                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        loading={settingsSaving}
                        onClick={() => void handleSavePolicySettings()}
                      >
                        Save Execution Policies
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ==================================================================== */}
      {/* DRAWERS & MODALS                                                     */}
      {/* ==================================================================== */}
      <WorkflowDetailDrawer
        workflow={detailWorkflow}
        executions={scoped.executions}
        permissions={perms}
        mutatingWorkflowId={mutatingWorkflowId}
        onClose={() => setDetailWorkflowId(null)}
        onEditInBuilder={openWorkflowInBuilder}
        onToggleStatus={handleToggleWorkflowStatus}
        onDuplicate={(id) => void handleDuplicateWorkflow(id)}
        onOpenSettings={openWorkflowPolicySettings}
        onOpenTestTrigger={(ev) => {
          setTestEventType(ev);
          setTestPayloadError(null);
          setTestTriggerModalOpen(true);
        }}
        onInspectExecution={(exec) => setInspectedExecution(exec)}
        onNavigateModule={setActiveModule}
      />

      <Drawer
        isOpen={Boolean(inspectedExecution)}
        onClose={() => setInspectedExecution(null)}
        ariaLabel="Execution step trace"
        eyebrow={
          inspectedExecution
            ? `Execution #${inspectedExecution.id} • v${inspectedExecution.workflowVersion}`
            : undefined
        }
        title={inspectedExecution?.workflowName || 'Execution Trace'}
        badge={
          inspectedExecution ? <ExecutionStatusBadge status={inspectedExecution.status} /> : undefined
        }
        size="xl"
      >
        {inspectedExecution && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Trigger</div>
                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate mt-1">
                  {inspectedExecution.triggerEvent}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Duration</div>
                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
                  {formatDurationMs(inspectedExecution.durationMs)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Retries</div>
                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
                  {inspectedExecution.retryCount}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Started</div>
                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
                  {formatTimestampShort(inspectedExecution.startedAt)}
                </div>
              </div>
            </div>

            {inspectedExecution.errorMessage && (
              <AlertBanner tone="error" title="Execution Failure">
                {inspectedExecution.errorMessage}
              </AlertBanner>
            )}

            <div className="space-y-3">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Step Trace ({inspectedExecution.steps.length})
              </h3>
              {inspectedExecution.steps.length === 0 ? (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500 text-center">
                  No step execution records logged yet.
                </div>
              ) : (
                inspectedExecution.steps.map((step, idx) => (
                  <div
                    key={step.id || idx}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="w-5 h-5 rounded-full bg-violet-500/15 text-violet-700 dark:text-violet-300 font-mono text-[10px] font-bold flex items-center justify-center tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {step.nodeLabel}
                        </span>
                        <StatusBadge tone="neutral">{step.nodeType.toUpperCase()}</StatusBadge>
                        {step.branchTaken && (
                          <StatusBadge tone={step.branchTaken === 'true' ? 'success' : 'info'}>
                            Branch: {step.branchTaken.toUpperCase()}
                          </StatusBadge>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDurationMs(step.durationMs)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 font-mono overflow-auto max-h-40">
                        <div className="text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Input
                        </div>
                        <pre className="text-slate-700 dark:text-slate-300">
                          {JSON.stringify(step.input, null, 2)}
                        </pre>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 font-mono overflow-auto max-h-40">
                        <div className="text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Output
                        </div>
                        <pre className="text-slate-700 dark:text-slate-300">
                          {JSON.stringify(step.output, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {inspectedExecution.logs.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Execution Event Log ({inspectedExecution.logs.length})
                </h3>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
                  {inspectedExecution.logs.map((log) => (
                    <div
                      key={log.id}
                      className="px-3.5 py-2.5 text-xs flex items-start justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusBadge
                            tone={
                              log.level === 'error'
                                ? 'error'
                                : log.level === 'warn'
                                  ? 'warning'
                                  : 'info'
                            }
                          >
                            {log.level.toUpperCase()}
                          </StatusBadge>
                          <span className="text-slate-800 dark:text-slate-200">{log.message}</span>
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                        {formatTimestampShort(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Simulate Business Event Modal */}
      <Modal
        isOpen={testTriggerModalOpen}
        onClose={() => setTestTriggerModalOpen(false)}
        title="Simulate Business Event Trigger"
        subtitle="Dispatch an organization-scoped automation event through the live execution engine."
        icon={<Zap className="w-4 h-4" />}
        size="lg"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={dispatchingTest}
              onClick={() => setTestTriggerModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={dispatchingTest}
              leftIcon={<Zap className="w-3.5 h-3.5" />}
              onClick={() => void handleDispatchTestEvent()}
            >
              Publish Event
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Event Type"
            value={testEventType}
            onChange={(e) => setTestEventType(e.target.value)}
          >
            <optgroup label="Business Event Triggers">
              {SUPPORTED_EVENT_TRIGGERS.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label} ({t.key})
                </option>
              ))}
            </optgroup>
            <optgroup label="Schedule / Time Triggers">
              {SUPPORTED_TIME_TRIGGERS.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label} ({t.key})
                </option>
              ))}
            </optgroup>
          </Select>

          <Input
            label="Source Record ID (Optional)"
            description="Used with idempotency keys to avoid duplicate runs for the exact same source & payload."
            value={testSourceId}
            onChange={(e) => setTestSourceId(e.target.value)}
            placeholder="e.g. lead-101"
          />

          <Textarea
            rows={6}
            label="Event Payload (JSON)"
            error={testPayloadError}
            value={testPayloadJson}
            onChange={(e) => setTestPayloadJson(e.target.value)}
            className="font-mono text-xs"
          />
        </div>
      </Modal>

      {/* Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) void confirmAction.onConfirm();
        }}
        title={confirmAction?.title || 'Confirm Action'}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm'}
        danger={confirmAction?.danger}
      />
    </div>
  );
};
