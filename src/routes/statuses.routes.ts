import { Router } from 'express';
import { createStatus, listStatuses } from '../controllers/statuses.controller.js';

export const statusRouter = Router();

statusRouter.get('/', listStatuses);
statusRouter.post('/', createStatus);
