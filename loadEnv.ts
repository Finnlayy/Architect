/**
 * Load env before any module that reads process.env (e.g. KrakenGateway).
 * Prefer .env.local over .env; never log values.
 */
import { config } from 'dotenv';

config({ path: '.env' });
config({ path: '.env.local', override: true });
