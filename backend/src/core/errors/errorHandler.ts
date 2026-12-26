import {Request, Response, NextFunction} from 'express';
import {ZodError} from 'zod';
import {AppError} from './AppError';
import {logger} from '../logger/logger';
import {env} from '../config/env';

function requestId(req: Request): string {
    const headers = req?.headers;
    if (headers && typeof headers['x-request-id'] === 'string' && headers['x-request-id']) {
        return headers['x-request-id'];
    }
    return (req as any)?.id || '-';
}

/** Map a Postgres SQLSTATE to the HTTP error it means for the client. */
function databaseErrorResponse(sqlState: unknown): {status: number; code: string; message: string} {
    const state = typeof sqlState === 'string' ? sqlState : '';
    if (state === '23505') {
        return {status: 409, code: 'CONFLICT', message: 'A record with these values already exists'};
    }
    if (state === '23503') {
        return {
            status: 409,
            code: 'CONFLICT',
            message: 'The record is in use, or refers to a record that does not exist',
        };
    }
    // Deadlock or serialization failure: nothing was saved, the same request can succeed
    if (state === '40P01' || state === '40001') {
        return {status: 409, code: 'CONFLICT', message: 'Another change was in progress, please retry'};
    }
    // Class 22 = bad data (invalid uuid, number out of range); 23502/23514 = missing or disallowed value
    if (state.startsWith('22') || state === '23502' || state === '23514') {
        return {status: 400, code: 'DATABASE_ERROR', message: 'Invalid value in request'};
    }
    return {status: 500, code: 'DATABASE_ERROR', message: 'Database operation failed'};
}

export const errorHandler = (
    err: Error | AppError,
    req: Request,
    res: Response,
    _next: NextFunction
) => {
    const rid = requestId(req);
    const path = `${req.method} ${req.originalUrl || req.path}`;

    // ---- Zod validation ----
    if (err instanceof ZodError) {
        const details = err.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
        }));
        logger.warn('Validation failed', {requestId: rid, path, details});
        return res.status(400).json({
            success: false,
            code: 'VALIDATION_ERROR',
            message: 'Validation failed',
            details,
            requestId: rid,
        });
    }

    // ---- Known operational errors ----
    if (err instanceof AppError) {
        const level = err.isOperational ? 'warn' : 'error';
        logger[level](err.message, {
            requestId: rid,
            path,
            code: err.code,
            statusCode: err.statusCode,
            details: err.details,
            stack: err.isOperational ? undefined : err.stack,
        });

        return res.status(err.statusCode).json({
            success: false,
            code: err.code,
            message: err.message,
            ...(env.NODE_ENV === 'development' && err.details ? {details: err.details} : {}),
            requestId: rid,
        });
    }

    // ---- TypeORM ----
    if (err.name === 'QueryFailedError') {
        logger.error('Database query failed', {
            requestId: rid,
            path,
            message: err.message,
            stack: env.NODE_ENV === 'development' ? err.stack : undefined,
        });
        const mapped = databaseErrorResponse((err as {code?: unknown}).code);
        return res.status(mapped.status).json({
            success: false,
            code: mapped.code,
            message: env.NODE_ENV === 'development' ? err.message : mapped.message,
            requestId: rid,
        });
    }

    // ---- JWT ----
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
        logger.warn('JWT rejected', {requestId: rid, path, name: err.name});
        return res.status(401).json({
            success: false,
            code: 'UNAUTHORIZED',
            message: 'Invalid or expired token',
            requestId: rid,
        });
    }

    // ---- Syntax / body parser ----
    if (err instanceof SyntaxError && 'body' in err) {
        logger.warn('Malformed JSON body', {requestId: rid, path});
        return res.status(400).json({
            success: false,
            code: 'BAD_REQUEST',
            message: 'Malformed JSON body',
            requestId: rid,
        });
    }

    // ---- Client errors raised by Express / body-parser (too large, bad charset, bad URL) ----
    const httpStatus = (err as {status?: unknown}).status;
    if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500) {
        logger.warn('Request rejected', {requestId: rid, path, statusCode: httpStatus, message: err.message});
        return res.status(httpStatus).json({
            success: false,
            code: httpStatus === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
            message: err.message,
            requestId: rid,
        });
    }

    // ---- Unexpected ----
    logger.error('Unhandled error', {
        requestId: rid,
        path,
        message: err.message,
        stack: err.stack,
        name: err.name,
    });

    return res.status(500).json({
        success: false,
        code: 'INTERNAL_ERROR',
        message:
            env.NODE_ENV === 'development'
                ? err.message || 'Internal server error'
                : 'Internal server error',
        requestId: rid,
    });
};
