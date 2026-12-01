import type { Request, Response } from 'express';
import { z } from 'zod';
import { getUserId, getWorkspaceId } from '../auth.js';
import { prisma } from '../db.js';

export async function listStatuses(req: Request, res: Response) {
  const statuses = await prisma.leadStatus.findMany({
    where: { workspaceId: getWorkspaceId(req) },
    orderBy: { position: 'asc' },
  });
  return res.json(statuses);
}

export async function createStatus(req: Request, res: Response) {
  const input = z.object({
    name: z.string().trim().min(2).max(32),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6A8066'),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Status name must be 2–32 characters.' });

  const workspaceId = getWorkspaceId(req);
  const position = await prisma.leadStatus.count({ where: { workspaceId } });
  const status = await prisma.leadStatus.create({
    data: { ...input.data, workspaceId, position },
  });
  await prisma.activityEvent.create({
    data: {
      workspaceId,
      actorId: getUserId(req),
      eventType: 'status.created',
      metadata: { statusId: status.id, name: status.name },
    },
  });
  return res.status(201).json(status);
}
