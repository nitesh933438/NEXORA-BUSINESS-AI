import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceRecord } from '../src/db/repository.ts';
import { db } from '../src/db/index.ts';
import { organizations, users } from '../src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { AppSecurityError } from '../src/lib/validation.ts';

test('F-011: Comprehensive Cross-Tenant Foreign Key Security & Tenant Isolation Tests', async () => {
  // 1. Setup two distinct test organizations & test user
  const ts = Date.now();
  const [orgA] = await db.insert(organizations).values({ name: 'Org A Security Test', slug: `org-a-${ts}`, industry: 'SaaS', currency: 'USD', timezone: 'UTC' }).returning();
  const [orgB] = await db.insert(organizations).values({ name: 'Org B Security Test', slug: `org-b-${ts}`, industry: 'SaaS', currency: 'USD', timezone: 'UTC' }).returning();
  
  const [testUser] = await db.insert(users).values({ uid: `test_uid_${ts}`, email: `security.tester_${ts}@nexora-os.io`, fullName: 'Security Tester' }).returning();

  try {
    // 2. Create customer and order in Org A
    const customerA = await createWorkspaceRecord(orgA.id, testUser.id, testUser.email, 'customer', {
      name: 'Customer A',
      email: `custA_${ts}@test.com`,
      status: 'active',
    });

    const orderA = await createWorkspaceRecord(orgA.id, testUser.id, testUser.email, 'order', {
      customerId: customerA.id,
      orderNumber: `ORD-${ts}`,
      customerName: 'Customer A',
      status: 'completed',
      totalAmount: '500.00',
    });

    // 3. Test Cross-Tenant Rejection for Order referencing Org A customer from Org B context
    await assert.rejects(
      async () => {
        await createWorkspaceRecord(orgB.id, testUser.id, testUser.email, 'order', {
          customerId: customerA.id, // Belongs to Org A, but request is for Org B
          orderNumber: `ORD-BAD-${ts}`,
          customerName: 'Customer A',
          status: 'completed',
          totalAmount: '500.00',
        });
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.equal(err.statusCode, 403);
        assert.equal(err.code, 'CROSS_TENANT_REFERENCE');
        return true;
      }
    );

    // 4. Test Cross-Tenant Rejection for Invoice referencing Org A customer and Org A order from Org B context
    await assert.rejects(
      async () => {
        await createWorkspaceRecord(orgB.id, testUser.id, testUser.email, 'invoice', {
          customerId: customerA.id,
          orderId: orderA.id,
          invoiceNumber: `INV-BAD-${ts}`,
          clientName: 'Customer A',
          status: 'pending',
          dueDate: '2026-12-31',
          totalAmount: '500.00',
        });
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.equal(err.statusCode, 403);
        assert.equal(err.code, 'CROSS_TENANT_REFERENCE');
        return true;
      }
    );

    // 5. Test Client-Supplied Tenant Override Stripping / Ignoring
    await assert.rejects(
      async () => {
        await createWorkspaceRecord(orgB.id, testUser.id, testUser.email, 'order', {
          organizationId: orgA.id, // Malicious override attempt
          orgId: orgA.id,
          customerId: customerA.id,
          orderNumber: `ORD-OVERRIDE-${ts}`,
          customerName: 'Customer A',
          status: 'completed',
          totalAmount: '100.00',
        });
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.ok([400, 403].includes(err.statusCode));
        return true;
      }
    );

    // 6. Test Project, Task, Employee, Department FK paths
    const deptA = await createWorkspaceRecord(orgA.id, testUser.id, testUser.email, 'department', {
      name: 'Engineering',
      description: 'Core Engineering',
    });

    const empA = await createWorkspaceRecord(orgA.id, testUser.id, testUser.email, 'employee', {
      employeeCode: `EMP-${ts}`,
      fullName: 'Alice Smith',
      email: `alice_${ts}@test.com`,
      departmentId: deptA.id,
      designation: 'Engineer',
      employmentType: 'full_time',
      joiningDate: '2026-01-01',
      salary: '80000.00',
    });

    const projectA = await createWorkspaceRecord(orgA.id, testUser.id, testUser.email, 'project', {
      name: 'Project Alpha',
      description: 'Alpha project',
      ownerId: empA.id,
      status: 'active',
      priority: 'high',
      budget: '10000.00',
      startDate: '2026-01-01',
      dueDate: '2026-12-31',
    });

    // Cross-tenant task creation referencing Org A project from Org B context
    await assert.rejects(
      async () => {
        await createWorkspaceRecord(orgB.id, testUser.id, testUser.email, 'task', {
          projectId: projectA.id,
          title: 'Malicious Cross-Tenant Task',
          priority: 'high',
          status: 'todo',
        });
      },
      (err: any) => {
        assert.ok(err instanceof AppSecurityError);
        assert.equal(err.statusCode, 403);
        return true;
      }
    );

  } finally {
    // Cleanup test records
    await db.delete(organizations).where(eq(organizations.id, orgA.id));
    await db.delete(organizations).where(eq(organizations.id, orgB.id));
    await db.delete(users).where(eq(users.id, testUser.id));
  }
});
