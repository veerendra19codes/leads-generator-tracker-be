import type { Request, Response } from 'express';
import { z } from 'zod';
import { getUserId, getWorkspaceId } from '../auth.js';
import { prisma } from '../db.js';
import { getRouteParam } from '../utils/request.js';

export async function listPortfolio(req: Request, res: Response) {
  const work = await prisma.portfolioWork.findMany({
    where: { workspaceId: getWorkspaceId(req) },
    orderBy: { position: 'asc' },
  });
  return res.json(work);
}

export async function createPortfolio(req: Request, res: Response) {
  const input = z.object({
    title: z.string().trim().min(1).max(100),
    url: z.string().url().max(500),
    description: z.string().max(500).optional(),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Add a title and valid project URL.' });

  const workspaceId = getWorkspaceId(req);
  const position = await prisma.portfolioWork.count({ where: { workspaceId } });
  const work = await prisma.portfolioWork.create({
    data: { ...input.data, workspaceId, position },
  });
  await prisma.activityEvent.create({
    data: {
      workspaceId,
      actorId: getUserId(req),
      eventType: 'portfolio.created',
      metadata: { portfolioId: work.id, title: work.title },
    },
  });
  return res.status(201).json(work);
}

export async function updatePortfolio(req: Request, res: Response) {
  const portfolioId = getRouteParam(req, res, 'id');
  if (!portfolioId) return;
  const input = z.object({
    title: z.string().trim().min(1).max(100).optional(),
    url: z.string().url().max(500).optional(),
    description: z.string().max(500).nullable().optional(),
  }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the project details.' });

  const workspaceId = getWorkspaceId(req);
  const result = await prisma.portfolioWork.updateMany({
    where: { id: portfolioId, workspaceId },
    data: input.data,
  });
  if (!result.count) return res.status(404).json({ error: 'Portfolio item not found.' });

  const work = await prisma.portfolioWork.findFirst({
    where: { id: portfolioId, workspaceId },
  });
  await prisma.activityEvent.create({
    data: {
      workspaceId,
      actorId: getUserId(req),
      eventType: 'portfolio.updated',
      metadata: { portfolioId: work?.id, changes: input.data },
    },
  });
  return res.json(work);
}

export async function deletePortfolio(req: Request, res: Response) {
  const portfolioId = getRouteParam(req, res, 'id');
  if (!portfolioId) return;
  const workspaceId = getWorkspaceId(req);
  const result = await prisma.portfolioWork.deleteMany({
    where: { id: portfolioId, workspaceId },
  });
  if (!result.count) return res.status(404).json({ error: 'Portfolio item not found.' });

  await prisma.activityEvent.create({
    data: {
      workspaceId,
      actorId: getUserId(req),
      eventType: 'portfolio.deleted',
      metadata: { portfolioId },
    },
  });
  return res.status(204).end();
}
