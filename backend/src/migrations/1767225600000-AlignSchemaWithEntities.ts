import {MigrationInterface, QueryRunner} from 'typeorm';

/** [table, constraint, column, referenced table] */
const FOREIGN_KEYS: [string, string, string, string][] = [
    ['cash_shifts', 'FK_8b463baf9f9620382e7b29b54da', 'opened_by', 'employees'],
    ['cash_shifts', 'FK_92a46db9566731c4ad1ab76ccbc', 'branch_id', 'branches'],
    ['controlled_drug_logs', 'FK_5e77107380f847aa32bbfe0bc04', 'drug_id', 'drugs'],
    ['controlled_drug_logs', 'FK_73a60f38c09ef88b90bbcbd44c6', 'branch_id', 'branches'],
    ['controlled_drug_logs', 'FK_7c0b699c00cf3aadeafb5310c95', 'dispensed_by', 'employees'],
    ['drug_batches', 'FK_4101a481cb93e7ced63b469f254', 'branch_id', 'branches'],
    ['drug_batches', 'FK_dee856b5ad5bff105175b3ba5a5', 'drug_id', 'drugs'],
    ['employee_branch_history', 'FK_9fa6b9972359ca7ec9f99adde8c', 'branch_id', 'branches'],
    ['employee_branch_history', 'FK_dba79acac08490489744be3d05f', 'employee_id', 'employees'],
    ['employee_sessions', 'FK_09e28618b8048a48c6d7b86181d', 'employee_id', 'employees'],
    ['employees', 'FK_c999a1bbca3c4a8783245fe1df1', 'current_branch_id', 'branches'],
    ['goods_receipts', 'FK_4dc96f6157a0e7865ca1b72aaa5', 'received_by', 'employees'],
    ['goods_receipts', 'FK_d3c8a7fa026b8e9e9b1cc98241a', 'purchase_order_id', 'purchase_orders'],
    ['goods_receipts', 'FK_f32cfe38a7da680f54936e2b9f4', 'branch_id', 'branches'],
    ['loss_reports', 'FK_36b726e027c198fb01705f8a5e7', 'drug_id', 'drugs'],
    ['loss_reports', 'FK_43e2c3407224c0272244ec04ddf', 'reviewed_by', 'employees'],
    ['loss_reports', 'FK_4d4b6e22f1a0ccaf191a0901dce', 'reported_by', 'employees'],
    ['loss_reports', 'FK_efd8efb3ed185b53b75407a2a03', 'branch_id', 'branches'],
    ['prescriptions', 'FK_403373fddf17420205644991af8', 'branch_id', 'branches'],
    ['prescriptions', 'FK_50fcb4a8a7a27348936216b87df', 'customer_id', 'customers'],
    ['prescriptions', 'FK_c20ffcbdf3289c2a4efefec0b55', 'recorded_by', 'employees'],
    ['purchase_orders', 'FK_2b0e6536d50d20e0d46f9e386c3', 'branch_id', 'branches'],
    ['purchase_orders', 'FK_99f44faa1ca8d7ec9ebef918b06', 'created_by', 'employees'],
    ['purchase_orders', 'FK_d16a885aa88447ccfd010e739b0', 'supplier_id', 'suppliers'],
    ['sales_transactions', 'FK_30b655c44d868b54bb43f153af8', 'drug_batch_id', 'drug_batches'],
    ['sales_transactions', 'FK_90ebaff4a2af51acc19508b4e24', 'employee_id', 'employees'],
    ['sales_transactions', 'FK_c6272890d84b4df672608e42c36', 'branch_id', 'branches'],
    ['stock_movements', 'FK_3cc21ca54fa7c719c9e46f89331', 'drug_batch_id', 'drug_batches'],
    ['stock_movements', 'FK_4a0d02f881709cf386d13ce67cc', 'from_branch_id', 'branches'],
    ['stock_movements', 'FK_599ec63c6ab209c4072cb067b88', 'to_branch_id', 'branches'],
    ['stock_movements', 'FK_8a1479840f8ba413f8d5c95c52e', 'performed_by', 'employees'],
];

/** [table, index, columns, unique] */
const INDEXES: [string, string, string, boolean][] = [
    ['audit_logs', 'IDX_177183f29f438c488b5e8510cd', 'actor_id', false],
    ['audit_logs', 'IDX_cee5459245f652b75eb2759b4c', 'action', false],
    ['customers', 'IDX_88acd889fbe17d0e16cc4bc917', 'phone', false],
    ['drug_interactions', 'IDX_fec8ea5e7f04acb5fec7c70d0f', 'drug_a_id, drug_b_id', true],
    ['drugs', 'IDX_7474c5cc436000c725bd92e07b', 'barcode', false],
    ['notification_outbox', 'IDX_4be25232396370a72f99b6be6b', 'recipient', false],
    ['sales_transactions', 'IDX_sales_transactions_basket_id', 'basket_id', false],
    ['sales_transactions', 'IDX_sales_transactions_pos_reference', 'pos_reference', false],
];

/** Tables whose ids BaselinePharmacyOps defaulted to gen_random_uuid() */
const UUID_DEFAULT_TABLES = [
    'customers',
    'employee_sessions',
    'cash_shifts',
    'audit_logs',
    'controlled_drug_logs',
    'invoice_sequences',
    'notification_outbox',
];

/**
 * BaselinePharmacyOps created several tables with column names and types the
 * entities do not use. This brings such databases in line and keeps their data.
 * Every step is a no-op when the schema is already right (fresh or synchronized DBs).
 */
export class AlignSchemaWithEntities1767225600000 implements MigrationInterface {
    name = 'AlignSchemaWithEntities1767225600000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await this.renameColumn(queryRunner, 'customers', 'national_id', 'nationalId');
        await this.renameColumn(queryRunner, 'customers', 'insurance_provider', 'default_insurance_provider');
        await this.renameColumn(queryRunner, 'customers', 'insurance_member_id', 'default_insurance_member_id');
        await queryRunner.query(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS allergies text NULL`);

        await this.renameColumn(queryRunner, 'cash_shifts', 'opened_by_id', 'opened_by');
        await this.renameColumn(queryRunner, 'cash_shifts', 'closed_by_id', 'closed_by');
        await this.renameColumn(queryRunner, 'controlled_drug_logs', 'dispensed_by_id', 'dispensed_by');

        await queryRunner.query(`
            ALTER TABLE notification_outbox ADD COLUMN IF NOT EXISTS sent_at timestamp NULL;
            ALTER TABLE notification_outbox ALTER COLUMN channel SET DEFAULT 'sms';
        `);

        for (const table of UUID_DEFAULT_TABLES) {
            await queryRunner.query(`ALTER TABLE ${table} ALTER COLUMN id SET DEFAULT uuid_generate_v4()`);
        }

        await this.alignIntegrationSettings(queryRunner);
        await this.alignInvoiceSequences(queryRunner);

        // numeric(10,2) overflowed on franchise fees of 100,000,000 rials and more
        await queryRunner.query(`ALTER TABLE settings ALTER COLUMN value TYPE numeric(15,2)`);

        // Login lower-cases its input, but staff edits used to store emails as typed.
        // Accounts whose normalised email is shared are left for a manager to resolve.
        await queryRunner.query(`
            UPDATE employees e SET email = lower(trim(e.email))
            WHERE e.email <> lower(trim(e.email))
              AND NOT EXISTS (
                SELECT 1 FROM employees o
                WHERE o.id <> e.id AND lower(trim(o.email)) = lower(trim(e.email))
              )
        `);

        for (const [table, name, columns, unique] of INDEXES) {
            await queryRunner.query(
                `CREATE ${unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS "${name}" ON ${table} (${columns})`
            );
        }
        for (const fk of FOREIGN_KEYS) {
            await this.addForeignKey(queryRunner, ...fk);
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Non-destructive down: keep the aligned schema and its data
        await queryRunner.query(`SELECT 1`);
    }

    private async renameColumn(queryRunner: QueryRunner, table: string, from: string, to: string) {
        if (!(await queryRunner.hasColumn(table, from))) return;
        if (!(await queryRunner.hasColumn(table, to))) {
            await queryRunner.query(`ALTER TABLE ${table} RENAME COLUMN "${from}" TO "${to}"`);
            return;
        }
        // Both exist: fill gaps from the old column and stop it blocking inserts
        await queryRunner.query(`UPDATE ${table} SET "${to}" = "${from}" WHERE "${to}" IS NULL`);
        await queryRunner.query(`ALTER TABLE ${table} ALTER COLUMN "${from}" DROP NOT NULL`);
    }

    /** `key` is the primary key; the surrogate `id` column is left in place, unused. */
    private async alignIntegrationSettings(queryRunner: QueryRunner) {
        await queryRunner.query(`
            ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS updated_at timestamp NOT NULL DEFAULT now();
            ALTER TABLE integration_settings ALTER COLUMN key TYPE varchar(128);
        `);
        if (await queryRunner.hasColumn('integration_settings', 'id')) {
            await queryRunner.query(`
                ALTER TABLE integration_settings DROP CONSTRAINT IF EXISTS integration_settings_pkey;
                ALTER TABLE integration_settings DROP CONSTRAINT IF EXISTS integration_settings_key_key;
                ALTER TABLE integration_settings ALTER COLUMN id DROP NOT NULL;
                ALTER TABLE integration_settings
                  ADD CONSTRAINT "PK_873070a57186820fb23e9323f22" PRIMARY KEY (key);
            `);
        }
    }

    private async alignInvoiceSequences(queryRunner: QueryRunner) {
        await queryRunner.query(`
            DO $$ BEGIN
              IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'invoice_sequences'
                  AND column_name = 'branch_id' AND data_type = 'uuid'
              ) THEN
                ALTER TABLE invoice_sequences ALTER COLUMN branch_id TYPE varchar USING branch_id::text;
              END IF;
              IF EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conrelid = 'invoice_sequences'::regclass
                  AND conname = 'invoice_sequences_branch_id_year_key'
              ) THEN
                ALTER TABLE invoice_sequences RENAME CONSTRAINT invoice_sequences_branch_id_year_key
                  TO "UQ_ad5df4ea9970c6b708c259123b9";
              END IF;
            END $$;
        `);
    }

    /**
     * Adds the constraint without checking old rows first, then validates it.
     * Orphaned legacy rows leave it unvalidated instead of blocking the upgrade;
     * new rows are always checked.
     */
    private async addForeignKey(
        queryRunner: QueryRunner,
        table: string,
        name: string,
        column: string,
        referenced: string
    ) {
        await queryRunner.query(`
            DO $$ BEGIN
              IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conrelid = '${table}'::regclass AND conname = '${name}'
              ) THEN
                ALTER TABLE ${table} ADD CONSTRAINT "${name}"
                  FOREIGN KEY (${column}) REFERENCES ${referenced}(id) NOT VALID;
                BEGIN
                  ALTER TABLE ${table} VALIDATE CONSTRAINT "${name}";
                EXCEPTION WHEN foreign_key_violation THEN
                  RAISE WARNING 'Orphaned rows in ${table}.${column}; constraint left unvalidated';
                END;
              END IF;
            END $$;
        `);
    }
}
