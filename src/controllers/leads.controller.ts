import type { Request, Response } from 'express';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { getUserId, getWorkspaceId } from '../auth.js';
import { defaultBody, defaultSubject } from '../constants/email-template.js';
import { prisma } from '../db.js';
import { leadInclude, listLeads as findLeads } from '../services/lead.service.js';
import { getRouteParam } from '../utils/request.js';

export async function listLeads(req: Request, res: Response) {
  return res.json(await findLeads(getWorkspaceId(req)));
}

export async function updateLead(req: Request, res: Response) {
  const leadId = getRouteParam(req, res, 'id');
  if (!leadId) return;
  const input = z.object({
    email: z.string().email().or(z.literal('')).nullable().optional(),
    statusId: z.string().optional(),
    templateSubject: z.string().max(240).optional(),
    templateBody: z.string().max(10000).optional(),
    notes: z.string().max(4000).nullable().optional(),
    domain: z.string().max(240).nullable().optional(),
  }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the updated lead details.' });

  const workspaceId = getWorkspaceId(req);
  const existing = await prisma.lead.findFirst({
    where: { id: leadId, workspaceId },
    include: { status: true },
  });
  if (!existing) return res.status(404).json({ error: 'Lead not found.' });
  if (input.data.statusId && !(await prisma.leadStatus.findFirst({
    where: { id: input.data.statusId, workspaceId },
  }))) {
    return res.status(400).json({ error: 'Choose a status from this workspace.' });
  }

  const updated = await prisma.$transaction(async (transaction) => {
    const lead = await transaction.lead.update({
      where: { id: existing.id },
      data: input.data,
      include: leadInclude,
    });
    await transaction.activityEvent.create({
      data: {
        workspaceId,
        leadId: lead.id,
        actorId: getUserId(req),
        eventType: input.data.statusId ? 'lead.status_changed' : 'lead.updated',
        metadata: {
          changes: input.data,
          previousStatus: existing.status.name,
          currentStatus: lead.status.name,
        },
      },
    });
    return lead;
  });
  return res.json(updated);
}

export async function updateLeadPortfolio(req: Request, res: Response) {
  const leadId = getRouteParam(req, res, 'id');
  if (!leadId) return;
  const input = z.object({ portfolioIds: z.array(z.string()).max(30) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Portfolio selection is invalid.' });

  const workspaceId = getWorkspaceId(req);
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, workspaceId },
    select: { id: true },
  });
  if (!lead) return res.status(404).json({ error: 'Lead not found.' });

  const works = await prisma.portfolioWork.findMany({
    where: { id: { in: input.data.portfolioIds }, workspaceId },
    select: { id: true },
  });
  if (works.length !== new Set(input.data.portfolioIds).size) {
    return res.status(400).json({ error: 'Portfolio item not found in this workspace.' });
  }

  await prisma.$transaction([
    prisma.leadPortfolio.deleteMany({ where: { leadId: lead.id } }),
    ...(works.length
      ? [prisma.leadPortfolio.createMany({
        data: works.map((work) => ({ leadId: lead.id, portfolioId: work.id })),
      })]
      : []),
    prisma.activityEvent.create({
      data: {
        workspaceId,
        leadId: lead.id,
        actorId: getUserId(req),
        eventType: 'lead.portfolio_updated',
        metadata: { portfolioIds: works.map((work) => work.id) },
      },
    }),
  ]);
  return res.json(await prisma.lead.findUnique({ where: { id: lead.id }, include: leadInclude }));
}

export async function sendLeadEmail(req: Request, res: Response) {
  const leadId = getRouteParam(req, res, 'id');
  if (!leadId) return;
  const workspaceId = getWorkspaceId(req);
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, workspaceId },
    include: { status: true },
  });
  if (!lead) return res.status(404).json({ error: 'Lead not found.' });
  if (!lead.email) return res.status(400).json({ error: 'Add a contact email before sending.' });
  if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) {
    return res.status(503).json({
      error: 'Email sending is not configured yet. Add SMTP settings to backend/.env.',
    });
  }

  const delivery = await prisma.emailDelivery.create({
    data: {
      leadId: lead.id,
      to: lead.email,
      subject: lead.templateSubject ?? defaultSubject.replace('{{business}}', lead.name),
      body: lead.templateBody ?? defaultBody.replaceAll('{{business}}', lead.name),
      provider: 'smtp',
      status: 'sending',
    },
  });
  try {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
    });
    const sent = await transporter.sendMail({
      from: process.env.SMTP_FROM,
      to: delivery.to,
      subject: delivery.subject,
      text: delivery.body,
    });
    const sentStatus = await prisma.leadStatus.findFirst({
      where: { workspaceId, name: 'Mail sent' },
    });
    await prisma.$transaction([
      prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: { status: 'sent', providerId: sent.messageId },
      }),
      ...(sentStatus
        ? [prisma.lead.update({ where: { id: lead.id }, data: { statusId: sentStatus.id } })]
        : []),
      prisma.activityEvent.create({
        data: {
          workspaceId,
          leadId: lead.id,
          actorId: getUserId(req),
          eventType: 'email.sent',
          metadata: {
            deliveryId: delivery.id,
            to: delivery.to,
            subject: delivery.subject,
            messageId: sent.messageId,
          },
        },
      }),
    ]);
    return res.json({ ok: true, deliveryId: delivery.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Email provider failed.';
    await prisma.$transaction([
      prisma.emailDelivery.update({
        where: { id: delivery.id },
        data: { status: 'failed', error: message },
      }),
      prisma.activityEvent.create({
        data: {
          workspaceId,
          leadId: lead.id,
          actorId: getUserId(req),
          eventType: 'email.failed',
          metadata: { deliveryId: delivery.id, error: message },
        },
      }),
    ]);
    return res.status(502).json({ error: 'Email could not be sent. Check your SMTP settings.' });
  }
}
