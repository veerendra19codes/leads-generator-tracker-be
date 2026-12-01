import { Router } from 'express';
import { search, suggest } from '../controllers/places.controller.js';

export const placeRouter = Router();

placeRouter.get('/suggest', suggest);
placeRouter.post('/search', search);
