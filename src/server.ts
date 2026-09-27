import 'dotenv/config';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express from 'express';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createToken, getUserId, getWorkspaceId, requireAuth } from './auth.js';
import { prisma } from './db.js';
import { logger, serializeError } from './logger.js';
import { findBusinesses, suggestPlaces } from './places.js';

const app = express();
const port = Number(process.env.PORT ?? 4000);
const defaultSubject = 'A website idea for {{business}}';
const defaultBody = `Hi there,\n\nI came across {{business}} while looking at local {{category}} businesses and thought I would reach out.\n\nI build thoughtful, fast websites that help independent businesses turn more visits into enquiries. I have a couple of ideas that could help {{business}} stand out online.\n\nWould you be open to a quick 20-minute Google Meet next week? I would love to hear what you are working toward and share a few ideas, with no pressure.\n\nA few recent projects:\n{{portfolio}}\n\nBest,\n{{your_name}}`;

app.use(cors({ origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173' }));
app.use((req, res, next) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  res.setHeader('x-request-id', requestId);
  res.on('finish', () => logger.info('http.request', {
    requestId,
    method: req.method,
    path: req.path,
    status: res.statusCode,
    durationMs: Date.now() - startedAt,
  }));
  res.locals.requestId = requestId;
  next();
});
app.use(express.json({ limit: '1mb' }));

if (!process.env.DATABASE_URL) {
  logger.warn('configuration.database_missing', { message: 'Set DATABASE_URL in backend/.env before using database-backed routes.' });
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.post('/api/auth/register', async (req, res, next) => {
  const input = z.object({ name: z.string().min(2).max(80), email: z.string().email(), password: z.string().min(10).max(100) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: input.error.issues[0]?.message ?? 'Check your details.' });
  try {
    const email = input.data.email.toLowerCase();
    if (await prisma.user.findUnique({ where: { email } })) return res.status(409).json({ error: 'An account with this email already exists.' });
    const passwordHash = await bcrypt.hash(input.data.password, 12);
    const workspace = await prisma.$transaction(async (transaction) => {
      const user = await transaction.user.create({ data: { name: input.data.name, email, passwordHash } });
      const createdWorkspace = await transaction.workspace.create({ data: { name: `${input.data.name}'s workspace` } });
      await transaction.membership.create({ data: { userId: user.id, workspaceId: createdWorkspace.id, role: 'owner' } });
      await transaction.leadStatus.createMany({ data: [
        { workspaceId: createdWorkspace.id, name: 'New', color: '#6A8066', position: 0, isDefault: true },
        { workspaceId: createdWorkspace.id, name: 'Mail sent', color: '#B46A50', position: 1 },
      ] });
      await transaction.emailTemplate.create({ data: { workspaceId: createdWorkspace.id, name: 'First introduction', subject: defaultSubject, body: defaultBody.replace('{{your_name}}', input.data.name), isDefault: true } });
      return { user, workspace: createdWorkspace };
    });
    return res.status(201).json({ token: createToken(workspace.user.id, workspace.workspace.id), user: { id: workspace.user.id, name: workspace.user.name, email: workspace.user.email }, workspace: { id: workspace.workspace.id, name: workspace.workspace.name } });
  } catch (error) { next(error); }
});

app.post('/api/auth/login', async (req, res, next) => {
  const input = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a valid email and password.' });
  try {
    const user = await prisma.user.findUnique({ where: { email: input.data.email.toLowerCase() }, include: { memberships: { include: { workspace: true }, take: 1 } } });
    const membership = user?.memberships[0];
    if (!user || !membership || !(await bcrypt.compare(input.data.password, user.passwordHash))) return res.status(401).json({ error: 'Email or password is incorrect.' });
    return res.json({ token: createToken(user.id, membership.workspaceId), user: { id: user.id, name: user.name, email: user.email }, workspace: { id: membership.workspace.id, name: membership.workspace.name } });
  } catch (error) { next(error); }
});

app.use('/api', requireAuth);

app.get('/api/places/suggest', async (req, res, next) => {
  const query = z.string().trim().min(2).max(120).safeParse(req.query.q);
  if (!query.success) return res.json([]);
  try { return res.json(await suggestPlaces(query.data)); } catch (error) { next(error); }
});

app.post('/api/places/search', async (req, res, next) => {
  const input = z.object({ label: z.string().min(2).max(240), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radiusMeters: z.number().int().min(100).max(10000).default(10000) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose a valid location to search.' });
  try {
    const workspaceId = getWorkspaceId(req);
    const [results, statuses, portfolio] = await Promise.all([
      findBusinesses(input.data.latitude, input.data.longitude, input.data.radiusMeters),
      prisma.leadStatus.findMany({ where: { workspaceId, isDefault: true }, take: 1 }),
      prisma.portfolioWork.findMany({ where: { workspaceId }, orderBy: { position: 'asc' } }),
    ]);
    const newStatus = statuses[0];
    if (!newStatus) return res.status(500).json({ error: 'This workspace is missing its default lead status.' });
    const existing = await prisma.lead.findMany({ where: { workspaceId, placeId: { in: results.map((place) => place.placeId) } }, select: { placeId: true } });
    const existingPlaces = new Set(existing.map((lead) => lead.placeId));
    const fresh = results.filter((place) => !existingPlaces.has(place.placeId));
    const search = await prisma.$transaction(async (transaction) => {
      const run = await transaction.searchRun.create({ data: { workspaceId, query: 'businesses', centerName: input.data.label, latitude: input.data.latitude, longitude: input.data.longitude, radiusMeters: input.data.radiusMeters, resultsCount: results.length, metadata: { provider: 'OpenStreetMap / Overpass', newlyAdded: fresh.length } } });
      for (const place of fresh) {
        const portfolioLines = portfolio.map((work) => `- ${work.title}: ${work.url}`).join('\n') || '- I can share relevant examples on request.';
        const body = defaultBody.replaceAll('{{business}}', place.name).replaceAll('{{category}}', place.category ?? 'local').replace('{{portfolio}}', portfolioLines).replace('{{your_name}}', (await prisma.user.findUniqueOrThrow({ where: { id: getUserId(req) }, select: { name: true } })).name);
        const lead = await transaction.lead.create({ data: { workspaceId, placeId: place.placeId, name: place.name, category: place.category, domain: place.domain, email: place.email, emailSource: place.email ? 'OpenStreetMap contact tags' : null, website: place.website, phone: place.phone, address: place.address, latitude: place.latitude, longitude: place.longitude, distanceMeters: place.distanceMeters, statusId: newStatus.id, templateSubject: defaultSubject.replace('{{business}}', place.name), templateBody: body, portfolioLinks: { create: portfolio.map((work) => ({ portfolioId: work.id })) } } });
        await transaction.activityEvent.create({ data: { workspaceId, leadId: lead.id, actorId: getUserId(req), eventType: 'lead.discovered', metadata: { searchRunId: run.id, provider: 'openstreetmap', distanceMeters: place.distanceMeters } } });
      }
      await transaction.activityEvent.create({ data: { workspaceId, actorId: getUserId(req), eventType: 'search.completed', metadata: { searchRunId: run.id, centerName: input.data.label, resultsCount: results.length, newlyAdded: fresh.length } } });
      return run;
    });
    return res.json({ searchId: search.id, resultsCount: results.length, newlyAdded: fresh.length, leads: await listLeads(workspaceId) });
  } catch (error) { next(error); }
});

app.get('/api/leads', async (req, res, next) => {
  try { return res.json(await listLeads(getWorkspaceId(req))); } catch (error) { next(error); }
});

app.patch('/api/leads/:id', async (req, res, next) => {
  const input = z.object({ email: z.string().email().or(z.literal('')).nullable().optional(), statusId: z.string().optional(), templateSubject: z.string().max(240).optional(), templateBody: z.string().max(10000).optional(), notes: z.string().max(4000).nullable().optional(), domain: z.string().max(240).nullable().optional() }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the updated lead details.' });
  try {
    const workspaceId = getWorkspaceId(req);
    const existing = await prisma.lead.findFirst({ where: { id: req.params.id, workspaceId }, include: { status: true } });
    if (!existing) return res.status(404).json({ error: 'Lead not found.' });
    if (input.data.statusId && !(await prisma.leadStatus.findFirst({ where: { id: input.data.statusId, workspaceId } }))) return res.status(400).json({ error: 'Choose a status from this workspace.' });
    const updated = await prisma.$transaction(async (transaction) => {
      const lead = await transaction.lead.update({ where: { id: existing.id }, data: input.data, include: leadInclude });
      await transaction.activityEvent.create({ data: { workspaceId, leadId: lead.id, actorId: getUserId(req), eventType: input.data.statusId ? 'lead.status_changed' : 'lead.updated', metadata: { changes: input.data, previousStatus: existing.status.name, currentStatus: lead.status.name } } });
      return lead;
    });
    return res.json(updated);
  } catch (error) { next(error); }
});

app.patch('/api/leads/:id/portfolio', async (req, res, next) => {
  const input = z.object({ portfolioIds: z.array(z.string()).max(30) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Portfolio selection is invalid.' });
  try {
    const workspaceId = getWorkspaceId(req);
    const lead = await prisma.lead.findFirst({ where: { id: req.params.id, workspaceId }, select: { id: true } });
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    const works = await prisma.portfolioWork.findMany({ where: { id: { in: input.data.portfolioIds }, workspaceId }, select: { id: true } });
    if (works.length !== new Set(input.data.portfolioIds).size) return res.status(400).json({ error: 'Portfolio item not found in this workspace.' });
    await prisma.$transaction([
      prisma.leadPortfolio.deleteMany({ where: { leadId: lead.id } }),
      ...(works.length ? [prisma.leadPortfolio.createMany({ data: works.map((work) => ({ leadId: lead.id, portfolioId: work.id })) })] : []),
      prisma.activityEvent.create({ data: { workspaceId, leadId: lead.id, actorId: getUserId(req), eventType: 'lead.portfolio_updated', metadata: { portfolioIds: works.map((work) => work.id) } } }),
    ]);
    return res.json(await prisma.lead.findUnique({ where: { id: lead.id }, include: leadInclude }));
  } catch (error) { next(error); }
});

app.get('/api/statuses', async (req, res, next) => {
  try { return res.json(await prisma.leadStatus.findMany({ where: { workspaceId: getWorkspaceId(req) }, orderBy: { position: 'asc' } })); } catch (error) { next(error); }
});

app.post('/api/statuses', async (req, res, next) => {
  const input = z.object({ name: z.string().trim().min(2).max(32), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6A8066') }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Status name must be 2–32 characters.' });
  try {
    const workspaceId = getWorkspaceId(req);
    const position = await prisma.leadStatus.count({ where: { workspaceId } });
    const status = await prisma.leadStatus.create({ data: { ...input.data, workspaceId, position } });
    await prisma.activityEvent.create({ data: { workspaceId, actorId: getUserId(req), eventType: 'status.created', metadata: { statusId: status.id, name: status.name } } });
    return res.status(201).json(status);
  } catch (error) { next(error); }
});

app.get('/api/portfolio', async (req, res, next) => {
  try { return res.json(await prisma.portfolioWork.findMany({ where: { workspaceId: getWorkspaceId(req) }, orderBy: { position: 'asc' } })); } catch (error) { next(error); }
});

app.post('/api/portfolio', async (req, res, next) => {
  const input = z.object({ title: z.string().trim().min(1).max(100), url: z.string().url().max(500), description: z.string().max(500).optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Add a title and valid project URL.' });
  try {
    const workspaceId = getWorkspaceId(req);
    const position = await prisma.portfolioWork.count({ where: { workspaceId } });
    const work = await prisma.portfolioWork.create({ data: { ...input.data, workspaceId, position } });
    await prisma.activityEvent.create({ data: { workspaceId, actorId: getUserId(req), eventType: 'portfolio.created', metadata: { portfolioId: work.id, title: work.title } } });
    return res.status(201).json(work);
  } catch (error) { next(error); }
});

app.patch('/api/portfolio/:id', async (req, res, next) => {
  const input = z.object({ title: z.string().trim().min(1).max(100).optional(), url: z.string().url().max(500).optional(), description: z.string().max(500).nullable().optional() }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the project details.' });
  try {
    const workspaceId = getWorkspaceId(req);
    const result = await prisma.portfolioWork.updateMany({ where: { id: req.params.id, workspaceId }, data: input.data });
    if (!result.count) return res.status(404).json({ error: 'Portfolio item not found.' });
    const work = await prisma.portfolioWork.findFirst({ where: { id: req.params.id, workspaceId } });
    await prisma.activityEvent.create({ data: { workspaceId, actorId: getUserId(req), eventType: 'portfolio.updated', metadata: { portfolioId: work?.id, changes: input.data } } });
    return res.json(work);
  } catch (error) { next(error); }
});

app.delete('/api/portfolio/:id', async (req, res, next) => {
  try {
    const workspaceId = getWorkspaceId(req);
    const result = await prisma.portfolioWork.deleteMany({ where: { id: req.params.id, workspaceId } });
    if (!result.count) return res.status(404).json({ error: 'Portfolio item not found.' });
    await prisma.activityEvent.create({ data: { workspaceId, actorId: getUserId(req), eventType: 'portfolio.deleted', metadata: { portfolioId: req.params.id } } });
    return res.status(204).end();
  } catch (error) { next(error); }
});

app.post('/api/leads/:id/send', async (req, res, next) => {
  try {
    const workspaceId = getWorkspaceId(req);
    const lead = await prisma.lead.findFirst({ where: { id: req.params.id, workspaceId }, include: { status: true } });
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!lead.email) return res.status(400).json({ error: 'Add a contact email before sending.' });
    if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) return res.status(503).json({ error: 'Email sending is not configured yet. Add SMTP settings to backend/.env.' });

    const delivery = await prisma.emailDelivery.create({ data: { leadId: lead.id, to: lead.email, subject: lead.templateSubject ?? defaultSubject.replace('{{business}}', lead.name), body: lead.templateBody ?? defaultBody.replaceAll('{{business}}', lead.name), provider: 'smtp', status: 'sending' } });
    try {
      const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), secure: Number(process.env.SMTP_PORT) === 465, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
      const sent = await transporter.sendMail({ from: process.env.SMTP_FROM, to: delivery.to, subject: delivery.subject, text: delivery.body });
      const sentStatus = await prisma.leadStatus.findFirst({ where: { workspaceId, name: 'Mail sent' } });
      await prisma.$transaction([
        prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: 'sent', providerId: sent.messageId } }),
        ...(sentStatus ? [prisma.lead.update({ where: { id: lead.id }, data: { statusId: sentStatus.id } })] : []),
        prisma.activityEvent.create({ data: { workspaceId, leadId: lead.id, actorId: getUserId(req), eventType: 'email.sent', metadata: { deliveryId: delivery.id, to: delivery.to, subject: delivery.subject, messageId: sent.messageId } } }),
      ]);
      return res.json({ ok: true, deliveryId: delivery.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Email provider failed.';
      await prisma.$transaction([
        prisma.emailDelivery.update({ where: { id: delivery.id }, data: { status: 'failed', error: message } }),
        prisma.activityEvent.create({ data: { workspaceId, leadId: lead.id, actorId: getUserId(req), eventType: 'email.failed', metadata: { deliveryId: delivery.id, error: message } } }),
      ]);
      return res.status(502).json({ error: 'Email could not be sent. Check your SMTP settings.' });
    }
  } catch (error) { next(error); }
});

app.get('/api/activity', async (req, res, next) => {
  try { return res.json(await prisma.activityEvent.findMany({ where: { workspaceId: getWorkspaceId(req) }, include: { lead: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 100 })); } catch (error) { next(error); }
});

app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = String(res.locals.requestId ?? 'unknown');
  const isDatabaseConfigurationError = error instanceof Error && /Environment variable not found: DATABASE_URL/i.test(error.message);
  const isDatabaseCredentialsError = error instanceof Error && /Authentication failed against database server|provided database credentials.*not valid|P1000/i.test(error.message);
  const isDatabaseConnectionError = error instanceof Error && /Can't reach database server|P1001/i.test(error.message);
  const isMalformedJson = error instanceof SyntaxError && 'body' in error;
  const status = error instanceof jwt.JsonWebTokenError ? 401
    : isDatabaseConfigurationError || isDatabaseCredentialsError || isDatabaseConnectionError ? 503
      : isMalformedJson ? 400 : 500;
  const code = error instanceof jwt.JsonWebTokenError ? 'INVALID_SESSION'
    : isDatabaseConfigurationError ? 'DATABASE_NOT_CONFIGURED'
      : isDatabaseCredentialsError ? 'DATABASE_AUTHENTICATION_FAILED'
        : isDatabaseConnectionError ? 'DATABASE_UNAVAILABLE'
          : isMalformedJson ? 'INVALID_JSON' : 'INTERNAL_ERROR';
  const message = error instanceof jwt.JsonWebTokenError ? 'Your session is invalid. Sign in again.'
    : isDatabaseConfigurationError ? 'Your database is not configured yet. Add DATABASE_URL to backend/.env using your Supabase PostgreSQL connection string, then restart the backend.'
      : isDatabaseCredentialsError ? 'Supabase rejected the database credentials. Update DATABASE_URL in backend/.env with the correct Supabase connection string and password, then restart the backend.'
        : isDatabaseConnectionError ? 'The database could not be reached. Check your Supabase connection string and network access, then retry.'
          : isMalformedJson ? 'The request could not be read. Refresh the page and try again.'
            : 'Something went wrong on our end. Please try again.';

  if (status >= 500) logger.error('http.request_failed', {
    requestId,
    method: req.method,
    path: req.path,
    code,
    error: serializeError(error),
  });
  else if (status >= 400) logger.warn('http.request_rejected', { requestId, method: req.method, path: req.path, code });

  return res.status(status).json({
    error: status >= 500 ? 'Something went wrong. Please try again in a moment.' : message,
    code,
    requestId,
  });
});

app.listen(port, () => logger.info('server.started', { port, databaseUrlConfigured: Boolean(process.env.DATABASE_URL) }));

const leadInclude = { status: true, portfolioLinks: { include: { portfolio: true } } } as const;

function listLeads(workspaceId: string) {
  return prisma.lead.findMany({ where: { workspaceId }, include: leadInclude, orderBy: { createdAt: 'desc' } });
}