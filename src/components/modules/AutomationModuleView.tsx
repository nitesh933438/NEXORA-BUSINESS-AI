import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Code,
  Copy,
  Edit2,
  Eye,
  FileCode,
  Filter,
  History,
  Layers,
  ListFilter,
  Maximize2,
  Minimize2,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  ALL_SUPPORTED_TRIGGERS,
  ALLOWED_CONDITION_OPERATORS,
  PREBUILT_WORKFLOW_TEMPLATES,
  SUPPORTED_ACTIONS,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeCategory,
} from '../../types/automation.ts';

type ActiveTab =
  | 'overview'
  | 'builder'
  | 'templates'
  | 'settings'
  | 'executions'
  | 'details'
  | 'failed_jobs'
  | 'approvals'
  | 'ai_generator';

export const AutomationModuleView: React.FC = () => {
  const { activeOrg, apiRequest, effectiveRole } = useWorkspace();
  const orgId = activeOrg?.id;

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Core Data Bundle from Server
  const [data, setData] = useState<{
    metrics: {
      totalWorkflows: number;
      activeWorkflows: number;
      inactiveWorkflows: number;
      successfulExecutions: number;
      failedExecutions: number;
      pendingOrRunningJobs: number;
      totalRetries: number;
      averageExecutionDurationMs: number;
      pendingApprovalsCount: number;
      deadLetterCount: number;
    };
    workflows: any[];
    executions: any[];
    deadLetterJobs: any[];
    approvals: any[];
    templates: any[];
  } | null>(null);

  // Builder State
  const [selectedWorkflow, setSelectedWorkflow] = useState<any | null>(null);
  const [builderName, setBuilderName] = useState('');
  const [builderDescription, setBuilderDescription] = useState('');
  const [builderTrigger, setBuilderTrigger] = useState('customer.created');
  const [builderNodes, setBuilderNodes] = useState<WorkflowNode[]>([]);
  const [builderEdges, setBuilderEdges] = useState<WorkflowEdge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectingSourceId, setConnectingSourceId] = useState<string | null>(null);
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [validationIssues, setValidationIssues] = useState<string[]>([]);
  const [dryRunPreview, setDryRunPreview] = useState<any | null>(null);

  // Execution Details View State
  const [selectedExecution, setSelectedExecution] = useState<any | null>(null);

  // AI Workflow Generator State
  const [aiPrompt, setAiPrompt] = useState(
    'When an invoice becomes overdue by more than 3 days, send a WhatsApp reminder to the customer and notify the finance team.'
  );
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiGeneratedDraft, setAiGeneratedDraft] = useState<any | null>(null);

  // Workflow Settings State
  const [settingsWf, setSettingsWf] = useState<any | null>(null);
  const [settingsForm, setSettingsForm] = useState({
    maxExecutionsPerHour: 100,
    timeoutSeconds: 60,
    retryLimit: 3,
    scheduleCron: '',
  });

  // Approvals State
  const [decisionNotes, setDecisionNotes] = useState<Record<number, string>>({});
  const [processingApprovalId, setProcessingApprovalId] = useState<number | null>(null);

  // Manual Trigger Dispatch Modal
  const [testTriggerModalOpen, setTestTriggerModalOpen] = useState(false);
  const [testEventType, setTestEventType] = useState('customer.created');
  const [testPayloadJson, setTestPayloadJson] = useState('{\n  "name": "Acme Global",\n  "email": "contact@acme.com",\n  "company": "Acme Industries",\n  "estimatedValue": 75000\n}');
  const [dispatchingTest, setDispatchingTest] = useState(false);

  const fetchDashboardData = async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation`);
      setData(res);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to fetch automation data.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, [orgId]);

  // Load a workflow into the Visual Builder
  const openWorkflowInBuilder = (wf: any) => {
    setSelectedWorkflow(wf);
    setBuilderName(wf.name || 'Untitled Workflow');
    setBuilderDescription(wf.description || '');
    setBuilderTrigger(wf.triggerEvent || wf.trigger || 'customer.created');
    setBuilderNodes(Array.isArray(wf.nodes) ? JSON.parse(JSON.stringify(wf.nodes)) : []);
    setBuilderEdges(Array.isArray(wf.edges) ? JSON.parse(JSON.stringify(wf.edges)) : []);
    setSelectedNodeId(null);
    setValidationIssues([]);
    setDryRunPreview(null);
    setActiveTab('builder');
  };

  // Start fresh workflow
  const createNewWorkflow = () => {
    const defaultTriggerNode: WorkflowNode = {
      id: `node_trig_${Date.now()}`,
      type: 'trigger',
      label: 'When Customer Created',
      position: { x: 100, y: 180 },
      config: { triggerEvent: 'customer.created', triggerType: 'event' },
    };
    const defaultActionNode: WorkflowNode = {
      id: `node_act_${Date.now() + 1}`,
      type: 'action',
      label: 'Send Welcome Notification',
      position: { x: 420, y: 180 },
      config: {
        actionType: 'create_notification',
        messageTemplate: 'Welcome new customer {{name}} from {{company}}!',
      },
    };
    const defaultCompletionNode: WorkflowNode = {
      id: `node_comp_${Date.now() + 2}`,
      type: 'completion',
      label: 'Workflow Complete',
      position: { x: 740, y: 180 },
      config: { completionStatus: 'completed', summaryMessage: 'Welcome sequence complete.' },
    };

    const initialEdges: WorkflowEdge[] = [
      { id: `e_${Date.now()}`, source: defaultTriggerNode.id, target: defaultActionNode.id, branch: 'default' },
      { id: `e_${Date.now() + 1}`, source: defaultActionNode.id, target: defaultCompletionNode.id, branch: 'default' },
    ];

    setSelectedWorkflow(null);
    setBuilderName('New Customer Welcome Workflow');
    setBuilderDescription('Automated onboarding flow for new customer registrations.');
    setBuilderTrigger('customer.created');
    setBuilderNodes([defaultTriggerNode, defaultActionNode, defaultCompletionNode]);
    setBuilderEdges(initialEdges);
    setSelectedNodeId(null);
    setValidationIssues([]);
    setDryRunPreview(null);
    setActiveTab('builder');
  };

  // Instantiate Template
  const handleInstantiateTemplate = async (templateKey: string) => {
    if (!orgId) return;
    setLoading(true);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/templates/${templateKey}/instantiate`, {
        method: 'POST',
      });
      setFeedback({ type: 'success', message: `Created draft from template '${res.workflow.name}'.` });
      await fetchDashboardData();
      openWorkflowInBuilder(res.workflow);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to instantiate template.' });
    } finally {
      setLoading(false);
    }
  };

  // Add node to builder canvas
  const addNodeToCanvas = (category: WorkflowNodeCategory) => {
    const newId = `node_${category}_${Date.now()}`;
    const xPos = 120 + (builderNodes.length % 5) * 220;
    const yPos = 120 + Math.floor(builderNodes.length / 5) * 140;

    let defaultLabel = 'New Node';
    let defaultConfig: any = {};

    switch (category) {
      case 'trigger':
        defaultLabel = 'Event Trigger';
        defaultConfig = { triggerEvent: 'lead.created', triggerType: 'event' };
        break;
      case 'condition':
        defaultLabel = 'Condition Rule';
        defaultConfig = {
          logic: 'AND',
          conditions: [{ field: 'estimatedValue', operator: 'greater_than', value: 1000 }],
        };
        break;
      case 'action':
        defaultLabel = 'Execute Action';
        defaultConfig = { actionType: 'create_notification', messageTemplate: 'Action executed for {{name}}.' };
        break;
      case 'delay':
        defaultLabel = 'Wait Delay';
        defaultConfig = { delaySeconds: 0, delayMinutes: 15, delayUnit: 'minutes', delayValue: 15 };
        break;
      case 'approval':
        defaultLabel = 'Approval Gate';
        defaultConfig = {
          approverRole: 'manager',
          approvalInstructions: 'Please verify financial details before proceeding.',
        };
        break;
      case 'completion':
        defaultLabel = 'Workflow Complete';
        defaultConfig = { completionStatus: 'completed', summaryMessage: 'Workflow completed successfully.' };
        break;
    }

    const newNode: WorkflowNode = {
      id: newId,
      type: category,
      label: defaultLabel,
      position: { x: xPos, y: yPos },
      config: defaultConfig,
    };

    setBuilderNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(newId);
  };

  // Delete node and associated edges
  const deleteNode = (nodeId: string) => {
    setBuilderNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setBuilderEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  // Connect two nodes
  const connectNodes = (targetId: string, branch: 'default' | 'true' | 'false' = 'default') => {
    if (!connectingSourceId || connectingSourceId === targetId) {
      setConnectingSourceId(null);
      return;
    }
    const edgeExists = builderEdges.some((e) => e.source === connectingSourceId && e.target === targetId);
    if (!edgeExists) {
      const newEdge: WorkflowEdge = {
        id: `e_${Date.now()}`,
        source: connectingSourceId,
        target: targetId,
        branch,
        label: branch !== 'default' ? branch.toUpperCase() : undefined,
      };
      setBuilderEdges((prev) => [...prev, newEdge]);
    }
    setConnectingSourceId(null);
  };

  // Remove edge
  const removeEdge = (edgeId: string) => {
    setBuilderEdges((prev) => prev.filter((e) => e.id !== edgeId));
  };

  // Save workflow (draft or active)
  const saveWorkflow = async (desiredStatus: 'draft' | 'active') => {
    if (!orgId) return;
    setSavingWorkflow(true);
    setValidationIssues([]);
    try {
      const payload = {
        workflowId: selectedWorkflow?.id,
        name: builderName,
        description: builderDescription,
        triggerEvent: builderTrigger,
        status: desiredStatus,
        isActive: desiredStatus === 'active',
        nodes: builderNodes,
        edges: builderEdges,
      };

      let res: any;
      if (selectedWorkflow?.id) {
        res = await apiRequest(`/api/organizations/${orgId}/automation/workflows/${selectedWorkflow.id}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        res = await apiRequest(`/api/organizations/${orgId}/automation/workflows`, {
          method: 'POST',
          body: payload,
        });
      }

      setFeedback({
        type: 'success',
        message: `Workflow '${res.workflow.name}' saved as ${res.workflow.status.toUpperCase()}.`,
      });
      setSelectedWorkflow(res.workflow);
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to save workflow.' });
    } finally {
      setSavingWorkflow(false);
    }
  };

  // Lifecycle toggle (Pause, Resume, Archive)
  const toggleWorkflowStatus = async (wfId: number, status: 'draft' | 'active' | 'paused' | 'archived') => {
    if (!orgId) return;
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/workflows/${wfId}/status`, {
        method: 'PATCH',
        body: { status },
      });
      setFeedback({
        type: 'success',
        message: `Workflow '${res.workflow.name}' is now ${res.workflow.status.toUpperCase()}.`,
      });
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to update workflow status.' });
    }
  };

  // Duplicate workflow
  const handleDuplicateWorkflow = async (wfId: number) => {
    if (!orgId) return;
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/workflows/${wfId}/duplicate`, {
        method: 'POST',
      });
      setFeedback({ type: 'success', message: `Duplicated as '${res.workflow.name}'.` });
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to duplicate workflow.' });
    }
  };

  // AI Workflow Generator
  const generateWorkflowAi = async () => {
    if (!orgId || !aiPrompt.trim()) return;
    setAiGenerating(true);
    setAiGeneratedDraft(null);
    try {
      const res = await apiRequest(`/api/organizations/${orgId}/automation/ai/generate`, {
        method: 'POST',
        body: { prompt: aiPrompt },
      });
      setAiGeneratedDraft(res);
      setFeedback({ type: 'success', message: 'AI generated workflow preview ready for review.' });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'AI workflow generation failed.' });
    } finally {
      setAiGenerating(false);
    }
  };

  // Save AI Draft to Builder
  const acceptAiDraft = () => {
    if (!aiGeneratedDraft) return;
    openWorkflowInBuilder(aiGeneratedDraft);
  };

  // Approval Decision (Approve / Reject)
  const handleDecideApproval = async (approvalId: number, decision: 'approved' | 'rejected') => {
    if (!orgId) return;
    setProcessingApprovalId(approvalId);
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: {
          decision,
          decisionNote: decisionNotes[approvalId] || `${decision.toUpperCase()} by ${effectiveRole}`,
        },
      });
      setFeedback({ type: 'success', message: `Approval ${decision.toUpperCase()} successfully.` });
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to process approval.' });
    } finally {
      setProcessingApprovalId(null);
    }
  };

  // Retry Failed Execution
  const handleRetryExecution = async (executionId: number) => {
    if (!orgId) return;
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/executions/${executionId}/retry`, {
        method: 'POST',
      });
      setFeedback({ type: 'success', message: `Execution #${executionId} requeued for retry.` });
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Retry failed.' });
    }
  };

  // Cancel In-Flight Execution
  const handleCancelExecution = async (executionId: number) => {
    if (!orgId) return;
    try {
      await apiRequest(`/api/organizations/${orgId}/automation/executions/${executionId}/cancel`, {
        method: 'POST',
      });
      setFeedback({ type: 'success', message: `Execution #${executionId} cancelled.` });
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Cancel failed.' });
    }
  };

  // Manual Trigger Dispatch
  const handleDispatchTestEvent = async () => {
    if (!orgId) return;
    setDispatchingTest(true);
    try {
      let parsedPayload = {};
      try {
        parsedPayload = JSON.parse(testPayloadJson);
      } catch {
        throw new Error('Invalid JSON format in test payload.');
      }
      const res = await apiRequest(`/api/organizations/${orgId}/automation/events`, {
        method: 'POST',
        body: {
          eventType: testEventType,
          payload: parsedPayload,
        },
      });
      setFeedback({
        type: 'success',
        message: `Event '${testEventType}' dispatched. Triggered ${res.triggeredCount} workflows.`,
      });
      setTestTriggerModalOpen(false);
      await fetchDashboardData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to dispatch test event.' });
    } finally {
      setDispatchingTest(false);
    }
  };

  const selectedNode = builderNodes.find((n) => n.id === selectedNodeId) || null;

  return (
    <div className="space-y-6">
      {/* Top Header & Breadcrumbs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
        <div>
          <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 mb-1">
            <span>Growth & Automation</span>
            <span>/</span>
            <span className="text-neutral-900 dark:text-white font-medium">Visual AI Automations</span>
          </div>
          <h1 className="text-xl md:text-2xl font-bold tracking-tight text-neutral-900 dark:text-white flex items-center gap-2.5">
            <Workflow className="w-6 h-6 text-violet-600" />
            <span>Workflow Automation & Execution Engine</span>
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setTestTriggerModalOpen(true)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            <span>Trigger Event</span>
          </button>
          <button
            onClick={fetchDashboardData}
            disabled={loading}
            className="p-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition-colors cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={createNewWorkflow}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create Workflow</span>
          </button>
        </div>
      </div>

      {/* Global Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center justify-between border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="p-1 hover:opacity-70 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Navigation Tabs (9 Screens) */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-neutral-200 dark:border-neutral-800 text-xs font-medium">
        {[
          { key: 'overview', label: 'Overview', icon: Layers, count: data?.metrics.totalWorkflows },
          { key: 'builder', label: 'Visual Builder', icon: Workflow },
          { key: 'templates', label: 'Templates (10)', icon: FileCode },
          { key: 'executions', label: 'Execution History', icon: History, count: data?.executions.length },
          {
            key: 'approvals',
            label: 'Approval Queue',
            icon: ShieldAlert,
            badge: data?.metrics.pendingApprovalsCount,
            badgeColor: 'bg-amber-500 text-white',
          },
          {
            key: 'failed_jobs',
            label: 'Dead-Letter Queue',
            icon: AlertTriangle,
            badge: data?.metrics.deadLetterCount,
            badgeColor: 'bg-rose-500 text-white',
          },
          { key: 'ai_generator', label: 'AI Generator', icon: Sparkles },
          { key: 'settings', label: 'Workflow Settings', icon: Settings },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key as ActiveTab)}
              className={`px-3 py-2 rounded-t-lg transition-colors whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                isActive
                  ? 'border-b-2 border-violet-600 text-violet-700 dark:text-violet-400 font-semibold bg-violet-50/50 dark:bg-violet-950/20'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${tab.badgeColor}`}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ==================================================================== */}
      {/* 1. OVERVIEW SCREEN (MONITORING & WORKFLOW TABLE) */}
      {/* ==================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Key Metric KPI Cards (Tabular Figures) */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {[
              {
                label: 'Total Workflows',
                value: data?.metrics.totalWorkflows ?? 0,
                sub: `${data?.metrics.activeWorkflows ?? 0} Active`,
                color: 'text-neutral-900 dark:text-white',
              },
              {
                label: 'Successful Runs',
                value: data?.metrics.successfulExecutions ?? 0,
                sub: 'Completed DAGs',
                color: 'text-emerald-600 dark:text-emerald-400',
              },
              {
                label: 'Failed Executions',
                value: data?.metrics.failedExecutions ?? 0,
                sub: `${data?.metrics.totalRetries ?? 0} Retries`,
                color: (data?.metrics.failedExecutions ?? 0) > 0 ? 'text-rose-600' : 'text-neutral-600',
              },
              {
                label: 'Active Queue Jobs',
                value: data?.metrics.pendingOrRunningJobs ?? 0,
                sub: 'Durable Workers',
                color: 'text-blue-600 dark:text-blue-400',
              },
              {
                label: 'Avg Duration',
                value: `${data?.metrics.averageExecutionDurationMs ?? 0}ms`,
                sub: 'Real execution',
                color: 'text-violet-600 dark:text-violet-400',
              },
              {
                label: 'Pending Approvals',
                value: data?.metrics.pendingApprovalsCount ?? 0,
                sub: 'Requires decision',
                color: (data?.metrics.pendingApprovalsCount ?? 0) > 0 ? 'text-amber-600' : 'text-neutral-600',
              },
            ].map((kpi, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
              >
                <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 truncate">
                  {kpi.label}
                </div>
                <div className={`text-xl font-bold tabular-nums tracking-tight mt-1 ${kpi.color}`}>
                  {kpi.value}
                </div>
                <div className="text-[10px] text-neutral-400 dark:text-neutral-500 mt-0.5 truncate">{kpi.sub}</div>
              </div>
            ))}
          </div>

          {/* Workflows Management Table */}
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
            <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">Workspace Workflows</h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Manage, duplicate, activate, or pause event-driven workflow automations.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveTab('templates')}
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                >
                  Browse Templates
                </button>
                <button
                  onClick={createNewWorkflow}
                  className="px-2.5 py-1 text-xs font-semibold rounded-md bg-violet-600 text-white hover:bg-violet-500"
                >
                  + New Workflow
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/50 text-neutral-500 dark:text-neutral-400 uppercase text-[10px] font-semibold tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Workflow Name</th>
                    <th className="px-4 py-3">Trigger Event</th>
                    <th className="px-4 py-3">Nodes</th>
                    <th className="px-4 py-3">Version</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {(data?.workflows || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-neutral-500">
                        No workflows created yet. Start with a prebuilt template or create your first workflow!
                      </td>
                    </tr>
                  ) : (
                    data?.workflows.map((wf) => (
                      <tr key={wf.id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30 transition-colors">
                        <td className="px-4 py-3 font-medium text-neutral-900 dark:text-white">
                          <div className="font-semibold">{wf.name}</div>
                          <div className="text-[11px] text-neutral-500 truncate max-w-xs">{wf.description || wf.actionSummary}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                            {wf.triggerEvent || wf.trigger}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-neutral-600 dark:text-neutral-400">
                          {Array.isArray(wf.nodes) ? wf.nodes.length : 0} steps
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-neutral-500">v{wf.currentVersion || 1}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              wf.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                : wf.status === 'paused'
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                                : 'bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border border-neutral-500/20'
                            }`}
                          >
                            {(wf.status || 'draft').toUpperCase()}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => openWorkflowInBuilder(wf)}
                              className="px-2 py-1 text-[11px] rounded bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300 font-medium"
                            >
                              Edit
                            </button>
                            {wf.status === 'active' ? (
                              <button
                                onClick={() => toggleWorkflowStatus(wf.id, 'paused')}
                                className="p-1 rounded text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                                title="Pause Workflow"
                              >
                                <Pause className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <button
                                onClick={() => toggleWorkflowStatus(wf.id, 'active')}
                                className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                                title="Activate Workflow"
                              >
                                <Play className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => handleDuplicateWorkflow(wf.id)}
                              className="p-1 rounded text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                              title="Duplicate Workflow"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 2. VISUAL WORKFLOW BUILDER (DAG CANVAS & NODE PALETTE) */}
      {/* ==================================================================== */}
      {activeTab === 'builder' && (
        <div className="space-y-4">
          {/* Builder Top Bar */}
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1">
              <input
                type="text"
                value={builderName}
                onChange={(e) => setBuilderName(e.target.value)}
                placeholder="Workflow Name..."
                className="text-base font-bold text-neutral-900 dark:text-white bg-transparent border-b border-transparent hover:border-neutral-300 dark:hover:border-neutral-700 focus:border-violet-500 focus:outline-none w-full md:w-80"
              />
              <input
                type="text"
                value={builderDescription}
                onChange={(e) => setBuilderDescription(e.target.value)}
                placeholder="Brief description of trigger and action outcome..."
                className="text-xs text-neutral-500 dark:text-neutral-400 bg-transparent border-b border-transparent hover:border-neutral-300 dark:hover:border-neutral-700 focus:border-violet-500 focus:outline-none w-full"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => saveWorkflow('draft')}
                disabled={savingWorkflow}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 transition-colors cursor-pointer"
              >
                Save Draft
              </button>
              <button
                onClick={() => saveWorkflow('active')}
                disabled={savingWorkflow}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Activate Workflow</span>
              </button>
            </div>
          </div>

          {/* Node Palette Controls */}
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-xs">
            <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider mr-2">
              Add Node:
            </span>
            <button
              onClick={() => addNodeToCanvas('trigger')}
              className="px-2.5 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-medium hover:bg-amber-500/20 transition-colors"
            >
              + Trigger
            </button>
            <button
              onClick={() => addNodeToCanvas('condition')}
              className="px-2.5 py-1 rounded bg-blue-500/10 border border-blue-500/30 text-blue-700 dark:text-blue-300 font-medium hover:bg-blue-500/20 transition-colors"
            >
              + Condition
            </button>
            <button
              onClick={() => addNodeToCanvas('action')}
              className="px-2.5 py-1 rounded bg-violet-500/10 border border-violet-500/30 text-violet-700 dark:text-violet-300 font-medium hover:bg-violet-500/20 transition-colors"
            >
              + Action
            </button>
            <button
              onClick={() => addNodeToCanvas('delay')}
              className="px-2.5 py-1 rounded bg-indigo-500/10 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 font-medium hover:bg-indigo-500/20 transition-colors"
            >
              + Delay
            </button>
            <button
              onClick={() => addNodeToCanvas('approval')}
              className="px-2.5 py-1 rounded bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-medium hover:bg-rose-500/20 transition-colors"
            >
              + Approval Gate
            </button>
            <button
              onClick={() => addNodeToCanvas('completion')}
              className="px-2.5 py-1 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-medium hover:bg-emerald-500/20 transition-colors"
            >
              + Completion
            </button>

            {connectingSourceId && (
              <div className="ml-auto flex items-center gap-2 text-xs font-semibold text-amber-600 bg-amber-500/10 px-2 py-1 rounded">
                <span>Connecting... Click target node to link</span>
                <button onClick={() => setConnectingSourceId(null)} className="underline hover:text-amber-700">
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Builder Canvas & Side Inspector Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            {/* Visual DAG Canvas (SVG + Draggable React Node Cards) */}
            <div className="lg:col-span-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 min-h-[520px] relative overflow-auto">
              <div className="absolute top-3 right-3 text-[11px] text-neutral-400 font-mono">
                DAG Nodes: {builderNodes.length} | Edges: {builderEdges.length}
              </div>

              {/* Edge Connections List */}
              <div className="mb-4 flex flex-wrap gap-1.5">
                {builderEdges.map((e) => (
                  <span
                    key={e.id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-700"
                  >
                    <span>
                      {builderNodes.find((n) => n.id === e.source)?.label || e.source}
                      {e.branch && e.branch !== 'default' ? ` [${e.branch.toUpperCase()}]` : ''}
                      {' -> '}
                      {builderNodes.find((n) => n.id === e.target)?.label || e.target}
                    </span>
                    <button
                      onClick={() => removeEdge(e.id)}
                      className="hover:text-rose-500 cursor-pointer"
                      title="Remove Edge"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>

              {/* Node Graph Grid Display */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {builderNodes.map((node) => {
                  const isSelected = selectedNodeId === node.id;
                  const isConnecting = connectingSourceId === node.id;

                  let borderClass = 'border-neutral-200 dark:border-neutral-800';
                  let headerClass = 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300';

                  switch (node.type) {
                    case 'trigger':
                      headerClass = 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
                      break;
                    case 'condition':
                      headerClass = 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30';
                      break;
                    case 'action':
                      headerClass = 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30';
                      break;
                    case 'delay':
                      headerClass = 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30';
                      break;
                    case 'approval':
                      headerClass = 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
                      break;
                    case 'completion':
                      headerClass = 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
                      break;
                  }

                  if (isSelected) {
                    borderClass = 'border-violet-600 ring-2 ring-violet-500/20';
                  }

                  return (
                    <div
                      key={node.id}
                      onClick={() => {
                        if (connectingSourceId) {
                          connectNodes(node.id);
                        } else {
                          setSelectedNodeId(node.id);
                        }
                      }}
                      className={`rounded-lg border bg-white dark:bg-neutral-900 transition-all cursor-pointer shadow-sm hover:shadow ${borderClass}`}
                    >
                      <div className={`px-3 py-2 rounded-t-lg text-xs font-semibold flex items-center justify-between border-b ${headerClass}`}>
                        <span className="uppercase tracking-wide text-[10px]">{node.type}</span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setConnectingSourceId(node.id);
                            }}
                            className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                            title="Connect to next step"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteNode(node.id);
                            }}
                            className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 text-rose-500"
                            title="Delete Node"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div className="p-3 text-xs space-y-1.5">
                        <div className="font-semibold text-neutral-900 dark:text-white truncate">{node.label}</div>
                        {node.type === 'trigger' && (
                          <div className="font-mono text-[11px] text-amber-600 dark:text-amber-400 truncate">
                            {node.config?.triggerEvent || builderTrigger}
                          </div>
                        )}
                        {node.type === 'condition' && (
                          <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400 truncate">
                            {node.config?.conditions?.[0]?.field || node.config?.field || 'field'} {node.config?.conditions?.[0]?.operator || node.config?.operator || '=='} {String(node.config?.conditions?.[0]?.value ?? '')}
                          </div>
                        )}
                        {node.type === 'action' && (
                          <div className="font-mono text-[11px] text-violet-600 dark:text-violet-400 truncate">
                            {node.config?.actionType || 'execute'}
                          </div>
                        )}
                        {node.type === 'delay' && (
                          <div className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 truncate">
                            Delay: {node.config?.delayMinutes ?? 15}m
                          </div>
                        )}
                        {node.type === 'approval' && (
                          <div className="font-mono text-[11px] text-rose-600 dark:text-rose-400 truncate">
                            Gate: {node.config?.approverRole || 'manager'}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Side Node Configuration Inspector */}
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white pb-2 border-b border-neutral-200 dark:border-neutral-800 mb-3">
                Step Inspector
              </h3>

              {!selectedNode ? (
                <div className="text-xs text-neutral-500 text-center py-10">
                  Select a node from the canvas to view and configure its parameters.
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-500 mb-1">Step Label</label>
                    <input
                      type="text"
                      value={selectedNode.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBuilderNodes((prev) =>
                          prev.map((n) => (n.id === selectedNode.id ? { ...n, label: val } : n))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                    />
                  </div>

                  {selectedNode.type === 'trigger' && (
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Trigger Event</label>
                      <select
                        value={selectedNode.config?.triggerEvent || builderTrigger}
                        onChange={(e) => {
                          const ev = e.target.value;
                          setBuilderTrigger(ev);
                          setBuilderNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, config: { ...n.config, triggerEvent: ev } }
                                : n
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                      >
                        {ALL_SUPPORTED_TRIGGERS.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label} ({t.key})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {selectedNode.type === 'condition' && (
                    <div className="space-y-2">
                      <label className="block text-[11px] font-medium text-neutral-500">Condition Rules</label>
                      <input
                        type="text"
                        placeholder="Field (e.g. estimatedValue, amountDue)"
                        value={selectedNode.config?.conditions?.[0]?.field || selectedNode.config?.field || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBuilderNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id
                                ? {
                                    ...n,
                                    config: {
                                      ...n.config,
                                      field: val,
                                      conditions: [
                                        {
                                          field: val,
                                          operator:
                                            n.config?.conditions?.[0]?.operator || n.config?.operator || 'equals',
                                          value: n.config?.conditions?.[0]?.value ?? n.config?.value ?? '',
                                        },
                                      ],
                                    },
                                  }
                                : n
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white mb-2"
                      />
                      <select
                        value={selectedNode.config?.conditions?.[0]?.operator || selectedNode.config?.operator || 'equals'}
                        onChange={(e) => {
                          const op: any = e.target.value;
                          setBuilderNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id
                                ? {
                                    ...n,
                                    config: {
                                      ...n.config,
                                      operator: op,
                                      conditions: [
                                        {
                                          field: n.config?.conditions?.[0]?.field || n.config?.field || '',
                                          operator: op,
                                          value: n.config?.conditions?.[0]?.value ?? n.config?.value ?? '',
                                        },
                                      ],
                                    },
                                  }
                                : n
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white mb-2"
                      >
                        {ALLOWED_CONDITION_OPERATORS.map((op) => (
                          <option key={op} value={op}>
                            {op}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Value (e.g. 50000, Qualified)"
                        value={String(selectedNode.config?.conditions?.[0]?.value ?? selectedNode.config?.value ?? '')}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBuilderNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id
                                ? {
                                    ...n,
                                    config: {
                                      ...n.config,
                                      value: val,
                                      conditions: [
                                        {
                                          field: n.config?.conditions?.[0]?.field || n.config?.field || '',
                                          operator:
                                            n.config?.conditions?.[0]?.operator || n.config?.operator || 'equals',
                                          value: val,
                                        },
                                      ],
                                    },
                                  }
                                : n
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                      />
                    </div>
                  )}

                  {selectedNode.type === 'action' && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[11px] font-medium text-neutral-500 mb-1">Action Type</label>
                        <select
                          value={selectedNode.config?.actionType || 'create_notification'}
                          onChange={(e) => {
                            const act = e.target.value;
                            setBuilderNodes((prev) =>
                              prev.map((n) =>
                                n.id === selectedNode.id
                                  ? { ...n, config: { ...n.config, actionType: act } }
                                  : n
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                        >
                          {SUPPORTED_ACTIONS.map((a) => (
                            <option key={a.key} value={a.key}>
                              {a.category} — {a.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                          Message / Payload Template
                        </label>
                        <textarea
                          rows={3}
                          value={selectedNode.config?.messageTemplate || ''}
                          placeholder="Use {{name}}, {{company}}, {{amountDue}} placeholders..."
                          onChange={(e) => {
                            const tmpl = e.target.value;
                            setBuilderNodes((prev) =>
                              prev.map((n) =>
                                n.id === selectedNode.id
                                  ? { ...n, config: { ...n.config, messageTemplate: tmpl } }
                                  : n
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white font-mono text-[11px]"
                        />
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'delay' && (
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Delay Duration (Minutes)</label>
                      <input
                        type="number"
                        min="1"
                        max="10080"
                        value={selectedNode.config?.delayMinutes ?? 15}
                        onChange={(e) => {
                          const mins = Number(e.target.value);
                          setBuilderNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, config: { ...n.config, delayMinutes: mins, delayValue: mins } }
                                : n
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                      />
                    </div>
                  )}

                  {selectedNode.type === 'approval' && (
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Approver Role</label>
                      <select
                        value={selectedNode.config?.approverRole || 'manager'}
                        onChange={(e) => {
                          const r: any = e.target.value;
                          setBuilderNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, config: { ...n.config, approverRole: r } }
                                : n
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                      >
                        <option value="owner">Organization Owner</option>
                        <option value="admin">Administrator</option>
                        <option value="manager">Manager</option>
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 3. TEMPLATES VIEW (10 PREBUILT ENTERPRISE AUTOMATIONS) */}
      {/* ==================================================================== */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">Prebuilt Workflow Templates</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Select any prebuilt automation. All templates instantiate as disabled drafts until you review and activate them.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {PREBUILT_WORKFLOW_TEMPLATES.map((tpl) => (
              <div
                key={tpl.key}
                className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] font-semibold text-violet-600 dark:text-violet-400 mb-1.5">
                    <span>{tpl.category}</span>
                    <span className="font-mono text-[10px] text-neutral-400">{tpl.triggerEvent}</span>
                  </div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white mb-1">{tpl.name}</h3>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-3">{tpl.description}</p>
                  <div className="p-2 rounded bg-neutral-50 dark:bg-neutral-800/50 text-[11px] font-mono text-neutral-600 dark:text-neutral-400 mb-4">
                    {tpl.actionSummary}
                  </div>
                </div>

                <button
                  onClick={() => handleInstantiateTemplate(tpl.key)}
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-violet-600 hover:text-white dark:hover:bg-violet-600 transition-colors cursor-pointer text-center"
                >
                  Create Draft from Template
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 4. EXECUTION HISTORY VIEW */}
      {/* ==================================================================== */}
      {activeTab === 'executions' && (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
          <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">Execution Trace & Audit</h2>
              <p className="text-xs text-neutral-500">Live execution history, duration telemetry, and branch paths taken.</p>
            </div>
            <button
              onClick={fetchDashboardData}
              className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-800/50 text-neutral-500 uppercase text-[10px] font-semibold">
                <tr>
                  <th className="px-4 py-3">ID / Trigger</th>
                  <th className="px-4 py-3">Workflow</th>
                  <th className="px-4 py-3">Steps</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Executed At</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {(data?.executions || []).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-neutral-500">
                      No executions recorded yet. Trigger a workflow to inspect execution steps!
                    </td>
                  </tr>
                ) : (
                  data?.executions.map((exec) => (
                    <tr key={exec.id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-neutral-900 dark:text-white">#{exec.id}</div>
                        <div className="font-mono text-[10px] text-neutral-400">{exec.triggerEvent}</div>
                      </td>
                      <td className="px-4 py-3 font-medium text-neutral-900 dark:text-white">{exec.workflowName}</td>
                      <td className="px-4 py-3 tabular-nums text-neutral-600 dark:text-neutral-400">
                        {exec.steps?.length || 0} step(s)
                      </td>
                      <td className="px-4 py-3 tabular-nums font-mono text-neutral-600 dark:text-neutral-400">
                        {exec.durationMs}ms
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            exec.status === 'completed'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : exec.status === 'failed'
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : exec.status === 'waiting_approval'
                              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                              : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {exec.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-neutral-500 font-mono text-[11px]">
                        {new Date(exec.startedAt).toLocaleTimeString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => {
                              setSelectedExecution(exec);
                              setActiveTab('details');
                            }}
                            className="px-2 py-1 text-[11px] rounded bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-medium"
                          >
                            Inspect
                          </button>
                          {exec.status === 'failed' && (
                            <button
                              onClick={() => handleRetryExecution(exec.id)}
                              className="px-2 py-1 text-[11px] rounded bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 font-medium"
                            >
                              Retry
                            </button>
                          )}
                          {(exec.status === 'running' || exec.status === 'waiting_approval') && (
                            <button
                              onClick={() => handleCancelExecution(exec.id)}
                              className="px-2 py-1 text-[11px] rounded bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300 font-medium"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 5. EXECUTION DETAILS VIEW (STEP-BY-STEP TRACE) */}
      {/* ==================================================================== */}
      {activeTab === 'details' && selectedExecution && (
        <div className="space-y-4">
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Execution Trace #{selectedExecution.id} — {selectedExecution.workflowName}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    selectedExecution.status === 'completed'
                      ? 'bg-emerald-500/10 text-emerald-600'
                      : 'bg-rose-500/10 text-rose-600'
                  }`}
                >
                  {selectedExecution.status.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-neutral-500 mt-0.5">
                Trigger: <span className="font-mono">{selectedExecution.triggerEvent}</span> | Duration:{' '}
                <span className="font-mono">{selectedExecution.durationMs}ms</span>
              </p>
            </div>
            <button
              onClick={() => setActiveTab('executions')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Back to List
            </button>
          </div>

          <div className="space-y-3">
            {(selectedExecution.steps || []).map((step: any, idx: number) => (
              <div
                key={step.id || idx}
                className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300 font-bold text-[10px] flex items-center justify-center">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white">{step.nodeLabel}</span>
                    <span className="uppercase text-[10px] font-mono px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400">
                      {step.nodeType}
                    </span>
                    {step.branchTaken && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        Branch: {step.branchTaken.toUpperCase()}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-neutral-400 tabular-nums">{step.durationMs}ms</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/40 font-mono overflow-auto max-h-36">
                    <div className="text-[10px] font-semibold text-neutral-500 uppercase mb-1">Step Input:</div>
                    <pre className="text-neutral-700 dark:text-neutral-300">
                      {JSON.stringify(step.input, null, 2)}
                    </pre>
                  </div>
                  <div className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-800/40 font-mono overflow-auto max-h-36">
                    <div className="text-[10px] font-semibold text-neutral-500 uppercase mb-1">Step Output:</div>
                    <pre className="text-neutral-700 dark:text-neutral-300">
                      {JSON.stringify(step.output, null, 2)}
                    </pre>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 6. APPROVAL QUEUE SCREEN */}
      {/* ==================================================================== */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">Human-in-the-Loop Approval Queue</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Sensitive financial actions, invoice mutations, and explicit approval nodes wait here until an authorized manager decides.
            </p>
          </div>

          <div className="space-y-3">
            {(data?.approvals || []).length === 0 ? (
              <div className="p-8 text-center text-xs text-neutral-500 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
                No approval requests currently pending.
              </div>
            ) : (
              data?.approvals.map((appr) => (
                <div
                  key={appr.id}
                  className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-neutral-900 dark:text-white">
                        {appr.workflowName} (Execution #{appr.executionId})
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          appr.status === 'pending'
                            ? 'bg-amber-500/10 text-amber-600'
                            : appr.status === 'approved'
                            ? 'bg-emerald-500/10 text-emerald-600'
                            : 'bg-rose-500/10 text-rose-600'
                        }`}
                      >
                        {appr.status.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300">{appr.actionSummary}</p>
                    <div className="text-[11px] text-neutral-400 font-mono">
                      Requested by: {appr.requestedByEmail} | Step: {appr.stepNodeId}
                    </div>
                  </div>

                  {appr.status === 'pending' ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="text"
                        placeholder="Decision note..."
                        value={decisionNotes[appr.id] || ''}
                        onChange={(e) =>
                          setDecisionNotes((prev) => ({ ...prev, [appr.id]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white w-48"
                      />
                      <button
                        onClick={() => handleDecideApproval(appr.id, 'rejected')}
                        disabled={processingApprovalId === appr.id}
                        className="px-3 py-1.5 text-xs font-semibold rounded bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 cursor-pointer"
                      >
                        Reject
                      </button>
                      <button
                        onClick={() => handleDecideApproval(appr.id, 'approved')}
                        disabled={processingApprovalId === appr.id}
                        className="px-3 py-1.5 text-xs font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        Approve
                      </button>
                    </div>
                  ) : (
                    <div className="text-right text-xs text-neutral-400">
                      <div>Decided by: {appr.decidedByEmail || 'Authorized User'}</div>
                      <div className="font-mono text-[10px]">Note: {appr.decisionNote || 'No notes'}</div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 7. DEAD-LETTER QUEUE (FAILED JOBS MONITOR) */}
      {/* ==================================================================== */}
      {activeTab === 'failed_jobs' && (
        <div className="space-y-4">
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">Dead-Letter Queue (DLQ)</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Jobs that exhausted exponential retry attempts without success. Inspect root cause errors and requeue.
            </p>
          </div>

          <div className="space-y-3">
            {(data?.deadLetterJobs || []).length === 0 ? (
              <div className="p-8 text-center text-xs text-neutral-500 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
                All background jobs executed successfully. Dead-letter queue is clear!
              </div>
            ) : (
              data?.deadLetterJobs.map((dlq) => (
                <div
                  key={dlq.id}
                  className="p-4 rounded-lg border border-rose-500/20 bg-rose-50/10 dark:bg-rose-950/10 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-neutral-900 dark:text-white">
                        {dlq.workflowName} (Execution #{dlq.executionId})
                      </span>
                      <span className="font-mono text-[10px] text-rose-600 font-bold uppercase">
                        {dlq.status} ({dlq.attempts} attempts)
                      </span>
                    </div>
                    <div className="text-xs font-mono text-rose-600 dark:text-rose-400 break-all">
                      {dlq.failureReason}
                    </div>
                    <div className="text-[11px] text-neutral-400 font-mono">Failed at: {new Date(dlq.failedAt).toLocaleString()}</div>
                  </div>

                  <button
                    onClick={() => handleRetryExecution(dlq.executionId)}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-500 shrink-0 cursor-pointer"
                  >
                    Requeue Job
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 8. AI WORKFLOW GENERATOR (GEMINI 3.8 FLASH SYNTHESIS) */}
      {/* ==================================================================== */}
      {activeTab === 'ai_generator' && (
        <div className="space-y-4">
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
            <div className="flex items-center gap-2 text-violet-600 dark:text-violet-400 font-semibold text-xs mb-1">
              <Sparkles className="w-4 h-4" />
              <span>AI Workflow Synthesizer</span>
            </div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white">Natural Language to Workflow DAG</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Describe the business logic you want automated. Gemini will synthesize a validated DAG draft for your inspection.
              AI will never activate or execute a workflow without explicit user approval.
            </p>
          </div>

          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-3">
            <textarea
              rows={4}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="E.g., When an order is confirmed, evaluate if order amount is greater than $5,000. If true, send a VIP thank-you email and notify the executive team..."
              className="w-full p-3 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white text-xs focus:border-violet-500 focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                onClick={generateWorkflowAi}
                disabled={aiGenerating || !aiPrompt.trim()}
                className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className={`w-3.5 h-3.5 ${aiGenerating ? 'animate-spin' : ''}`} />
                <span>{aiGenerating ? 'Synthesizing DAG...' : 'Generate Workflow Preview'}</span>
              </button>
            </div>
          </div>

          {aiGeneratedDraft && (
            <div className="p-4 rounded-lg border border-violet-500/30 bg-violet-50/10 dark:bg-violet-950/10 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white">{aiGeneratedDraft.name}</h3>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">{aiGeneratedDraft.explanation}</p>
                </div>
                <button
                  onClick={acceptAiDraft}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer"
                >
                  Open in Visual Builder
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {aiGeneratedDraft.nodes.map((n: any, idx: number) => (
                  <div
                    key={n.id || idx}
                    className="p-2.5 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs"
                  >
                    <div className="text-[10px] font-mono uppercase text-violet-600 font-semibold">{n.type}</div>
                    <div className="font-semibold text-neutral-900 dark:text-white truncate">{n.label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 9. WORKFLOW SETTINGS SCREEN (PER-WORKFLOW TIMEOUT & RETRY LIMITS) */}
      {/* ==================================================================== */}
      {activeTab === 'settings' && (
        <div className="space-y-4 max-w-2xl">
          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">Workflow Execution Policy Settings</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Select a workflow to tune hourly execution quotas, execution timeouts, and exponential retry policies.
            </p>
          </div>

          <div className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-4 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-neutral-500 mb-1">Select Workflow</label>
              <select
                value={settingsWf?.id || ''}
                onChange={(e) => {
                  const found = data?.workflows.find((w) => w.id === Number(e.target.value));
                  setSettingsWf(found || null);
                  if (found) {
                    setSettingsForm({
                      maxExecutionsPerHour: found.maxExecutionsPerHour || 100,
                      timeoutSeconds: found.timeoutSeconds || 60,
                      retryLimit: found.retryLimit || 3,
                      scheduleCron: found.scheduleCron || '',
                    });
                  }
                }}
                className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
              >
                <option value="">-- Choose Workflow --</option>
                {data?.workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} (v{w.currentVersion})
                  </option>
                ))}
              </select>
            </div>

            {settingsWf && (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                    Max Executions Per Hour (Quota Safeguard)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    value={settingsForm.maxExecutionsPerHour}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({ ...prev, maxExecutionsPerHour: Number(e.target.value) }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                    Step Execution Timeout (Seconds)
                  </label>
                  <input
                    type="number"
                    min="5"
                    max="300"
                    value={settingsForm.timeoutSeconds}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({ ...prev, timeoutSeconds: Number(e.target.value) }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                    Max Retry Attempts (Before DLQ)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={settingsForm.retryLimit}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({ ...prev, retryLimit: Number(e.target.value) }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                  />
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    onClick={async () => {
                      if (!orgId || !settingsWf) return;
                      try {
                        await apiRequest(`/api/organizations/${orgId}/automation/workflows/${settingsWf.id}`, {
                          method: 'PUT',
                          body: {
                            ...settingsWf,
                            maxExecutionsPerHour: settingsForm.maxExecutionsPerHour,
                            timeoutSeconds: settingsForm.timeoutSeconds,
                            retryLimit: settingsForm.retryLimit,
                          },
                        });
                        setFeedback({ type: 'success', message: 'Workflow policy settings updated.' });
                        await fetchDashboardData();
                      } catch (err: any) {
                        setFeedback({ type: 'error', message: err?.message || 'Failed to update settings.' });
                      }
                    }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg cursor-pointer"
                  >
                    Save Settings
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Manual Trigger Event Modal */}
      {testTriggerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 p-6 max-w-lg w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-500" />
                <span>Simulate Business Event Trigger</span>
              </h3>
              <button
                onClick={() => setTestTriggerModalOpen(false)}
                className="p-1 text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-neutral-500 mb-1">Event Type</label>
                <select
                  value={testEventType}
                  onChange={(e) => setTestEventType(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                >
                  {ALL_SUPPORTED_TRIGGERS.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label} ({t.key})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-neutral-500 mb-1">Payload JSON</label>
                <textarea
                  rows={6}
                  value={testPayloadJson}
                  onChange={(e) => setTestPayloadJson(e.target.value)}
                  className="w-full p-2.5 rounded font-mono text-[11px] border border-neutral-300 dark:border-neutral-700 bg-transparent text-neutral-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setTestTriggerModalOpen(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                onClick={handleDispatchTestEvent}
                disabled={dispatchingTest}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{dispatchingTest ? 'Publishing...' : 'Publish Event'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
