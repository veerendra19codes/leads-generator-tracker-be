import { prisma } from '../db.js';

export const leadInclude = {
  status: true,
  portfolioLinks: { include: { portfolio: true } },
} as const;

export function listLeads(workspaceId: string) {
  return prisma.lead.findMany({
    where: { workspaceId },
    include: leadInclude,
    orderBy: { createdAt: 'desc' },
  });
}
