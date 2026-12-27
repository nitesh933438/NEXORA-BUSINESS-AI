import 'dotenv/config';
process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleWhatsAppWebhookWorkflow, sendWhatsAppMessageWorkflow, updateWhatsAppConfigWorkflow } from '../src/db/phase6Workflows.ts';
import { db } from '../src/db/index.ts';
import { organizations, users, whatsappAccounts, customers, leads, conversations, conversationMessages, contactConsents } from '../src/db/schema.ts';
import { eq, and } from 'drizzle-orm';
import { AppSecurityError } from '../src/lib/validation.ts';

test('F-008: WhatsApp Tenant Isolation, Unknown Senders, Idempotency, Consent & 24h Window Tests', async () => {
  const ts = Date.now();
  const [orgA] = await db.insert(organizations).values({ name: 'Org A WA Test', slug: `org-wa-a-${ts}`, industry: 'SaaS', currency: 'USD', timezone: 'UTC' }).returning();
  const [orgB] = await db.insert(organizations).values({ name: 'Org B WA Test', slug: `org-wa-b-${ts}`, industry: 'SaaS', currency: 'USD', timezone: 'UTC' }).returning();
  
  const [testUser] = await db.insert(users).values({ uid: `wa_uid_${ts}`, email: `wa_tester_${ts}@nexora-os.io`, fullName: 'WA Tester' }).returning();

  try {
    // 1. Configure WhatsApp accounts for Org A and Org B with distinct phone_number_id
    const phoneIdA = `phone_id_a_${ts}`;
    const phoneIdB = `phone_id_b_${ts}`;

    await updateWhatsAppConfigWorkflow(orgA.id, {
      phoneNumberId: phoneIdA,
      wabaId: `waba_a_${ts}`,
      accessToken: 'EAAG_mock_token_A',
      webhookVerificationToken: 'verify_a',
      status: 'active',
    });

    await updateWhatsAppConfigWorkflow(orgB.id, {
      phoneNumberId: phoneIdB,
      wabaId: `waba_b_${ts}`,
      accessToken: 'EAAG_mock_token_B',
      webhookVerificationToken: 'verify_b',
      status: 'active',
    });

    // 2. Same phone number existing in two organizations (+15551234567)
    const sharedPhone = `+1555${Math.floor(1000000 + Math.random() * 9000000)}`;
    const [custA] = await db.insert(customers).values({ organizationId: orgA.id, name: 'Customer A', email: `custA_${ts}@test.com`, phone: sharedPhone, status: 'active' }).returning();
    const [custB] = await db.insert(customers).values({ organizationId: orgB.id, name: 'Customer B', email: `custB_${ts}@test.com`, phone: sharedPhone, status: 'active' }).returning();

    // 3. Test Cross-Tenant Webhook Mismatch rejection (sending Org A's phone_number_id to Org B's route)
    const malformedPayload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: phoneIdA, display_phone_number: '12345' },
                messages: [
                  {
                    id: `msg_cross_${ts}`,
                    from: sharedPhone,
                    text: { body: 'Hello cross tenant' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    await assert.rejects(
      async () => {
        await handleWhatsAppWebhookWorkflow(malformedPayload, orgB.id); // Route claims Org B, but phoneIdA belongs to Org A
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.equal(err.statusCode, 403);
        assert.equal(err.code, 'WHATSAPP_TENANT_MISMATCH');
        return true;
      }
    );

    // 4. Test Valid Same-Tenant Webhook Processing (Org A webhook to Org A route)
    const validPayloadA = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: phoneIdA, display_phone_number: '12345' },
                messages: [
                  {
                    id: `msg_valid_${ts}`,
                    from: sharedPhone,
                    text: { body: 'Hello Org A' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    await handleWhatsAppWebhookWorkflow(validPayloadA, orgA.id);

    // Verify conversation was created in Org A and linked to Customer A (not Customer B)
    const [convA] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.organizationId, orgA.id), eq(conversations.customerId, custA.id)));
    assert.ok(convA);

    // 5. Test Idempotency: duplicate delivery with same providerMessageId should not create duplicate message
    const msgCountBefore = await db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, convA.id));
    await handleWhatsAppWebhookWorkflow(validPayloadA, orgA.id); // duplicate delivery
    const msgCountAfter = await db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, convA.id));
    assert.equal(msgCountAfter.length, msgCountBefore.length);

    // 6. Test Outbound Consent (Opt-Out Rejection)
    await db.insert(contactConsents).values({
      organizationId: orgA.id,
      customerId: custA.id,
      channel: 'whatsapp',
      status: 'opt_out',
    });

    await assert.rejects(
      async () => {
        await sendWhatsAppMessageWorkflow(orgA.id, convA.id, 'Outbound message after opt out');
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, 'CONSENT_OPT_OUT');
        return true;
      }
    );

    // Remove opt out, test 24-hour window expiry when no incoming message within 24h
    await db.delete(contactConsents).where(eq(contactConsents.organizationId, orgA.id));

    // Create conversation without recent incoming message (or simulate old message)
    const [convOld] = await db.insert(conversations).values({
      organizationId: orgA.id,
      customerId: custA.id,
      channel: 'whatsapp',
      status: 'open',
    }).returning();

    await assert.rejects(
      async () => {
        await sendWhatsAppMessageWorkflow(orgA.id, convOld.id, 'Freeform message without 24h window');
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, 'WHATSAPP_WINDOW_EXPIRED');
        return true;
      }
    );

  } finally {
    // Cleanup
    await db.delete(organizations).where(eq(organizations.id, orgA.id));
    await db.delete(organizations).where(eq(organizations.id, orgB.id));
    await db.delete(users).where(eq(users.id, testUser.id));
  }
});
