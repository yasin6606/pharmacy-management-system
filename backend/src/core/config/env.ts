import dotenv from 'dotenv';
import path from 'path';

const envFile =
    process.env.NODE_ENV === 'production' ? '.env.production' : '.env.development';

dotenv.config({path: path.join(process.cwd(), envFile)});

function requireInProduction(key: string, value: string | undefined, fallback?: string): string {
    if (value) return value;
    if (process.env.NODE_ENV === 'production') {
        throw new Error(`Missing required environment variable: ${key}`);
    }
    return fallback ?? '';
}

/**
 * Fill in DATABASE_USERNAME / DATABASE_PASSWORD when the URL carries no credentials.
 * Encoding them here lets operators use any character in the password.
 */
export function buildDatabaseUrl(
    url: string | undefined,
    username: string | undefined,
    password: string | undefined
): string | undefined {
    if (!url || !username) return url;
    const match = /^(postgres(?:ql)?:\/\/)([^/@]+)(\/.*)?$/.exec(url);
    if (!match) return url; // already has credentials, or not a form we should touch
    const credentials = [username, password ?? ''].map(encodeURIComponent).join(':');
    return `${match[1]}${credentials}@${match[2]}${match[3] ?? ''}`;
}

export const env = {
    NODE_ENV: process.env.NODE_ENV || 'development',
    PORT: process.env.PORT || '3001',
    DATABASE_USERNAME: process.env.DATABASE_USERNAME,
    DATABASE_PASSWORD: process.env.DATABASE_PASSWORD,
    DATABASE_URL: buildDatabaseUrl(
        process.env.DATABASE_URL,
        process.env.DATABASE_USERNAME,
        process.env.DATABASE_PASSWORD
    ),
    JWT_SECRET: requireInProduction(
        'JWT_SECRET',
        process.env.JWT_SECRET,
        'dev-only-insecure-secret-change-me'
    ),
    /** Access token TTL — prefer hours for pharmacy POS, not multi-day */
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '8h',
    TITAK_API_KEY: process.env.TITAK_API_KEY,
    OCR_SERVICE_URL: process.env.OCR_SERVICE_URL,
    REDIS_URL: process.env.REDIS_URL,
    TYPEORM_SYNCHRONIZE: process.env.TYPEORM_SYNCHRONIZE,
    /** Comma-separated allowed browser origins (e.g. https://pharmacy.example,http://localhost) */
    CORS_ORIGIN: process.env.CORS_ORIGIN || '',
};
