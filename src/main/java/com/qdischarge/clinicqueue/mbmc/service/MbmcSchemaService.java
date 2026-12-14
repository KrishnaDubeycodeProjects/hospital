package com.qdischarge.clinicqueue.mbmc.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Ensures MBMC Public Health Admin Panel tables exist idempotently at runtime
 * (safe both on local Spring Boot and AWS Lambda where SchemaInitRunner is skipped).
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MbmcSchemaService {

    private final NamedParameterJdbcTemplate jdbc;
    private final AtomicBoolean ready = new AtomicBoolean(false);

    public void ensureSchema() {
        if (ready.get()) return;
        try {
            Integer count = jdbc.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables " +
                    "WHERE table_schema = 'clinicqueue' AND table_name IN (" +
                    "'mbmc_org_units','mbmc_facilities','mbmc_service_areas','mbmc_buildings'," +
                    "'mbmc_staff_users','mbmc_assignments','mbmc_assignment_history','mbmc_review_events'," +
                    "'mbmc_programme_enrolments','mbmc_vector_inspections','mbmc_outreach_camps'," +
                    "'mbmc_incentive_rate_versions','mbmc_incentive_claims','mbmc_incentive_claim_lines'," +
                    "'mbmc_inventory_items','mbmc_inventory_batches','mbmc_inventory_ledger'," +
                    "'mbmc_audit_events','mbmc_system_settings','mbmc_documents')",
                    Integer.class);
            if (count != null && count >= 20) {
                try {
                    Integer schemaUpToDate = jdbc.getJdbcTemplate().queryForObject(
                            "SELECT (SELECT COUNT(*) FROM information_schema.columns " +
                            "WHERE table_schema = 'clinicqueue' AND table_name = 'family_units' AND column_name = 'area_name') + " +
                            "(SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'clinicqueue' AND indexname = 'idx_mbmc_perf_v1')",
                            Integer.class);
                    if (schemaUpToDate != null && schemaUpToDate >= 2) {
                        ready.set(true);
                        return;
                    }
                    String nullable = jdbc.getJdbcTemplate().queryForObject(
                            "SELECT is_nullable FROM information_schema.columns " +
                            "WHERE table_schema = 'clinicqueue' AND table_name = 'follow_up_tasks' AND column_name = 'family_unit_id'",
                            String.class);
                    if ("NO".equalsIgnoreCase(nullable)) {
                        jdbc.getJdbcTemplate().execute("ALTER TABLE clinicqueue.follow_up_tasks ALTER COLUMN family_unit_id DROP NOT NULL");
                    }
                } catch (Exception ignored) {
                    // Mocked JdbcTemplate or uninitialized schema falls through to idempotent upgrades/indexes below.
                }
            }
        } catch (Exception ignored) {
            // Mocked JdbcTemplate or uninitialized schema falls through.
        }

        String[] ddl = {
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_org_units (" +
                "id SERIAL PRIMARY KEY, unit_type VARCHAR(30) NOT NULL, name VARCHAR(160) NOT NULL, " +
                "official_code VARCHAR(60), parent_id INT REFERENCES clinicqueue.mbmc_org_units(id), " +
                "is_active BOOLEAN NOT NULL DEFAULT TRUE, effective_from DATE NOT NULL DEFAULT CURRENT_DATE, " +
                "effective_to DATE, notes TEXT, created_by VARCHAR(80), updated_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_facilities (" +
                "id SERIAL PRIMARY KEY, facility_type VARCHAR(30) NOT NULL, name VARCHAR(200) NOT NULL, " +
                "code VARCHAR(60) UNIQUE, org_unit_id INT REFERENCES clinicqueue.mbmc_org_units(id), " +
                "address TEXT, contact_phone VARCHAR(40), officer_in_charge VARCHAR(120), " +
                "latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', " +
                "aliases_json JSONB DEFAULT '[]'::jsonb, source_note TEXT, " +
                "effective_from DATE NOT NULL DEFAULT CURRENT_DATE, effective_to DATE, " +
                "created_by VARCHAR(80), updated_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_service_areas (" +
                "id SERIAL PRIMARY KEY, facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), " +
                "org_unit_id INT REFERENCES clinicqueue.mbmc_org_units(id), area_type VARCHAR(30) NOT NULL DEFAULT 'LOCALITY', " +
                "name VARCHAR(180) NOT NULL, parent_area_id INT REFERENCES clinicqueue.mbmc_service_areas(id), " +
                "assigned_asha_phone VARCHAR(50), status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_buildings (" +
                "id SERIAL PRIMARY KEY, service_area_id INT REFERENCES clinicqueue.mbmc_service_areas(id), " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), building_name VARCHAR(160) NOT NULL, " +
                "wing VARCHAR(50), floor_count INT, address TEXT, latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, " +
                "gps_status VARCHAR(30) NOT NULL DEFAULT 'UNAVAILABLE', status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_staff_users (" +
                "id SERIAL PRIMARY KEY, username VARCHAR(80) NOT NULL UNIQUE, full_name VARCHAR(150) NOT NULL, " +
                "employee_code VARCHAR(60) UNIQUE, phone VARCHAR(40), email VARCHAR(150), " +
                "password_hash VARCHAR(200) NOT NULL, role VARCHAR(40) NOT NULL, " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), org_unit_id INT REFERENCES clinicqueue.mbmc_org_units(id), " +
                "supervisor_phone VARCHAR(40), is_active BOOLEAN NOT NULL DEFAULT TRUE, mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE, " +
                "last_login_at TIMESTAMP, created_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS employee_code VARCHAR(60)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS facility_id INT",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS supervisor_phone VARCHAR(50)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS availability_status VARCHAR(30) DEFAULT 'ACTIVE'",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS joining_date DATE",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS training_json JSONB DEFAULT '[]'::jsonb",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS coverage_area TEXT",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS facility_id INT",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS service_area_id INT",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS verification_status VARCHAR(30) DEFAULT 'UNVERIFIED'",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMP",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS area_name VARCHAR(180)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_name VARCHAR(100)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS wing VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS floor VARCHAR(20)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS flat_unit_number VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS village_name VARCHAR(200)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS house_number VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS asha_worker_phone VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS is_pregnant BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS is_hrp BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS expected_delivery_date DATE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS lmp_date DATE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS has_chronic_condition BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS chronic_condition_type VARCHAR(100)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS last_survey_date TIMESTAMP",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS follow_up_due_date DATE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS follow_up_reason VARCHAR(200)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS is_abha_linked BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.follow_up_tasks ALTER COLUMN family_unit_id DROP NOT NULL",
            "ALTER TABLE clinicqueue.follow_up_tasks ALTER COLUMN family_member_id DROP NOT NULL",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_assignments (" +
                "id SERIAL PRIMARY KEY, assignment_code VARCHAR(40) NOT NULL UNIQUE, title VARCHAR(200) NOT NULL, " +
                "task_type VARCHAR(50) NOT NULL, priority VARCHAR(20) NOT NULL DEFAULT 'ROUTINE', " +
                "status VARCHAR(30) NOT NULL DEFAULT 'DRAFT', facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), " +
                "building_name VARCHAR(160), wing VARCHAR(50), floor VARCHAR(20), flat_unit_number VARCHAR(50), " +
                "family_unit_id INT, family_member_id INT, assigned_to_phone VARCHAR(50) NOT NULL, " +
                "assigned_by_user VARCHAR(80) NOT NULL, start_date DATE NOT NULL DEFAULT CURRENT_DATE, " +
                "due_at DATE NOT NULL, instructions TEXT, checklist_json JSONB DEFAULT '[]'::jsonb, " +
                "linked_follow_up_task_id INT, cancel_reason TEXT, override_reason TEXT, " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_assignment_history (" +
                "id SERIAL PRIMARY KEY, assignment_id INT NOT NULL REFERENCES clinicqueue.mbmc_assignments(id) ON DELETE CASCADE, " +
                "from_status VARCHAR(30), to_status VARCHAR(30) NOT NULL, actor VARCHAR(80) NOT NULL, " +
                "reason TEXT, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_review_events (" +
                "id SERIAL PRIMARY KEY, entity_type VARCHAR(40) NOT NULL, entity_id INT NOT NULL, " +
                "client_event_id VARCHAR(80), asha_worker_phone VARCHAR(50), local_event_time TIMESTAMP, " +
                "server_received_time TIMESTAMP, review_status VARCHAR(30) NOT NULL DEFAULT 'PENDING_VERIFICATION', " +
                "reviewer_id VARCHAR(80), reviewer_role VARCHAR(40), decision_reason TEXT, reviewed_at TIMESTAMP, " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_mbmc_rev_entity ON clinicqueue.mbmc_review_events (entity_type, entity_id)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_programme_enrolments (" +
                "id SERIAL PRIMARY KEY, family_member_id INT, family_unit_id INT, " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), programme VARCHAR(40) NOT NULL, " +
                "risk_level VARCHAR(20) NOT NULL DEFAULT 'ROUTINE', risk_source VARCHAR(40) NOT NULL DEFAULT 'CLINICIAN_ENTERED', " +
                "risk_reason TEXT, status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE', next_due_date DATE, " +
                "assigned_asha_phone VARCHAR(50), clinical_notes_restricted TEXT, metadata_json JSONB DEFAULT '{}'::jsonb, " +
                "created_by VARCHAR(80), updated_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_vector_inspections (" +
                "id SERIAL PRIMARY KEY, facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), " +
                "service_area_id INT REFERENCES clinicqueue.mbmc_service_areas(id), building_name VARCHAR(160), " +
                "households_inspected INT NOT NULL DEFAULT 0, containers_checked INT NOT NULL DEFAULT 0, " +
                "larval_finding VARCHAR(40) NOT NULL DEFAULT 'NEGATIVE', fever_cases_found INT NOT NULL DEFAULT 0, " +
                "referral_count INT NOT NULL DEFAULT 0, action_taken TEXT, inspector_phone VARCHAR(50), " +
                "inspection_date DATE NOT NULL DEFAULT CURRENT_DATE, notes TEXT, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_outreach_camps (" +
                "id SERIAL PRIMARY KEY, title VARCHAR(200) NOT NULL, programme VARCHAR(60) NOT NULL, " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), venue VARCHAR(200) NOT NULL, " +
                "camp_date DATE NOT NULL, start_time VARCHAR(20), end_time VARCHAR(20), target_population VARCHAR(200), " +
                "staffing_notes TEXT, supplies_notes TEXT, mobilized_count INT NOT NULL DEFAULT 0, " +
                "attended_count INT NOT NULL DEFAULT 0, services_delivered INT NOT NULL DEFAULT 0, " +
                "referrals_count INT NOT NULL DEFAULT 0, status VARCHAR(30) NOT NULL DEFAULT 'PLANNED', " +
                "created_by VARCHAR(80), created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, " +
                "updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_incentive_rate_versions (" +
                "id SERIAL PRIMARY KEY, task_code VARCHAR(60) NOT NULL, task_name VARCHAR(160) NOT NULL, " +
                "scheme VARCHAR(80) NOT NULL, worker_category VARCHAR(30) NOT NULL DEFAULT 'ASHA', " +
                "geography VARCHAR(20) NOT NULL DEFAULT 'URBAN', amount NUMERIC(10, 2) NOT NULL, " +
                "unit VARCHAR(40) NOT NULL DEFAULT 'PER_VERIFIED_EVENT', eligibility_condition TEXT NOT NULL, " +
                "evidence_requirement TEXT NOT NULL, monthly_cap INT, funding_source VARCHAR(100), " +
                "effective_from DATE NOT NULL, effective_to DATE, source_document VARCHAR(200) NOT NULL, " +
                "approving_authority VARCHAR(160) NOT NULL, is_demo_rate BOOLEAN NOT NULL DEFAULT TRUE, " +
                "is_active BOOLEAN NOT NULL DEFAULT TRUE, created_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_incentive_claims (" +
                "id SERIAL PRIMARY KEY, claim_number VARCHAR(50) NOT NULL UNIQUE, asha_worker_phone VARCHAR(50) NOT NULL, " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), claim_period VARCHAR(10) NOT NULL, " +
                "status VARCHAR(30) NOT NULL DEFAULT 'DRAFT', gross_amount NUMERIC(12, 2) NOT NULL DEFAULT 0, " +
                "deductions NUMERIC(12, 2) NOT NULL DEFAULT 0, net_amount NUMERIC(12, 2) NOT NULL DEFAULT 0, " +
                "verified_by VARCHAR(80), verified_at TIMESTAMP, approved_by VARCHAR(80), approved_at TIMESTAMP, " +
                "accounts_approved_by VARCHAR(80), accounts_approved_at TIMESTAMP, paid_reference VARCHAR(100), " +
                "paid_at TIMESTAMP, rejection_reason TEXT, export_batch_id VARCHAR(60), created_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_incentive_claim_lines (" +
                "id SERIAL PRIMARY KEY, claim_id INT NOT NULL REFERENCES clinicqueue.mbmc_incentive_claims(id) ON DELETE CASCADE, " +
                "rate_version_id INT NOT NULL REFERENCES clinicqueue.mbmc_incentive_rate_versions(id), " +
                "task_code VARCHAR(60) NOT NULL, source_entity_type VARCHAR(40) NOT NULL, source_entity_id INT NOT NULL, " +
                "quantity INT NOT NULL DEFAULT 1, unit_rate NUMERIC(10, 2) NOT NULL, line_amount NUMERIC(12, 2) NOT NULL, " +
                "formula_explanation TEXT NOT NULL, evidence_ref VARCHAR(120), created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_inventory_items (" +
                "id SERIAL PRIMARY KEY, item_code VARCHAR(50) NOT NULL UNIQUE, name VARCHAR(160) NOT NULL, " +
                "category VARCHAR(40) NOT NULL, unit VARCHAR(30) NOT NULL, reorder_threshold INT NOT NULL DEFAULT 10, " +
                "storage_requirement VARCHAR(160), is_active BOOLEAN NOT NULL DEFAULT TRUE, " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_inventory_batches (" +
                "id SERIAL PRIMARY KEY, item_id INT NOT NULL REFERENCES clinicqueue.mbmc_inventory_items(id), " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), batch_number VARCHAR(60) NOT NULL, " +
                "expiry_date DATE, quantity_on_hand INT NOT NULL DEFAULT 0, " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_inventory_ledger (" +
                "id SERIAL PRIMARY KEY, item_id INT NOT NULL REFERENCES clinicqueue.mbmc_inventory_items(id), " +
                "batch_id INT REFERENCES clinicqueue.mbmc_inventory_batches(id), " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), tx_type VARCHAR(30) NOT NULL, " +
                "quantity_delta INT NOT NULL, recipient_worker_phone VARCHAR(50), reference_no VARCHAR(80), " +
                "reason TEXT NOT NULL, performed_by VARCHAR(80) NOT NULL, approved_by VARCHAR(80), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_audit_events (" +
                "id BIGSERIAL PRIMARY KEY, actor_id VARCHAR(80) NOT NULL, actor_role VARCHAR(40) NOT NULL, " +
                "action VARCHAR(80) NOT NULL, entity_type VARCHAR(60) NOT NULL, entity_id VARCHAR(80), " +
                "before_summary TEXT, after_summary TEXT, reason TEXT, " +
                "source_channel VARCHAR(30) NOT NULL DEFAULT 'WEB_ADMIN', ip_address VARCHAR(60), " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_system_settings (" +
                "setting_key VARCHAR(80) PRIMARY KEY, value_json JSONB NOT NULL, updated_by VARCHAR(80), " +
                "updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.mbmc_documents (" +
                "id SERIAL PRIMARY KEY, title VARCHAR(200) NOT NULL, doc_type VARCHAR(50) NOT NULL, " +
                "linked_entity_type VARCHAR(40) NOT NULL DEFAULT 'GENERAL', linked_entity_id INT, " +
                "facility_id INT REFERENCES clinicqueue.mbmc_facilities(id), " +
                "family_unit_id INT, family_member_id INT, visit_log_id INT, programme VARCHAR(40), " +
                "file_name VARCHAR(255) NOT NULL, content_type VARCHAR(100) NOT NULL, " +
                "file_size BIGINT NOT NULL, storage_path VARCHAR(500) NOT NULL, file_hash VARCHAR(64), " +
                "content_bytes BYTEA, " +
                "uploaded_by VARCHAR(80) NOT NULL, uploaded_by_role VARCHAR(40) NOT NULL, " +
                "notes TEXT, is_demo BOOLEAN NOT NULL DEFAULT FALSE, is_deleted BOOLEAN NOT NULL DEFAULT FALSE, " +
                "created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "ALTER TABLE clinicqueue.mbmc_documents ADD COLUMN IF NOT EXISTS content_bytes BYTEA",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_docs_fac ON clinicqueue.mbmc_documents (facility_id, is_deleted, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_docs_entity ON clinicqueue.mbmc_documents (linked_entity_type, linked_entity_id)",
            "CREATE INDEX IF NOT EXISTS idx_fu_fac_del ON clinicqueue.family_units (facility_id, is_deleted)",
            "CREATE INDEX IF NOT EXISTS idx_fu_asha ON clinicqueue.family_units (asha_worker_phone)",
            "CREATE INDEX IF NOT EXISTS idx_fm_unit_del ON clinicqueue.family_members (family_unit_id, is_deleted)",
            "CREATE INDEX IF NOT EXISTS idx_fm_preg_hrp ON clinicqueue.family_members (is_pregnant, is_hrp, has_chronic_condition)",
            "CREATE INDEX IF NOT EXISTS idx_vl_created_desc ON clinicqueue.visit_logs (created_at DESC)",
            "CREATE INDEX IF NOT EXISTS idx_vl_date_status ON clinicqueue.visit_logs (visit_date, visit_status)",
            "CREATE INDEX IF NOT EXISTS idx_vl_asha ON clinicqueue.visit_logs (asha_worker_phone)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_assign_fac_st ON clinicqueue.mbmc_assignments (facility_id, status, due_at)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_assign_phone ON clinicqueue.mbmc_assignments (assigned_to_phone, status)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_claims_fac_st ON clinicqueue.mbmc_incentive_claims (facility_id, status)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_enrol_mem ON clinicqueue.mbmc_programme_enrolments (family_member_id, programme)",
            "CREATE INDEX IF NOT EXISTS idx_wa_date ON clinicqueue.worker_attendance (attendance_date, asha_worker_phone)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_audit_created ON clinicqueue.mbmc_audit_events (created_at DESC)",
            "CREATE INDEX IF NOT EXISTS idx_mbmc_perf_v1 ON clinicqueue.family_units (id)"
        };
        boolean allOk = true;
        for (String s : ddl) {
            try {
                jdbc.getJdbcTemplate().execute(s);
            } catch (Exception e) {
                allOk = false;
                log.warn("MBMC schema statement failed: {} -> {}", s, e.getMessage());
            }
        }
        if (allOk) ready.set(true);
    }
}
