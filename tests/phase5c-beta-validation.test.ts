/**
 * Phase 5C — Real Business Beta Testing & Deployment Validation Suite
 *
 * Verifies with disposable beta test data against the real Express app + PostgreSQL/PGlite DB:
 * 1. Production Deployment Validation (Cloudflare Pages + Render + Firebase Auth + Neon DB + CORS + PWA + Paid Checkout Disabled Gate)
 * 2. Real Business Onboarding (2 isolated beta organizations, business profile, trial activation, entitlement limits, team invite, role assignment, persistence across refresh/re-login)
 * 3. End-to-End Business Workflow Validation (all 12 core workflows: customer, lead, lead conversion, product & warehouse, stock adjustment, quotation, invoice, sales order & stock update, test payment recording, expense, employee & attendance, project & task, analytics & report export)
 * 4. Multi-Tenant Beta Isolation & RBAC (Org A vs Org B read/update/delete IDOR protection, team member permission boundaries, suspended organization restriction)
 * 5. Backup & Recovery Readiness & Legal/Customer Experience Verification
 */
import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import {
  employees,
  organizationMemberships,
  products,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import { resetRateLimitBucketsForTesting } from '../src/middleware/rateLimit.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import {
  evaluateBetaDeploymentReadiness,
  getLaunchLegalConfig,
  getLegalReviewChecklist,
  isPaidCheckoutEnabled,
} from '../src/config/launchConfig.ts';

let server: Server;
let baseUrl = '';

const RUN_TAG = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

const BETA_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'beta-owner-a': {
    uid: `beta_owner_a_${RUN_TAG}`,
    email: `owner.a.${RUN_TAG}@alpha-retail-beta.test`,
    name: 'Aarav Sharma (Org A Owner)',
  },
  'beta-employee-a': {
    uid: `beta_emp_a_${RUN_TAG}`,
    email: `emp.a.${RUN_TAG}@alpha-retail-beta.test`,
    name: 'Neha Verma (Org A Employee)',
  },
  'beta-owner-b': {
    uid: `beta_owner_b_${RUN_TAG}`,
    email: `owner.b.${RUN_TAG}@bravo-manufacturing-beta.test`,
    name: 'Rohan Patel (Org B Owner)',
  },
  'beta-super-admin': {
    uid: `beta_super_admin_${RUN_TAG}`,
    email: `nitesh.superadmin.${RUN_TAG}@nexora-beta.test`,
    name: 'Nexora Platform Super Admin',
  },
};

let ownerAUserId = 0;
let empAUserId = 0;
let ownerBUserId = 0;
let orgAId = 0;
let orgBId = 0;

// Disposable workflow entity IDs created in Organization A
let orgACustomerId = 0;
let orgALeadId = 0;
let orgAConvertedCustomerId = 0;
let orgAWarehouseId = 0;
let orgAProductId = 0;
let orgAQuotationId = 0;
let orgAInvoiceId = 0;
let orgAOrderId = 0;
let orgAExpenseId = 0;
let orgAEmployeeId = 0;
let orgAProjectId = 0;
let orgATaskId = 0;
let orgAInvitationId = 0;

// Disposable entity IDs created in Organization B (for cross-tenant isolation tests)
let orgBCustomerId = 0;
let orgBProductId = 0;
let orgBInvoiceId = 0;

async function betaApi(
  routePath: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = rawText;
  }

  return {
    status: res.status,
    headers: res.headers,
    data,
    rawText,
  };
}

before(async () => {
  process.env.NODE_ENV = 'test';
  await resetRateLimitBucketsForTesting();

  setTokenVerifierForTesting(async (token: string) => {
    const entry = BETA_TOKENS[token];
    if (!entry) {
      throw new Error('Invalid Firebase ID token');
    }
    return {
      uid: entry.uid,
      email: entry.email,
      name: entry.name,
    } as any;
  });

  const app = createApp();
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;

  const upsertBetaUser = async (tokenKey: string, isSuperAdmin = false) => {
    const t = BETA_TOKENS[tokenKey];
    const [row] = await db
      .insert(users)
      .values({
        uid: t.uid,
        email: t.email,
        fullName: t.name,
        isSuperAdmin,
        isSuspended: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          fullName: t.name,
          isSuperAdmin,
          isSuspended: false,
        },
      })
      .returning();
    return row.id;
  };

  ownerAUserId = await upsertBetaUser('beta-owner-a');
  empAUserId = await upsertBetaUser('beta-employee-a');
  ownerBUserId = await upsertBetaUser('beta-owner-b');
  await upsertBetaUser('beta-super-admin', true);
});

after(async () => {
  setTokenVerifierForTesting(null);
  delete process.env.ENABLE_PAID_CHECKOUT;
  delete process.env.CORS_ALLOWED_ORIGINS;
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1. PRODUCTION DEPLOYMENT VALIDATION (CLOUDFLARE PAGES, RENDER, CORS, PWA, ENV)
// ============================================================================

test('Phase 5C.1: Production deployment readiness evaluator, health endpoints, CORS policy, PWA artifacts, and disabled paid checkout gate', async () => {
  // 1a. /healthz and /readyz endpoints
  const healthRes = await betaApi('/healthz');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.data?.status, 'ok');

  const readyRes = await betaApi('/readyz');
  assert.equal(readyRes.status, 200);
  assert.ok(readyRes.data?.launchReadiness);

  // 1b. Paid checkout must default to FALSE in production when ENABLE_PAID_CHECKOUT is unset
  assert.equal(
    isPaidCheckoutEnabled({
      NODE_ENV: 'production',
      ENABLE_PAID_CHECKOUT: '',
      RAZORPAY_KEY_ID: 'rzp_live_123',
      RAZORPAY_KEY_SECRET: 'secret_123',
    }),
    false,
    'Paid checkout must remain disabled in production unless ENABLE_PAID_CHECKOUT=true is explicitly set'
  );
  assert.equal(
    isPaidCheckoutEnabled({
      NODE_ENV: 'production',
      ENABLE_PAID_CHECKOUT: 'false',
    }),
    false
  );
  assert.equal(
    isPaidCheckoutEnabled({
      NODE_ENV: 'production',
      ENABLE_PAID_CHECKOUT: 'true',
    }),
    true
  );

  // 1c. evaluateBetaDeploymentReadiness detects missing or unsafe production env configuration
  const incompleteEnvReport = evaluateBetaDeploymentReadiness({
    NODE_ENV: 'production',
    VITE_FIREBASE_API_KEY: '',
    VITE_API_BASE_URL: '',
    DATABASE_URL: '',
    DB_SSL: 'false',
    FIREBASE_PROJECT_ID: '',
    FIREBASE_SERVICE_ACCOUNT_JSON: '',
    CORS_ALLOWED_ORIGINS: '*',
    ENABLE_PAID_CHECKOUT: 'true',
  });
  assert.equal(incompleteEnvReport.readyForControlledBeta, false);
  assert.equal(incompleteEnvReport.paidCheckoutDisabled, false);
  assert.ok(
    incompleteEnvReport.checks.every(
      (c) => c.status === 'fail' || c.status === 'warn'
    )
  );

  // 1d. evaluateBetaDeploymentReadiness passes when all Cloudflare Pages + Render + Neon + Firebase env vars are properly configured and paid checkout is disabled
  const validBetaEnvReport = evaluateBetaDeploymentReadiness({
    NODE_ENV: 'production',
    VITE_FIREBASE_API_KEY: 'AIzaSyBetaValidationValidFormatKey123456',
    VITE_API_BASE_URL: 'https://nexora-business-ai-api.onrender.com',
    DATABASE_URL:
      'postgresql://neondb_owner:redacted@ep-calm-meadow-123456.us-east-2.aws.neon.tech/neondb?sslmode=require',
    DB_SSL: 'true',
    FIREBASE_PROJECT_ID: 'nexora-business-ai-28f3d',
    FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"nexora-business-ai-28f3d"}',
    CORS_ALLOWED_ORIGINS: 'https://nexora-business-ai.pages.dev',
    ENABLE_PAID_CHECKOUT: 'false',
  });
  assert.equal(validBetaEnvReport.readyForControlledBeta, true);
  assert.equal(validBetaEnvReport.paidCheckoutDisabled, true);
  assert.ok(validBetaEnvReport.checks.every((c) => c.status === 'pass'));

  // 1e. CORS allowlist allows https://nexora-business-ai.pages.dev and blocks unlisted origins
  process.env.CORS_ALLOWED_ORIGINS = 'https://nexora-business-ai.pages.dev';
  const allowedCorsRes = await betaApi('/api/me', {
    token: 'beta-owner-a',
    headers: { Origin: 'https://nexora-business-ai.pages.dev' },
  });
  assert.equal(allowedCorsRes.status, 200);
  assert.equal(
    allowedCorsRes.headers.get('access-control-allow-origin'),
    'https://nexora-business-ai.pages.dev'
  );

  const blockedCorsRes = await betaApi('/api/me', {
    token: 'beta-owner-a',
    headers: { Origin: 'https://malicious-site.example.org' },
  });
  assert.equal(blockedCorsRes.headers.get('access-control-allow-origin'), null);
  delete process.env.CORS_ALLOWED_ORIGINS;

  // 1f. Cloudflare Pages & PWA artifacts exist and are well-formed
  const rootDir = process.cwd();
  const redirectsContent = fs.readFileSync(path.join(rootDir, 'public', '_redirects'), 'utf8');
  assert.ok(redirectsContent.includes('/* /index.html 200'));

  const manifestRaw = fs.readFileSync(
    path.join(rootDir, 'public', 'manifest.webmanifest'),
    'utf8'
  );
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, 'NEXORA BUSINESS AI');
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);

  assert.ok(fs.existsSync(path.join(rootDir, 'public', 'sw.js')));
  assert.ok(fs.existsSync(path.join(rootDir, 'public', 'offline.html')));
});

// ============================================================================
// 2. REAL BUSINESS ONBOARDING (2 ISOLATED ORGANIZATIONS, TRIAL, INVITE, PERSISTENCE)
// ============================================================================

test('Phase 5C.2: Real business onboarding creates Organization A and Organization B, activates beta trial, invites team member, assigns role, and persists across re-login', async () => {
  // 2a. Owner A logs in and checks initial /api/me profile
  const initialMeA = await betaApi('/api/me', { token: 'beta-owner-a' });
  assert.equal(initialMeA.status, 200);
  assert.equal(initialMeA.data?.user?.email, BETA_TOKENS['beta-owner-a'].email);

  // 2b. Owner A creates Organization A with full business profile & trial activation
  const orgAName = `Alpha Retail Beta ${RUN_TAG}`;
  const createOrgARes = await betaApi('/api/organizations', {
    method: 'POST',
    token: 'beta-owner-a',
    headers: { 'Idempotency-Key': `beta-onboard-a-${RUN_TAG}` },
    body: {
      name: orgAName,
      industry: 'Retail & Distribution',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      businessAddress: '101 Residency Road, Bengaluru, KA 560025',
      taxId: '29AABCA1234F1Z5',
      contactEmail: 'founder@alpha-retail-beta.test',
      contactPhone: '+91 9845012345',
      startTrial: true,
    },
  });
  assert.equal(createOrgARes.status, 201);
  orgAId = createOrgARes.data.organization.id;
  assert.ok(orgAId > 0);
  assert.equal(createOrgARes.data.organization.name, orgAName);
  assert.equal(createOrgARes.data.organization.currency, 'INR');

  // Verify trial activation & entitlement limits
  const billingBundleA = await betaApi(`/api/organizations/${orgAId}/billing/bundle`, {
    token: 'beta-owner-a',
  });
  assert.equal(billingBundleA.status, 200);
  assert.equal(billingBundleA.data?.subscription?.status, 'trialing');
  assert.ok(billingBundleA.data?.subscription?.trialEnd);

  // 2c. Owner A invites a team member via /api/organizations/:orgId/team/invitations
  const inviteEmail = `invited.member.${RUN_TAG}@alpha-retail-beta.test`;
  const inviteRes = await betaApi(`/api/organizations/${orgAId}/team/invitations`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      email: inviteEmail,
      role: 'manager',
    },
  });
  assert.equal(inviteRes.status, 201);
  orgAInvitationId = inviteRes.data?.invitation?.id;
  assert.ok(orgAInvitationId > 0);
  assert.equal(inviteRes.data?.invitation?.email, inviteEmail);
  assert.equal(inviteRes.data?.invitation?.role, 'manager');

  // 2d. Attach Employee A to Organization A and verify role assignment & persistence across simulated logout/login (/api/me + /bundle)
  await db
    .insert(organizationMemberships)
    .values({
      organizationId: orgAId,
      userId: empAUserId,
      role: 'employee',
      status: 'active',
    })
    .onConflictDoNothing();

  const reloginMeA = await betaApi('/api/me', { token: 'beta-owner-a' });
  assert.equal(reloginMeA.status, 200);
  const foundOrgA = (reloginMeA.data?.workspaces || []).find(
    (w: any) => Number(w.organization?.id) === orgAId
  );
  assert.ok(foundOrgA, 'Organization A must persist after logout/re-login');
  assert.equal(foundOrgA.role, 'owner');

  const empMeA = await betaApi('/api/me', { token: 'beta-employee-a' });
  assert.equal(empMeA.status, 200);
  const empOrgMembership = (empMeA.data?.workspaces || []).find(
    (w: any) => Number(w.organization?.id) === orgAId
  );
  assert.ok(empOrgMembership, 'Employee A membership must persist after login');
  assert.equal(empOrgMembership.role, 'employee');

  // 2e. Owner B registers and creates Organization B (separate business tenant)
  const orgBName = `Bravo Manufacturing Beta ${RUN_TAG}`;
  const createOrgBRes = await betaApi('/api/organizations', {
    method: 'POST',
    token: 'beta-owner-b',
    headers: { 'Idempotency-Key': `beta-onboard-b-${RUN_TAG}` },
    body: {
      name: orgBName,
      industry: 'Industrial Manufacturing',
      currency: 'USD',
      timezone: 'UTC',
      businessAddress: '500 Industrial Parkway, Austin, TX 78701',
      contactEmail: 'ops@bravo-manufacturing-beta.test',
      startTrial: true,
    },
  });
  assert.equal(createOrgBRes.status, 201);
  orgBId = createOrgBRes.data.organization.id;
  assert.ok(orgBId > 0);
  assert.notEqual(orgAId, orgBId);
});

// ============================================================================
// 3. BUSINESS WORKFLOW VALIDATION (ALL 12 CORE WORKFLOWS WITH DISPOSABLE BETA DATA)
// ============================================================================

test('Phase 5C.3: All 12 core business workflows execute end-to-end with disposable beta data and persist across refresh/re-login', async () => {
  // Workflow 1: Customer creation
  const custRes = await betaApi(`/api/organizations/${orgAId}/customers`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      name: 'Kiran Desai',
      email: `kiran.desai.${RUN_TAG}@sunrise-traders.test`,
      phone: '+919880011223',
      company: 'Sunrise Traders Pvt Ltd',
      status: 'active',
    },
  });
  assert.equal(custRes.status, 201);
  orgACustomerId = custRes.data.customer.id;
  assert.ok(orgACustomerId > 0);

  // Workflow 2: Lead creation & Lead-to-Customer conversion
  const leadRes = await betaApi(`/api/organizations/${orgAId}/leads`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      title: 'Horizon Retail POS Rollout',
      contactName: 'Meera Krishnan',
      email: `meera.${RUN_TAG}@horizon-retail.test`,
      phone: '+919880044556',
      company: 'Horizon Retail Group',
      source: 'Referral',
      stage: 'qualified',
      estimatedValue: 48000,
    },
  });
  assert.equal(leadRes.status, 201);
  orgALeadId = leadRes.data.lead.id;
  assert.ok(orgALeadId > 0);

  const convertLeadRes = await betaApi(
    `/api/organizations/${orgAId}/leads/${orgALeadId}/convert`,
    {
      method: 'POST',
      token: 'beta-owner-a',
    }
  );
  assert.equal(convertLeadRes.status, 200);
  assert.equal(convertLeadRes.data.lead.stage, 'won');
  orgAConvertedCustomerId = convertLeadRes.data.customer.id;
  assert.ok(orgAConvertedCustomerId > 0);

  // Workflow 3: Warehouse & Product creation
  const whRes = await betaApi(`/api/organizations/${orgAId}/warehouses`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      name: 'Bengaluru Beta Hub',
      code: `WH-BETA-${RUN_TAG.slice(-5)}`,
      location: 'Bengaluru, KA',
      isPrimary: true,
    },
  });
  assert.equal(whRes.status, 201);
  orgAWarehouseId = whRes.data.warehouse.id;
  assert.ok(orgAWarehouseId > 0);

  const prodRes = await betaApi(`/api/organizations/${orgAId}/products`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      name: 'Smart Barcode Scanner S10',
      sku: `SKU-BETA-${RUN_TAG.slice(-6)}`,
      category: 'Hardware',
      purchasePrice: 1800,
      unitPrice: 3000,
      taxRate: 18,
      stockQuantity: 25,
      warehouseId: orgAWarehouseId,
      reorderLevel: 5,
    },
  });
  assert.equal(prodRes.status, 201);
  orgAProductId = prodRes.data.product.id;
  assert.equal(prodRes.data.product.stockQuantity, 25);

  // Workflow 4: Inventory stock adjustment (+10 units -> 35 total)
  const stockAdjRes = await betaApi(
    `/api/organizations/${orgAId}/products/${orgAProductId}/stock-adjustments`,
    {
      method: 'POST',
      token: 'beta-owner-a',
      body: {
        type: 'in',
        quantity: 10,
        warehouseId: orgAWarehouseId,
        reason: 'Beta cycle count restock addition',
      },
    }
  );
  assert.equal(stockAdjRes.status, 201);
  assert.equal(stockAdjRes.data.product.stockQuantity, 35);

  // Workflow 5: Quotation creation
  const quotRes = await betaApi(`/api/organizations/${orgAId}/quotations`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      customerId: orgACustomerId,
      clientName: 'Kiran Desai',
      status: 'sent',
      taxRate: 18,
      items: [
        {
          productId: orgAProductId,
          productName: 'Smart Barcode Scanner S10',
          description: 'Barcode scanner units for POS counters',
          quantity: 4,
          unitPrice: 3000,
          discountAmount: 0,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(quotRes.status, 201);
  orgAQuotationId = quotRes.data.quotation.id;
  assert.equal(quotRes.data.quotation.totalAmount, '14160.00');

  // Workflow 6: Sales Order creation & stock deduction (5 units -> stock becomes 35 - 5 = 30)
  const orderRes = await betaApi(`/api/organizations/${orgAId}/orders`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      customerId: orgACustomerId,
      customerName: 'Kiran Desai',
      warehouseId: orgAWarehouseId,
      status: 'confirmed',
      taxRate: 18,
      items: [
        {
          productId: orgAProductId,
          productName: 'Smart Barcode Scanner S10',
          quantity: 5,
          unitPrice: 3000,
          discountAmount: 0,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(orderRes.status, 201);
  orgAOrderId = orderRes.data.order.id;
  assert.equal(orderRes.data.order.totalAmount, '17700.00');

  const [prodAfterOrder] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, orgAProductId), eq(products.organizationId, orgAId)));
  assert.equal(
    prodAfterOrder.stockQuantity,
    30,
    'Confirmed sales order must deduct 5 units from product inventory'
  );

  // Workflow 7: Invoice generation
  const invRes = await betaApi(`/api/organizations/${orgAId}/invoices`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      customerId: orgACustomerId,
      customerName: 'Kiran Desai',
      orderId: orgAOrderId,
      status: 'sent',
      taxRate: 18,
      items: [
        {
          productId: orgAProductId,
          productName: 'Smart Barcode Scanner S10',
          description: '5x Smart Barcode Scanner S10',
          quantity: 5,
          unitPrice: 3000,
          discountAmount: 0,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(invRes.status, 201);
  orgAInvoiceId = invRes.data.invoice.id;
  assert.equal(invRes.data.invoice.totalAmount, '17700.00');
  assert.equal(invRes.data.invoice.balanceDue, '17700.00');

  // Workflow 8: Payment recording (test ledger payment recording + verify SaaS paid checkout is disabled when ENABLE_PAID_CHECKOUT=false)
  const paymentRes = await betaApi(
    `/api/organizations/${orgAId}/invoices/${orgAInvoiceId}/payments`,
    {
      method: 'POST',
      token: 'beta-owner-a',
      body: {
        amount: 17700,
        method: 'bank_transfer',
        reference: `BETA-TEST-PAY-${RUN_TAG}`,
      },
    }
  );
  assert.equal(paymentRes.status, 201);
  assert.equal(paymentRes.data.invoice.status, 'paid');
  assert.equal(paymentRes.data.invoice.balanceDue, '0.00');

  process.env.ENABLE_PAID_CHECKOUT = 'false';
  const liveCheckoutAttempt = await betaApi(
    `/api/organizations/${orgAId}/billing/checkout`,
    {
      method: 'POST',
      token: 'beta-owner-a',
      body: {
        planKey: 'professional',
        billingCycle: 'monthly',
      },
    }
  );
  assert.equal(liveCheckoutAttempt.status, 403);
  assert.equal(liveCheckoutAttempt.data?.code, 'PAYMENT_GATEWAY_DISABLED');
  delete process.env.ENABLE_PAID_CHECKOUT;

  // Workflow 9: Expense recording
  const expenseRes = await betaApi(`/api/organizations/${orgAId}/expenses`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      category: 'Logistics & Freight',
      vendor: 'BlueDart Express Logistics',
      amount: 2450,
      taxAmount: 441,
      status: 'paid',
      paymentMethod: 'Bank Transfer',
      referenceNumber: `EXP-BETA-${RUN_TAG}`,
      description: 'Beta hardware shipment freight charges',
    },
  });
  assert.equal(expenseRes.status, 201);
  orgAExpenseId = expenseRes.data.expense.id;
  assert.ok(orgAExpenseId > 0);

  // Workflow 10: Employee creation & Attendance check-in / check-out
  const [empRecord] = await db
    .insert(employees)
    .values({
      organizationId: orgAId,
      userId: empAUserId,
      employeeCode: `EMP-BETA-${RUN_TAG.slice(-5)}`,
      fullName: BETA_TOKENS['beta-employee-a'].name,
      email: BETA_TOKENS['beta-employee-a'].email,
      designation: 'Operations Specialist',
      employmentType: 'full_time',
      joiningDate: '2026-02-01',
      status: 'active',
      salary: '55000.00',
    })
    .returning();
  orgAEmployeeId = empRecord.id;
  assert.ok(orgAEmployeeId > 0);

  const checkInRes = await betaApi(`/api/organizations/${orgAId}/attendance/check-in`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      employeeId: orgAEmployeeId,
      location: 'Bengaluru HQ Office',
    },
  });
  assert.equal(checkInRes.status, 201);
  assert.equal(checkInRes.data?.attendance?.employeeId, orgAEmployeeId);

  const checkOutRes = await betaApi(`/api/organizations/${orgAId}/attendance/check-out`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      employeeId: orgAEmployeeId,
      location: 'Bengaluru HQ Office',
    },
  });
  assert.equal(checkOutRes.status, 200);
  assert.ok(checkOutRes.data?.attendance?.checkOut);

  // Workflow 11: Project & Task creation
  const projRes = await betaApi(`/api/organizations/${orgAId}/projects`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      name: 'Beta Store Launch Rollout',
      description: 'Setup POS terminals and barcode scanners across 3 retail branches',
      clientName: 'Sunrise Traders Pvt Ltd',
      status: 'active',
      priority: 'high',
      budget: 120000,
    },
  });
  assert.equal(projRes.status, 201);
  orgAProjectId = projRes.data.project.id;
  assert.ok(orgAProjectId > 0);

  const taskRes = await betaApi(`/api/organizations/${orgAId}/tasks`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      title: 'Calibrate 5 Smart Barcode Scanners',
      description: 'Verify SKU scanning latency and GST invoice printing',
      projectId: orgAProjectId,
      status: 'in_progress',
      priority: 'high',
    },
  });
  assert.equal(taskRes.status, 201);
  orgATaskId = taskRes.data.task.id;
  assert.ok(orgATaskId > 0);

  // Workflow 12: Analytics & Report export + Persistence check across fresh bundle fetch
  const reportPreviewRes = await betaApi(`/api/organizations/${orgAId}/reports/preview`, {
    method: 'POST',
    token: 'beta-owner-a',
    body: {
      reportType: 'sales',
    },
  });
  assert.equal(reportPreviewRes.status, 200);
  assert.equal(reportPreviewRes.data?.result?.reportType, 'sales');

  const reportExportRes = await betaApi(
    `/api/organizations/${orgAId}/reports/export?reportType=sales&format=csv`,
    {
      method: 'GET',
      token: 'beta-owner-a',
    }
  );
  assert.equal(reportExportRes.status, 200);
  assert.ok(
    String(reportExportRes.headers.get('content-type') || '').includes('text/csv')
  );
  assert.ok(reportExportRes.rawText.length > 0);

  // Verify persistence across page refresh / re-login by loading workspace bundle
  const bundleRes = await betaApi(`/api/organizations/${orgAId}/bundle`, {
    token: 'beta-owner-a',
  });
  assert.equal(bundleRes.status, 200);
  assert.ok(
    bundleRes.data.customers.some((c: any) => Number(c.id) === orgACustomerId),
    'Customer must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.customers.some((c: any) => Number(c.id) === orgAConvertedCustomerId),
    'Converted lead customer must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.products.some((p: any) => Number(p.id) === orgAProductId),
    'Product must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.quotations.some((q: any) => Number(q.id) === orgAQuotationId),
    'Quotation must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.orders.some((o: any) => Number(o.id) === orgAOrderId),
    'Sales Order must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.invoices.some(
      (i: any) => Number(i.id) === orgAInvoiceId && i.status === 'paid'
    ),
    'Paid Invoice must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.expenses.some((e: any) => Number(e.id) === orgAExpenseId),
    'Expense must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.projects.some((pr: any) => Number(pr.id) === orgAProjectId),
    'Project must persist in workspace bundle'
  );
  assert.ok(
    bundleRes.data.tasks.some((t: any) => Number(t.id) === orgATaskId),
    'Task must persist in workspace bundle'
  );
});

// ============================================================================
// 4. MULTI-TENANT BETA TEST (ORG A VS ORG B ISOLATION, RBAC, SUSPENDED TENANT)
// ============================================================================

test('Phase 5C.4: Multi-tenant isolation between Organization A and Organization B, team RBAC boundaries, and suspended organization restrictions', async () => {
  // Seed disposable records in Organization B so we can test bidirectional cross-tenant isolation
  const custBRes = await betaApi(`/api/organizations/${orgBId}/customers`, {
    method: 'POST',
    token: 'beta-owner-b',
    body: {
      name: 'Apex Industrial Corp',
      email: `apex.${RUN_TAG}@bravo-client.test`,
      phone: '+15125550199',
      company: 'Apex Industrial Corp',
      status: 'active',
    },
  });
  assert.equal(custBRes.status, 201);
  orgBCustomerId = custBRes.data.customer.id;

  const prodBRes = await betaApi(`/api/organizations/${orgBId}/products`, {
    method: 'POST',
    token: 'beta-owner-b',
    body: {
      name: 'CNC Precision Valve V8',
      sku: `VALVE-B-${RUN_TAG.slice(-6)}`,
      category: 'Industrial',
      purchasePrice: 250,
      unitPrice: 450,
      taxRate: 10,
      stockQuantity: 40,
      reorderLevel: 8,
    },
  });
  assert.equal(prodBRes.status, 201);
  orgBProductId = prodBRes.data.product.id;

  const invBRes = await betaApi(`/api/organizations/${orgBId}/invoices`, {
    method: 'POST',
    token: 'beta-owner-b',
    body: {
      customerId: orgBCustomerId,
      customerName: 'Apex Industrial Corp',
      status: 'sent',
      taxRate: 10,
      items: [
        {
          productId: orgBProductId,
          productName: 'CNC Precision Valve V8',
          quantity: 2,
          unitPrice: 450,
          discountAmount: 0,
          taxRate: 10,
        },
      ],
    },
  });
  assert.equal(invBRes.status, 201);
  orgBInvoiceId = invBRes.data.invoice.id;

  // 4a. Organization A cannot read Organization B data (and vice versa)
  const orgAReadOrgBBundle = await betaApi(`/api/organizations/${orgBId}/bundle`, {
    token: 'beta-owner-a',
  });
  assert.equal(orgAReadOrgBBundle.status, 403);

  const orgAReadOrgBProjects = await betaApi(`/api/organizations/${orgBId}/projects`, {
    token: 'beta-owner-a',
  });
  assert.equal(orgAReadOrgBProjects.status, 403);

  const orgAReadOrgBReports = await betaApi(
    `/api/organizations/${orgBId}/reports/export?reportType=sales&format=csv`,
    {
      token: 'beta-owner-a',
    }
  );
  assert.equal(orgAReadOrgBReports.status, 403);

  // Verify Org A's bundle never contains Org B's customer, product, or invoice
  const orgABundleCheck = await betaApi(`/api/organizations/${orgAId}/bundle`, {
    token: 'beta-owner-a',
  });
  assert.equal(orgABundleCheck.status, 200);
  assert.ok(
    !orgABundleCheck.data.customers.some((c: any) => Number(c.id) === orgBCustomerId),
    'Org A bundle must never leak Org B customers'
  );
  assert.ok(
    !orgABundleCheck.data.products.some((p: any) => Number(p.id) === orgBProductId),
    'Org A bundle must never leak Org B products'
  );
  assert.ok(
    !orgABundleCheck.data.invoices.some((i: any) => Number(i.id) === orgBInvoiceId),
    'Org A bundle must never leak Org B invoices'
  );

  // 4b. Organization A cannot update or delete Organization B data — both direct orgB path and cross-tenant IDOR via orgA path
  const directCrossOrgUpdate = await betaApi(
    `/api/organizations/${orgBId}/products/${orgBProductId}`,
    {
      method: 'PUT',
      token: 'beta-owner-a',
      body: { name: 'Tampered By Org A', unitPrice: 1 },
    }
  );
  assert.equal(directCrossOrgUpdate.status, 403);

  // Cross-tenant IDOR: Owner A passes their own orgAId in URL but targets Org B's product/invoice IDs
  const idorStockAdjust = await betaApi(
    `/api/organizations/${orgAId}/products/${orgBProductId}/stock-adjustments`,
    {
      method: 'POST',
      token: 'beta-owner-a',
      body: {
        type: 'out',
        quantity: 5,
        reason: 'Cross-tenant IDOR attempt against Org B product',
      },
    }
  );
  assert.ok(
    [403, 404].includes(idorStockAdjust.status),
    `Expected 403 or 404 on cross-tenant product IDOR, got ${idorStockAdjust.status}`
  );

  const idorInvoicePayment = await betaApi(
    `/api/organizations/${orgAId}/invoices/${orgBInvoiceId}/payments`,
    {
      method: 'POST',
      token: 'beta-owner-a',
      body: {
        amount: 100,
        method: 'cash',
        reference: 'IDOR-PAY',
      },
    }
  );
  assert.ok(
    [403, 404].includes(idorInvoicePayment.status),
    `Expected 403 or 404 on cross-tenant invoice payment IDOR, got ${idorInvoicePayment.status}`
  );

  const idorInvoiceStatus = await betaApi(
    `/api/organizations/${orgAId}/invoices/${orgBInvoiceId}/status`,
    {
      method: 'PATCH',
      token: 'beta-owner-a',
      body: { status: 'cancelled' },
    }
  );
  assert.ok(
    [403, 404].includes(idorInvoiceStatus.status),
    `Expected 403 or 404 on cross-tenant invoice status IDOR, got ${idorInvoiceStatus.status}`
  );

  // 4c. Team members cannot exceed assigned permissions (Employee A cannot invite users, modify org settings, or manage billing)
  const empInviteAttempt = await betaApi(`/api/organizations/${orgAId}/team/invitations`, {
    method: 'POST',
    token: 'beta-employee-a',
    body: {
      email: `unauthorized.invite.${RUN_TAG}@alpha-retail-beta.test`,
      role: 'admin',
    },
  });
  assert.equal(empInviteAttempt.status, 403);

  const empSettingsAttempt = await betaApi(`/api/organizations/${orgAId}/settings`, {
    method: 'PATCH',
    token: 'beta-employee-a',
    body: { name: 'Employee Unauthorized Rename' },
  });
  assert.equal(empSettingsAttempt.status, 403);

  const empCancelSubAttempt = await betaApi(`/api/organizations/${orgAId}/billing/cancel`, {
    method: 'POST',
    token: 'beta-employee-a',
    body: { reason: 'Employee attempting to cancel org subscription' },
  });
  assert.equal(empCancelSubAttempt.status, 403);

  // 4d. Suspended organizations cannot perform restricted actions
  const suspendOrgBRes = await betaApi(
    `/api/super-admin/platform/organizations/${orgBId}/suspension`,
    {
      method: 'POST',
      token: 'beta-super-admin',
      body: {
        isSuspended: true,
        reason: 'Controlled beta compliance review hold',
      },
    }
  );
  assert.equal(suspendOrgBRes.status, 200);
  assert.equal(suspendOrgBRes.data?.organization?.isSuspended, true);

  const suspendedOrgBCustomerCreate = await betaApi(
    `/api/organizations/${orgBId}/customers`,
    {
      method: 'POST',
      token: 'beta-owner-b',
      body: {
        name: 'Blocked Customer While Suspended',
        email: `blocked.${RUN_TAG}@bravo.test`,
      },
    }
  );
  assert.equal(suspendedOrgBCustomerCreate.status, 403);
  assert.ok(
    String(suspendedOrgBCustomerCreate.data?.error || '').includes('Organization suspended')
  );

  const suspendedOrgBBundleRead = await betaApi(`/api/organizations/${orgBId}/bundle`, {
    token: 'beta-owner-b',
  });
  assert.equal(suspendedOrgBBundleRead.status, 403);

  // Unsuspend Organization B after verification
  const unsuspendOrgBRes = await betaApi(
    `/api/super-admin/platform/organizations/${orgBId}/suspension`,
    {
      method: 'POST',
      token: 'beta-super-admin',
      body: {
        isSuspended: false,
        reason: 'Compliance hold cleared',
      },
    }
  );
  assert.equal(unsuspendOrgBRes.status, 200);
  assert.equal(unsuspendOrgBRes.data?.organization?.isSuspended, false);
});

// ============================================================================
// 5. BACKUP, RECOVERY & CUSTOMER EXPERIENCE / LEGAL READINESS VERIFICATION
// ============================================================================

test('Phase 5C.5: Backup/PITR runbook, read-only archive verifier script, and legal/customer experience configuration are verified', async () => {
  const rootDir = process.cwd();

  // 5a. Verify non-destructive backup verification script exists and covers all required tenant & platform tables
  const backupScript = fs.readFileSync(
    path.join(rootDir, 'scripts', 'verify-backup-archive.sh'),
    'utf8'
  );
  for (const requiredTable of [
    'organizations',
    'users',
    'organization_memberships',
    'subscriptions',
    'audit_logs',
    'rate_limit_buckets',
    'idempotency_keys',
    'account_deletion_requests',
  ]) {
    assert.ok(
      backupScript.includes(`"${requiredTable}"`),
      `scripts/verify-backup-archive.sh must verify table ${requiredTable}`
    );
  }

  // 5b. Verify docs/DEPLOYMENT_OPERATIONS.md documents Neon PITR, pg_dump, isolated branch restore, recovery checklist, and rollback procedure
  const opsDoc = fs.readFileSync(
    path.join(rootDir, 'docs', 'DEPLOYMENT_OPERATIONS.md'),
    'utf8'
  );
  assert.ok(opsDoc.includes('Point-in-Time Recovery (PITR)'));
  assert.ok(opsDoc.includes('pg_dump --format=custom'));
  assert.ok(opsDoc.includes('scripts/verify-backup-archive.sh'));
  assert.ok(opsDoc.includes('ISOLATED_BRANCH_DATABASE_URL'));
  assert.ok(opsDoc.includes('Operational Incident & Rollback Procedure'));

  // 5c. Verify legal review checklist accurately identifies placeholder fields requiring professional legal counsel review before commercial launch
  const defaultChecklist = getLegalReviewChecklist(getLaunchLegalConfig());
  assert.equal(defaultChecklist.length, 4);
  const entityItem = defaultChecklist.find((i) => i.field === 'legalEntityName');
  const jurisdictionItem = defaultChecklist.find((i) => i.field === 'jurisdiction');
  assert.ok(entityItem?.isPlaceholder);
  assert.equal(entityItem?.requiresProfessionalLegalReview, true);
  assert.ok(jurisdictionItem?.isPlaceholder);
  assert.equal(jurisdictionItem?.requiresProfessionalLegalReview, true);
});
