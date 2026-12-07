package com.qdischarge.clinicqueue.config;

import lombok.RequiredArgsConstructor;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Ensures Blood Connect tables exist in every runtime, including AWS Lambda
 * where the legacy SchemaInitRunner intentionally skips the full schema.sql script.
 */
@Component
@RequiredArgsConstructor
@Order(2)
public class BloodConnectSchemaRunner implements ApplicationRunner {

    private final JdbcTemplate jdbc;

    @Override
    public void run(ApplicationArguments args) {
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("ALTER TABLE blood_donors ADD COLUMN IF NOT EXISTS donor_name VARCHAR(120)");
        jdbc.execute("ALTER TABLE blood_donors ADD COLUMN IF NOT EXISTS city VARCHAR(120)");
        jdbc.execute("ALTER TABLE blood_donors ADD COLUMN IF NOT EXISTS donor_code VARCHAR(24)");
        jdbc.execute("ALTER TABLE blood_donors ADD COLUMN IF NOT EXISTS source VARCHAR(30) NOT NULL DEFAULT 'WEB'");
        jdbc.execute("""
                CREATE INDEX IF NOT EXISTS idx_blood_donors_search
                  ON blood_donors (blood_group, availability_status, notification_consent, location_consent)
                """);
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS request_code VARCHAR(24)");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS requester_name VARCHAR(120)");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS patient_location VARCHAR(160)");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS requester_lat DOUBLE PRECISION");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS requester_lon DOUBLE PRECISION");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS urgency VARCHAR(30) NOT NULL DEFAULT 'NORMAL'");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS message TEXT");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS distance_km DOUBLE PRECISION");
        jdbc.execute("ALTER TABLE blood_donor_contact_requests ADD COLUMN IF NOT EXISTS whatsapp_sent_at TIMESTAMP");
        jdbc.execute("ALTER TABLE wa_sessions ADD COLUMN IF NOT EXISTS blood_context TEXT");
        jdbc.execute("""
                CREATE INDEX IF NOT EXISTS idx_blood_contact_donor_status
                  ON blood_donor_contact_requests (donor_id, status, created_at DESC)
                """);
        jdbc.execute("""
                CREATE INDEX IF NOT EXISTS idx_blood_contact_requester
                  ON blood_donor_contact_requests (requester_phone, created_at DESC)
                """);
        jdbc.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS idx_blood_contact_pending_unique
                  ON blood_donor_contact_requests (donor_id, requester_phone)
                  WHERE status = 'PENDING'
                """);
    }
}
