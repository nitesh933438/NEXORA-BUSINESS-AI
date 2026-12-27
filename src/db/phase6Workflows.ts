import { encryptSecret, decryptSecret } from '../lib/secretEncryption.ts';
import { AppSecurityError, sanitizeText, validatePositiveAmount } from '../lib/validation.ts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { publishBusinessEvent } from './phase7AutomationEngine.ts';
import {
  campaigns,
  campaignRecipients,
  campaignEvents,
  marketingSegments,
  whatsappAccounts,
  whatsappTemplates,
  conversations,
  conversationMessages,
  messageDeliveryEvents,
  contactConsents,
  emailTemplates,
  notificationPreferences,
  notifications,
  customers,
  leads,
} from './schema.ts';

/**
 * PHASE 6: MARKETING & COMMUNICATION WORKFLOWS
 */

const ALLOWED_CAMPAIGN_CHANNELS = new Set(['email', 'whatsapp', 'sms']);
const ALLOWED_CAMPAIGN_STATUSES = new Set([
  'draft',
  'scheduled',
  'running',
  'completed',
  'paused',
  'failed',
]);

export async function upsertCampaignWorkflow(
  organizationId: number,
  userId: number,
  _email: string,
  payload: any,
  campaignId?: number
) {
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

  if (campaignId !== undefined && (!Number.isSafeInteger(campaignId) || campaignId <= 0)) {
    throw new AppSecurityError(400, 'INVALID_CAMPAIGN_ID', 'Invalid campaign ID.');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Campaign payload must be a valid object.');
  }

  if (
    (payload.organizationId !== undefined && Number(payload.organizationId) !== organizationId) ||
    (payload.organization_id !== undefined && Number(payload.organization_id) !== organizationId) ||
    (payload.orgId !== undefined && Number(payload.orgId) !== organizationId)
  ) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not override organizationId.'
    );
  }

  return await db.transaction(async (tx) => {
    let result: any;
    if (campaignId !== undefined) {
      await tx.execute(
        sql`SELECT id FROM campaigns WHERE id = ${campaignId} AND organization_id = ${organizationId} FOR UPDATE`
      );

      const [existing] = await tx
        .select()
        .from(campaigns)
        .where(and(eq(campaigns.id, campaignId), eq(campaigns.organizationId, organizationId)))
        .limit(1);

      if (!existing) {
        throw new AppSecurityError(
          404,
          'CAMPAIGN_NOT_FOUND',
          'Campaign not found in this organization.'
        );
      }

      const updateFields: Record<string, any> = {
        updatedAt: new Date(),
      };

      if (payload.name !== undefined) {
        const cleanName = sanitizeText(payload.name, 200);
        if (!cleanName) {
          throw new AppSecurityError(400, 'INVALID_CAMPAIGN_NAME', 'Campaign name cannot be empty.');
        }
        updateFields.name = cleanName;
      }

      if (payload.description !== undefined) {
        updateFields.description = payload.description === null ? null : sanitizeText(payload.description, 2000);
      }

      if (payload.channel !== undefined || payload.type !== undefined) {
        const rawChannel = sanitizeText(payload.channel || payload.type, 40).toLowerCase();
        if (ALLOWED_CAMPAIGN_CHANNELS.has(rawChannel)) {
          updateFields.channel = rawChannel;
        }
      }

      if (payload.objective !== undefined) {
        updateFields.objective = payload.objective === null ? null : sanitizeText(payload.objective, 200);
      }

      if (payload.status !== undefined) {
        const rawStatus = sanitizeText(payload.status, 40).toLowerCase();
        if (ALLOWED_CAMPAIGN_STATUSES.has(rawStatus)) {
          updateFields.status = rawStatus;
        }
      }

      if (payload.budget !== undefined) {
        updateFields.budget = validatePositiveAmount(payload.budget, 'Campaign budget', true);
      }

      if (payload.scheduledAt !== undefined) {
        if (payload.scheduledAt === null || payload.scheduledAt === '') {
          updateFields.scheduledAt = null;
        } else {
          const parsedDate = new Date(payload.scheduledAt);
          if (Number.isNaN(parsedDate.getTime())) {
            throw new AppSecurityError(400, 'INVALID_SCHEDULED_DATE', 'Invalid scheduledAt timestamp.');
          }
          updateFields.scheduledAt = parsedDate;
        }
      }

      if (payload.metadataJson !== undefined) {
        updateFields.metadataJson =
          typeof payload.metadataJson === 'string'
            ? payload.metadataJson
            : JSON.stringify(payload.metadataJson ?? {});
      } else if (payload.metadata !== undefined && typeof payload.metadata === 'object') {
        updateFields.metadataJson = JSON.stringify(payload.metadata);
      }

      [result] = await tx
        .update(campaigns)
        .set(updateFields)
        .where(and(eq(campaigns.id, campaignId), eq(campaigns.organizationId, organizationId)))
        .returning();

      if (result && existing.status !== 'completed' && result.status === 'completed') {
        await publishBusinessEvent({
          organizationId,
          eventType: 'campaign.completed',
          sourceId: `camp:${result.id}`,
          idempotencySalt: 'completed',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'campaign',
            id: result.id,
            campaignId: result.id,
            name: result.name,
            channel: result.channel,
            objective: result.objective ?? null,
            previousStatus: existing.status,
            status: result.status,
            budget: Number(result.budget || 0),
            conversions: Number(result.conversions || 0),
            completedAt:
              result.updatedAt instanceof Date
                ? result.updatedAt.toISOString()
                : new Date().toISOString(),
          },
        });
      }
    } else {
      const name = sanitizeText(payload.name, 200);
      if (!name) {
        throw new AppSecurityError(400, 'INVALID_CAMPAIGN_NAME', 'Campaign name is required.');
      }

      const rawChannel = sanitizeText(payload.channel || payload.type || 'whatsapp', 40).toLowerCase();
      const channel = ALLOWED_CAMPAIGN_CHANNELS.has(rawChannel) ? rawChannel : 'whatsapp';

      const rawStatus = sanitizeText(payload.status || 'draft', 40).toLowerCase();
      const status = ALLOWED_CAMPAIGN_STATUSES.has(rawStatus) ? rawStatus : 'draft';

      const description =
        payload.description !== undefined && payload.description !== null
          ? sanitizeText(payload.description, 2000)
          : null;

      const objective =
        payload.objective !== undefined && payload.objective !== null
          ? sanitizeText(payload.objective, 200)
          : null;

      const budget =
        payload.budget !== undefined
          ? validatePositiveAmount(payload.budget, 'Campaign budget', true)
          : '0.00';

      let scheduledAt: Date | null = null;
      if (payload.scheduledAt) {
        const parsedDate = new Date(payload.scheduledAt);
        if (Number.isNaN(parsedDate.getTime())) {
          throw new AppSecurityError(400, 'INVALID_SCHEDULED_DATE', 'Invalid scheduledAt timestamp.');
        }
        scheduledAt = parsedDate;
      }

      const metadataJson =
        typeof payload.metadataJson === 'string'
          ? payload.metadataJson
          : payload.metadata && typeof payload.metadata === 'object'
          ? JSON.stringify(payload.metadata)
          : '{}';

      [result] = await tx
        .insert(campaigns)
        .values({
          organizationId,
          assignedToId: userId,
          name,
          description,
          channel,
          objective,
          status,
          budget,
          scheduledAt,
          metadataJson,
        })
        .returning();
    }
    return result;
  });
}

export async function createMarketingSegmentWorkflow(
  organizationId: number,
  payload: any
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Segment payload must be a valid object.');
  }

  if (
    (payload.organizationId !== undefined && Number(payload.organizationId) !== organizationId) ||
    (payload.organization_id !== undefined && Number(payload.organization_id) !== organizationId)
  ) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not override organizationId.'
    );
  }

  const name = sanitizeText(payload.name, 200);
  if (!name) {
    throw new AppSecurityError(400, 'INVALID_SEGMENT_NAME', 'Segment name is required.');
  }

  const description =
    payload.description !== undefined && payload.description !== null
      ? sanitizeText(payload.description, 2000)
      : null;

  let filtersJson = '{}';
  if (typeof payload.filtersJson === 'string') {
    filtersJson = payload.filtersJson;
  } else if (typeof payload.criteriaJson === 'string') {
    filtersJson = payload.criteriaJson;
  } else if (payload.filters && typeof payload.filters === 'object') {
    filtersJson = JSON.stringify(payload.filters);
  } else if (payload.criteria && typeof payload.criteria === 'object') {
    filtersJson = JSON.stringify(payload.criteria);
  }

  const estimatedSize =
    payload.estimatedSize !== undefined
      ? Math.max(0, Math.floor(Number(payload.estimatedSize) || 0))
      : 0;

  const [segment] = await db
    .insert(marketingSegments)
    .values({
      organizationId,
      name,
      description,
      filtersJson,
      estimatedSize,
    })
    .returning();
  return segment;
}

export async function sendSystemNotificationWorkflow(
  organizationId: number,
  userId: number,
  title: string,
  message: string,
  type: string,
  txOrDb: Pick<typeof db, 'select' | 'insert'> = db
) {
  const executor = txOrDb ?? db;

  // Check user notification preferences within the active transaction or root db
  const [pref] = await executor
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.organizationId, organizationId),
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.notificationType, type),
        eq(notificationPreferences.channel, 'in_app')
      )
    );

  if (pref && !pref.isEnabled) return null;

  const [notification] = await executor
    .insert(notifications)
    .values({
      organizationId,
      userId,
      title,
      message,
      isRead: false,
    })
    .returning();

  return notification;
}

const ALLOWED_WA_INBOUND_MESSAGE_TYPES = new Set([
  'text',
  'image',
  'document',
  'audio',
  'video',
  'template',
  'location',
  'contacts',
  'interactive',
  'sticker',
  'reaction',
  'button',
  'order',
]);

export async function handleWhatsAppWebhookWorkflow(
  payload: any,
  routeOrgId?: number
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return;
  }

  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value;
      if (!value || typeof value !== 'object' || !value.metadata) continue;
      const phoneNumberId =
        typeof value.metadata.phone_number_id === 'string'
          ? value.metadata.phone_number_id.trim()
          : '';
      if (!phoneNumberId) continue;

      const [account] = await db
        .select()
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.phoneNumberId, phoneNumberId))
        .limit(1);

      if (!account) {
        console.warn(`WhatsApp webhook received for unknown phone_number_id: ${phoneNumberId}`);
        continue;
      }

      if (routeOrgId !== undefined && account.organizationId !== routeOrgId) {
        console.error(`SECURITY: Cross-tenant WhatsApp webhook blocked! Route org #${routeOrgId} does not match account org #${account.organizationId}`);
        throw new AppSecurityError(403, 'WHATSAPP_TENANT_MISMATCH', 'Webhook tenant mismatch: phone number does not belong to this organization.');
      }

      if (Array.isArray(value.messages)) {
        for (const msg of value.messages) {
          await processIncomingWhatsAppMessage(msg, value.metadata, account.organizationId);
        }
      } else if (Array.isArray(value.statuses)) {
        for (const status of value.statuses) {
          await updateMessageDeliveryStatus(status, account.organizationId);
        }
      }
    }
  }
}

async function processIncomingWhatsAppMessage(msg: any, _metadata: any, organizationId: number) {
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    return;
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return;
  }

  const phone = typeof msg.from === 'string' ? msg.from.trim() : '';
  const providerMessageId = typeof msg.id === 'string' ? msg.id.trim() : '';
  if (!phone || !providerMessageId || providerMessageId.length > 200) {
    return;
  }

  const rawType = typeof msg.type === 'string' ? msg.type.trim().toLowerCase() : '';
  const messageType = ALLOWED_WA_INBOUND_MESSAGE_TYPES.has(rawType)
    ? rawType
    : typeof msg.text?.body === 'string'
    ? 'text'
    : 'unknown';

  const contentText =
    typeof msg.text?.body === 'string' && msg.text.body.trim().length > 0
      ? msg.text.body
      : '[Media/Other]';

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM whatsapp_accounts WHERE organization_id = ${organizationId} FOR UPDATE`
    );

    // 1. Tenant-scoped idempotency check: prevent duplicate message insertion & event emission
    const [existingMsg] = await tx
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversationMessages.providerMessageId, providerMessageId)
        )
      )
      .limit(1);
    if (existingMsg) return;

    // 2. Find customer strictly within organizationId
    const [customer] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.organizationId, organizationId), eq(customers.phone, phone)))
      .limit(1);

    // 3. If no customer, find lead strictly within organizationId
    const [lead] = customer
      ? [null]
      : await tx
          .select()
          .from(leads)
          .where(and(eq(leads.organizationId, organizationId), eq(leads.phone, phone)))
          .limit(1);

    // 4. Create or find conversation strictly within organizationId
    let [conv] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.channel, 'whatsapp'),
          customer ? eq(conversations.customerId, customer.id) : undefined
        )
      )
      .limit(1);

    if (!conv) {
      [conv] = await tx
        .insert(conversations)
        .values({
          organizationId,
          customerId: customer?.id || null,
          channel: 'whatsapp',
          status: 'open',
        })
        .returning();
    }

    // 5. Insert inbound message
    const [insertedMsg] = await tx
      .insert(conversationMessages)
      .values({
        conversationId: conv.id,
        senderRole: 'customer',
        content: contentText,
        messageType,
        providerMessageId,
      })
      .returning();

    // 6. Update conversation (preserves 24-hour customer service window via createdAt on senderRole='customer')
    await tx
      .update(conversations)
      .set({ lastMessageAt: new Date(), updatedAt: new Date(), status: 'open' })
      .where(and(eq(conversations.id, conv.id), eq(conversations.organizationId, organizationId)));

    // 7. Emit privacy-safe whatsapp.inbound_message automation event atomically inside tx
    const senderType = customer ? 'customer' : lead ? 'lead' : 'unknown';
    const parsedMsgTs = Number(msg.timestamp);
    const receivedAt =
      Number.isFinite(parsedMsgTs) && parsedMsgTs > 1_000_000_000 && parsedMsgTs < 10_000_000_000
        ? new Date(parsedMsgTs * 1000).toISOString()
        : insertedMsg.createdAt instanceof Date
        ? insertedMsg.createdAt.toISOString()
        : new Date().toISOString();

    await publishBusinessEvent({
      organizationId,
      eventType: 'whatsapp.inbound_message',
      sourceId: `wa_msg:${providerMessageId}`,
      idempotencySalt: `conv:${conv.id}`,
      tx,
      executeImmediately: false,
      payload: {
        entityType: 'whatsapp_message',
        id: insertedMsg.id,
        messageId: insertedMsg.id,
        providerMessageId,
        conversationId: conv.id,
        senderType,
        customerId: customer?.id ?? null,
        leadId: lead?.id ?? null,
        messageType,
        receivedAt,
      },
    });
  });
}

async function updateMessageDeliveryStatus(status: any, organizationId: number) {
  const providerMessageId = status.id;
  const deliveryStatus = status.status; // delivered, read, failed

  // Verify message belongs to the correct organization
  const [msg] = await db
    .select({
      msgId: conversationMessages.id,
    })
    .from(conversationMessages)
    .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
    .where(
      and(
        eq(conversationMessages.providerMessageId, providerMessageId),
        eq(conversations.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!msg) return;

  await db.insert(messageDeliveryEvents)
    .values({
      conversationMessageId: msg.msgId,
      status: deliveryStatus,
    });
}

export async function updateWhatsAppConfigWorkflow(
  organizationId: number,
  payload: any
) {
  const [account] = await db
    .insert(whatsappAccounts)
    .values({
      organizationId,
      phoneNumberId: payload.phoneNumberId,
      wabaId: payload.wabaId,
      accessTokenEncrypted: encryptSecret(payload.accessToken),
      webhookVerificationToken: payload.webhookVerificationToken,
      status: payload.status,
    })
    .onConflictDoUpdate({
      target: whatsappAccounts.organizationId,
      set: {
        phoneNumberId: payload.phoneNumberId,
        wabaId: payload.wabaId,
        accessTokenEncrypted: encryptSecret(payload.accessToken),
        webhookVerificationToken: payload.webhookVerificationToken,
        status: payload.status,
        updatedAt: new Date(),
      },
    })
    .returning();
  return account;
}

export const OUTBOUND_WHATSAPP_TIMEOUT_MS = 10_000;

export interface SendWhatsAppMessageOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  allowLiveApiInTest?: boolean;
}

export async function sendWhatsAppMessageWorkflow(
  organizationId: number,
  conversationId: number,
  content: string,
  isTemplate: boolean = false,
  options: SendWhatsAppMessageOptions = {}
) {
  // 1. Get WhatsApp config
  const [account] = await db
    .select()
    .from(whatsappAccounts)
    .where(eq(whatsappAccounts.organizationId, organizationId));

  if (!account || !account.accessTokenEncrypted || !account.phoneNumberId) {
    throw new AppSecurityError(400, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp is not configured for this organization.');
  }

  // 2. Get conversation to find customer phone and customerId
  const [conv] = await db
    .select()
    .from(conversations)
    .innerJoin(customers, eq(conversations.customerId, customers.id))
    .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId)));

  if (!conv) {
    throw new AppSecurityError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found or customer not linked.');
  }

  const customerId = (conv.customers as any).id;
  const customerPhone = (conv.customers as any).phone;

  // 3. Check customer consent / opt-out
  const [consent] = await db
    .select()
    .from(contactConsents)
    .where(
      and(
        eq(contactConsents.organizationId, organizationId),
        eq(contactConsents.customerId, customerId),
        eq(contactConsents.channel, 'whatsapp')
      )
    )
    .limit(1);

  if (consent && consent.status === 'opt_out') {
    throw new AppSecurityError(400, 'CONSENT_OPT_OUT', 'Customer has opted out of WhatsApp messaging.');
  }

  // 4. Check 24-hour customer service window if not using a template
  if (!isTemplate) {
    const [lastCustomerMsg] = await db
      .select({ createdAt: conversationMessages.createdAt })
      .from(conversationMessages)
      .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          eq(conversations.organizationId, organizationId),
          eq(conversationMessages.senderRole, 'customer')
        )
      )
      .orderBy(desc(conversationMessages.createdAt))
      .limit(1);

    if (!lastCustomerMsg) {
      throw new AppSecurityError(400, 'WHATSAPP_WINDOW_EXPIRED', 'No incoming customer message found. WhatsApp 24-hour customer service window requires an approved template.');
    }

    const hoursElapsed = (Date.now() - new Date(lastCustomerMsg.createdAt).getTime()) / (1000 * 60 * 60);
    if (hoursElapsed > 24) {
      throw new AppSecurityError(400, 'WHATSAPP_WINDOW_EXPIRED', 'WhatsApp 24-hour customer service window has expired. Approved template required.');
    }
  }

  // 5. Call Meta API with bounded timeout (Mocked in test/sandbox unless explicitly enabled in unit tests with a mock fetchImpl)
  let providerMsgId = `mock_wa_${Date.now()}`;
  const shouldCallLiveApi =
    process.env.WHATSAPP_LIVE_API === 'true' &&
    (process.env.NODE_ENV !== 'test' || Boolean(options.allowLiveApiInTest && options.fetchImpl));

  if (shouldCallLiveApi) {
    const fetchImpl = options.fetchImpl ?? fetch;
    const rawTimeoutMs =
      typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
        ? Math.floor(options.timeoutMs)
        : OUTBOUND_WHATSAPP_TIMEOUT_MS;
    const effectiveTimeoutMs = Math.max(10, Math.min(OUTBOUND_WHATSAPP_TIMEOUT_MS, rawTimeoutMs));

    let response: Response;
    try {
      response = await fetchImpl(`https://graph.facebook.com/v21.0/${account.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${decryptSecret(account.accessTokenEncrypted)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: customerPhone,
          type: 'text',
          text: { body: content },
        }),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });
    } catch (err: any) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
        const timeoutErr = new Error(
          `WhatsApp API request timed out after ${effectiveTimeoutMs}ms.`
        );
        timeoutErr.name = 'OutboundTimeoutError';
        (timeoutErr as any).code = 'OUTBOUND_REQUEST_TIMEOUT';
        throw timeoutErr;
      }
      throw err;
    }

    const data = await response.json();
    if (!response.ok) {
      throw new Error(`Meta API Error: ${data.error?.message || 'Unknown error'}`);
    }
    providerMsgId = data.messages?.[0]?.id;
  }

  // 6. Save message to DB
  const [msg] = await db.insert(conversationMessages)
    .values({
      conversationId,
      senderRole: 'agent',
      content,
      providerMessageId: providerMsgId,
    })
    .returning();

  // 7. Update conversation
  await db.update(conversations)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));

  return msg;
}
