import 'dotenv/config';
import { createApp } from './app.js';
import { logger } from './logger.js';

const port = Number(process.env.PORT ?? 4000);
const app = createApp();

app.listen(port, () => {
  logger.info('server.started', {
    port,
    databaseUrlConfigured: Boolean(process.env.DATABASE_URL),
    foursquareApiKeyConfigured: Boolean(process.env.FOURSQUARE_API_KEY),
  });
});
