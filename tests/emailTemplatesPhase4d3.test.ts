import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  emailTemplates,
  organizationMemberships,
  organizations,
  rolesPermissions,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import {
  buildIsolatedPreviewDocument,
  interpolateSafeEmailTemplate,
  sanitizeEmailInlineStyle,
  sanitizeEmailTemplateHtml,
  sanitizeEmailTemplateText,
  sanitizeEmailUrl,
  validateEmailTemplateVariables,
} from '../src/lib/emailTemplates.ts';
import { assertNoForbiddenEmailTemplatePayloadFields } from '../src/db/emailTemplatesWorkflows.ts';
import { executeControlledAction } from '../src/db/phase7AutomationEngine.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { EmailTemplatesView } from '../src/components/modules/EmailTemplatesView.tsx';
import { MarketingModuleView } from '../src/components/modules/MarketingModuleView.tsx';

let server: Server;
let baseUrl = '';

const TOKENS = {
  ownerA: 'phase4d3-owner-a-token',
  managerA: 'phase4d3-manager-a-token',
  employeeA: 'phase4d3-employee-a-token',
  ownerB: 'phase4d3-owner-b-token',
} as const;

const TEST_USERS: Record<
  string,
  { uid: string; email: string; email_verified: boolean; name: string }
> = {
  [TOKENS.ownerA]: {
    uid: 'phase4d3-owner-a-uid',
    email: 'owner.a@nexora-phase4d3.test',
    email_verified: true,
    name: 'Phase4D3 Owner A',
  },
  [TOKENS.managerA]: {
    uid: 'phase4d3-manager-a-uid',
    email: 'manager.a@nexora-phase4d3.test',
    email_verified: true,
    name: 'Phase4D3 Manager A',
  },
  [TOKENS.employeeA]: {
    uid: 'phase4d3-employee-a-uid',
    email: 'employee.a@nexora-phase4d3.test',
    email_verified: true,
    name: 'Phase4D3 Employee A',
  },
  [TOKENS.ownerB]: {
    uid: 'phase4d3-owner-b-uid',
    email: 'owner.b@nexora-phase4d3.test',
    email_verified: true,
    name: 'Phase4D3 Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAUserId = 0;
let managerAUserId = 0;
let employeeAUserId = 0;
let ownerBUserId = 0;

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function apiJson<T = any>(
  pathUrl: string,
  options: { method?: string; token?: string; body?: any } = {}
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method: options.method || 'GET',
    headers: options.token
      ? authHeaders(options.token)
      : { 'Content-Type': 'application/json' },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'marketing-campaigns',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: null,
    userProfile: {
      id: 900,
      uid: 'uid-owner',
      email: 'owner@acme.io',
      fullName: 'Workspace Owner',
      isSuperAdmin: false,
    },
    workspaces: [],
    activeOrg: {
      id: 10,
      name: 'Acme Commercial Ltd',
      slug: 'acme-commercial',
      industry: 'Enterprise Software',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'enterprise',
      createdAt: '2026-01-01T00:00:00Z',
    },
    switchOrganization: () => {},
    actualRole: 'owner',
    effectiveRole: 'owner',
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle: {
      organization: { id: 10, name: 'Acme Commercial Ltd' },
      permissions: [
        { role: 'owner', moduleKey: 'marketing-campaigns', canView: true, canCreate: true, canEdit: true, canDelete: true },
        { role: 'manager', moduleKey: 'marketing-campaigns', canView: true, canCreate: false, canEdit: false, canDelete: false },
        { role: 'employee', moduleKey: 'marketing-campaigns', canView: false, canCreate: false, canEdit: false, canDelete: false },
      ],
      emailTemplates: [
        {
          id: 1,
          organizationId: 10,
          name: 'Welcome Digest',
          subject: 'Welcome {{name}}',
          bodyHtml: '<p>Hello {{name}}</p><script>alert(1)</script>',
          category: 'campaign',
          createdAt: '2026-11-15T10:00:00Z',
        },
        {
          id: 2,
          organizationId: 99,
          name: 'Foreign Secret Template',
          subject: 'Foreign Secret',
          bodyHtml: '<p>Foreign leak</p>',
          category: 'campaign',
        },
      ],
      campaigns: [],
      marketingSegments: [],
      leads: [],
      customers: [],
      members: [],
      auditLogs: [],
    } as any,
    loading: false,
    error: null,
    sampleMode: false,
    setSampleMode: () => {},
    refreshWorkspace: async () => {},
    signInWithGoogle: async () => {},
    signInWithEmail: async () => {},
    registerWithEmail: async () => {},
    sendPasswordReset: async () => {},
    enterWorkspaceSandbox: async () => {},
    logoutWorkspace: async () => {},
    createOrganization: async () => {},
    createRecord: async () => {},
    updateOrgSettings: async () => {},
    apiRequest: async <T = any>() => ({ templates: [] } as T),
    joinWorkspaceWithToken: async () => {},
    formatCurrency: (val: number | string) => `$${Number(val || 0).toFixed(2)}`,
    ...overrides,
  };
}

before(async () => {
  process.env.NODE_ENV = 'test';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_USERS[token];
    if (!mapped) {
      throw new Error('Invalid Firebase ID token');
    }
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  const meOwnerA = await apiJson('/api/me', { token: TOKENS.ownerA });
  assert.equal(meOwnerA.status, 200);
  orgAId = meOwnerA.data.workspaces[0].organization.id;
  ownerAUserId = meOwnerA.data.user.id;

  const meOwnerB = await apiJson('/api/me', { token: TOKENS.ownerB });
  assert.equal(meOwnerB.status, 200);
  orgBId = meOwnerB.data.workspaces[0].organization.id;
  ownerBUserId = meOwnerB.data.user.id;

  for (const [token, role] of [
    [TOKENS.managerA, 'manager'],
    [TOKENS.employeeA, 'employee'],
  ] as const) {
    const res = await apiJson('/api/me', { token });
    assert.equal(res.status, 200);
    const uid = res.data.user.id;
    if (token === TOKENS.managerA) managerAUserId = uid;
    if (token === TOKENS.employeeA) employeeAUserId = uid;
    await db.insert(organizationMemberships).values({
      organizationId: orgAId,
      userId: uid,
      role,
      status: 'active',
    });
  }
});

after(async () => {
  const createdUserIds = [
    ownerAUserId,
    managerAUserId,
    employeeAUserId,
    ownerBUserId,
  ].filter((id) => id > 0);
  const createdOrgIds = [orgAId, orgBId].filter((id) => id > 0);

  if (createdUserIds.length > 0) {
    const memberships = await db
      .select({ orgId: organizationMemberships.organizationId })
      .from(organizationMemberships)
      .where(inArray(organizationMemberships.userId, createdUserIds));
    for (const m of memberships) {
      if (!createdOrgIds.includes(m.orgId)) {
        createdOrgIds.push(m.orgId);
      }
    }
  }

  if (createdOrgIds.length > 0) {
    await db.delete(emailTemplates).where(inArray(emailTemplates.organizationId, createdOrgIds));
    await db.delete(auditLogs).where(inArray(auditLogs.organizationId, createdOrgIds));
    await db
      .delete(rolesPermissions)
      .where(inArray(rolesPermissions.organizationId, createdOrgIds));
    await db.delete(subscriptions).where(inArray(subscriptions.organizationId, createdOrgIds));
    await db
      .delete(organizationMemberships)
      .where(inArray(organizationMemberships.organizationId, createdOrgIds));
    await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
  }

  if (createdUserIds.length > 0) {
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }

  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Strips script tags, nested/obfuscated script payloads, SVG, iframe, object, embed, form, and style blocks', () => {
  const dirty = [
    '<h1>Hello {{name}}</h1>',
    '<script>alert(1)</script>',
    '<ScRiPt src="https://evil.test/xss.js"></sCrIpT>',
    '<scr<script>ipt>alert(2)</script>',
    '<svg/onload=alert(3)><circle /></svg>',
    '<iframe src="https://evil.test" srcdoc="<script>alert(4)</script>"></iframe>',
    '<object data="https://evil.test/a.swf"></object>',
    '<embed src="https://evil.test/a.swf" />',
    '<form action="https://evil.test/steal"><input type="text" /><button>Go</button></form>',
    '<style>body{background:url(javascript:alert(5))}</style>',
    '<!--[if gte mso 9]><script>alert(6)</script><![endif]-->',
    '<p>Safe body text &amp; summary</p>',
  ].join('\n');

  const clean = sanitizeEmailTemplateHtml(dirty);
  assert.ok(clean.includes('<h1>Hello {{name}}</h1>'));
  assert.ok(clean.includes('<p>Safe body text &amp; summary</p>'));
  assert.equal(/<script/i.test(clean), false);
  assert.equal(/<svg/i.test(clean), false);
  assert.equal(/<iframe/i.test(clean), false);
  assert.equal(/<object/i.test(clean), false);
  assert.equal(/<embed/i.test(clean), false);
  assert.equal(/<form/i.test(clean), false);
  assert.equal(/<input/i.test(clean), false);
  assert.equal(/<style/i.test(clean), false);
  assert.equal(/alert\(/i.test(clean), false);

  // Idempotency check (re-sanitizing clean output yields exact same string)
  assert.equal(sanitizeEmailTemplateHtml(clean), clean);
});

test('2. Strips inline event handlers (onerror, onclick, onload, onmouseover) and active attributes', () => {
  const dirty = [
    '<p onclick="alert(1)" onmouseover="fetch(\'https://evil.test\')" id="x" class="evil">Click</p>',
    '<a href="https://nexora.example/docs" onclick="alert(2)" ping="https://evil.test" title="<b>Docs</b>">Open Docs</a>',
    '<img src="https://cdn.nexora.example/logo.png" onerror="alert(3)" onload="alert(4)" alt="Logo" width="120" />',
  ].join('\n');

  const clean = sanitizeEmailTemplateHtml(dirty);
  assert.equal(/on[a-z]+=/i.test(clean), false);
  assert.equal(/ping=/i.test(clean), false);
  assert.equal(/id=/i.test(clean), false);
  assert.equal(/class=/i.test(clean), false);
  assert.ok(clean.includes('<p>Click</p>'));
  assert.ok(clean.includes('href="https://nexora.example/docs"'));
  assert.ok(clean.includes('target="_blank"'));
  assert.ok(clean.includes('rel="noopener noreferrer"'));
  assert.ok(clean.includes('src="https://cdn.nexora.example/logo.png"'));
});

test('3. Blocks javascript:, vbscript:, entity-encoded, whitespace-split, and data: URLs while allowing safe URLs', () => {
  assert.equal(sanitizeEmailUrl('javascript:alert(1)', 'href'), null);
  assert.equal(sanitizeEmailUrl('&#106;&#97;vascript:alert(1)', 'href'), null);
  assert.equal(sanitizeEmailUrl('java\tscript:alert(1)', 'href'), null);
  assert.equal(sanitizeEmailUrl('vbscript:msgbox(1)', 'href'), null);
  assert.equal(sanitizeEmailUrl('data:text/html,<script>alert(1)</script>', 'href'), null);
  assert.equal(sanitizeEmailUrl('data:image/svg+xml,<svg onload=alert(1)>', 'src'), null);
  assert.equal(sanitizeEmailUrl('data:image/png;base64,iVBOR', 'src'), null);
  assert.equal(sanitizeEmailUrl('//evil.test/phish', 'href'), null);

  assert.equal(sanitizeEmailUrl('https://portal.nexora.example/pay?a=1&b=2', 'href'), 'https://portal.nexora.example/pay?a=1&b=2');
  assert.equal(sanitizeEmailUrl('mailto:billing@nexora.example', 'href'), 'mailto:billing@nexora.example');
  assert.equal(sanitizeEmailUrl('#details', 'href'), '#details');
  assert.equal(sanitizeEmailUrl('https://cdn.nexora.example/logo.png', 'src'), 'https://cdn.nexora.example/logo.png');

  const html = [
    '<a href="jav&#x09;ascript:alert(1)">Bad Link</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD4=">Data Link</a>',
    '<img src="data:image/png;base64,AAAA" alt="Inline Data Img" />',
    '<img src="https://cdn.nexora.example/ok.png" alt="Valid Img" />',
  ].join('\n');

  const clean = sanitizeEmailTemplateHtml(html);
  assert.equal(/javascript:/i.test(clean), false);
  assert.equal(/data:/i.test(clean), false);
  assert.equal(clean.includes('Inline Data Img'), false);
  assert.ok(clean.includes('<img src="https://cdn.nexora.example/ok.png" alt="Valid Img" />'));
});

test('4. Validates inline CSS safely and rejects CSS url()/expression()/javascript payloads', () => {
  assert.equal(
    sanitizeEmailInlineStyle('color: #1e293b; text-align: center; font-size: 14px'),
    'color: #1e293b; text-align: center; font-size: 14px'
  );
  assert.equal(
    sanitizeEmailInlineStyle('background-image: url(javascript:alert(1)); color: red; width: expression(alert(1))'),
    'color: red'
  );
  assert.equal(sanitizeEmailInlineStyle('behavior: url(xss.htc)'), null);
});

test('5. Validates template variables strictly and HTML-escapes dynamic variable values during interpolation', () => {
  const validCheck = validateEmailTemplateVariables(
    'Invoice {{invoiceNumber}} for {{company}}',
    '<p>Hi {{name}}, view at <a href="{{ctaUrl}}">Portal</a></p>'
  );
  assert.equal(validCheck.valid, true);
  assert.deepEqual(validCheck.variables, ['invoiceNumber', 'company', 'name', 'ctaUrl']);

  const badProto = validateEmailTemplateVariables('Hi {{__proto__}}', '<p>{{constructor}}</p>');
  assert.equal(badProto.valid, false);
  assert.ok(badProto.invalidExpressions.includes('{{__proto__}}'));
  assert.ok(badProto.invalidExpressions.includes('{{constructor}}'));

  const badUnknown = validateEmailTemplateVariables('Hi {{evil_expr}}', '<p>{{1 + 1}}</p>');
  assert.equal(badUnknown.valid, false);

  const rendered = interpolateSafeEmailTemplate({
    subject: 'Welcome {{name}} <b>Ignored</b>',
    bodyHtml:
      '<p>Hello {{name}}, invoice {{invoiceNumber}}</p><p><a href="{{ctaUrl}}">Open</a></p><img src="{{logoUrl}}" alt="{{company}}" />',
    variables: {
      name: '<script>alert("xss")</script>',
      invoiceNumber: 'INV-9001',
      ctaUrl: 'javascript:alert(1)',
      logoUrl: 'data:text/html,<script>alert(1)</script>',
      company: 'Acme "Org" <Test>',
    },
    fallbackToSamples: false,
  });

  assert.equal(rendered.subject, 'Welcome alert("xss") Ignored');
  assert.ok(rendered.html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.equal(/<script>/i.test(rendered.html), false);
  assert.equal(/javascript:/i.test(rendered.html), false);
  assert.equal(/data:/i.test(rendered.html), false);
  assert.ok(rendered.html.includes('href="#blocked-unsafe-url"'));
  assert.ok(rendered.blockedExpressions.some((b) => b.includes('href:')));
  assert.ok(rendered.blockedExpressions.some((b) => b.includes('src:')));
  assert.ok(rendered.previewDocumentHtml.includes("default-src 'none'"));
});

test('6. Rejects forbidden client-supplied fields on email template payloads', () => {
  for (const field of [
    'organizationId',
    'organization_id',
    'orgId',
    'id',
    'createdBy',
    'role',
    'permissions',
    'isSuperAdmin',
    'createdAt',
    'updatedAt',
  ]) {
    assert.throws(
      () => assertNoForbiddenEmailTemplatePayloadFields({ name: 'Test', [field]: 999 }),
      (err: any) => err?.statusCode === 400 && err?.code === 'FORBIDDEN_PAYLOAD_FIELD'
    );
  }
});

test('7. Enforces HTTP authentication, strict parameter validation, and cross-tenant isolation', async () => {
  // Unauthenticated -> 401
  const unauth = await apiJson(`/api/organizations/${orgAId}/email-templates`);
  assert.equal(unauth.status, 401);

  // Invalid orgId & templateId -> 400
  assert.equal(
    (await apiJson(`/api/organizations/abc/email-templates`, { token: TOKENS.ownerA })).status,
    400
  );
  assert.equal(
    (await apiJson(`/api/organizations/0/email-templates`, { token: TOKENS.ownerA })).status,
    400
  );
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/email-templates/1abc`, { token: TOKENS.ownerA })).status,
    400
  );

  // Cross-tenant access -> Owner B denied on Org A
  const crossList = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    token: TOKENS.ownerB,
  });
  assert.equal(crossList.status, 403);
});

test('8. Persists sanitized HTML on POST/PUT, blocks XSS payloads, supports search/pagination/detail/preview/delete & audit logs', async () => {
  // Reject invalid category
  const badCat = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      name: 'Invalid Category Test',
      subject: 'Hello {{name}}',
      bodyHtml: '<p>Hello</p>',
      category: 'admin-root',
    },
  });
  assert.equal(badCat.status, 400);

  // Reject pure-XSS body that leaves empty HTML after sanitization
  const pureXss = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      name: 'Pure XSS Probe',
      subject: 'Alert',
      bodyHtml: '<script>alert(1)</script><iframe src="https://evil.test"></iframe>',
      category: 'transactional',
    },
  });
  assert.equal(pureXss.status, 400);

  // Reject unsupported variable expression
  const badVar = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      name: 'Bad Var Probe',
      subject: 'Hello {{constructor}}',
      bodyHtml: '<p>Body</p>',
      category: 'transactional',
    },
  });
  assert.equal(badVar.status, 400);

  // Reject client organizationId spoofing
  const spoofOrg = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      organizationId: orgBId,
      name: 'Spoof Org',
      subject: 'Hello',
      bodyHtml: '<p>Body</p>',
    },
  });
  assert.equal(spoofOrg.status, 400);

  // Create valid template mixed with unsafe XSS payloads -> saved cleanly sanitized
  const created = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      name: '<b>Q4 Renewal Notice</b>',
      subject: 'Invoice {{invoiceNumber}} ready <script>alert(1)</script>',
      bodyHtml:
        '<h2>Hello {{name}}</h2><script>alert(1)</script><p onclick="steal()">Amount: {{amount}}</p><a href="{{ctaUrl}}" onclick="bad()">Pay Now</a><a href="javascript:alert(2)">Bad</a><img src="data:text/html,<script>1</script>" />',
      category: 'financial',
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.sanitizedChanged, true);
  const tpl = created.data.template;
  assert.equal(tpl.name, 'Q4 Renewal Notice');
  assert.equal(tpl.subject, 'Invoice {{invoiceNumber}} ready alert(1)');
  assert.equal(tpl.category, 'financial');
  assert.equal(/<script|onclick=|javascript:|data:/i.test(tpl.bodyHtml), false);
  assert.ok(tpl.bodyHtml.includes('<h2>Hello {{name}}</h2>'));
  assert.ok(tpl.bodyHtml.includes('href="{{ctaUrl}}"'));
  assert.deepEqual(tpl.variables.sort(), ['amount', 'ctaUrl', 'invoiceNumber', 'name']);

  // Create second template under campaign category for filter & pagination test
  const created2 = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      name: 'Spring Launch Broadcast',
      subject: 'Launch update for {{company}}',
      bodyHtml: '<p>Welcome {{company}}!</p>',
      category: 'campaign',
    },
  });
  assert.equal(created2.status, 201);

  // List with pagination & category/search filters
  const listPage1 = await apiJson(
    `/api/organizations/${orgAId}/email-templates?page=1&limit=1&category=financial&search=Renewal`,
    { token: TOKENS.ownerA }
  );
  assert.equal(listPage1.status, 200);
  assert.equal(listPage1.data.templates.length, 1);
  assert.equal(listPage1.data.templates[0].id, tpl.id);
  assert.equal(listPage1.data.summary.total >= 2, true);
  assert.equal(listPage1.data.summary.byCategory.financial >= 1, true);
  assert.equal(listPage1.data.summary.byCategory.campaign >= 1, true);

  // Detail endpoint
  const detail = await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}`, {
    token: TOKENS.ownerA,
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.template.id, tpl.id);

  // Cross-tenant detail/update/delete denied
  assert.equal(
    (await apiJson(`/api/organizations/${orgBId}/email-templates/${tpl.id}`, { token: TOKENS.ownerB })).status,
    404
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgBId}/email-templates/${tpl.id}`, {
        method: 'DELETE',
        token: TOKENS.ownerB,
      })
    ).status,
    404
  );

  // Preview endpoint with unsafe dynamic variable values
  const previewRes = await apiJson(
    `/api/organizations/${orgAId}/email-templates/${tpl.id}/preview`,
    {
      method: 'POST',
      token: TOKENS.ownerA,
      body: {
        variables: {
          name: '<img src=x onerror=alert(1)>',
          invoiceNumber: 'INV-2026-999',
          amount: '450.00',
          ctaUrl: 'javascript:alert(99)',
        },
      },
    }
  );
  assert.equal(previewRes.status, 200);
  assert.ok(previewRes.data.preview.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(/onerror=/i.test(previewRes.data.preview.html.replace(/&lt;.*?&gt;/g, '')), false);
  assert.equal(/javascript:/i.test(previewRes.data.preview.html), false);
  assert.ok(previewRes.data.preview.html.includes('href="#blocked-unsafe-url"'));

  // Update template safely (partial update + XSS stripping)
  const updated = await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}`, {
    method: 'PUT',
    token: TOKENS.ownerA,
    body: {
      bodyHtml: '<p>Updated body for {{name}}</p><svg onload="alert(1)"></svg>',
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.template.bodyHtml, '<p>Updated body for {{name}}</p>');
  assert.equal(updated.data.template.category, 'financial');

  // Verify RBAC: employee denied view/create/edit/delete/preview
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/email-templates`, { token: TOKENS.employeeA })).status,
    403
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/email-templates`, {
        method: 'POST',
        token: TOKENS.employeeA,
        body: { name: 'X', subject: 'Y', bodyHtml: '<p>Z</p>' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}`, {
        method: 'PUT',
        token: TOKENS.employeeA,
        body: { name: 'Hacked' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}`, {
        method: 'DELETE',
        token: TOKENS.employeeA,
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}/preview`, {
        method: 'POST',
        token: TOKENS.employeeA,
        body: {},
      })
    ).status,
    403
  );

  // Manager permissions check (seeded manager has marketing-campaigns view/create/edit depending on defaults; check delete/revoked view cleanly)
  const managerList = await apiJson(`/api/organizations/${orgAId}/email-templates`, {
    token: TOKENS.managerA,
  });
  assert.equal(managerList.status, 200);

  // Delete template cleanly
  const deleted = await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}`, {
    method: 'DELETE',
    token: TOKENS.ownerA,
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.success, true);

  // Confirm deleted -> 404
  const afterDelete = await apiJson(`/api/organizations/${orgAId}/email-templates/${tpl.id}`, {
    token: TOKENS.ownerA,
  });
  assert.equal(afterDelete.status, 404);

  // Confirm audit logs recorded EMAIL_TEMPLATE_CREATED, EMAIL_TEMPLATE_UPDATED, EMAIL_TEMPLATE_DELETED
  const logs = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgAId),
        eq(auditLogs.entityType, 'email_template'),
        eq(auditLogs.entityId, String(tpl.id))
      )
    );
  const actions = logs.map((l) => l.action);
  assert.ok(actions.includes('EMAIL_TEMPLATE_CREATED'));
  assert.ok(actions.includes('EMAIL_TEMPLATE_UPDATED'));
  assert.ok(actions.includes('EMAIL_TEMPLATE_DELETED'));
});

test('9. Automation send_email delivers sanitized workspace template through Resend', async () => {
  await db.insert(emailTemplates).values({
    organizationId: orgAId,
    name: 'Automation Alert Template',
    subject: 'Alert for {{name}}',
    bodyHtml: '<p>Order ready for {{name}}</p><script>alert(1)</script>',
    category: 'transactional',
  });

  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.EMAIL_FROM;
  process.env.RESEND_API_KEY = 're_test_only_key';
  process.env.EMAIL_FROM = 'NEXORA Test <noreply@nexora.test>';
  let requestBody: Record<string, any> | undefined;
  let requestHeaders: Headers | undefined;

  try {
    const stepRes = await executeControlledAction(
      orgAId,
      1,
      1,
      {
        id: 'email-step',
        type: 'action',
        label: 'Send Customer Email',
        position: { x: 0, y: 0 },
        config: {
          actionType: 'send_email',
          templateName: 'Automation Alert Template',
          messageTemplate: 'Order processed for {{name}}',
        },
      },
      { name: '<script>evil()</script>', email: 'cust@acme.example' },
      {
        dryRun: false,
        emailFetch: async (_url, init) => {
          requestBody = JSON.parse(String(init?.body));
          requestHeaders = new Headers(init?.headers);
          return new Response(JSON.stringify({ id: 're_test_message_123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }
    );

    assert.equal(stepRes.status, 'completed');
    assert.equal(stepRes.output.provider, 'resend');
    assert.equal(stepRes.output.providerMessageId, 're_test_message_123');
    assert.equal(requestBody?.to?.[0], 'cust@acme.example');
    assert.equal(/<script>/i.test(String(requestBody?.html || '')), false);
    assert.ok(String(requestBody?.html || '').includes('&lt;script&gt;evil()&lt;/script&gt;'));
    assert.ok(requestHeaders?.get('Idempotency-Key')?.includes('nexora-email-'));
    assert.equal(requestHeaders?.get('Authorization'), 'Bearer re_test_only_key');
  } finally {
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousFrom;
  }
});

test('10. EmailTemplatesView & MarketingModuleView mount cleanly with sandboxed preview, RBAC guards, and UI hygiene', () => {
  // Employee restricted view
  const deniedCtx = createMockWorkspaceContext({
    effectiveRole: 'employee',
    actualRole: 'employee',
  });
  const deniedHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: deniedCtx },
      React.createElement(EmailTemplatesView)
    )
  );
  assert.ok(deniedHtml.includes('Email Templates Access Restricted'));
  assert.equal(deniedHtml.includes('Welcome Digest'), false);

  // Manager read-only view (canView=true, canCreate=false, canEdit=false, canDelete=false)
  const managerCtx = createMockWorkspaceContext({
    effectiveRole: 'manager',
    actualRole: 'manager',
  });
  const managerHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: managerCtx },
      React.createElement(EmailTemplatesView)
    )
  );
  assert.ok(managerHtml.includes('Welcome Digest'));
  assert.ok(managerHtml.includes('Read-Only Access'));
  assert.equal(managerHtml.includes('New Template'), false);
  assert.equal(managerHtml.includes('Save Changes'), false);
  assert.equal(managerHtml.includes('Foreign Secret Template'), false);

  // Owner full view uses locked-down sandbox="" iframe preview without executing raw script
  const ownerCtx = createMockWorkspaceContext({
    effectiveRole: 'owner',
    actualRole: 'owner',
  });
  const ownerHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ownerCtx },
      React.createElement(EmailTemplatesView)
    )
  );
  assert.ok(ownerHtml.includes('New Template'));
  assert.ok(ownerHtml.includes('Save Changes'));
  assert.ok(ownerHtml.includes('<iframe'));
  assert.ok(ownerHtml.includes('sandbox=""'));
  assert.equal(ownerHtml.includes('alert(1)'), false);

  // MarketingModuleView includes Email Templates tab
  const marketingHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ownerCtx },
      React.createElement(MarketingModuleView)
    )
  );
  assert.ok(marketingHtml.includes('Email Templates'));

  // Code hygiene & banned API checks
  const filesToCheck = [
    path.resolve('src/components/modules/EmailTemplatesView.tsx'),
    path.resolve('src/components/modules/MarketingModuleView.tsx'),
    path.resolve('src/lib/emailTemplates.ts'),
  ];
  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(content.includes('dangerouslySetInnerHTML'), false, `${filePath} must not use dangerouslySetInnerHTML`);
    assert.equal(content.includes('innerHTML'), false, `${filePath} must not use innerHTML`);
    assert.equal(content.includes('window.alert('), false, `${filePath} must not use window.alert`);
    assert.equal(content.includes('window.confirm('), false, `${filePath} must not use window.confirm`);
    assert.equal(content.includes('window.open('), false, `${filePath} must not use window.open`);
    assert.equal(content.includes('border-l-4'), false, `${filePath} must not use border-l-4`);
    assert.equal(content.includes('border-l-2'), false, `${filePath} must not use border-l-2`);
    assert.equal(content.includes('Sparkles'), false, `${filePath} must not use Sparkles`);
    assert.equal(content.includes('animate-ping'), false, `${filePath} must not use animate-ping`);
  }

  // Ensure isolated preview doc never allows scripts
  const doc = buildIsolatedPreviewDocument('Test Subject', '<p>Hi</p>');
  assert.ok(doc.includes("default-src 'none'"));
});
