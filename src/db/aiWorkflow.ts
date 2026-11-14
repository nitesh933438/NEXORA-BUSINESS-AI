import { GoogleGenAI, Type } from '@google/genai';
import { db } from './index.ts';
import { aiConversations, aiMessages } from './schema.ts';
import { eq, and, asc, desc } from 'drizzle-orm';
import * as aiTools from './aiTools.ts';
import { AppSecurityError } from '../lib/validation.ts';

// Keep the model configurable so model lifecycle changes do not require a code release.
const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

const TOOLS: any[] = [
  {
    functionDeclarations: [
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
    ],
  },
];

export async function processAiChat(
  organizationId: number,
  userId: number,
  apiKey: string,
  message: string,
  conversationId?: number
) {
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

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
          eq(aiConversations.organizationId, organizationId)
        )
      )
      .limit(1);

    if (!existingConv) {
      throw new AppSecurityError(
        404,
        'CONVERSATION_NOT_FOUND',
        'AI conversation not found in this organization.'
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

  // 3. Process with tool calls (up to 5 iterations)
  let responseText = '';
  let iterations = 0;

  while (iterations < 5) {
    iterations++;
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents,
      config: { tools: TOOLS },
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
        let toolResult: any;

        try {
          if (toolName === 'getRevenueStats') toolResult = await aiTools.getRevenueStats(organizationId, args?.startDate, args?.endDate);
          else if (toolName === 'getProfitLoss') toolResult = await aiTools.getProfitLoss(organizationId, args?.startDate, args?.endDate);
          else if (toolName === 'getTopSellingProducts') toolResult = await aiTools.getTopSellingProducts(organizationId, args?.limit);
          else if (toolName === 'getUnpaidInvoices') toolResult = await aiTools.getUnpaidInvoices(organizationId);
          else if (toolName === 'getLowStockProducts') toolResult = await aiTools.getLowStockProducts(organizationId);
          else if (toolName === 'getAttendanceSummary') toolResult = await aiTools.getAttendanceSummary(organizationId, args?.date);
          else if (toolName === 'getOverdueTasks') toolResult = await aiTools.getOverdueTasks(organizationId);
          else if (toolName === 'getBusinessPerformanceSummary') toolResult = await aiTools.getBusinessPerformanceSummary(organizationId);
          else if (toolName === 'getCampaignStats') toolResult = await aiTools.getCampaignStats(organizationId);
          else if (toolName === 'getCommunicationSummary') toolResult = await aiTools.getCommunicationSummary(organizationId);
          else if (toolName === 'getMarketingSegments') toolResult = await aiTools.getMarketingSegments(organizationId);
          else toolResult = { error: 'Unknown tool' };
        } catch (err) {
          toolResult = { error: 'Internal tool error' };
        }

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
