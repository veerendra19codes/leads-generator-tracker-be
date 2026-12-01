import type { Request, Response } from 'express';
import { z } from 'zod';
import { getUserId, getWorkspaceId } from '../auth.js';
import { defaultBody, defaultSubject } from '../constants/email-template.js';
import { prisma } from '../db.js';
import { findBusinesses, suggestPlaces } from '../places.js';
import { listLeads } from '../services/lead.service.js';

export async function suggest(req: Request, res: Response) {
  const query = z.string().trim().min(2).max(120).safeParse(req.query.q);
  if (!query.success) return res.json([]);
  return res.json(await suggestPlaces(query.data));
}

export async function search(req: Request, res: Response) {
  const input = z.object({
    label: z.string().min(2).max(240),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusMeters: z.number().int().min(100).max(10000).default(10000),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose a valid location to search.' });

  const workspaceId = getWorkspaceId(req);
  const userId = getUserId(req);
  const [results, statuses, portfolio, user] = await Promise.all([
    findBusinesses(input.data.latitude, input.data.longitude, input.data.radiusMeters, String(res.locals.requestId ?? 'unknown')),
    prisma.leadStatus.findMany({ where: { workspaceId, isDefault: true }, take: 1 }),
    prisma.portfolioWork.findMany({ where: { workspaceId }, orderBy: { position: 'asc' } }),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } }),
  ]);
  const newStatus = statuses[0];
  if (!newStatus) return res.status(500).json({ error: 'This workspace is missing its default lead status.' });

  const existing = await prisma.lead.findMany({
    where: { workspaceId, placeId: { in: results.map((place) => place.placeId) } },
    select: { placeId: true },
  });
  const existingPlaces = new Set(existing.map((lead) => lead.placeId));
  const fresh = results.filter((place) => !existingPlaces.has(place.placeId));
  const portfolioLines = portfolio.map((work) => `- ${work.title}: ${work.url}`).join('\n')
    || '- I can share relevant examples on request.';
  const leadData = fresh.map((place) => ({
    workspaceId,
    placeId: place.placeId,
    name: place.name,
    category: place.category,
    domain: place.domain,
    email: place.email,
    emailSource: place.email ? 'Foursquare Places' : null,
    website: place.website,
    phone: place.phone,
    address: place.address,
    latitude: place.latitude,
    longitude: place.longitude,
    distanceMeters: place.distanceMeters,
    statusId: newStatus.id,
    templateSubject: defaultSubject.replace('{{business}}', place.name),
    templateBody: defaultBody
      .replaceAll('{{business}}', place.name)
      .replaceAll('{{category}}', place.category ?? 'local')
      .replace('{{portfolio}}', portfolioLines)
      .replace('{{your_name}}', user.name),
  }));
  const placesById = new Map(fresh.map((place) => [place.placeId, place]));

  const searchRun = await prisma.$transaction(async (transaction) => {
    const run = await transaction.searchRun.create({
      data: {
        workspaceId,
        query: 'businesses',
        centerName: input.data.label,
        latitude: input.data.latitude,
        longitude: input.data.longitude,
        radiusMeters: input.data.radiusMeters,
        resultsCount: results.length,
        metadata: { provider: 'Foursquare Places', newlyAdded: fresh.length },
      },
    });

    const createdLeads = leadData.length
      ? await transaction.lead.createManyAndReturn({
        data: leadData,
        select: { id: true, placeId: true },
      })
      : [];

    const portfolioLinks = createdLeads.flatMap((lead) =>
      portfolio.map((work) => ({ leadId: lead.id, portfolioId: work.id })),
    );
    if (portfolioLinks.length) {
      await transaction.leadPortfolio.createMany({ data: portfolioLinks });
    }

    const discoveredEvents = createdLeads.map((lead) => {
      if (!lead.placeId) throw new Error('Created lead is missing its place ID.');
      const place = placesById.get(lead.placeId);
      if (!place) throw new Error('Created lead does not match the current search results.');
      return {
        workspaceId,
        leadId: lead.id,
        actorId: userId,
        eventType: 'lead.discovered',
        metadata: { searchRunId: run.id, provider: 'foursquare', distanceMeters: place.distanceMeters },
      };
    });
    await transaction.activityEvent.createMany({
      data: [
        ...discoveredEvents,
        {
          workspaceId,
          actorId: userId,
          eventType: 'search.completed',
          metadata: {
            searchRunId: run.id,
            centerName: input.data.label,
            resultsCount: results.length,
            newlyAdded: fresh.length,
          },
        },
      ],
    });
    return run;
  });

  return res.json({
    searchId: searchRun.id,
    resultsCount: results.length,
    newlyAdded: fresh.length,
    leads: await listLeads(workspaceId),
  });
}
