import {Request, Response} from 'express';
import {SettingsService} from './settings.service';
import {asyncHandler} from '../../core/utils/asyncHandler';

/** Largest whole amount that fits settings.value, numeric(15,2) */
const MAX_FRANCHISE_AMOUNT = 9_999_999_999_999;

export class SettingsController {
    constructor(private settingsService: SettingsService) {}

    getFranchise = asyncHandler(async (req: Request, res: Response) => {
        const [franchiseAmount, insuranceCoveragePercent, hasFranchise] = await Promise.all([
            this.settingsService.getFranchiseAmount(),
            this.settingsService.getDefaultInsuranceCoveragePercent(),
            this.settingsService.branchHasFranchise(req.user.branchId),
        ]);
        res.json({success: true, data: {franchiseAmount, insuranceCoveragePercent, hasFranchise}});
    });

    updateFranchise = asyncHandler(async (req: Request, res: Response) => {
        const {amount} = req.body;
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > MAX_FRANCHISE_AMOUNT) {
            return res.status(400).json({success: false, message: 'Invalid amount'});
        }
        const result = await this.settingsService.setFranchiseAmount(amount);
        res.json({success: true, data: {franchiseAmount: Number(result.value)}});
    });

    listIntegrations = asyncHandler(async (req: Request, res: Response) => {
        const data = await this.settingsService.listIntegrationsMasked();
        res.json({success: true, data});
    });

    updateIntegrations = asyncHandler(async (req: Request, res: Response) => {
        const {entries} = req.body as {entries?: {key: string; value: string}[]};
        if (!Array.isArray(entries)) {
            return res.status(400).json({success: false, message: 'entries array required'});
        }
        const data = await this.settingsService.upsertIntegrations(entries);
        res.json({success: true, data});
    });
}
