import { Router } from 'express';
import { listLeads, updateLead, updateLeadPortfolio, sendLeadEmail } from '../controllers/leads.controller.js';

export const leadRouter = Router();

leadRouter.get('/', listLeads);
leadRouter.patch('/:id/portfolio', updateLeadPortfolio);
leadRouter.post('/:id/send', sendLeadEmail);
leadRouter.patch('/:id', updateLead);
