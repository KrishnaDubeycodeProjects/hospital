-- ============================================================================
-- Idempotent schema definition, executed automatically on every boot by
-- Spring Boot's SQL initializer (spring.sql.init.mode=always, see
-- application.yml) via the spring-boot-starter-jdbc dependency already on
-- the classpath. This app talks to Postgres entirely through plain
-- NamedParameterJdbcTemplate SQL -- there are no @Entity classes anywhere,
-- so spring.jpa.hibernate.ddl-auto has nothing to generate DDL from and
-- Flyway's versioned-migration-history model (which fell out of sync with
-- the code and produced "bad SQL grammar" errors) has been replaced by this
-- single, always-safe-to-rerun file instead. Every statement here is
-- CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS, so running it against
-- a fresh DB or a DB that already has some/all of this schema both just
-- work -- mirrors the original Node backend's ad hoc CREATE TABLE IF NOT
-- EXISTS approach (see backend/utils/db.js).
--
-- Everything below lives in its own "clinicqueue" schema, not "public" --
-- the JDBC URL's currentSchema=clinicqueue param (see application.yml) makes
-- it the connection's default, so every unqualified CREATE TABLE/reference
-- here (and every query in the app) resolves inside it. That keeps this app
-- from colliding with whatever else already lives in "public" on the target
-- database (e.g. a shared Supabase project's own "users"/"doctors" tables --
-- CREATE TABLE IF NOT EXISTS is a no-op against an existing same-named
-- table, and ADD COLUMN IF NOT EXISTS would then silently bolt this app's
-- columns onto it instead of creating its own).
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS clinicqueue;

-- ----------------------------------------------------------------------------
-- hospitals: location (DIGIPIN-based), OPD hours, counters, and profile.
-- See HospitalService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hospitals (
  id SERIAL PRIMARY KEY,
  uri_slug VARCHAR(100) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  address TEXT,
  digipin CHAR(10) NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  open_time TIME NOT NULL DEFAULT '09:00',
  close_time TIME NOT NULL DEFAULT '17:00',
  avg_service_minutes INT NOT NULL DEFAULT 10,
  min_service_minutes INT,
  active_counters INT NOT NULL DEFAULT 1,
  doctor_join_code VARCHAR(20),
  ownership VARCHAR(50),
  year_established INT,
  accreditation TEXT,
  gender_specific VARCHAR(10),
  categories TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Self-heals a "hospitals" table created by an earlier version of this file.
ALTER TABLE hospitals
  ADD COLUMN IF NOT EXISTS min_service_minutes INT,
  ADD COLUMN IF NOT EXISTS doctor_join_code VARCHAR(20),
  ADD COLUMN IF NOT EXISTS ownership VARCHAR(50),
  ADD COLUMN IF NOT EXISTS year_established INT,
  ADD COLUMN IF NOT EXISTS accreditation TEXT,
  ADD COLUMN IF NOT EXISTS gender_specific VARCHAR(10),
  ADD COLUMN IF NOT EXISTS categories TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hospitals_doctor_join_code
  ON hospitals (doctor_join_code) WHERE doctor_join_code IS NOT NULL;

-- Placeholder default hospital row (India Gate, Delhi, as a non-null
-- placeholder location) -- HospitalSeedRunner overwrites this from
-- HOSPITAL_* env vars on every boot, so this row is just a safe fallback
-- if the app ever starts against a fresh DB before that runner executes.
INSERT INTO hospitals (uri_slug, name, address, digipin, latitude, longitude, open_time, close_time, avg_service_minutes, active_counters)
SELECT 'main', 'AarogyaFlow Central Hospital', 'Address not yet configured', '3C3P39L8T4', 28.6139, 77.2090, '00:00', '23:59', 10, 1
WHERE NOT EXISTS (SELECT 1 FROM hospitals WHERE uri_slug = 'main');

-- ----------------------------------------------------------------------------
-- tokens: one row per patient queue ticket. See QueueManagerService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tokens (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(50) NOT NULL,
  name VARCHAR(100) NOT NULL,
  age INT,
  gender VARCHAR(10),
  category VARCHAR(100),
  status VARCHAR(20) DEFAULT 'waiting',
  session_step VARCHAR(50) DEFAULT 'welcome',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  served_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  missed_at TIMESTAMP NULL,
  rejected_at TIMESTAMP NULL,
  is_verified BOOLEAN DEFAULT FALSE,
  verified_at TIMESTAMP NULL,
  hospital_id INT,
  patient_digipin CHAR(10),
  patient_lat DOUBLE PRECISION,
  patient_lon DOUBLE PRECISION,
  distance_km DOUBLE PRECISION,
  travel_minutes DOUBLE PRECISION,
  treatment_remaining_minutes DOUBLE PRECISION,
  notified_ready_at TIMESTAMP,
  anomaly_control_until TIMESTAMP,
  priority_rank BIGINT,
  counter_id INT,
  reserved_counter_id INT,
  no_show_count INT NOT NULL DEFAULT 0,
  search_offset INT NOT NULL DEFAULT 0,
  daily_number INT,
  target_arrival_time TIMESTAMP,
  selected_travel_minutes INT
);

-- Self-heals a "tokens" table created by an earlier version of this file.
-- Each ALTER is a separate statement so one failure cannot block the others.
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS age INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS gender VARCHAR(10);
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS category VARCHAR(100);
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMP;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS hospital_id INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS patient_digipin CHAR(10);
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS patient_lat DOUBLE PRECISION;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS patient_lon DOUBLE PRECISION;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS distance_km DOUBLE PRECISION;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS travel_minutes DOUBLE PRECISION;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS treatment_remaining_minutes DOUBLE PRECISION;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS notified_ready_at TIMESTAMP;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS anomaly_control_until TIMESTAMP;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS priority_rank BIGINT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS counter_id INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS reserved_counter_id INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS no_show_count INT NOT NULL DEFAULT 0;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS search_offset INT NOT NULL DEFAULT 0;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS daily_number INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS target_arrival_time TIMESTAMP;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS selected_travel_minutes INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS token_code VARCHAR(32);
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS queue_position INT;
ALTER TABLE token_history ADD COLUMN IF NOT EXISTS token_code VARCHAR(32);

-- Speeds up the hot paths in QueueManagerService: phone lookups, status-
-- filtered queue reads, the "how many waiting tokens have a smaller
-- id/priority_rank" position count, and the department-scoped FIFO scan.
CREATE INDEX IF NOT EXISTS idx_tokens_phone ON tokens (phone);
CREATE INDEX IF NOT EXISTS idx_tokens_status ON tokens (status);
CREATE INDEX IF NOT EXISTS idx_tokens_status_id ON tokens (status, id);
CREATE INDEX IF NOT EXISTS idx_tokens_created_at ON tokens (created_at);
CREATE INDEX IF NOT EXISTS idx_tokens_hospital_id ON tokens (hospital_id);
CREATE INDEX IF NOT EXISTS idx_tokens_missed_at ON tokens (missed_at);
CREATE INDEX IF NOT EXISTS idx_tokens_priority_rank ON tokens (priority_rank);
CREATE INDEX IF NOT EXISTS idx_tokens_counter_id ON tokens (counter_id);
CREATE INDEX IF NOT EXISTS idx_tokens_reserved_counter_id ON tokens (reserved_counter_id);
CREATE INDEX IF NOT EXISTS idx_tokens_category ON tokens (category);
CREATE INDEX IF NOT EXISTS idx_tokens_hospital_category_status ON tokens (hospital_id, category, status);
CREATE INDEX IF NOT EXISTS idx_tokens_frozen ON tokens (hospital_id, category, status, target_arrival_time);
CREATE INDEX IF NOT EXISTS idx_tokens_active_daily ON tokens (hospital_id, category, status, daily_number);

-- ----------------------------------------------------------------------------
-- daily_counters: atomic, collision-free sequential token numbering per (hospital, category, date)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS daily_counters (
  hospital_id INT NOT NULL,
  category VARCHAR(100) NOT NULL,
  counter_date DATE NOT NULL,
  last_number INT NOT NULL DEFAULT 0,
  PRIMARY KEY (hospital_id, category, counter_date)
);

-- ----------------------------------------------------------------------------
-- otp_verifications: phone-number OTP hashes/expiry/attempts. See OtpService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS otp_verifications (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(50) NOT NULL,
  code_hash VARCHAR(255) NOT NULL,
  purpose VARCHAR(50) NOT NULL DEFAULT 'registration',
  expires_at TIMESTAMP NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_verifications (phone);
CREATE INDEX IF NOT EXISTS idx_otp_phone_verified ON otp_verifications (phone, verified, expires_at);

-- ----------------------------------------------------------------------------
-- wa_sessions: per-phone WhatsApp bot language/stage. See bot.WaSessionService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wa_sessions (
  phone VARCHAR(32) PRIMARY KEY,
  language VARCHAR(2),
  stage VARCHAR(64) NOT NULL DEFAULT 'awaiting_language',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE wa_sessions ALTER COLUMN stage TYPE VARCHAR(64);
ALTER TABLE wa_sessions ADD COLUMN IF NOT EXISTS prev_stage VARCHAR(64);
ALTER TABLE wa_sessions ADD COLUMN IF NOT EXISTS pending_media_id VARCHAR(255);
ALTER TABLE wa_sessions ADD COLUMN IF NOT EXISTS pending_media_type VARCHAR(32);
ALTER TABLE wa_sessions ADD COLUMN IF NOT EXISTS pending_member_id INTEGER;

ALTER TABLE tokens ADD COLUMN IF NOT EXISTS prev_session_step VARCHAR(64);
ALTER TABLE tokens ALTER COLUMN session_step TYPE VARCHAR(64);

-- ----------------------------------------------------------------------------
-- token_history: durable per-phone visit ledger, archived the moment a token
-- is marked 'completed'. See QueueManagerService#archiveToHistory.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS token_history (
  id SERIAL PRIMARY KEY,
  token_id INT NOT NULL,
  phone VARCHAR(50) NOT NULL,
  name VARCHAR(100) NOT NULL,
  age INT,
  gender VARCHAR(10),
  category VARCHAR(100),
  hospital_id INT,
  counter_id INT,
  created_at TIMESTAMP,
  served_at TIMESTAMP,
  completed_at TIMESTAMP,
  archived_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE token_history
  ADD COLUMN IF NOT EXISTS gender VARCHAR(10),
  ADD COLUMN IF NOT EXISTS category VARCHAR(100),
  ADD COLUMN IF NOT EXISTS hospital_id INT,
  ADD COLUMN IF NOT EXISTS counter_id INT;

CREATE INDEX IF NOT EXISTS idx_token_history_phone ON token_history (phone);
CREATE INDEX IF NOT EXISTS idx_token_history_token_id ON token_history (token_id);

-- ----------------------------------------------------------------------------
-- doctors: phone+OTP accounts, linked to one hospital via its join code, and
-- assigned a counter/department. See DoctorService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doctors (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  hospital_id INT,
  counter_id INT,
  category VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE doctors
  ADD COLUMN IF NOT EXISTS id SERIAL,
  ADD COLUMN IF NOT EXISTS hospital_id INT,
  ADD COLUMN IF NOT EXISTS counter_id INT,
  ADD COLUMN IF NOT EXISTS category VARCHAR(100);

-- Earlier versions of this app connected straight to a Supabase project's default
-- "postgres" DB with no schema of its own, so this CREATE TABLE landed on top of that
-- project's *own* "doctors"/"users" tables sitting in "public" (Supabase Auth's
-- auth.users, judging by their column shape -- encrypted_password, confirmation_token,
-- raw_app_meta_data, etc. -- or a public-schema table referencing it) instead of
-- creating this app's own: "doctors" there was keyed on a NOT NULL "ehrid" column with
-- a foreign key into that "users" table, which this app's INSERTs never populated ("null
-- value in column \"ehrid\"", then a FK violation once a random UUID silenced that).
-- Now that every table in this file lives in its own "clinicqueue" schema (see the
-- CREATE SCHEMA above and currentSchema= in application.yml's datasource url), the
-- CREATE TABLE above always creates a fresh doctors table rather than colliding with
-- one from another project living in "public" -- no ehrid/FK workaround needed.

CREATE INDEX IF NOT EXISTS idx_doctors_hospital_id ON doctors (hospital_id);

-- ----------------------------------------------------------------------------
-- patient_documents: uploaded prescription/report photos, stored as BYTEA
-- (no cloud storage configured). See PatientDocumentService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patient_documents (
  id SERIAL PRIMARY KEY,
  patient_phone VARCHAR(50) NOT NULL,
  patient_name VARCHAR(100) NOT NULL,
  patient_age INT,
  doc_type VARCHAR(20) NOT NULL, -- 'prescription' or 'report'
  hospital_id INT,
  uploaded_by_doctor_id INT,
  file_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  file_size INT NOT NULL,
  file_data BYTEA NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_patient_documents_phone ON patient_documents (patient_phone);
CREATE INDEX IF NOT EXISTS idx_patient_documents_identity ON patient_documents (patient_phone, patient_name, patient_age);

-- Self-heals patient_documents table for off-database file storage
ALTER TABLE patient_documents
  ADD COLUMN IF NOT EXISTS storage_path VARCHAR(500),
  ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64);
ALTER TABLE patient_documents ALTER COLUMN file_data DROP NOT NULL;

-- ----------------------------------------------------------------------------
-- access_requests / access_grants: a doctor's outstanding "let me view your
-- records" request (code + QR), and the revocable consent grant created once
-- a patient claims one. See AccessService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS access_requests (
  id SERIAL PRIMARY KEY,
  code VARCHAR(20) NOT NULL UNIQUE,
  doctor_id INT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | claimed | expired
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  claimed_by_phone VARCHAR(50),
  claimed_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_access_requests_code ON access_requests (code);

CREATE TABLE IF NOT EXISTS access_grants (
  id SERIAL PRIMARY KEY,
  doctor_id INT NOT NULL,
  patient_phone VARCHAR(50) NOT NULL,
  source_request_id INT,
  granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMP,
  revoked_by VARCHAR(20) -- 'patient' or 'doctor'
);

CREATE INDEX IF NOT EXISTS idx_access_grants_patient_phone ON access_grants (patient_phone);
CREATE INDEX IF NOT EXISTS idx_access_grants_doctor_id ON access_grants (doctor_id);
CREATE INDEX IF NOT EXISTS idx_access_grants_active ON access_grants (patient_phone, doctor_id);

-- ----------------------------------------------------------------------------
-- hospital_departments: one row per (hospital, category) queue -- how many
-- counters staff that department. See HospitalDepartmentService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hospital_departments (
  id SERIAL PRIMARY KEY,
  hospital_id INT NOT NULL,
  category VARCHAR(100) NOT NULL,
  active_counters INT NOT NULL DEFAULT 1,
  avg_service_minutes INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Backs both lookups and the ON CONFLICT (hospital_id, category) upsert in
-- HospitalDepartmentService#ensure.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hospital_departments_unique ON hospital_departments (hospital_id, category);

-- ----------------------------------------------------------------------------
-- time_slots / time_slot_doctors: OPD time windows within a day, each
-- assigned to a list of doctors. See TimeSlotService.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS time_slots (
  id SERIAL PRIMARY KEY,
  hospital_id INT NOT NULL,
  category VARCHAR(100),
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_time_slots_hospital_date ON time_slots (hospital_id, slot_date);

CREATE TABLE IF NOT EXISTS time_slot_doctors (
  time_slot_id INT NOT NULL,
  doctor_id INT NOT NULL,
  PRIMARY KEY (time_slot_id, doctor_id)
);

CREATE INDEX IF NOT EXISTS idx_time_slot_doctors_doctor ON time_slot_doctors (doctor_id);

-- ----------------------------------------------------------------------------
-- family_units & family_members: Local Family Account management
-- Primary user links family members with or without ABHA.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS family_units (
  id SERIAL PRIMARY KEY,
  primary_phone VARCHAR(50) NOT NULL UNIQUE,
  head_name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_family_units_phone ON family_units (primary_phone);

CREATE TABLE IF NOT EXISTS family_members (
  id SERIAL PRIMARY KEY,
  family_unit_id INT NOT NULL REFERENCES family_units(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  dob DATE,
  age INT,
  gender VARCHAR(10),
  relationship VARCHAR(50) NOT NULL,
  phone VARCHAR(50),
  abha_number VARCHAR(100),
  abha_address VARCHAR(100),
  is_abha_linked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_family_members_unit ON family_members (family_unit_id);
CREATE INDEX IF NOT EXISTS idx_family_members_abha ON family_members (abha_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_family_members_unit_name_rel ON family_members (family_unit_id, name, relationship);

-- ----------------------------------------------------------------------------
-- courses (EpisodeOfCare): Condition-centric continuity of care container
-- Groups all visits, prescriptions, labs, and referrals for a clinical journey
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS courses (
  id SERIAL PRIMARY KEY,
  patient_phone VARCHAR(50) NOT NULL,
  patient_name VARCHAR(100) NOT NULL,
  family_member_id INT REFERENCES family_members(id),
  course_type VARCHAR(100) NOT NULL, -- 'tb_treatment', 'anc_pregnancy', 'hypertension', etc.
  title VARCHAR(200) NOT NULL,
  diagnosis VARCHAR(200) NOT NULL,
  icd10_code VARCHAR(20),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  started_by_doctor_id INT,
  started_at_hospital_id INT,
  current_summary TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  closed_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_courses_phone ON courses (patient_phone);
CREATE INDEX IF NOT EXISTS idx_courses_family_member ON courses (family_member_id);
CREATE INDEX IF NOT EXISTS idx_courses_status ON courses (status);

-- ----------------------------------------------------------------------------
-- course_encounters: Individual doctor consultations within a course
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS course_encounters (
  id SERIAL PRIMARY KEY,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  doctor_id INT NOT NULL,
  hospital_id INT NOT NULL,
  visit_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  chief_complaint TEXT,
  clinical_notes TEXT,
  examination_findings TEXT,
  plan TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_course_encounters_course ON course_encounters (course_id);

-- ----------------------------------------------------------------------------
-- course_prescriptions: FHIR MedicationRequest items linked to a course/encounter
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS course_prescriptions (
  id SERIAL PRIMARY KEY,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  encounter_id INT REFERENCES course_encounters(id),
  doctor_id INT NOT NULL,
  medicine_name VARCHAR(200) NOT NULL,
  snomed_code VARCHAR(50),
  dosage VARCHAR(50) NOT NULL,
  frequency VARCHAR(50) NOT NULL,
  duration_days INT NOT NULL,
  route VARCHAR(50) DEFAULT 'Oral',
  instructions TEXT,
  is_nlem BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_course_prescriptions_course ON course_prescriptions (course_id);

-- ----------------------------------------------------------------------------
-- course_referrals: Tiered priority referrals (Urgent 7d, Semi-Urgent 14d, Routine 30d)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS course_referrals (
  id SERIAL PRIMARY KEY,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  encounter_id INT REFERENCES course_encounters(id),
  referring_doctor_id INT NOT NULL,
  from_hospital_id INT NOT NULL,
  to_hospital_id INT NOT NULL,
  target_department VARCHAR(100) NOT NULL,
  referred_doctor_id INT,
  reason TEXT NOT NULL,
  priority_tier VARCHAR(20) NOT NULL CHECK (priority_tier IN ('urgent_7d', 'semi_urgent_14d', 'routine_30d')),
  valid_until DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'booked', 'completed', 'expired', 'cancelled')),
  qr_payload TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  visited_at TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_course_referrals_course ON course_referrals (course_id);
CREATE INDEX IF NOT EXISTS idx_course_referrals_to_hospital ON course_referrals (to_hospital_id, status);

-- ----------------------------------------------------------------------------
-- course_documents: PDF / Scanned files within a course (Mode 2)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS course_documents (
  id SERIAL PRIMARY KEY,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  encounter_id INT REFERENCES course_encounters(id),
  doc_type VARCHAR(100) NOT NULL, -- 'Chest X-ray', 'Lab Report', 'Discharge Summary', etc.
  file_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  file_size INT NOT NULL,
  storage_path VARCHAR(500),
  file_hash VARCHAR(64),
  file_data BYTEA,
  uploaded_by_doctor_id INT,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_course_documents_course ON course_documents (course_id);
CREATE INDEX IF NOT EXISTS idx_course_documents_hash ON course_documents (file_hash);

-- Alterations for backward compatibility and upgrades
ALTER TABLE course_documents ADD COLUMN IF NOT EXISTS storage_path VARCHAR(500);
ALTER TABLE course_documents ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64);
ALTER TABLE course_documents ALTER COLUMN file_data DROP NOT NULL;

-- Tokens table alterations
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS family_member_id INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS course_id INT;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS referral_id INT;

-- Hospitals table alterations for referral quotas
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS urgent_referral_quota INT DEFAULT 5;
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS standard_referral_quota INT DEFAULT 15;

-- Family members table alterations for abha_number and abha_address length
ALTER TABLE family_members ALTER COLUMN abha_number TYPE VARCHAR(100);
ALTER TABLE family_members ALTER COLUMN abha_address TYPE VARCHAR(100);

-- ABDM HFR (Health Facility Registry) and HPR (Healthcare Professional Registry) Identifiers
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS hfr_id VARCHAR(100) DEFAULT 'IN0001DEMO';
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS hpr_id VARCHAR(100) DEFAULT '91-0000-0000-0000@hpr.abdm';

-- Eka Care & ABDM Dual-Write Sync Tracking Columns
ALTER TABLE course_encounters ADD COLUMN IF NOT EXISTS eka_sync_status VARCHAR(20) DEFAULT 'PENDING';
ALTER TABLE course_encounters ADD COLUMN IF NOT EXISTS eka_record_id VARCHAR(100);
ALTER TABLE course_encounters ADD COLUMN IF NOT EXISTS eka_synced_at TIMESTAMP;
ALTER TABLE course_encounters ADD COLUMN IF NOT EXISTS eka_error TEXT;

ALTER TABLE course_prescriptions ADD COLUMN IF NOT EXISTS eka_sync_status VARCHAR(20) DEFAULT 'PENDING';
ALTER TABLE course_prescriptions ADD COLUMN IF NOT EXISTS eka_record_id VARCHAR(100);
ALTER TABLE course_prescriptions ADD COLUMN IF NOT EXISTS eka_synced_at TIMESTAMP;
ALTER TABLE course_prescriptions ADD COLUMN IF NOT EXISTS eka_error TEXT;

ALTER TABLE course_documents ADD COLUMN IF NOT EXISTS eka_sync_status VARCHAR(20) DEFAULT 'PENDING';
ALTER TABLE course_documents ADD COLUMN IF NOT EXISTS eka_record_id VARCHAR(100);
ALTER TABLE course_documents ADD COLUMN IF NOT EXISTS eka_synced_at TIMESTAMP;
ALTER TABLE course_documents ADD COLUMN IF NOT EXISTS eka_error TEXT;

ALTER TABLE patient_documents ADD COLUMN IF NOT EXISTS eka_sync_status VARCHAR(20) DEFAULT 'PENDING';
ALTER TABLE patient_documents ADD COLUMN IF NOT EXISTS eka_record_id VARCHAR(100);
ALTER TABLE patient_documents ADD COLUMN IF NOT EXISTS eka_synced_at TIMESTAMP;
ALTER TABLE patient_documents ADD COLUMN IF NOT EXISTS eka_error TEXT;

-- ----------------------------------------------------------------------------
-- ASHA & ANM Rural Community Health Module
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS asha_workers (
  id                SERIAL PRIMARY KEY,
  phone             VARCHAR(50) NOT NULL UNIQUE,
  name              VARCHAR(100) NOT NULL,
  village_name      VARCHAR(200) NOT NULL,
  block_name        VARCHAR(200),
  district_name     VARCHAR(200),
  phc_id            INT,
  anm_phone         VARCHAR(50),
  is_active         BOOLEAN DEFAULT TRUE,
  created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_asha_phone ON asha_workers (phone);
CREATE INDEX IF NOT EXISTS idx_asha_village ON asha_workers (village_name);

CREATE TABLE IF NOT EXISTS anm_profiles (
  id                SERIAL PRIMARY KEY,
  phone             VARCHAR(50) NOT NULL UNIQUE,
  name              VARCHAR(100) NOT NULL,
  phc_name          VARCHAR(200),
  qr_code_data      VARCHAR(200) NOT NULL,
  created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_anm_phone ON anm_profiles (phone);
CREATE UNIQUE INDEX IF NOT EXISTS idx_anm_qr ON anm_profiles (qr_code_data);

CREATE TABLE IF NOT EXISTS survey_templates (
  id                SERIAL PRIMARY KEY,
  category_code     VARCHAR(50) NOT NULL,
  category_label    VARCHAR(100) NOT NULL,
  category_label_hi VARCHAR(100),
  icon_name         VARCHAR(50),
  version           INT NOT NULL DEFAULT 1,
  is_active         BOOLEAN DEFAULT TRUE,
  questions         JSONB NOT NULL,
  created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_st_active
  ON survey_templates (category_code, version) WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS survey_responses (
  id                  SERIAL PRIMARY KEY,
  family_unit_id      INT NOT NULL,
  family_member_id    INT NOT NULL,
  template_id         INT NOT NULL REFERENCES survey_templates(id),
  category_code       VARCHAR(50) NOT NULL,
  asha_worker_phone   VARCHAR(50) NOT NULL,
  answers             JSONB NOT NULL,
  synced_to_anm       BOOLEAN NOT NULL DEFAULT FALSE,
  target_anm_phone    VARCHAR(50),
  synced_at           TIMESTAMP,
  offline_id          VARCHAR(50),
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sr_family ON survey_responses (family_unit_id);
CREATE INDEX IF NOT EXISTS idx_sr_member ON survey_responses (family_member_id);
CREATE INDEX IF NOT EXISTS idx_sr_asha ON survey_responses (asha_worker_phone);
CREATE INDEX IF NOT EXISTS idx_sr_anm ON survey_responses (target_anm_phone, synced_to_anm);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sr_offline
  ON survey_responses (offline_id);

CREATE TABLE IF NOT EXISTS follow_up_tasks (
  id                  SERIAL PRIMARY KEY,
  family_unit_id      INT NOT NULL,
  family_member_id    INT NOT NULL,
  asha_worker_phone   VARCHAR(50) NOT NULL,
  task_type           VARCHAR(50) NOT NULL,
  title               VARCHAR(200) NOT NULL,
  description         TEXT,
  due_date            DATE NOT NULL,
  status              VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  source_referral_id  INT,
  completed_at        TIMESTAMP,
  offline_id          VARCHAR(50),
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ft_asha ON follow_up_tasks (asha_worker_phone, status);
CREATE INDEX IF NOT EXISTS idx_ft_due ON follow_up_tasks (due_date, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ft_offline
  ON follow_up_tasks (offline_id);

-- Alterations for family_units in ASHA context
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS village_name VARCHAR(200);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS house_number VARCHAR(50);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS sequential_number INT;
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS visit_interval_days INT;
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS next_visit_date DATE;
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS asha_worker_phone VARCHAR(50);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS last_visited_at TIMESTAMP;
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS building_name VARCHAR(100);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS wing VARCHAR(50);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS floor VARCHAR(20);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS flat_unit_number VARCHAR(50);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS toilet_type VARCHAR(50);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS water_source VARCHAR(50);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS bpl_card BOOLEAN;
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS ration_card_type VARCHAR(30);
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS ration_card_number VARCHAR(30);

CREATE INDEX IF NOT EXISTS idx_fu_asha ON family_units (asha_worker_phone);
CREATE INDEX IF NOT EXISTS idx_fu_seq ON family_units (sequential_number);
CREATE INDEX IF NOT EXISTS idx_fu_next ON family_units (next_visit_date);

-- Alterations for family_members in ASHA context
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS is_pregnant BOOLEAN DEFAULT FALSE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS expected_delivery_date DATE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS lmp_date DATE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS is_hrp BOOLEAN DEFAULT FALSE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS pregnancy_care JSONB DEFAULT '{}'::jsonb;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS has_chronic_condition BOOLEAN DEFAULT FALSE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS chronic_condition_type VARCHAR(100);
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS last_survey_date TIMESTAMP;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS follow_up_due_date DATE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS follow_up_reason VARCHAR(200);

-- Soft-delete columns for offline sync tombstones & audit history
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE;
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE;
ALTER TABLE asha_workers ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(10) DEFAULT 'hi';


-- Sync contract v2: bind offline-created ASHA records to server rows by client UUID.
-- (Also applied at runtime by SyncService.ensureSyncSchema, since SchemaInitRunner is skipped on Lambda.)
ALTER TABLE family_units ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64);
ALTER TABLE family_members ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fu_client_uuid ON family_units (client_uuid) WHERE client_uuid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_fm_client_uuid ON family_members (client_uuid) WHERE client_uuid IS NOT NULL;

-- ASHA meetings (VHSNC / Gram Sabha) synced from the offline outbox
CREATE TABLE IF NOT EXISTS asha_meetings (
  id                SERIAL PRIMARY KEY,
  client_uuid       VARCHAR(64) NOT NULL UNIQUE,
  asha_worker_phone VARCHAR(50) NOT NULL,
  meeting_date      DATE,
  payload           JSONB NOT NULL,
  created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_am_asha ON asha_meetings (asha_worker_phone);

-- Shared household phones: ASHA families may share or omit a contact number.
-- Uniqueness of primary_phone is kept only for hospital family accounts (no asha_worker_phone).
ALTER TABLE family_units DROP CONSTRAINT IF EXISTS family_units_primary_phone_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_fu_phone_hospital ON family_units (primary_phone) WHERE asha_worker_phone IS NULL;

-- CHO sector referral validation (physical referral triage and transport sign-off)
ALTER TABLE follow_up_tasks ADD COLUMN IF NOT EXISTS cho_approved_by VARCHAR(50);
ALTER TABLE follow_up_tasks ADD COLUMN IF NOT EXISTS cho_approved_at TIMESTAMP;
ALTER TABLE follow_up_tasks ADD COLUMN IF NOT EXISTS cho_note TEXT;
ALTER TABLE follow_up_tasks ALTER COLUMN family_member_id DROP NOT NULL;

-- Worker identity: cadre recorded at CHO registration (ASHA / ANM), and provisioned CHO officers
ALTER TABLE asha_workers ADD COLUMN IF NOT EXISTS role VARCHAR(10);
CREATE TABLE IF NOT EXISTS cho_officers (
  id            SERIAL PRIMARY KEY,
  phone         VARCHAR(50) NOT NULL UNIQUE,
  name          VARCHAR(100),
  block_name    VARCHAR(200),
  district_name VARCHAR(200),
  is_active     BOOLEAN DEFAULT TRUE,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Subtask #5: CHO initiatives, audio instructions, structured visit logs & attendance/OD
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS initiative_type VARCHAR(30) DEFAULT 'BROADCAST';
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS start_date DATE;
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS end_date DATE;
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS target_buildings JSONB;
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS assigned_ashas JSONB;
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS has_voice_note BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE nhm_broadcasts ADD COLUMN IF NOT EXISTS audio_duration_sec INT;

CREATE TABLE IF NOT EXISTS nhm_broadcast_audio (
  broadcast_id INT PRIMARY KEY REFERENCES nhm_broadcasts(id),
  content_type VARCHAR(64) NOT NULL,
  file_size    INT NOT NULL,
  duration_sec INT,
  audio_data   BYTEA NOT NULL,
  created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS visit_logs (
  id                SERIAL PRIMARY KEY,
  offline_id        VARCHAR(64),
  asha_worker_phone VARCHAR(50) NOT NULL,
  family_unit_id    INT,
  family_member_id  INT,
  broadcast_id      INT,
  building_name     VARCHAR(100),
  wing              VARCHAR(50),
  floor             VARCHAR(20),
  flat_unit_number  VARCHAR(50),
  start_time        TIMESTAMP,
  end_time          TIMESTAMP,
  duration_mins     INT,
  visit_status      VARCHAR(30) NOT NULL,
  outcome           VARCHAR(100),
  notes             TEXT,
  visit_date        DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vl_offline ON visit_logs (offline_id) WHERE offline_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_vl_asha_date ON visit_logs (asha_worker_phone, visit_date);
CREATE INDEX IF NOT EXISTS idx_vl_family ON visit_logs (family_unit_id);

CREATE TABLE IF NOT EXISTS worker_attendance (
  id                SERIAL PRIMARY KEY,
  asha_worker_phone VARCHAR(20) NOT NULL,
  attendance_date   DATE NOT NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'PRESENT',
  source            VARCHAR(10) NOT NULL DEFAULT 'AUTO',
  marked_by         VARCHAR(50),
  marked_at         TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  note              TEXT,
  UNIQUE (asha_worker_phone, attendance_date)
);



-- Blood Connect: opt-in donor registry and double-consent contact requests.
-- Donor coordinates are rounded by the service before persistence.
CREATE TABLE IF NOT EXISTS blood_donors (
  id BIGSERIAL PRIMARY KEY,
  phone VARCHAR(20) NOT NULL UNIQUE,
  blood_group VARCHAR(3) NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  availability_status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE',
  notification_consent BOOLEAN NOT NULL DEFAULT FALSE,
  location_consent BOOLEAN NOT NULL DEFAULT FALSE,
  notification_consent_at TIMESTAMP,
  location_consent_at TIMESTAMP,
  consent_version VARCHAR(30) NOT NULL DEFAULT 'blood-connect-v1',
  group_verification_status VARCHAR(30) NOT NULL DEFAULT 'SELF_REPORTED',
  donor_name VARCHAR(120),
  city VARCHAR(120),
  donor_code VARCHAR(24),
  source VARCHAR(30) NOT NULL DEFAULT 'WEB',
  last_confirmed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_blood_donor_group CHECK (blood_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  CONSTRAINT chk_blood_donor_availability CHECK (availability_status IN ('AVAILABLE', 'UNAVAILABLE'))
);
CREATE INDEX IF NOT EXISTS idx_blood_donors_search
  ON blood_donors (blood_group, availability_status, notification_consent, location_consent);

CREATE TABLE IF NOT EXISTS blood_donor_contact_requests (
  id BIGSERIAL PRIMARY KEY,
  donor_id BIGINT NOT NULL REFERENCES blood_donors(id) ON DELETE CASCADE,
  requester_phone VARCHAR(20) NOT NULL,
  blood_component VARCHAR(80) NOT NULL,
  share_requester_contact BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  share_contact BOOLEAN NOT NULL DEFAULT FALSE,
  request_code VARCHAR(24),
  requester_name VARCHAR(120),
  patient_location VARCHAR(160),
  requester_lat DOUBLE PRECISION,
  requester_lon DOUBLE PRECISION,
  urgency VARCHAR(30) NOT NULL DEFAULT 'NORMAL',
  message TEXT,
  distance_km DOUBLE PRECISION,
  whatsapp_sent_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at TIMESTAMP,
  CONSTRAINT chk_blood_contact_status CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED'))
);
CREATE INDEX IF NOT EXISTS idx_blood_contact_donor_status
  ON blood_donor_contact_requests (donor_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_blood_contact_requester
  ON blood_donor_contact_requests (requester_phone, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_blood_contact_pending_unique
  ON blood_donor_contact_requests (donor_id, requester_phone)
  WHERE status = 'PENDING';
