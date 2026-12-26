import {errorHandler} from '../src/core/errors/errorHandler';
import {AppError} from '../src/core/errors/AppError';
import {Request, Response, NextFunction} from 'express';

function mockRes() {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
}

function mockReq(partial: Partial<Request> = {}): Request {
    return {
        method: 'GET',
        path: '/x',
        originalUrl: '/x',
        headers: {},
        ...partial,
    } as Request;
}

describe('errorHandler', () => {
    it('returns AppError status and message', () => {
        const res = mockRes();
        errorHandler(
            new AppError('nope', 403),
            mockReq(),
            res as Response,
            jest.fn() as NextFunction
        );
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                success: false,
                message: 'nope',
                code: 'FORBIDDEN',
            })
        );
    });

    it.each([
        ['22P02', 400, 'DATABASE_ERROR'], // invalid uuid
        ['23502', 400, 'DATABASE_ERROR'], // not null
        ['23505', 409, 'CONFLICT'], // unique
        ['23503', 409, 'CONFLICT'], // foreign key
        ['40P01', 409, 'CONFLICT'], // deadlock
        ['42P01', 500, 'DATABASE_ERROR'], // missing table
    ])('maps database error %s to %i', (sqlState, status, code) => {
        const res = mockRes();
        const err = Object.assign(new Error('db'), {name: 'QueryFailedError', code: sqlState});
        errorHandler(err, mockReq({method: 'POST'} as any), res as Response, jest.fn() as NextFunction);
        expect(res.status).toHaveBeenCalledWith(status);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({success: false, code}));
    });

    it('keeps the 4xx status of errors raised by Express', () => {
        const res = mockRes();
        const err = Object.assign(new Error('request entity too large'), {status: 413});
        errorHandler(err, mockReq(), res as Response, jest.fn() as NextFunction);
        expect(res.status).toHaveBeenCalledWith(413);
    });

    it('maps JWT errors to 401', () => {
        const res = mockRes();
        const err = new Error('jwt expired');
        err.name = 'TokenExpiredError';
        errorHandler(err, mockReq(), res as Response, jest.fn() as NextFunction);
        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({success: false, code: 'UNAUTHORIZED'})
        );
    });

    it('returns 500 for unexpected errors', () => {
        const res = mockRes();
        errorHandler(
            new Error('boom'),
            mockReq(),
            res as Response,
            jest.fn() as NextFunction
        );
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({success: false})
        );
    });
});
