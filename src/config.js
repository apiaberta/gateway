import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf8'))

const DEV_JWT_SECRET = 'change-me-in-production'

/**
 * JWT signing secret from the environment. Outside production a built-in dev
 * value is allowed so `npm run dev` works without setup. In production the
 * secret must be set and must not be the dev value or the .env.example
 * placeholder, otherwise anyone could forge tokens.
 */
export function resolveJwtSecret(env = process.env) {
  const secret = env.JWT_SECRET
  if (env.NODE_ENV === 'production' && (!secret || secret.startsWith('change-me'))) {
    throw new Error('JWT_SECRET must be set to a strong random value when NODE_ENV=production')
  }
  return secret || DEV_JWT_SECRET
}

export const config = {
  port: parseInt(process.env.PORT || '3000'),
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/apiaberta-gateway',
  jwtSecret: resolveJwtSecret(),
  version: pkg.version,

  // Rate limits per tier (requests per minute)
  tiers: {
    free:  { rpm: 60,   rpd: 1000  },
    pro:   { rpm: 600,  rpd: 10000 },
    admin: { rpm: 6000, rpd: 100000 }
  },

  // Internal service registry
  // Each entry: { prefix, target }
  services: [
    {
      name:   'Fuel Prices (DGEG)',
      prefix: '/fuel',
      target: process.env.FUEL_SERVICE_URL || 'http://localhost:3001'
    },
    {
      name:   'Weather (IPMA)',
      prefix: '/ipma',
      target: process.env.IPMA_SERVICE_URL || 'http://localhost:3002'
    },
    {
      name:   'Public Contracts (BASE)',
      prefix: '/base',
      target: process.env.BASE_SERVICE_URL || 'http://localhost:3003'
    },
    {
      name:   'EV Charging Prices',
      prefix: '/ev',
      target: process.env.EV_SERVICE_URL || 'http://localhost:3004'
    },
    {
      name:   'Portugal Statistics (INE/Eurostat)',
      prefix: '/ine',
      target: process.env.INE_SERVICE_URL || 'http://localhost:3005'
    },
    {
      name:   'Civil Protection (ANPC)',
      prefix: '/anpc',
      target: process.env.ANPC_SERVICE_URL || 'http://localhost:3006'
    },
    {
      name:   'Farmácias (Infarmed / Linha 1400)',
      prefix: '/farmacias',
      target: process.env.FARMACIAS_SERVICE_URL || 'http://localhost:3007'
    },
    {
      name:   'Banco de Portugal (BdP)',
      prefix: '/bdp',
      target: process.env.BDP_SERVICE_URL || 'http://localhost:3008'
    },
    {
      name:   'Public Contracts alias (BASE)',
      prefix: '/contracts',
      target: process.env.BASE_CONTRACTS_ALIAS_URL || 'http://localhost:3003/base'
    },
    {
      name:   'Geographic Data (geoapi.pt)',
      prefix: '/geo',
      target: process.env.GEO_SERVICE_URL || 'http://localhost:3009'
    },
    {
      name:   'Postal / streets / addresses (open data)',
      prefix: '/postal',
      target: process.env.GEO_SERVICE_URL || 'http://localhost:3009'
    },
    {
      name:   'NIF Validator',
      prefix: '/nif',
      target: process.env.NIF_SERVICE_URL || 'http://localhost:3013'
    },
    {
      name:   'PRR / PT2030',
      prefix: '/prr',
      target: process.env.PRR_SERVICE_URL || 'http://localhost:3014'
    },
    {
      name:   'Portugal 2030',
      prefix: '/pt2030',
      target: process.env.PRR_SERVICE_URL || 'http://localhost:3014'
    },
    {
      name:   'DRE Legislation',
      prefix: '/dre',
      target: process.env.DRE_SERVICE_URL || 'http://localhost:3015'
    },
    {
      name:   'NASA FIRMS Fire Hotspots',
      prefix: '/nasafirms',
      target: process.env.NASAFIRMS_SERVICE_URL || 'http://localhost:3012'
    },
    {
      name:   'Carris Metropolitana (realtime)',
      prefix: '/carris',
      target: process.env.CARRIS_SERVICE_URL || 'http://localhost:3017'
    },
    {
      name:   'Transport schedules (GTFS)',
      prefix: '/gtfs',
      target: process.env.GTFS_SERVICE_URL || 'http://localhost:3018'
    },
    {
      name:   'Parlamento (Assembleia da República)',
      prefix: '/parlamento',
      target: process.env.PARLAMENTO_SERVICE_URL || 'http://localhost:3019'
    },
    {
      name:   'SNS Transparência',
      prefix: '/sns',
      target: process.env.SNS_SERVICE_URL || 'http://localhost:3020'
    },
  ]
}
