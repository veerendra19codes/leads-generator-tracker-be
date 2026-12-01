import { Router } from 'express';
import { createPortfolio, deletePortfolio, listPortfolio, updatePortfolio } from '../controllers/portfolio.controller.js';

export const portfolioRouter = Router();

portfolioRouter.get('/', listPortfolio);
portfolioRouter.post('/', createPortfolio);
portfolioRouter.patch('/:id', updatePortfolio);
portfolioRouter.delete('/:id', deletePortfolio);
