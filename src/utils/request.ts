import type { Request, Response } from 'express';

export function getRouteParam(req: Request, res: Response, name: string) {
  const value = req.params[name];
  if (typeof value !== 'string' || value.length === 0) {
    res.status(400).json({ error: `Invalid ${name}.` });
    return null;
  }
  return value;
}
