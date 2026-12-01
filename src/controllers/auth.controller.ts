import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { createToken } from '../auth.js';
import { defaultBody, defaultSubject } from '../constants/email-template.js';
import { prisma } from '../db.js';

export async function register(req: Request, res: Response) {
  const input = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(10).max(100),
  }).safeParse(req.body);
  if (!input.success) {
    return res.status(400).json({ error: input.error.issues[0]?.message ?? 'Check your details.' });
  }

  const email = input.data.email.toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const passwordHash = await bcrypt.hash(input.data.password, 12);
  const result = await prisma.$transaction(async (transaction) => {
    const user = await transaction.user.create({
      data: { name: input.data.name, email, passwordHash },
    });
    const workspace = await transaction.workspace.create({
      data: { name: `${input.data.name}'s workspace` },
    });
    await transaction.membership.create({
      data: { userId: user.id, workspaceId: workspace.id, role: 'owner' },
    });
    await transaction.leadStatus.createMany({
      data: [
        { workspaceId: workspace.id, name: 'New', color: '#6A8066', position: 0, isDefault: true },
        { workspaceId: workspace.id, name: 'Mail sent', color: '#B46A50', position: 1 },
      ],
    });
    await transaction.emailTemplate.create({
      data: {
        workspaceId: workspace.id,
        name: 'First introduction',
        subject: defaultSubject,
        body: defaultBody.replace('{{your_name}}', input.data.name),
        isDefault: true,
      },
    });
    return { user, workspace };
  });

  return res.status(201).json({
    token: createToken(result.user.id, result.workspace.id),
    user: { id: result.user.id, name: result.user.name, email: result.user.email },
    workspace: { id: result.workspace.id, name: result.workspace.name },
  });
}

export async function login(req: Request, res: Response) {
  const input = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a valid email and password.' });

  const user = await prisma.user.findUnique({
    where: { email: input.data.email.toLowerCase() },
    include: { memberships: { include: { workspace: true }, take: 1 } },
  });
  const membership = user?.memberships[0];
  if (!user || !membership || !(await bcrypt.compare(input.data.password, user.passwordHash))) {
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  }

  return res.json({
    token: createToken(user.id, membership.workspaceId),
    user: { id: user.id, name: user.name, email: user.email },
    workspace: { id: membership.workspace.id, name: membership.workspace.name },
  });
}
