import type { Request, Response } from 'express';
import { getWorkspaceId } from '../auth.js';
import { prisma } from '../db.js';

export async function listActivity(req: Request, res: Response) {
  const events = await prisma.activityEvent.findMany({
    where: { workspaceId: getWorkspaceId(req) },
    include: { lead: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return res.json(events);
}
