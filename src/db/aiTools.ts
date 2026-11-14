import { and, eq, gte, lte, desc, sql, sum } from 'drizzle-orm';
import { db } from './index.ts';
import {
  invoices,
  products,
  expenses,
  incomes,
  attendance,
  tasks,
  leads,
  campaigns,
  campaignRecipients,
  marketingSegments,
  conversations,
  conversationMessages,
  orders,
  orderItems,
} from './schema.ts';

/**
 * SECURE AI DATA TOOLS
 * All functions MUST take organizationId as the first parameter and enforce it in every query.
 */

export async function getRevenueStats(organizationId: number, startDate?: string, endDate?: string) {
  const conditions = [eq(invoices.organizationId, organizationId)];
  if (startDate) conditions.push(gte(invoices.createdAt, new Date(startDate)));
  if (endDate) conditions.push(lte(invoices.createdAt, new Date(endDate)));

  const [result] = await db
    .select({
      totalRevenue: sum(sql`CAST(${invoices.totalAmount} AS NUMERIC)`),
      paidRevenue: sum(sql`CASE WHEN ${invoices.status} = 'paid' THEN CAST(${invoices.totalAmount} AS NUMERIC) ELSE 0 END`),
      invoiceCount: sql`count(*)`,
    })
    .from(invoices)
    .where(and(...conditions));

  return result;
}

export async function getProfitLoss(organizationId: number, startDate?: string, endDate?: string) {
  const revConditions = [eq(incomes.organizationId, organizationId)];
  const expConditions = [eq(expenses.organizationId, organizationId)];

  if (startDate) {
    const start = new Date(startDate);
    revConditions.push(gte(incomes.createdAt, start));
    expConditions.push(gte(expenses.incurredAt, start));
  }
  if (endDate) {
    const end = new Date(endDate);
    revConditions.push(lte(incomes.createdAt, end));
    expConditions.push(lte(expenses.incurredAt, end));
  }

  const [rev] = await db
    .select({ total: sum(sql`CAST(${incomes.amount} AS NUMERIC)`) })
    .from(incomes)
    .where(and(...revConditions));

  const [exp] = await db
    .select({ total: sum(sql`CAST(${expenses.amount} AS NUMERIC)`) })
    .from(expenses)
    .where(and(...expConditions));

  const incomeTotal = Number(rev?.total || 0);
  const expenseTotal = Number(exp?.total || 0);

  return {
    income: incomeTotal,
    expenses: expenseTotal,
    netProfit: incomeTotal - expenseTotal,
  };
}

export async function getTopSellingProducts(organizationId: number, limit = 5) {
  const result = await db
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      unitPrice: products.unitPrice,
      stockQuantity: products.stockQuantity,
      unitsSold: sum(orderItems.quantity),
    })
    .from(products)
    .leftJoin(orderItems, eq(products.id, orderItems.productId))
    .leftJoin(orders, and(eq(orderItems.orderId, orders.id), sql`${orders.status} != 'cancelled'`))
    .where(and(eq(products.organizationId, organizationId), eq(products.isArchived, false)))
    .groupBy(products.id)
    .orderBy(desc(sum(orderItems.quantity)), desc(products.stockQuantity))
    .limit(limit);

  return result;
}

export async function getUnpaidInvoices(organizationId: number) {
  return await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.organizationId, organizationId),
        sql`${invoices.status} != 'paid' AND ${invoices.status} != 'cancelled'`
      )
    )
    .orderBy(desc(invoices.dueDate));
}

export async function getLowStockProducts(organizationId: number) {
  return await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.organizationId, organizationId),
        eq(products.isArchived, false),
        sql`${products.stockQuantity} <= ${products.reorderLevel}`
      )
    );
}

export async function getAttendanceSummary(organizationId: number, date?: string) {
  const targetDate = date || new Date().toISOString().split('T')[0];
  const records = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, organizationId), eq(attendance.date, targetDate)));

  return {
    date: targetDate,
    present: records.filter((r) => r.status === 'present').length,
    absent: records.filter((r) => r.status === 'absent').length,
    totalRecords: records.length,
  };
}

export async function getOverdueTasks(organizationId: number) {
  const today = new Date().toISOString().split('T')[0];
  return await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, organizationId),
        sql`${tasks.status} != 'done'`,
        sql`${tasks.dueDate} < ${today}`
      )
    );
}

export async function getBusinessPerformanceSummary(organizationId: number) {
  const [rev, leadsCount, taskCount, lowStock] = await Promise.all([
    getRevenueStats(organizationId),
    db.select({ count: sql`count(*)` }).from(leads).where(eq(leads.organizationId, organizationId)),
    db.select({ count: sql`count(*)` }).from(tasks).where(and(eq(tasks.organizationId, organizationId), sql`${tasks.status} != 'done'`)),
    getLowStockProducts(organizationId),
  ]);

  return {
    totalRevenue: rev.totalRevenue || 0,
    activeLeads: leadsCount[0].count,
    pendingTasks: taskCount[0].count,
    lowStockAlerts: lowStock.length,
  };
}

export async function getCampaignStats(organizationId: number) {
  const result = await db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      conversions: campaigns.conversions,
      recipientCount: sql`count(${campaignRecipients.id})`,
    })
    .from(campaigns)
    .leftJoin(campaignRecipients, eq(campaigns.id, campaignRecipients.campaignId))
    .where(eq(campaigns.organizationId, organizationId))
    .groupBy(campaigns.id)
    .orderBy(desc(campaigns.createdAt))
    .limit(5);

  return result;
}

export async function getCommunicationSummary(organizationId: number) {
  const [convCount, msgCount] = await Promise.all([
    db.select({ count: sql`count(*)` }).from(conversations).where(eq(conversations.organizationId, organizationId)),
    db.select({ count: sql`count(*)` })
      .from(conversationMessages)
      .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
      .where(eq(conversations.organizationId, organizationId))
  ]);

  return {
    activeConversations: convCount[0].count,
    totalMessagesExchanged: msgCount[0].count,
  };
}

export async function getMarketingSegments(organizationId: number) {
  return await db
    .select()
    .from(marketingSegments)
    .where(eq(marketingSegments.organizationId, organizationId))
    .orderBy(desc(marketingSegments.updatedAt));
}
