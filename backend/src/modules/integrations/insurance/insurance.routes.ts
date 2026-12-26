import {Router} from 'express';
import {InsuranceService} from './insurance.service';
import {InsuranceController} from './insurance.controller';
import {authMiddleware} from '../../../core/middleware/auth';
import {validate} from '../../../core/middleware/validation';
import {submitClaimSchema, validateMemberSchema} from './dto/insurance.dto';
import container from '../../../container';

const router = Router();

const service = container.resolve<InsuranceService>('insuranceService');
const controller = new InsuranceController(service);

router.use(authMiddleware);

/** Validate a claim against the configured insurance adapter */
router.post('/validate', validate(validateMemberSchema), controller.validate);
/** Submit an approved claim */
router.post('/submit', validate(submitClaimSchema), controller.submit);

export default router;
