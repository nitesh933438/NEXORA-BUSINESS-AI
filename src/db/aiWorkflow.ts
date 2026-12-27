import { GoogleGenAI, Type } from '@google/genai';
import { db } from './index.ts';
import { aiConversations, aiMessages } from './schema.ts';
import { eq, and, asc } from 'drizzle-orm';
import * as aiTools from './aiTools.ts';
import { AppSecurityError } from '../lib/validation.ts';
import { formatSafeErrorForLog } from '../lib/safeError.ts';
import { resolveUserPermissionsMap } from './repository.ts';

// Keep the model configurable so model lifecycle changes do not require a code release.
const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const AI_TOOL_MODULES = [
  'ai-assistant',
  'crm',
  'leads',
  'sales-orders',
  'products-inventory',
  'quotations-invoices',
  'income-expenses',
  'attendance',
  'projects-tasks',
  'marketing-campaigns',
  'whatsapp',
] as const;

const FUNCTION_DECLARATIONS: any[] = [
  {
    name: 'getRevenueStats',
    description: 'Get revenue and invoice statistics for the organization.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        startDate: { type: Type.STRING, description: 'ISO date string (YYYY-MM-DD)' },
        endDate: { type: Type.STRING, description: 'ISO date string (YYYY-MM-DD)' },
      },
    },
  },
  {
    name: 'getProfitLoss',
    description: 'Calculate net profit, total income, and total expenses.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        startDate: { type: Type.STRING, description: 'ISO date string' },
        endDate: { type: Type.STRING, description: 'ISO date string' },
      },
    },
  },
  {
    name: 'getTopSellingProducts',
    description: 'List the top selling products based on stock movement.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.NUMBER, description: 'Number of products to return' },
      },
    },
  },
  {
    name: 'getUnpaidInvoices',
    description: 'Fetch all invoices that are pending or overdue.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getLowStockProducts',
    description: 'Identify products that are at or below their reorder level.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getAttendanceSummary',
    description: 'Get an overview of employee attendance for a specific date.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: { type: Type.STRING, description: 'Date in YYYY-MM-DD format' },
      },
    },
  },
  {
    name: 'getOverdueTasks',
    description: 'List project tasks that have passed their due date and are not finished.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getBusinessPerformanceSummary',
    description: 'Get a high-level summary of revenue, leads, tasks, and stock alerts.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getCampaignStats',
    description: 'Get performance statistics for recent marketing campaigns.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getCommunicationSummary',
    description: 'Get a summary of customer conversations and messages exchange.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getMarketingSegments',
    description: 'List the defined audience segments for marketing.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

function isToolPermittedForMap(toolName: string, allowedModules: Record<string, boolean>): boolean {
  switch (toolName) {
    case 'getRevenueStats':
    case 'getUnpaidInvoices':
      return allowedModules['quotations-invoices'] === true;
    case 'getProfitLoss':
      return (
        allowedModules['quotations-invoices'] === true &&
        allowedModules['income-expenses'] === true
      );
    case 'getTopSellingProducts':
      return (
        allowedModules['products-inventory'] === true &&
        allowedModules['sales-orders'] === true
      );
    case 'getLowStockProducts':
      return allowedModules['products-inventory'] === true;
    case 'getAttendanceSummary':
      return allowedModules['attendance'] === true;
    case 'getOverdueTasks':
      return allowedModules['projects-tasks'] === true;
    case 'getBusinessPerformanceSummary':
      return Boolean(
        allowedModules['quotations-invoices'] === true ||
          allowedModules['leads'] === true ||
          allowedModules['projects-tasks'] === true ||
          allowedModules['products-inventory'] === true
      );
    case 'getCampaignStats':
    case 'getMarketingSegments':
      return allowedModules['marketing-campaigns'] === true;
    case 'getCommunicationSummary':
      return allowedModules['whatsapp'] === true;
    default:
      return false;
  }
}

export async function executeAuthorizedAiToolCall(
  organizationId: number,
  toolName: string,
  args: Record<string, any> | undefined,
  toolOptions: aiTools.AiFinancialToolOptions
): Promise<any> {
  try {
    if (toolName === 'getRevenueStats') {
      return await aiTools.getRevenueStats(organizationId, args?.startDate, args?.endDate, toolOptions);
    }
    if (toolName === 'getProfitLoss') {
      return await aiTools.getProfitLoss(organizationId, args?.startDate, args?.endDate, toolOptions);
    }
    if (toolName === 'getTopSellingProducts') {
      return await aiTools.getTopSellingProducts(organizationId, args?.limit, toolOptions);
    }
    if (toolName === 'getUnpaidInvoices') {
      return await aiTools.getUnpaidInvoices(organizationId, toolOptions);
    }
    if (toolName === 'getLowStockProducts') {
      return await aiTools.getLowStockProducts(organizationId, toolOptions);
    }
    if (toolName === 'getAttendanceSummary') {
      return await aiTools.getAttendanceSummary(organizationId, args?.date, toolOptions);
    }
    if (toolName === 'getOverdueTasks') {
      return await aiTools.getOverdueTasks(organizationId, toolOptions);
    }
    if (toolName === 'getBusinessPerformanceSummary') {
      return await aiTools.getBusinessPerformanceSummary(organizationId, toolOptions);
    }
    if (toolName === 'getCampaignStats') {
      return await aiTools.getCampaignStats(organizationId, toolOptions);
    }
    if (toolName === 'getCommunicationSummary') {
      return await aiTools.getCommunicationSummary(organizationId, toolOptions);
    }
    if (toolName === 'getMarketingSegments') {
      return await aiTools.getMarketingSegments(organizationId, toolOptions);
    }
    return { error: 'Unknown tool', code: 'UNKNOWN_TOOL' };
  } catch (err) {
    if (err instanceof AppSecurityError) {
      return {
        error: err.message,
        code: err.code,
      };
    }
    console.error(
      '[AI_TOOL_ERROR]',
      JSON.stringify(formatSafeErrorForLog(err, { organizationId, toolName }))
    );
    return { error: 'Internal tool error', code: 'INTERNAL_TOOL_ERROR' };
  }
}

export async function processAiChat(
  organizationId: number,
  userId: number,
  apiKey: string,
  message: string,
  conversationId?: number,
  options?: { devRequestedRoleSimulation?: string }
) {
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

  // Server-authoritative RBAC resolution from PostgreSQL roles_permissions
  const permRes = await resolveUserPermissionsMap(
    userId,
    organizationId,
    AI_TOOL_MODULES,
    options?.devRequestedRoleSimulation
  );
  if (!permRes.allowed) {
    throw new AppSecurityError(
      permRes.statusCode || 403,
      'PERMISSION_DENIED',
      permRes.reason || 'Access denied.'
    );
  }
  if (permRes.moduleViewMap['ai-assistant'] !== true) {
    throw new AppSecurityError(
      403,
      'PERMISSION_DENIED',
      'Insufficient permissions: AI Assistant view access is required.'
    );
  }

  const toolOptions: aiTools.AiFinancialToolOptions = {
    actorUserId: userId,
    devRequestedRoleSimulation: options?.devRequestedRoleSimulation,
    allowedModules: permRes.moduleViewMap,
  };

  // 1. Validate or create organization-scoped conversation BEFORE reading history or invoking AI
  let targetConvId = conversationId;
  if (targetConvId !== undefined && targetConvId !== null) {
    const parsedId = Number(targetConvId);
    if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
      throw new AppSecurityError(
        400,
        'INVALID_CONVERSATION_ID',
        'Invalid conversation ID.'
      );
    }

    const [existingConv] = await db
      .select({ id: aiConversations.id })
      .from(aiConversations)
      .where(
        and(
          eq(aiConversations.id, parsedId),
          eq(aiConversations.organizationId, organizationId),
          eq(aiConversations.userId, userId)
        )
      )
      .limit(1);

    if (!existingConv) {
      throw new AppSecurityError(
        404,
        'CONVERSATION_NOT_FOUND',
        'AI conversation not found for this user in this organization.'
      );
    }
    targetConvId = existingConv.id;
  } else {
    const [newConv] = await db
      .insert(aiConversations)
      .values({
        organizationId,
        userId,
        title: message.slice(0, 40) + (message.length > 40 ? '...' : ''),
      })
      .returning();
    targetConvId = newConv.id;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // 2. Fetch history for verified organization conversation
  const history = await db
    .select()
    .from(aiMessages)
    .where(eq(aiMessages.conversationId, targetConvId))
    .orderBy(asc(aiMessages.createdAt));

  const contents: any[] = history.map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.content }],
  }));

  // Add current user message
  contents.push({ role: 'user', parts: [{ text: message }] });

  const permittedDeclarations = FUNCTION_DECLARATIONS.filter((decl) =>
    isToolPermittedForMap(decl.name, permRes.moduleViewMap)
  );
  const activeTools =
    permittedDeclarations.length > 0 ? [{ functionDeclarations: permittedDeclarations }] : undefined;

  // 3. Process with tool calls (up to 5 iterations)
  let responseText = '';
  let iterations = 0;

  while (iterations < 5) {
    iterations++;
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents,
      config: activeTools ? { tools: activeTools } : undefined,
    });

    const candidate = response.candidates?.[0];
    if (!candidate) break;

    // Add model's turn to history
    contents.push(candidate.content);

    const functionCalls = response.functionCalls;
    if (functionCalls && functionCalls.length > 0) {
      const toolParts: any[] = [];

      for (const call of functionCalls) {
        const { name: toolName, args, id: callId } = call as any;
        const toolResult = await executeAuthorizedAiToolCall(
          organizationId,
          toolName,
          args,
          toolOptions
        );

        toolParts.push({
          functionResponse: {
            id: callId,
            name: toolName,
            response: toolResult,
          },
        });
      }

      // Add tool responses as next turn
      contents.push({ role: 'user', parts: toolParts });
    } else {
      responseText = response.text || '';
      break;
    }
  }

  // 4. Save to DB
  await db.insert(aiMessages).values({
    conversationId: targetConvId,
    role: 'user',
    content: message,
  });

  if (responseText) {
    await db.insert(aiMessages).values({
      conversationId: targetConvId,
      role: 'model',
      content: responseText,
    });
  }

  // Update conversation timestamp scoped to both id and organizationId
  await db
    .update(aiConversations)
    .set({ updatedAt: new Date() })
    .where(
      and(
        eq(aiConversations.id, targetConvId),
        eq(aiConversations.organizationId, organizationId)
      )
    );

  return {
    conversationId: targetConvId,
    response: responseText,
  };
}
