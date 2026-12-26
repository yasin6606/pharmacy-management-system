import {MigrationInterface, QueryRunner} from 'typeorm';

/**
 * Creates every table for an empty database.
 *
 * Runs before BaselinePharmacyOps and only uses IF NOT EXISTS, so it leaves the
 * tables of an existing install untouched and just adds the ones it lacks.
 * Foreign keys and indexes are added by AlignSchemaWithEntities, once columns
 * that older installs named differently have been renamed.
 */
export class InitialSchema1735603200000 implements MigrationInterface {
    name = 'InitialSchema1735603200000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

        const enums: Record<string, string> = {
            employees_role_enum: `'junior', 'senior', 'manager', 'accountant'`,
            loss_reports_status_enum: `'pending', 'approved', 'rejected'`,
            sales_transactions_paymentmethod_enum: `'cash', 'transfer', 'pos', 'credit'`,
            stock_movements_type_enum: `'transfer', 'adjustment', 'sale', 'purchase'`,
        };
        for (const [name, values] of Object.entries(enums)) {
            await queryRunner.query(`
                DO $$ BEGIN
                  CREATE TYPE ${name} AS ENUM (${values});
                EXCEPTION WHEN duplicate_object THEN NULL;
                END $$;
            `);
        }

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS audit_logs (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              actor_id uuid,
              actor_email varchar,
              action varchar NOT NULL,
              entity_type varchar,
              entity_id varchar,
              metadata jsonb,
              ip_address varchar,
              created_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS branches (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              name varchar NOT NULL,
              address varchar,
              is_warehouse boolean DEFAULT false NOT NULL,
              has_franchise boolean DEFAULT false NOT NULL,
              CONSTRAINT "PK_7f37d3b42defea97f1df0d19535" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS cash_shifts (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              branch_id uuid NOT NULL,
              opened_by uuid NOT NULL,
              closed_by uuid,
              opened_at timestamp DEFAULT now() NOT NULL,
              closed_at timestamp,
              opening_float numeric(18,0) DEFAULT 0 NOT NULL,
              closing_cash_counted numeric(18,0),
              expected_cash numeric(18,0),
              variance numeric(18,0),
              notes text,
              status varchar DEFAULT 'open' NOT NULL,
              CONSTRAINT "PK_3040bddb5b101defd8eb23d3a8c" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS controlled_drug_logs (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              drug_id uuid NOT NULL,
              branch_id uuid NOT NULL,
              dispensed_by uuid NOT NULL,
              quantity integer NOT NULL,
              patient_name varchar,
              prescription_ref varchar,
              sale_id uuid,
              notes text,
              created_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_ba16abc6d78bc3e8cd9ca15bffc" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS customers (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              first_name varchar NOT NULL,
              last_name varchar NOT NULL,
              phone varchar,
              "nationalId" varchar,
              allergies text,
              default_insurance_provider varchar,
              default_insurance_member_id varchar,
              notes text,
              created_at timestamp DEFAULT now() NOT NULL,
              updated_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_133ec679a801fab5e070f73d3ea" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS drug_batches (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              drug_id uuid NOT NULL,
              branch_id uuid NOT NULL,
              expiration_date date NOT NULL,
              count integer DEFAULT 0 NOT NULL,
              is_offer boolean DEFAULT false NOT NULL,
              exchanged_quantity integer DEFAULT 0 NOT NULL,
              purchase_price numeric(18,0),
              selling_price numeric(18,0),
              version integer NOT NULL,
              CONSTRAINT "PK_59b015a9074ec16eaebaf2f4db9" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS drug_interactions (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              drug_a_id uuid NOT NULL,
              drug_b_id uuid NOT NULL,
              severity varchar DEFAULT 'moderate' NOT NULL,
              description text NOT NULL,
              CONSTRAINT "PK_d568e030baddbbb88761bfaf3f7" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS drugs (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              name varchar NOT NULL,
              brand varchar,
              company varchar NOT NULL,
              entering_date date NOT NULL,
              last_price_update_date timestamp,
              titak_code varchar,
              insurance_eligible boolean DEFAULT false NOT NULL,
              insurance_code varchar,
              barcode varchar,
              is_controlled boolean DEFAULT false NOT NULL,
              min_stock_level integer DEFAULT 0 NOT NULL,
              notes text,
              CONSTRAINT "PK_a3788abdeb2ec977862b17351ad" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS employee_branch_history (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              employee_id uuid NOT NULL,
              branch_id uuid NOT NULL,
              changed_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_233d0a104962814f5b095a2dda2" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS employee_sessions (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              employee_id uuid NOT NULL,
              login_time timestamp DEFAULT now() NOT NULL,
              logout_time timestamp,
              ip_address varchar,
              CONSTRAINT "PK_cf2698511303dbc87e1d3e5d5a6" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS employees (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              email varchar NOT NULL,
              password_hash varchar NOT NULL,
              full_name varchar NOT NULL,
              role employees_role_enum NOT NULL,
              is_active boolean DEFAULT true NOT NULL,
              current_branch_id uuid,
              created_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_b9535a98350d5b26e7eb0c26af4" PRIMARY KEY (id),
              CONSTRAINT "UQ_765bc1ac8967533a04c74a9f6af" UNIQUE (email)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS goods_receipts (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              purchase_order_id uuid,
              branch_id uuid NOT NULL,
              received_by uuid NOT NULL,
              lines jsonb DEFAULT '[]'::jsonb NOT NULL,
              notes text,
              received_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_f8cac411be0211f923e1be8534f" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS integration_settings (
              key varchar(128) NOT NULL,
              value text DEFAULT '' NOT NULL,
              updated_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_873070a57186820fb23e9323f22" PRIMARY KEY (key)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS invoice_sequences (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              branch_id varchar NOT NULL,
              year integer NOT NULL,
              last_number integer DEFAULT 0 NOT NULL,
              prefix varchar,
              CONSTRAINT "PK_8ebfedcc9310ba1fa101a990b77" PRIMARY KEY (id),
              CONSTRAINT "UQ_ad5df4ea9970c6b708c259123b9" UNIQUE (branch_id, year)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS loss_reports (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              reported_by uuid NOT NULL,
              branch_id uuid NOT NULL,
              drug_id uuid NOT NULL,
              quantity integer NOT NULL,
              reason text NOT NULL,
              status loss_reports_status_enum DEFAULT 'pending' NOT NULL,
              reviewed_by uuid,
              reviewed_at timestamp,
              created_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_33ca16ecb9bfb0a572b18937d5e" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS notification_outbox (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              channel varchar DEFAULT 'sms' NOT NULL,
              recipient varchar NOT NULL,
              body text NOT NULL,
              status varchar DEFAULT 'pending' NOT NULL,
              purpose varchar,
              metadata jsonb,
              error_message text,
              created_at timestamp DEFAULT now() NOT NULL,
              sent_at timestamp,
              CONSTRAINT "PK_83d47c7dba1da2d038749fe757e" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS prescriptions (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              external_ref varchar,
              doctor_name varchar,
              doctor_license varchar,
              issued_at date,
              customer_id uuid,
              branch_id uuid NOT NULL,
              recorded_by uuid NOT NULL,
              lines jsonb DEFAULT '[]'::jsonb NOT NULL,
              notes text,
              created_at timestamp DEFAULT now() NOT NULL,
              CONSTRAINT "PK_097b2cc2f2b7e56825468188503" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS purchase_orders (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              supplier_id uuid NOT NULL,
              branch_id uuid NOT NULL,
              created_by uuid NOT NULL,
              created_at timestamp DEFAULT now() NOT NULL,
              items jsonb,
              invoice_image_url varchar,
              CONSTRAINT "PK_05148947415204a897e8beb2553" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS sales_transactions (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              drug_batch_id uuid NOT NULL,
              employee_id uuid NOT NULL,
              branch_id uuid NOT NULL,
              quantity integer NOT NULL,
              unit_price numeric(18,0) NOT NULL,
              total_price numeric(18,0) NOT NULL,
              sold_date timestamp DEFAULT now() NOT NULL,
              is_offer_sale boolean DEFAULT false NOT NULL,
              is_exchange boolean DEFAULT false NOT NULL,
              prescription_ref varchar,
              basket_id uuid,
              franchise_fee numeric(18,0) DEFAULT 0 NOT NULL,
              "paymentMethod" sales_transactions_paymentmethod_enum DEFAULT 'cash' NOT NULL,
              customer_name varchar,
              customer_family varchar,
              customer_phone varchar,
              pos_reference varchar,
              is_paid boolean DEFAULT false NOT NULL,
              insurance_provider varchar(32) DEFAULT 'none' NOT NULL,
              insurance_member_id varchar,
              insurance_coverage_amount numeric(18,0) DEFAULT 0 NOT NULL,
              patient_share_amount numeric(18,0) DEFAULT 0 NOT NULL,
              CONSTRAINT "PK_cb7b77aef6deb4566a38374e641" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS settings (
              key varchar NOT NULL,
              value numeric(15,2) NOT NULL,
              CONSTRAINT "PK_c8639b7626fa94ba8265628f214" PRIMARY KEY (key)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS stock_movements (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              drug_batch_id uuid NOT NULL,
              type stock_movements_type_enum NOT NULL,
              quantity integer NOT NULL,
              from_branch_id uuid,
              to_branch_id uuid,
              performed_by uuid NOT NULL,
              created_at timestamp DEFAULT now() NOT NULL,
              note varchar,
              CONSTRAINT "PK_57a26b190618550d8e65fb860e7" PRIMARY KEY (id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS suppliers (
              id uuid DEFAULT uuid_generate_v4() NOT NULL,
              name varchar NOT NULL,
              contact varchar,
              CONSTRAINT "PK_b70ac51766a9e3144f778cfe81e" PRIMARY KEY (id)
            );
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Non-destructive down: never drop business data
        await queryRunner.query(`SELECT 1`);
    }
}
