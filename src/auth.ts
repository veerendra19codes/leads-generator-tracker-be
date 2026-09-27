import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

const secret = process.env.JWT_SECRET ?? '';

if (!secret || secret.length < 32) {
  throw new Error('JWT_SECRET must be set to a random value at least 32 characters long.');
}

export type AuthRequest = Request & { workspaceId?: string; userId?: string };

export function createToken(userId: string, workspaceId: string) {
  return jwt.sign({ workspaceId }, secret, { subject: userId, expiresIn: '7d' });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.header('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Sign in to continue.' });

  try {
    const payload = jwt.verify(token, secret) as jwt.JwtPayload;
    if (typeof payload.sub !== 'string' || typeof payload.workspaceId !== 'string') {
      return res.status(401).json({ error: 'Invalid session.' });
    }
    const authReq = req as AuthRequest;
    authReq.userId = payload.sub;
    authReq.workspaceId = payload.workspaceId;
    next();
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
  }
}

export function getWorkspaceId(req: Request) {
  const workspaceId = (req as AuthRequest).workspaceId;
  if (!workspaceId) throw new Error('Workspace context is missing.');
  return workspaceId;
}

export function getUserId(req: Request) {
  const userId = (req as AuthRequest).userId;
  if (!userId) throw new Error('User context is missing.');
  return userId;
}