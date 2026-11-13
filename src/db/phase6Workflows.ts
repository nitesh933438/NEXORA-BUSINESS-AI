import { encryptSecret, decryptSecret } from '../lib/secretEncryption.ts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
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

export async function upsertCampaignWorkflow(
  organizationId: number,
  userId: number,
  email: string,
  payload: any,
  campaignId?: number
) {
  return await db.transaction(async (tx) => {
    let result: any;
    if (campaignId) {
      [result] = await tx
        .update(campaigns)
        .set({
          ...payload,
          updatedAt: new Date(),
        })
        .where(and(eq(campaigns.id, campaignId), eq(campaigns.organizationId, organizationId)))
        .returning();
    } else {
      [result] = await tx
        .insert(campaigns)
        .values({
          organizationId,
          assignedToId: userId,
          channel: payload.channel || payload.type || 'whatsapp',
          ...payload,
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
  const [segment] = await db
    .insert(marketingSegments)
    .values({
      organizationId,
      ...payload,
    })
    .returning();
  return segment;
}

export async function sendSystemNotificationWorkflow(
  organizationId: number,
  userId: number,
  title: string,
  message: string,
  type: string
) {
  // Check user notification preferences
  const [pref] = await db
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

  const [notification] = await db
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

export async function handleWhatsAppWebhookWorkflow(
  payload: any
) {
  // Basic implementation for processing incoming messages and delivery status
  const entries = payload.entry || [];
  for (const entry of entries) {
    const changes = entry.changes || [];
    for (const change of changes) {
      const value = change.value;
      if (value.messages) {
        // Handle incoming message
        for (const msg of value.messages) {
          await processIncomingWhatsAppMessage(msg, value.metadata);
        }
      } else if (value.statuses) {
        // Handle delivery status update
        for (const status of value.statuses) {
          await updateMessageDeliveryStatus(status);
        }
      }
    }
  }
}

async function processIncomingWhatsAppMessage(msg: any, metadata: any) {
  const phone = msg.from;
  const wabaId = metadata.display_phone_number; // Simplified

  // 1. Find organization by phoneNumberId or Display Phone
  const [account] = await db
    .select()
    .from(whatsappAccounts)
    .where(eq(whatsappAccounts.phoneNumberId, metadata.phone_number_id));

  if (!account) return;

  // 2. Find customer or lead by phone
  const [customer] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.organizationId, account.organizationId), eq(customers.phone, phone)));

  // 3. Create or find conversation
  let [conv] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, account.organizationId),
        eq(conversations.channel, 'whatsapp'),
        customer ? eq(conversations.customerId, customer.id) : undefined
      )
    );

  if (!conv) {
    [conv] = await db
      .insert(conversations)
      .values({
        organizationId: account.organizationId,
        customerId: customer?.id || null,
        channel: 'whatsapp',
        status: 'open',
      })
      .returning();
  }

  // 4. Insert message
  await db.insert(conversationMessages)
    .values({
      conversationId: conv.id,
      senderRole: 'customer',
      content: msg.text?.body || '[Media/Other]',
      providerMessageId: msg.id,
    });

  // 5. Update conversation
  await db.update(conversations)
    .set({ lastMessageAt: new Date(), updatedAt: new Date(), status: 'open' })
    .where(eq(conversations.id, conv.id));
}

async function updateMessageDeliveryStatus(status: any) {
  const providerMessageId = status.id;
  const deliveryStatus = status.status; // delivered, read, failed

  const [msg] = await db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.providerMessageId, providerMessageId));

  if (!msg) return;

  await db.insert(messageDeliveryEvents)
    .values({
      conversationMessageId: msg.id,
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

export async function sendWhatsAppMessageWorkflow(
  organizationId: number,
  conversationId: number,
  content: string
) {
  // 1. Get WhatsApp config
  const [account] = await db
    .select()
    .from(whatsappAccounts)
    .where(eq(whatsappAccounts.organizationId, organizationId));

  if (!account || !account.accessTokenEncrypted || !account.phoneNumberId) {
    throw new Error('WhatsApp is not configured for this organization.');
  }

  // 2. Get conversation to find customer phone
  const [conv] = await db
    .select()
    .from(conversations)
    .innerJoin(customers, eq(conversations.customerId, customers.id))
    .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId)));

  if (!conv) {
    throw new Error('Conversation not found or customer not linked.');
  }

  const customerPhone = (conv.customers as any).phone;

  // 3. Call Meta API
  const response = await fetch(`https://graph.facebook.com/v21.0/${account.phoneNumberId}/messages`, {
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
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(`Meta API Error: ${data.error?.message || 'Unknown error'}`);
  }

  // 4. Save message to DB
  const [msg] = await db.insert(conversationMessages)
    .values({
      conversationId,
      senderRole: 'agent',
      content,
      providerMessageId: data.messages?.[0]?.id,
    })
    .returning();

  // 5. Update conversation
  await db.update(conversations)
    .set({ lastMessageAt: new Date(), updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));

  return msg;
}
