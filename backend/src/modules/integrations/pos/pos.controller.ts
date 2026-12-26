import {Request, Response} from 'express';
import {PosService} from './pos.service';
import {AppError} from '../../../core/errors/AppError';
import {asyncHandler} from '../../../core/utils/asyncHandler';

export class PosController {
    constructor(private posService: PosService) {}

    initiate = asyncHandler(async (req: Request, res: Response) => {
        const amount = Number(req.body?.amount);
        const terminalId = req.body?.terminalId;
        if (terminalId != null && typeof terminalId !== 'string') {
            throw new AppError('terminalId must be a string', 400);
        }
        const data = await this.posService.initiate(amount, terminalId ?? undefined);
        res.status(201).json({success: true, data});
    });

    confirm = asyncHandler(async (req: Request, res: Response) => {
        const referenceCode = String(req.body?.referenceCode || '');
        const approved = req.body?.approved;
        // Never guess: "false" or a missing value must not count as an approval
        if (typeof approved !== 'boolean') {
            throw new AppError('approved must be true or false', 400);
        }
        const data = await this.posService.confirm(referenceCode, approved);
        res.json({success: data.success, data});
    });

    status = asyncHandler(async (req: Request, res: Response) => {
        const data = await this.posService.getStatus(String(req.params.referenceCode || ''));
        res.json({success: true, data});
    });
}
