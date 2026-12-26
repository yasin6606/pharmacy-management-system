import {InitialSchema1735603200000} from './1735603200000-InitialSchema';
import {BaselinePharmacyOps1735689600000} from './1735689600000-BaselinePharmacyOps';
import {EmployeeIsActive1735776000000} from './1735776000000-EmployeeIsActive';
import {AlignSchemaWithEntities1767225600000} from './1767225600000-AlignSchemaWithEntities';

/**
 * Listed explicitly, not by glob, so webpack includes them in the production bundle.
 * Add every new migration here.
 */
export const migrations = [
    InitialSchema1735603200000,
    BaselinePharmacyOps1735689600000,
    EmployeeIsActive1735776000000,
    AlignSchemaWithEntities1767225600000,
];
