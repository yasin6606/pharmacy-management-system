# TypeORM migrations

## Policy

- **Development:** `TYPEORM_SYNCHRONIZE=true` may create/alter schema from entities.
- **Production:** keep `TYPEORM_SYNCHRONIZE=false` and apply migrations. The backend runs pending ones at startup.

Migrations are listed in `index.ts` (not found by glob) so that they are part of the webpack bundle.
**Add every new migration there.**

## Included migrations

- `1735603200000-InitialSchema.ts` — creates all tables on an empty database.
- `1735689600000-BaselinePharmacyOps.ts` — additive tables/columns for ops, customers, insurance fields, IRR scale.
- `1735776000000-EmployeeIsActive.ts` — `employees.is_active` for account disable without delete.
- `1767225600000-AlignSchemaWithEntities.ts` — renames baseline columns the entities do not use (keeping data), widens `settings.value`, adds foreign keys and indexes.

## Generate / run

```bash
cd backend
npm run migration:run
# or:
npx typeorm-ts-node-commonjs migration:run -d src/core/config/data-source.ts
```
