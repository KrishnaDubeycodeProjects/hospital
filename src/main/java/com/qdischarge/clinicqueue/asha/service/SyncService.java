package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.dto.FamilyDetailDto;
import com.qdischarge.clinicqueue.asha.dto.FollowUpTaskDto;
import com.qdischarge.clinicqueue.asha.dto.MemberDto;
import com.qdischarge.clinicqueue.asha.dto.SurveyResponseDto;
import com.qdischarge.clinicqueue.asha.dto.SurveyTemplateDto;
import com.qdischarge.clinicqueue.asha.dto.SyncDownloadResponse;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.asha.dto.VisitLogDto;
import com.qdischarge.clinicqueue.security.CurrentUser;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Offline outbox sync for the ASHA app.
 *
 * <h2>Sync contract v2</h2>
 * Every uploaded record carries the client's {@code outboxId} and {@code clientUuid}. Records are
 * bound to server rows by {@code client_uuid} (families, members, meetings) or {@code offline_id}
 * (surveys, follow-ups) — never by guessing. References may be a client UUID or a numeric server
 * id, and every lookup is scoped to the authenticated ASHA's own records. The response contains a
 * per-record {@link SyncRecordResult} so the client can retire accepted items individually.
 *
 * Processing order is families → members → surveys → follow-ups → meetings → deletes, so a
 * record created and deleted within one batch ends up deleted.
 */
@Slf4j
@Service
public class SyncService {

    private final NamedParameterJdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final SurveyService surveyService;
    private CurrentUser currentUser;

    @Autowired
    public SyncService(NamedParameterJdbcTemplate jdbcTemplate, ObjectMapper objectMapper, SurveyService surveyService) {
        this(jdbcTemplate, objectMapper, surveyService, null);
    }

    public SyncService(NamedParameterJdbcTemplate jdbcTemplate, ObjectMapper objectMapper, SurveyService surveyService, CurrentUser currentUser) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.surveyService = surveyService;
        this.currentUser = currentUser;
    }

    @Autowired(required = false)
    void setCurrentUser(CurrentUser currentUser) {
        this.currentUser = currentUser;
    }

    public static final int CONTRACT_VERSION = 2;

    /**
     * Placeholder written by an earlier v2 build for families without a phone (when primary_phone
     * was globally UNIQUE). Phone-less families are now stored as '' — this prefix is only
     * recognised so such rows still download as "no phone".
     */
    static final String NO_PHONE_PREFIX = "NOPHONE-";
    /** Placeholder older app builds substituted for a missing phone; never a real number. */
    private static final String LEGACY_PLACEHOLDER_DIGITS = "919876500000";

    private static final Pattern SERVER_ID = Pattern.compile("^\\d{1,9}$");
    private static final Pattern INT_LIKE = Pattern.compile("^\\d{1,9}(\\.0+)?$");
    private static final Set<String> CATEGORIES = Set.of("PREGNANCY", "CHILD", "DISEASE", "GENERAL");
    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final Map<String, String> VISIT_STATUS_CANONICAL = Map.of(
            "completed", "Completed",
            "house locked", "House Locked",
            "follow-up needed", "Follow-up Needed",
            "followup needed", "Follow-up Needed",
            "not available", "Not Available"
    );

    private static final String PHONE_MATCH =
            "(asha_worker_phone = :ashaPhone OR asha_worker_phone = :rawPhone " +
            "OR (:w10 <> '' AND RIGHT(regexp_replace(COALESCE(asha_worker_phone, ''), '[^0-9]', '', 'g'), 10) = :w10))";
    private static final String F_PHONE_MATCH =
            "(f.asha_worker_phone = :ashaPhone OR f.asha_worker_phone = :rawPhone " +
            "OR (:w10 <> '' AND RIGHT(regexp_replace(COALESCE(f.asha_worker_phone, ''), '[^0-9]', '', 'g'), 10) = :w10))";
    private static final String NOT_DELETED = "(is_deleted = FALSE OR is_deleted IS NULL)";

    private final AtomicBoolean syncSchemaReady = new AtomicBoolean(false);

    // ------------------------------------------------------------------------------------------
    // Schema (idempotent; also in schema.sql, but SchemaInitRunner is skipped on AWS Lambda)
    // ------------------------------------------------------------------------------------------

    public void ensureSchema() {
        ensureSyncSchema();
    }

    public void ensureSyncSchema() {
        if (syncSchemaReady.get()) return;
        if (jdbcTemplate.getJdbcTemplate() == null) return;
        try {
            // Fast lock-free readiness check avoids 30+ redundant DDL locks on cold AWS Lambda containers.
            Integer readyCount = jdbcTemplate.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM information_schema.columns " +
                    "WHERE table_schema = 'clinicqueue' AND (" +
                    "  (table_name = 'family_units' AND column_name IN ('client_uuid', 'flat_unit_number', 'toilet_type', 'water_source', 'ration_card_number', 'area_name', 'latitude', 'building_latitude')) OR " +
                    "  (table_name = 'family_members' AND column_name IN ('client_uuid', 'lmp_date', 'is_hrp', 'pregnancy_care', 'delivery_outcome', 'child_vaccinations_json')) OR " +
                    "  (table_name = 'asha_buildings' AND column_name IN ('client_uuid', 'latitude')) OR " +
                    "  (table_name = 'follow_up_tasks' AND column_name = 'family_member_id' AND is_nullable = 'YES') OR " +
                    "  (table_name = 'follow_up_tasks' AND column_name = 'family_unit_id' AND is_nullable = 'YES') OR " +
                    "  (table_name = 'visit_logs' AND column_name = 'distance_meters') OR " +
                    "  (table_name = 'worker_attendance' AND column_name = 'attendance_date') OR " +
                    "  (table_name = 'worker_location_nonces' AND column_name = 'evidence_nonce')" +
                    ")",
                    Integer.class);
            if (readyCount != null && readyCount >= 21) {
                syncSchemaReady.set(true);
                return;
            }
        } catch (Exception ignored) {
            // Mocked JdbcTemplate or embedded DB falls through to idempotent DDL below.
        }
        String[] ddl = {
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_name VARCHAR(100)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS wing VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS floor VARCHAR(20)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS flat_unit_number VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS toilet_type VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS water_source VARCHAR(50)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS bpl_card BOOLEAN",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS ration_card_type VARCHAR(30)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS ration_card_number VARCHAR(30)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS lmp_date DATE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS is_hrp BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS pregnancy_care JSONB DEFAULT '{}'::jsonb",
            "ALTER TABLE clinicqueue.follow_up_tasks ALTER COLUMN family_unit_id DROP NOT NULL",
            "ALTER TABLE clinicqueue.follow_up_tasks ALTER COLUMN family_member_id DROP NOT NULL",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_fu_client_uuid ON clinicqueue.family_units (client_uuid) WHERE client_uuid IS NOT NULL",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_fm_client_uuid ON clinicqueue.family_members (client_uuid) WHERE client_uuid IS NOT NULL",
            "CREATE TABLE IF NOT EXISTS clinicqueue.asha_meetings (" +
                "id SERIAL PRIMARY KEY, client_uuid VARCHAR(64) NOT NULL UNIQUE, asha_worker_phone VARCHAR(50) NOT NULL, " +
                "meeting_date DATE, payload JSONB NOT NULL, " +
                "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
            "CREATE INDEX IF NOT EXISTS idx_am_asha ON clinicqueue.asha_meetings (asha_worker_phone)",
            // Shared household phones: ASHA-registered families may share (or omit) a contact number,
            // so the global UNIQUE(primary_phone) is replaced by uniqueness for hospital family
            // accounts only (rows with no asha_worker_phone).
            "DO $$ DECLARE c text; BEGIN " +
                "SELECT con.conname INTO c FROM pg_constraint con " +
                "JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey) " +
                "WHERE con.conrelid = 'clinicqueue.family_units'::regclass AND con.contype = 'u' " +
                "AND array_length(con.conkey, 1) = 1 AND att.attname = 'primary_phone' LIMIT 1; " +
                "IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE clinicqueue.family_units DROP CONSTRAINT %I', c); END IF; " +
                "END $$",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_fu_phone_hospital ON clinicqueue.family_units (primary_phone) WHERE asha_worker_phone IS NULL",
            // CHO sector referral validation (who approved, when, transport/triage note)
            "ALTER TABLE clinicqueue.follow_up_tasks ADD COLUMN IF NOT EXISTS cho_approved_by VARCHAR(50)",
            "ALTER TABLE clinicqueue.follow_up_tasks ADD COLUMN IF NOT EXISTS cho_approved_at TIMESTAMP",
            "ALTER TABLE clinicqueue.follow_up_tasks ADD COLUMN IF NOT EXISTS cho_note TEXT",
            // Worker identity: cadre recorded at CHO registration, and explicitly provisioned CHOs
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS role VARCHAR(10)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.cho_officers (" +
                "id SERIAL PRIMARY KEY, phone VARCHAR(50) NOT NULL UNIQUE, name VARCHAR(100), " +
                "block_name VARCHAR(200), district_name VARCHAR(200), is_active BOOLEAN DEFAULT TRUE, " +
                "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.visit_logs (" +
                "id SERIAL PRIMARY KEY, offline_id VARCHAR(64), asha_worker_phone VARCHAR(50) NOT NULL, " +
                "family_unit_id INT, family_member_id INT, broadcast_id INT, " +
                "building_name VARCHAR(100), wing VARCHAR(50), floor VARCHAR(20), flat_unit_number VARCHAR(50), " +
                "start_time TIMESTAMP, end_time TIMESTAMP, duration_mins INT, " +
                "visit_status VARCHAR(30) NOT NULL, outcome VARCHAR(100), notes TEXT, " +
                "visit_date DATE NOT NULL DEFAULT CURRENT_DATE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_vl_offline ON clinicqueue.visit_logs (offline_id) WHERE offline_id IS NOT NULL",
            "CREATE INDEX IF NOT EXISTS idx_vl_asha_date ON clinicqueue.visit_logs (asha_worker_phone, visit_date)",
            "CREATE INDEX IF NOT EXISTS idx_vl_family ON clinicqueue.visit_logs (family_unit_id)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.worker_attendance (" +
                "id SERIAL PRIMARY KEY, asha_worker_phone VARCHAR(20) NOT NULL, attendance_date DATE NOT NULL, " +
                "status VARCHAR(20) NOT NULL DEFAULT 'PRESENT', source VARCHAR(10) NOT NULL DEFAULT 'AUTO', " +
                "marked_by VARCHAR(50), marked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, note TEXT, " +
                "UNIQUE (asha_worker_phone, attendance_date))",
            "CREATE TABLE IF NOT EXISTS clinicqueue.asha_buildings (" +
                "id SERIAL PRIMARY KEY, client_uuid VARCHAR(64) NOT NULL UNIQUE, asha_worker_phone VARCHAR(50) NOT NULL, " +
                "area_name VARCHAR(180) NOT NULL, cluster_type VARCHAR(30) NOT NULL DEFAULT 'BUILDING', " +
                "cluster_name VARCHAR(180) NOT NULL, building_name VARCHAR(160) NOT NULL, wing VARCHAR(50), " +
                "latitude DOUBLE PRECISION NOT NULL, longitude DOUBLE PRECISION NOT NULL, location_accuracy DOUBLE PRECISION, " +
                "location_captured_at TIMESTAMP, location_provider VARCHAR(40), location_mocked BOOLEAN DEFAULT FALSE, " +
                "is_deleted BOOLEAN DEFAULT FALSE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE INDEX IF NOT EXISTS idx_ab_asha ON clinicqueue.asha_buildings (asha_worker_phone)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS area_name VARCHAR(180)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS cluster_type VARCHAR(30)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS cluster_name VARCHAR(180)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_id VARCHAR(64)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_accuracy DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMP",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_provider VARCHAR(40)",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_mocked BOOLEAN DEFAULT FALSE",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_latitude DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_longitude DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_location_accuracy DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_location_captured_at TIMESTAMP",
            "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_location_provider VARCHAR(40)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS pregnancy_registration_date DATE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS delivery_date DATE",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS delivery_outcome VARCHAR(40)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS hrp_recorded_by VARCHAR(100)",
            "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS child_vaccinations_json JSONB DEFAULT '{}'::jsonb",
            "ALTER TABLE clinicqueue.visit_logs ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.visit_logs ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.visit_logs ADD COLUMN IF NOT EXISTS location_accuracy DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.visit_logs ADD COLUMN IF NOT EXISTS distance_meters DOUBLE PRECISION",
            "ALTER TABLE clinicqueue.visit_logs ADD COLUMN IF NOT EXISTS location_mocked BOOLEAN DEFAULT FALSE",
            "CREATE TABLE IF NOT EXISTS clinicqueue.worker_location_nonces (" +
                "id SERIAL PRIMARY KEY, asha_worker_phone VARCHAR(50) NOT NULL, evidence_nonce VARCHAR(120) NOT NULL, " +
                "operation_id VARCHAR(120), captured_at TIMESTAMP NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, " +
                "UNIQUE (asha_worker_phone, evidence_nonce))"
        };
        boolean allOk = true;
        for (String statement : ddl) {
            try {
                jdbcTemplate.getJdbcTemplate().execute(statement);
            } catch (Exception e) {
                allOk = false;
                log.warn("Sync schema statement failed: {} -> {}", statement, e.getMessage());
            }
        }
        if (allOk) syncSchemaReady.set(true);
    }

    // ------------------------------------------------------------------------------------------
    // Value helpers
    // ------------------------------------------------------------------------------------------

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }

    /** Strict integer parse — no digit scraping. "12" / 12 / "12.0" → 12; "f012-…" → null. */
    private static Integer strictInt(Object o) {
        if (o instanceof Number n) return n.intValue();
        String s = str(o);
        if (s == null || !INT_LIKE.matcher(s).matches()) return null;
        return Integer.parseInt(s.replaceAll("\\.0+$", ""));
    }

    private static boolean isServerId(String ref) {
        return ref != null && SERVER_ID.matcher(ref).matches();
    }

    private static String firstNonNull(String a, String b) {
        return a != null ? a : b;
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }

    private static String isoDate(Object o) {
        LocalDate d = ClinicalValueNormalizer.parseDate(o);
        return d != null ? d.toString() : null;
    }

    private static Double dbl(Object o) {
        if (o instanceof Number n) {
            double v = n.doubleValue();
            return Double.isFinite(v) ? v : null;
        }
        String s = str(o);
        if (s == null) return null;
        try {
            double v = Double.parseDouble(s);
            return Double.isFinite(v) ? v : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Geodesic distance in metres between two WGS84 coordinates (Haversine). */
    public static double haversineMeters(double lat1, double lon1, double lat2, double lon2) {
        final double R = 6371000.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        double c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    public static final double MAX_FAMILY_EDIT_RADIUS_METERS = 500.0;
    public static final double MAX_ALLOWED_ACCURACY_METERS = 35.0;
    public static final double MAX_BUILDING_ACCURACY_METERS = 150.0;
    public static final long MAX_LOCATION_EVIDENCE_AGE_HOURS = 48L;
    public static final long MAX_LOCATION_FUTURE_SKEW_MINUTES = 2L;
    public static final long MAX_LOCATION_OPERATION_DRIFT_MINUTES = 10L;
    public static final String BASELINE_CAPTURE_TYPE = "BASELINE_CAPTURE";

    public static boolean isAuthorizedClinicalHrpRole(String role) {
        if (role == null) return false;
        String r = role.trim().toUpperCase(Locale.ROOT);
        return "CHO".equals(r) || "ANM".equals(r) || "ADMIN".equals(r) || "DOCTOR".equals(r);
    }

    private static Double firstNonNullDbl(Double a, Double b) {
        return a != null ? a : b;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> evidenceMap(Map<String, Object> rec) {
        if (rec == null) return Collections.emptyMap();
        Object rawEv = rec.get("locationEvidence");
        return rawEv instanceof Map<?, ?> m ? (Map<String, Object>) m : rec;
    }

    private static boolean isMockedEvidence(Map<String, Object> ev, Map<String, Object> rec) {
        return Boolean.TRUE.equals(ClinicalValueNormalizer.affirmative(ev.get("mocked")))
                || Boolean.TRUE.equals(ClinicalValueNormalizer.affirmative(ev.get("locationMocked")))
                || (rec != null && rec != ev && (
                        Boolean.TRUE.equals(ClinicalValueNormalizer.affirmative(rec.get("mocked")))
                        || Boolean.TRUE.equals(ClinicalValueNormalizer.affirmative(rec.get("locationMocked")))));
    }

    private static String extractEvidenceNonce(Map<String, Object> ev, Map<String, Object> rec) {
        String nonce = firstNonNull(str(ev.get("evidenceNonce")), str(ev.get("nonce")));
        if (nonce == null && rec != null && rec != ev) {
            nonce = firstNonNull(str(rec.get("evidenceNonce")), str(rec.get("nonce")));
        }
        return nonce;
    }

    private static String extractCaptureType(Map<String, Object> ev, Map<String, Object> rec) {
        String ct = str(ev.get("captureType"));
        if (ct == null && rec != null && rec != ev) {
            ct = str(rec.get("captureType"));
        }
        return ct;
    }

    private static Object extractRawOperationTimestamp(Map<String, Object> ev, Map<String, Object> rec) {
        Object raw = ev.get("operationTimestamp");
        if (raw == null && rec != null && rec != ev) raw = rec.get("operationTimestamp");
        if (raw == null) raw = ev.get("updatedAt");
        if (raw == null && rec != null && rec != ev) raw = rec.get("updatedAt");
        if (raw == null && rec != null && rec.get("answers") instanceof Map<?, ?> ans) {
            raw = ans.get("updatedAt");
        }
        return raw;
    }

    private static String validateLocationEvidencePoint(
            Double lat,
            Double lon,
            Double acc,
            Instant capturedAt,
            boolean mocked,
            Instant operationTimestamp,
            boolean invalidOperationTimestamp) {
        return validateLocationEvidencePoint(
                lat,
                lon,
                acc,
                capturedAt,
                mocked,
                operationTimestamp,
                invalidOperationTimestamp,
                MAX_ALLOWED_ACCURACY_METERS);
    }

    private static String validateLocationEvidencePoint(
            Double lat,
            Double lon,
            Double acc,
            Instant capturedAt,
            boolean mocked,
            Instant operationTimestamp,
            boolean invalidOperationTimestamp,
            double maxAllowedAccuracyMeters) {
        if (mocked) {
            return "LOCATION_MOCK_DETECTED";
        }
        if (lat == null || lon == null || !Double.isFinite(lat) || !Double.isFinite(lon)
                || lat < -90.0 || lat > 90.0 || lon < -180.0 || lon > 180.0) {
            return "LOCATION_EVIDENCE_MISSING";
        }
        if (acc == null || !Double.isFinite(acc) || acc <= 0.0 || acc > maxAllowedAccuracyMeters) {
            return "LOCATION_ACCURACY_POOR";
        }
        if (capturedAt == null || invalidOperationTimestamp) {
            return "LOCATION_EVIDENCE_STALE";
        }
        Instant now = Instant.now();
        if (capturedAt.isAfter(now.plus(MAX_LOCATION_FUTURE_SKEW_MINUTES, ChronoUnit.MINUTES))
                || capturedAt.isBefore(now.minus(MAX_LOCATION_EVIDENCE_AGE_HOURS, ChronoUnit.HOURS))) {
            return "LOCATION_EVIDENCE_STALE";
        }
        if (operationTimestamp != null
                && Math.abs(Duration.between(capturedAt, operationTimestamp).toMillis())
                    > MAX_LOCATION_OPERATION_DRIFT_MINUTES * 60_000L) {
            return "LOCATION_EVIDENCE_STALE";
        }
        return null;
    }

    private static String consumeLocationNonce(
            NamedParameterJdbcTemplate jdbcTemplate,
            String ashaPhone,
            String nonce,
            Instant capturedAt,
            String operationId) {
        if (nonce == null || nonce.isBlank()) {
            return "LOCATION_EVIDENCE_MISSING";
        }
        String normalizedNonce = truncate(nonce.trim(), 120);
        String workerKey = truncate(firstNonNull(str(ashaPhone), "UNKNOWN"), 50);
        String opId = truncate(str(operationId), 120);
        Timestamp capTs = Timestamp.from(capturedAt);
        try {
            jdbcTemplate.update(
                    "INSERT INTO clinicqueue.worker_location_nonces (asha_worker_phone, evidence_nonce, operation_id, captured_at) " +
                    "VALUES (:ashaPhone, :nonce, :opId, :capTs)",
                    new MapSqlParameterSource("ashaPhone", workerKey)
                            .addValue("nonce", normalizedNonce)
                            .addValue("opId", opId)
                            .addValue("capTs", capTs));
            return null;
        } catch (DuplicateKeyException e) {
            return "LOCATION_EVIDENCE_REPLAYED";
        } catch (DataIntegrityViolationException e) {
            String msg = e.getMostSpecificCause() != null ? e.getMostSpecificCause().getMessage() : e.getMessage();
            if (msg != null && (msg.toLowerCase(Locale.ROOT).contains("duplicate") || msg.toLowerCase(Locale.ROOT).contains("unique"))) {
                return "LOCATION_EVIDENCE_REPLAYED";
            }
            log.error("Location nonce integrity violation for worker={}: {}", workerKey, e.getMessage());
            return "LOCATION_VALIDATION_UNAVAILABLE";
        } catch (BadSqlGrammarException e) {
            String msg = e.getMessage() != null ? e.getMessage().toLowerCase(Locale.ROOT) : "";
            if (msg.contains("worker_location_nonces")) {
                log.warn("worker_location_nonces table unavailable; skipping nonce persistence: {}", e.getMessage());
                return null;
            }
            log.error("Location nonce SQL error for worker={}: {}", workerKey, e.getMessage());
            return "LOCATION_VALIDATION_UNAVAILABLE";
        } catch (Exception e) {
            log.error("Fail-closed location nonce persistence error for worker={}: {}", workerKey, e.getMessage());
            return "LOCATION_VALIDATION_UNAVAILABLE";
        }
    }

    private static String validateLocationRecordAndNonce(
            NamedParameterJdbcTemplate jdbcTemplate,
            Map<String, Object> rec,
            String ashaPhone,
            String operationId,
            boolean requireNonce) {
        return validateLocationRecordAndNonce(
                jdbcTemplate, rec, ashaPhone, operationId, requireNonce, MAX_ALLOWED_ACCURACY_METERS);
    }

    private static String validateLocationRecordAndNonce(
            NamedParameterJdbcTemplate jdbcTemplate,
            Map<String, Object> rec,
            String ashaPhone,
            String operationId,
            boolean requireNonce,
            double maxAllowedAccuracyMeters) {
        Map<String, Object> ev = evidenceMap(rec);
        Double evLat = firstNonNullDbl(dbl(ev.get("latitude")), rec != ev ? dbl(rec.get("latitude")) : null);
        Double evLon = firstNonNullDbl(dbl(ev.get("longitude")), rec != ev ? dbl(rec.get("longitude")) : null);
        Double evAcc = firstNonNullDbl(dbl(ev.get("accuracy")), dbl(ev.get("locationAccuracy")));
        if (evAcc == null && ev != rec) {
            evAcc = dbl(rec.get("locationAccuracy"));
        }
        Object rawCap = ev.get("capturedAt") != null ? ev.get("capturedAt") : ev.get("locationCapturedAt");
        if (rawCap == null && ev != rec) {
            rawCap = rec.get("locationCapturedAt");
        }
        Instant evCap = parseInstant(rawCap);
        Object rawOpTs = extractRawOperationTimestamp(ev, rec);
        Instant opTs = parseInstant(rawOpTs);
        boolean invalidOpTs = str(rawOpTs) != null && opTs == null;
        boolean mocked = isMockedEvidence(ev, rec);

        String pointErr = validateLocationEvidencePoint(
                evLat, evLon, evAcc, evCap, mocked, opTs, invalidOpTs, maxAllowedAccuracyMeters);
        if (pointErr != null) {
            return pointErr;
        }
        String nonce = extractEvidenceNonce(ev, rec);
        if (requireNonce || (nonce != null && !nonce.isBlank())) {
            return consumeLocationNonce(jdbcTemplate, ashaPhone, nonce, evCap, operationId);
        }
        return null;
    }

    private String validateLocationRecordAndNonce(
            Map<String, Object> rec,
            String ashaPhone,
            String operationId,
            boolean requireNonce) {
        return validateLocationRecordAndNonce(
                this.jdbcTemplate, rec, ashaPhone, operationId, requireNonce, MAX_ALLOWED_ACCURACY_METERS);
    }

    private String validateLocationRecordAndNonce(
            Map<String, Object> rec,
            String ashaPhone,
            String operationId,
            boolean requireNonce,
            double maxAllowedAccuracyMeters) {
        return validateLocationRecordAndNonce(
                this.jdbcTemplate, rec, ashaPhone, operationId, requireNonce, maxAllowedAccuracyMeters);
    }

    /**
     * Public REST entry-point for validating location evidence on family/member deletions.
     */
    public String validateRestFamilyLocationEvidence(
            Integer familyId,
            String ashaPhone,
            Map<String, Object> rec,
            boolean allowBaselineCapture) {
        ensureSyncSchema();
        return validateFamilyLocationEvidence(
                this.jdbcTemplate,
                familyId,
                rec != null ? rec : Collections.emptyMap(),
                ashaPhone,
                allowBaselineCapture,
                "REST_DELETE_" + familyId);
    }

    /**
     * Shared server-side family location validation used by both sync and REST endpoints.
     */
    public static String validateFamilyLocationEvidence(
            NamedParameterJdbcTemplate jdbcTemplate,
            Integer familyId,
            Map<String, Object> rec,
            String ashaPhone,
            boolean allowBaselineCapture,
            String operationId) {
        if (familyId == null) return null;
        List<Map<String, Object>> rows;
        try {
            rows = jdbcTemplate.queryForList(
                    "SELECT latitude, longitude FROM clinicqueue.family_units WHERE id = :id",
                    new MapSqlParameterSource("id", familyId));
        } catch (Exception e) {
            log.error("Fail-closed location validation DB error for familyId={}: {}", familyId, e.getMessage());
            return "LOCATION_VALIDATION_UNAVAILABLE";
        }
        if (rows.isEmpty()) return null;

        Map<String, Object> safeRec = rec != null ? rec : Collections.emptyMap();
        Map<String, Object> ev = evidenceMap(safeRec);
        Double savedLat = dbl(rows.get(0).get("latitude"));
        Double savedLon = dbl(rows.get(0).get("longitude"));
        if (savedLat == null || savedLon == null) {
            String captureType = extractCaptureType(ev, safeRec);
            if (!allowBaselineCapture || !BASELINE_CAPTURE_TYPE.equalsIgnoreCase(captureType)) {
                return "LOCATION_BASELINE_REQUIRED";
            }
            return validateLocationRecordAndNonce(jdbcTemplate, safeRec, ashaPhone, operationId, true);
        }

        Double evLat = firstNonNullDbl(dbl(ev.get("latitude")), ev != safeRec ? dbl(safeRec.get("latitude")) : null);
        Double evLon = firstNonNullDbl(dbl(ev.get("longitude")), ev != safeRec ? dbl(safeRec.get("longitude")) : null);
        Double evAcc = firstNonNullDbl(dbl(ev.get("accuracy")), dbl(ev.get("locationAccuracy")));
        if (evAcc == null && ev != safeRec) {
            evAcc = dbl(safeRec.get("locationAccuracy"));
        }
        Object rawCap = ev.get("capturedAt") != null ? ev.get("capturedAt") : ev.get("locationCapturedAt");
        if (rawCap == null && ev != safeRec) {
            rawCap = safeRec.get("locationCapturedAt");
        }
        Instant evCap = parseInstant(rawCap);
        Object rawOpTs = extractRawOperationTimestamp(ev, safeRec);
        Instant opTs = parseInstant(rawOpTs);
        boolean invalidOpTs = str(rawOpTs) != null && opTs == null;
        boolean mocked = isMockedEvidence(ev, safeRec);

        String pointErr = validateLocationEvidencePoint(evLat, evLon, evAcc, evCap, mocked, opTs, invalidOpTs);
        if (pointErr != null) {
            return pointErr;
        }
        String nonce = extractEvidenceNonce(ev, safeRec);
        if (nonce == null || nonce.isBlank()) {
            return "LOCATION_EVIDENCE_MISSING";
        }
        double dist = haversineMeters(savedLat, savedLon, evLat, evLon);
        if (dist > MAX_FAMILY_EDIT_RADIUS_METERS) {
            return "LOCATION_OUT_OF_RANGE";
        }
        return consumeLocationNonce(jdbcTemplate, ashaPhone, nonce, evCap, operationId);
    }

    private String validateFamilyLocationEvidence(
            Integer familyId,
            Map<String, Object> rec,
            String ashaPhone,
            boolean allowBaselineCapture,
            String operationId) {
        return validateFamilyLocationEvidence(
                this.jdbcTemplate, familyId, rec, ashaPhone, allowBaselineCapture, operationId);
    }

    private static String rawPhoneOf(String ashaPhone) {
        return ashaPhone != null ? ashaPhone.replace("+91", "").trim() : "";
    }

    private static MapSqlParameterSource scoped(String ashaPhone, String rawPhone) {
        String w10 = ChoReferralService.lastTenDigits(ashaPhone);
        return new MapSqlParameterSource("ashaPhone", ashaPhone)
                .addValue("rawPhone", rawPhone)
                .addValue("w10", w10);
    }

    private List<Integer> ids(String sql, MapSqlParameterSource params) {
        return jdbcTemplate.query(sql, params, (rs, rn) -> rs.getInt(1));
    }

    private static <T> List<T> nz(List<T> list) {
        return list != null ? list : Collections.emptyList();
    }

    /** Binds a client UUID to a legacy row that has none yet (table name is a fixed literal). */
    private void bindClientUuid(String table, int id, String clientUuid) {
        try {
            jdbcTemplate.update("UPDATE clinicqueue." + table + " SET client_uuid = :uuid WHERE id = :id AND client_uuid IS NULL",
                    new MapSqlParameterSource("uuid", clientUuid).addValue("id", id));
        } catch (DuplicateKeyException e) {
            log.warn("client_uuid {} already bound elsewhere in {}", clientUuid, table);
        }
    }

    // ------------------------------------------------------------------------------------------
    // Reference resolution (always scoped to the authenticated ASHA)
    // ------------------------------------------------------------------------------------------

    /**
     * Resolves a family reference: numeric → server id, otherwise → client_uuid. When not found
     * and a sequential number hint is given, a legacy row (uploaded before v2, no client_uuid)
     * with that number is adopted and bound to the UUID. Returns null when unresolvable — callers
     * reject; there is no "first family" fallback.
     */
    Integer resolveFamilyId(String ref, Integer seqHint, String ashaPhone, String rawPhone) {
        if (ref != null) {
            MapSqlParameterSource p = scoped(ashaPhone, rawPhone);
            List<Integer> found = isServerId(ref)
                    ? ids("SELECT id FROM clinicqueue.family_units WHERE id = :id AND " + PHONE_MATCH, p.addValue("id", Integer.parseInt(ref)))
                    : ids("SELECT id FROM clinicqueue.family_units WHERE client_uuid = :uuid AND " + PHONE_MATCH, p.addValue("uuid", ref));
            if (!found.isEmpty()) return found.get(0);
        }
        if (seqHint != null) {
            boolean bindUuid = ref != null && !isServerId(ref);
            List<Integer> found = ids("SELECT id FROM clinicqueue.family_units WHERE sequential_number = :seq AND " + PHONE_MATCH +
                            " AND " + NOT_DELETED + (bindUuid ? " AND client_uuid IS NULL" : "") + " ORDER BY id LIMIT 1",
                    scoped(ashaPhone, rawPhone).addValue("seq", seqHint));
            if (!found.isEmpty()) {
                if (bindUuid) bindClientUuid("family_units", found.get(0), ref);
                return found.get(0);
            }
        }
        return null;
    }

    private Integer resolveFamilyIdByServerId(Integer serverId, String clientUuidToBind, String ashaPhone, String rawPhone) {
        if (serverId == null) return null;
        List<Integer> found = ids(
                "SELECT id FROM clinicqueue.family_units WHERE id = :id AND " + PHONE_MATCH + " AND " + NOT_DELETED,
                scoped(ashaPhone, rawPhone).addValue("id", serverId));
        if (!found.isEmpty()) {
            if (clientUuidToBind != null && !isServerId(clientUuidToBind)) {
                bindClientUuid("family_units", found.get(0), clientUuidToBind);
            }
            return found.get(0);
        }
        return null;
    }

    private Integer resolveFamilyIdWithServer(String ref, Integer serverId, Integer seqHint, String ashaPhone, String rawPhone) {
        Integer found = resolveFamilyId(ref, seqHint, ashaPhone, rawPhone);
        return found != null ? found : resolveFamilyIdByServerId(serverId, ref, ashaPhone, rawPhone);
    }

    /**
     * Resolves a member reference (numeric server id or client_uuid) within the ASHA's families.
     * A legacy member (no client_uuid) is adopted by exact name within the resolved family.
     */
    Integer resolveMemberId(String ref, Integer familyId, String nameHint, String ashaPhone, String rawPhone) {
        if (ref != null) {
            MapSqlParameterSource p = scoped(ashaPhone, rawPhone);
            String where = isServerId(ref) ? "m.id = :ref" : "m.client_uuid = :ref";
            p.addValue("ref", isServerId(ref) ? Integer.parseInt(ref) : ref);
            List<Integer> found = ids("SELECT m.id FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                    "WHERE " + where + " AND " + F_PHONE_MATCH, p);
            if (!found.isEmpty()) return found.get(0);
        }
        if (familyId != null && nameHint != null) {
            boolean bindUuid = ref != null && !isServerId(ref);
            List<Integer> found = ids("SELECT id FROM clinicqueue.family_members WHERE family_unit_id = :fid AND name = :name AND " + NOT_DELETED +
                            (bindUuid ? " AND client_uuid IS NULL" : "") + " ORDER BY id LIMIT 1",
                    new MapSqlParameterSource("fid", familyId).addValue("name", nameHint));
            if (!found.isEmpty()) {
                if (bindUuid) bindClientUuid("family_members", found.get(0), ref);
                return found.get(0);
            }
        }
        return null;
    }

    private Integer resolveMemberIdByServerId(Integer serverId, String clientUuidToBind, String ashaPhone, String rawPhone) {
        if (serverId == null) return null;
        List<Integer> found = ids(
                "SELECT m.id FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                        "WHERE m.id = :id AND " + F_PHONE_MATCH + " AND (m.is_deleted = FALSE OR m.is_deleted IS NULL) AND (f.is_deleted = FALSE OR f.is_deleted IS NULL)",
                scoped(ashaPhone, rawPhone).addValue("id", serverId));
        if (!found.isEmpty()) {
            if (clientUuidToBind != null && !isServerId(clientUuidToBind)) {
                bindClientUuid("family_members", found.get(0), clientUuidToBind);
            }
            return found.get(0);
        }
        return null;
    }

    private Integer resolveMemberIdWithServer(String ref, Integer serverId, Integer familyId, String nameHint, String ashaPhone, String rawPhone) {
        Integer found = resolveMemberId(ref, familyId, nameHint, ashaPhone, rawPhone);
        return found != null ? found : resolveMemberIdByServerId(serverId, ref, ashaPhone, rawPhone);
    }

    private Integer familyOfMember(int memberId) {
        List<Integer> found = ids("SELECT family_unit_id FROM clinicqueue.family_members WHERE id = :id", new MapSqlParameterSource("id", memberId));
        return found.isEmpty() ? null : found.get(0);
    }

    private Integer resolveTemplateId(String categoryCode, Integer givenId) {
        List<Integer> found = ids("SELECT id FROM clinicqueue.survey_templates WHERE category_code = :code AND is_active = TRUE ORDER BY version DESC LIMIT 1",
                new MapSqlParameterSource("code", categoryCode));
        if (!found.isEmpty()) return found.get(0);
        if (givenId != null) {
            found = ids("SELECT id FROM clinicqueue.survey_templates WHERE id = :id", new MapSqlParameterSource("id", givenId));
            if (!found.isEmpty()) return found.get(0);
        }
        return null;
    }

    // ------------------------------------------------------------------------------------------
    // Upload
    // ------------------------------------------------------------------------------------------

    @SuppressWarnings("unchecked")
    public Map<String, Object> upload(String ashaPhone, SyncUploadRequest request) {
        ensureSyncSchema();
        String rawPhone = rawPhoneOf(ashaPhone);
        List<SyncRecordResult> results = new ArrayList<>();

        for (Map<String, Object> rec : nz(request.getBuildings()))
            results.add(guarded("BUILDING", rec, () -> upsertBuilding(rec, ashaPhone)));
        for (Map<String, Object> rec : nz(request.getFamilies()))
            results.add(guarded("FAMILY", rec, () -> upsertFamily(rec, ashaPhone, rawPhone)));
        for (Map<String, Object> rec : nz(request.getMembers()))
            results.add(guarded("MEMBER", rec, () -> upsertMember(rec, ashaPhone, rawPhone)));
        for (Map<String, Object> rec : nz(request.getSurveys()))
            results.add(guarded("SURVEY", rec, () -> upsertSurvey(rec, ashaPhone, rawPhone)));
        for (Map<String, Object> rec : nz(request.getFollowUps()))
            results.add(guarded("FOLLOW_UP", rec, () -> upsertFollowUp(rec, ashaPhone, rawPhone)));
        for (Map<String, Object> rec : nz(request.getMeetings()))
            results.add(guarded("MEETING", rec, () -> upsertMeeting(rec, ashaPhone)));
        for (Map<String, Object> rec : nz(request.getVisitLogs()))
            results.add(guarded("VISIT_LOG", rec, () -> upsertVisitLog(rec, ashaPhone, rawPhone)));
        for (Map<String, Object> rec : nz(request.getDeletedFamilies()))
            results.add(guarded("DELETE_FAMILY", rec, () -> deleteFamily(rec, ashaPhone, rawPhone)));
        for (Map<String, Object> rec : nz(request.getDeletedMembers()))
            results.add(guarded("DELETE_MEMBER", rec, () -> deleteMember(rec, ashaPhone, rawPhone)));

        // Legacy v1 tombstone lists (older app builds) — scoped and GPS-enforced.
        for (Object legacy : nz(request.getDeletedFamilyIds())) {
            Map<String, Object> legacyRec = legacy instanceof Map<?, ?> m
                    ? (Map<String, Object>) m : Collections.emptyMap();
            Integer id = legacy instanceof Map<?, ?> ? strictInt(legacyRec.get("id")) : strictInt(legacy);
            if (id == null) continue;
            MapSqlParameterSource p = scoped(ashaPhone, rawPhone).addValue("id", id);
            List<Integer> fams = ids("SELECT id FROM clinicqueue.family_units WHERE (id = :id OR sequential_number = :id) AND " + PHONE_MATCH, p);
            if (fams.isEmpty()) {
                results.add(SyncRecordResult.accepted(null, String.valueOf(id), "DELETE_FAMILY", null, "NOT_ON_SERVER"));
                continue;
            }
            String locErr = null;
            for (Integer famId : fams) {
                locErr = validateFamilyLocationEvidence(famId, legacyRec, ashaPhone, false, "LEGACY_DELETE_FAMILY_" + id);
                if (locErr != null) break;
            }
            if (locErr != null) {
                results.add(SyncRecordResult.rejected(null, String.valueOf(id), "DELETE_FAMILY", locErr, false));
                continue;
            }
            for (Integer famId : fams) softDeleteFamily(famId);
            results.add(SyncRecordResult.accepted(null, String.valueOf(id), "DELETE_FAMILY", fams.get(0), null));
        }
        for (Object legacy : nz(request.getDeletedMemberIds())) {
            Map<String, Object> legacyRec = legacy instanceof Map<?, ?> m
                    ? (Map<String, Object>) m : Collections.emptyMap();
            Integer id = legacy instanceof Map<?, ?> ? strictInt(legacyRec.get("id")) : strictInt(legacy);
            if (id == null) continue;
            Integer memId = resolveMemberId(String.valueOf(id), null, null, ashaPhone, rawPhone);
            if (memId == null) {
                results.add(SyncRecordResult.accepted(null, String.valueOf(id), "DELETE_MEMBER", null, "NOT_ON_SERVER"));
                continue;
            }
            Integer famId = familyOfMember(memId);
            if (famId == null) {
                results.add(SyncRecordResult.rejected(null, String.valueOf(id), "DELETE_MEMBER", "LOCATION_VALIDATION_UNAVAILABLE", false));
                continue;
            }
            String locErr = validateFamilyLocationEvidence(famId, legacyRec, ashaPhone, false, "LEGACY_DELETE_MEMBER_" + id);
            if (locErr != null) {
                results.add(SyncRecordResult.rejected(null, String.valueOf(id), "DELETE_MEMBER", locErr, false));
                continue;
            }
            softDeleteMember(memId);
            results.add(SyncRecordResult.accepted(null, String.valueOf(id), "DELETE_MEMBER", memId, null));
        }

        long accepted = results.stream().filter(r -> SyncRecordResult.ACCEPTED.equals(r.status())).count();
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("contractVersion", CONTRACT_VERSION);
        response.put("accepted", accepted);
        response.put("rejected", results.size() - accepted);
        response.put("results", results);
        return response;
    }

    /** Runs one record in isolation (autocommit) so a bad record never sinks the batch. */
    private SyncRecordResult guarded(String entity, Map<String, Object> rec, Supplier<SyncRecordResult> work) {
        String outboxId = str(rec.get("outboxId"));
        String clientUuid = firstNonNull(str(rec.get("clientUuid")), str(rec.get("offlineId")));
        try {
            return work.get();
        } catch (DuplicateKeyException e) {
            log.warn("Sync {} {} rejected: duplicate key ({})", entity, clientUuid, e.getMostSpecificCause().getMessage());
            return SyncRecordResult.rejected(outboxId, clientUuid, entity, "DUPLICATE", false);
        } catch (DataIntegrityViolationException e) {
            log.warn("Sync {} {} rejected: invalid data ({})", entity, clientUuid, e.getMostSpecificCause().getMessage());
            return SyncRecordResult.rejected(outboxId, clientUuid, entity, "INVALID_DATA", false);
        } catch (Exception e) {
            log.error("Sync {} {} failed", entity, clientUuid, e);
            return SyncRecordResult.rejected(outboxId, clientUuid, entity, "SERVER_ERROR", true);
        }
    }

    private SyncRecordResult upsertBuilding(Map<String, Object> rec, String ashaPhone) {
        String outboxId = str(rec.get("outboxId"));
        String uuid = str(rec.get("clientUuid"));
        if (uuid == null) return SyncRecordResult.rejected(outboxId, null, "BUILDING", "MISSING_ID", false);
        String areaName = truncate(firstNonNull(str(rec.get("areaName")), str(rec.get("villageName"))), 180);
        String clusterType = truncate(firstNonNull(str(rec.get("clusterType")), "BUILDING"), 30);
        String clusterName = truncate(firstNonNull(str(rec.get("clusterName")), str(rec.get("buildingName"))), 180);
        String buildingName = truncate(firstNonNull(str(rec.get("buildingName")), clusterName), 160);
        String wing = truncate(str(rec.get("wing")), 50);
        Double lat = dbl(rec.get("latitude"));
        Double lon = dbl(rec.get("longitude"));
        Double acc = dbl(rec.get("locationAccuracy"));
        String provider = truncate(str(rec.get("locationProvider")), 40);
        Boolean mocked = ClinicalValueNormalizer.affirmative(rec.get("locationMocked"));
        Instant capInst = parseInstant(rec.get("locationCapturedAt"));
        if (areaName == null || buildingName == null) {
            return SyncRecordResult.rejected(outboxId, uuid, "BUILDING", "INVALID_DATA", false);
        }
        String locErr = validateLocationRecordAndNonce(
                rec, ashaPhone, firstNonNull(outboxId, uuid), false, MAX_BUILDING_ACCURACY_METERS);
        if (locErr != null) {
            return SyncRecordResult.rejected(outboxId, uuid, "BUILDING", locErr, false);
        }
        Timestamp capTs = Timestamp.from(capInst);
        List<Integer> saved = ids(
                "INSERT INTO clinicqueue.asha_buildings (client_uuid, asha_worker_phone, area_name, cluster_type, cluster_name, " +
                "building_name, wing, latitude, longitude, location_accuracy, location_captured_at, location_provider, location_mocked, is_deleted, created_at, updated_at) " +
                "VALUES (:uuid, :ashaPhone, :area, :ctype, :cname, :bldg, :wing, :lat, :lon, :acc, :capTs, :prov, COALESCE(:mocked, FALSE), FALSE, NOW(), NOW()) " +
                "ON CONFLICT (client_uuid) DO UPDATE SET area_name = EXCLUDED.area_name, cluster_type = EXCLUDED.cluster_type, " +
                "cluster_name = EXCLUDED.cluster_name, building_name = EXCLUDED.building_name, wing = EXCLUDED.wing, " +
                "latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, location_accuracy = EXCLUDED.location_accuracy, " +
                "location_captured_at = EXCLUDED.location_captured_at, location_provider = EXCLUDED.location_provider, " +
                "location_mocked = EXCLUDED.location_mocked, updated_at = NOW() " +
                "WHERE clinicqueue.asha_buildings.asha_worker_phone = EXCLUDED.asha_worker_phone RETURNING id",
                new MapSqlParameterSource("uuid", uuid).addValue("ashaPhone", ashaPhone)
                        .addValue("area", areaName).addValue("ctype", clusterType)
                        .addValue("cname", clusterName != null ? clusterName : buildingName)
                        .addValue("bldg", buildingName).addValue("wing", wing)
                        .addValue("lat", lat).addValue("lon", lon).addValue("acc", acc)
                        .addValue("capTs", capTs).addValue("prov", provider).addValue("mocked", mocked));
        if (saved.isEmpty()) {
            return SyncRecordResult.rejected(outboxId, uuid, "BUILDING", "OWNED_BY_OTHER_WORKER", false);
        }
        return SyncRecordResult.accepted(outboxId, uuid, "BUILDING", saved.get(0), null);
    }

    private String updateExistingFamily(
            int existingId,
            String headName,
            String village,
            String house,
            boolean hasBuildingName,
            String buildingName,
            boolean hasWing,
            String wing,
            boolean hasFloor,
            String floor,
            boolean hasFlatUnitNumber,
            String flatUnitNumber,
            boolean hasToiletType,
            String toiletType,
            boolean hasWaterSource,
            String waterSource,
            Boolean bplCard,
            boolean hasRationCardType,
            String rationCardType,
            boolean hasRationCardNumber,
            String rationCardNumber,
            Integer seq,
            Integer interval,
            String nextVisit,
            String phone
    ) {
        MapSqlParameterSource p = new MapSqlParameterSource("id", existingId)
                .addValue("headName", headName).addValue("village", village).addValue("house", house)
                .addValue("hasBuildingName", hasBuildingName).addValue("buildingName", buildingName)
                .addValue("hasWing", hasWing).addValue("wing", wing)
                .addValue("hasFloor", hasFloor).addValue("floor", floor)
                .addValue("hasFlatUnitNumber", hasFlatUnitNumber).addValue("flatUnitNumber", flatUnitNumber)
                .addValue("hasToiletType", hasToiletType).addValue("toiletType", toiletType)
                .addValue("hasWaterSource", hasWaterSource).addValue("waterSource", waterSource)
                .addValue("bplCard", bplCard)
                .addValue("hasRationCardType", hasRationCardType).addValue("rationCardType", rationCardType)
                .addValue("hasRationCardNumber", hasRationCardNumber).addValue("rationCardNumber", rationCardNumber)
                .addValue("seq", seq).addValue("interval", interval).addValue("nextVisit", nextVisit);
        jdbcTemplate.update("UPDATE clinicqueue.family_units SET " +
                "head_name = COALESCE(:headName, head_name), village_name = COALESCE(:village, village_name), " +
                "house_number = COALESCE(:house, house_number), sequential_number = COALESCE(:seq, sequential_number), " +
                "building_name = CASE WHEN :hasBuildingName THEN CAST(:buildingName AS varchar(100)) ELSE building_name END, " +
                "wing = CASE WHEN :hasWing THEN CAST(:wing AS varchar(50)) ELSE wing END, " +
                "floor = CASE WHEN :hasFloor THEN CAST(:floor AS varchar(20)) ELSE floor END, " +
                "flat_unit_number = CASE WHEN :hasFlatUnitNumber THEN CAST(:flatUnitNumber AS varchar(50)) ELSE flat_unit_number END, " +
                "toilet_type = CASE WHEN :hasToiletType THEN CAST(:toiletType AS varchar(50)) ELSE toilet_type END, " +
                "water_source = CASE WHEN :hasWaterSource THEN CAST(:waterSource AS varchar(50)) ELSE water_source END, " +
                "bpl_card = COALESCE(CAST(:bplCard AS boolean), bpl_card), " +
                "ration_card_type = CASE WHEN :hasRationCardType THEN CAST(:rationCardType AS varchar(30)) ELSE ration_card_type END, " +
                "ration_card_number = CASE WHEN :hasRationCardNumber THEN CAST(:rationCardNumber AS varchar(30)) ELSE ration_card_number END, " +
                "visit_interval_days = COALESCE(:interval, visit_interval_days), " +
                "next_visit_date = COALESCE(CAST(:nextVisit AS date), next_visit_date), " +
                "last_visited_at = NOW(), updated_at = NOW() WHERE id = :id", p);
        if (phone != null) {
            try {
                jdbcTemplate.update("UPDATE clinicqueue.family_units SET primary_phone = :phone WHERE id = :id",
                        new MapSqlParameterSource("phone", truncate(phone, 50)).addValue("id", existingId));
            } catch (DuplicateKeyException e) {
                return "PHONE_IN_USE"; // record saved; phone kept as before
            }
        }
        return null;
    }

    private SyncRecordResult upsertFamily(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String uuid = str(rec.get("clientUuid"));
        Integer seq = strictInt(rec.get("sequentialNumber"));
        Integer interval = strictInt(rec.get("visitIntervalDays"));
        String nextVisit = isoDate(rec.get("nextVisitDate"));
        String headName = truncate(str(rec.get("headName")), 100);
        String village = truncate(str(rec.get("villageName")), 200);
        String house = truncate(str(rec.get("houseNumber")), 50);
        boolean hasBuildingName = rec.get("buildingName") != null;
        String buildingName = truncate(str(rec.get("buildingName")), 100);
        boolean hasWing = rec.get("wing") != null;
        String wing = truncate(str(rec.get("wing")), 50);
        boolean hasFloor = rec.get("floor") != null;
        String floor = truncate(str(rec.get("floor")), 20);
        boolean hasFlatUnitNumber = rec.get("flatUnitNumber") != null;
        String flatUnitNumber = truncate(str(rec.get("flatUnitNumber")), 50);
        boolean hasToiletType = rec.get("toiletType") != null;
        String toiletType = truncate(str(rec.get("toiletType")), 50);
        boolean hasWaterSource = rec.get("waterSource") != null;
        String waterSource = truncate(str(rec.get("waterSource")), 50);
        boolean hasRationCardType = rec.get("rationCardType") != null;
        String rationCardType = truncate(str(rec.get("rationCardType")), 30);
        boolean hasRationCardNumber = rec.get("rationCardNumber") != null;
        String rationCardNumber = truncate(str(rec.get("rationCardNumber")), 30);
        Boolean bplCard = ClinicalValueNormalizer.affirmative(rec.get("bplCard"));
        if (bplCard == null && rationCardType != null) {
            if ("BPL".equalsIgnoreCase(rationCardType) || "AAY".equalsIgnoreCase(rationCardType)) bplCard = true;
            else if ("APL".equalsIgnoreCase(rationCardType) || "None".equalsIgnoreCase(rationCardType)) bplCard = false;
        }
        String phone = str(rec.get("primaryPhone"));
        if (phone != null && phone.replaceAll("[^0-9]", "").equals(LEGACY_PLACEHOLDER_DIGITS)) phone = null;

        Integer existing = (uuid != null || seq != null) ? resolveFamilyId(uuid, seq, ashaPhone, rawPhone) : null;

        String areaName = truncate(str(rec.get("areaName")), 180);
        String clusterType = truncate(str(rec.get("clusterType")), 30);
        String clusterName = truncate(str(rec.get("clusterName")), 180);
        String buildingId = truncate(str(rec.get("buildingId")), 64);
        Double famLat = dbl(rec.get("latitude"));
        Double famLon = dbl(rec.get("longitude"));
        Double famAcc = dbl(rec.get("locationAccuracy"));
        Instant famCap = parseInstant(rec.get("locationCapturedAt"));
        String famProv = truncate(str(rec.get("locationProvider")), 40);
        Map<String, Object> evMap = evidenceMap(rec);
        boolean famMocked = isMockedEvidence(evMap, rec);
        if (evMap != rec) {
            famLat = firstNonNullDbl(famLat, dbl(evMap.get("latitude")));
            famLon = firstNonNullDbl(famLon, dbl(evMap.get("longitude")));
            famAcc = firstNonNullDbl(famAcc, firstNonNullDbl(dbl(evMap.get("accuracy")), dbl(evMap.get("locationAccuracy"))));
            if (famCap == null) {
                Object capRaw = evMap.get("capturedAt") != null ? evMap.get("capturedAt") : evMap.get("locationCapturedAt");
                famCap = parseInstant(capRaw);
            }
            if (famProv == null) {
                famProv = truncate(str(evMap.get("provider")), 40);
            }
        }
        Double bldgLat = dbl(rec.get("buildingLatitude"));
        Double bldgLon = dbl(rec.get("buildingLongitude"));
        Double bldgAcc = dbl(rec.get("buildingLocationAccuracy"));
        Instant bldgCap = parseInstant(rec.get("buildingLocationCapturedAt"));
        String bldgProv = truncate(str(rec.get("buildingLocationProvider")), 40);

        if (existing != null) {
            String locErr = validateFamilyLocationEvidence(existing, rec, ashaPhone, true, firstNonNull(outboxId, uuid));
            if (locErr != null) {
                return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", locErr, false);
            }
            if (bldgLat != null || bldgLon != null || bldgAcc != null || bldgCap != null) {
                String bldgErr = validateLocationEvidencePoint(
                        bldgLat, bldgLon, bldgAcc, bldgCap, false, null, false, MAX_BUILDING_ACCURACY_METERS);
                if (bldgErr != null) {
                    return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", bldgErr, false);
                }
            }
            String reason = updateExistingFamily(existing, headName, village, house,
                    hasBuildingName, buildingName, hasWing, wing, hasFloor, floor,
                    hasFlatUnitNumber, flatUnitNumber,
                    hasToiletType, toiletType, hasWaterSource, waterSource, bplCard,
                    hasRationCardType, rationCardType, hasRationCardNumber, rationCardNumber,
                    seq, interval, nextVisit, phone);
            jdbcTemplate.update(
                    "UPDATE clinicqueue.family_units SET " +
                    "area_name = COALESCE(:areaName, area_name), cluster_type = COALESCE(:clusterType, cluster_type), " +
                    "cluster_name = COALESCE(:clusterName, cluster_name), building_id = COALESCE(:buildingId, building_id), " +
                    "building_latitude = COALESCE(building_latitude, :bldgLat), building_longitude = COALESCE(building_longitude, :bldgLon), " +
                    "building_location_accuracy = COALESCE(building_location_accuracy, :bldgAcc), " +
                    "building_location_captured_at = COALESCE(building_location_captured_at, :bldgCap), " +
                    "building_location_provider = COALESCE(building_location_provider, :bldgProv) " +
                    "WHERE id = :id",
                    new MapSqlParameterSource("id", existing)
                            .addValue("areaName", areaName).addValue("clusterType", clusterType)
                            .addValue("clusterName", clusterName).addValue("buildingId", buildingId)
                            .addValue("bldgLat", bldgLat).addValue("bldgLon", bldgLon).addValue("bldgAcc", bldgAcc)
                            .addValue("bldgCap", bldgCap != null ? Timestamp.from(bldgCap) : null).addValue("bldgProv", bldgProv));
            String captureType = extractCaptureType(evMap, rec);
            if (BASELINE_CAPTURE_TYPE.equalsIgnoreCase(captureType) && famLat != null && famLon != null) {
                jdbcTemplate.update(
                        "UPDATE clinicqueue.family_units SET " +
                        "latitude = :famLat, longitude = :famLon, location_accuracy = :famAcc, " +
                        "location_captured_at = :famCap, location_provider = :famProv, location_mocked = FALSE " +
                        "WHERE id = :id AND (latitude IS NULL OR longitude IS NULL)",
                        new MapSqlParameterSource("id", existing)
                                .addValue("famLat", famLat).addValue("famLon", famLon).addValue("famAcc", famAcc)
                                .addValue("famCap", famCap != null ? Timestamp.from(famCap) : null).addValue("famProv", famProv));
            }
            return SyncRecordResult.accepted(outboxId, uuid, "FAMILY", existing, reason);
        }

        if (headName == null) return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", "MISSING_HEAD_NAME", false);
        if (famMocked) return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", "LOCATION_MOCK_DETECTED", false);
        boolean gpsRequiredOnInsert = famLat != null || famLon != null || famAcc != null || famCap != null
                || rec.get("locationEvidence") != null
                || buildingId != null || bldgLat != null || bldgLon != null || bldgAcc != null || bldgCap != null
                || Boolean.TRUE.equals(ClinicalValueNormalizer.affirmative(rec.get("requireLocation")));
        if (gpsRequiredOnInsert) {
            double maxNewFamilyAccuracy = (buildingId != null || (bldgLat != null && bldgLon != null))
                    ? MAX_BUILDING_ACCURACY_METERS
                    : MAX_ALLOWED_ACCURACY_METERS;
            String famLocErr = validateLocationRecordAndNonce(
                    rec, ashaPhone, firstNonNull(outboxId, uuid), true, maxNewFamilyAccuracy);
            if (famLocErr != null) {
                return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", famLocErr, false);
            }
            if (bldgLat != null || bldgLon != null || bldgAcc != null || bldgCap != null) {
                String bldgLocErr = validateLocationEvidencePoint(
                        bldgLat, bldgLon, bldgAcc, bldgCap, false, null, false, MAX_BUILDING_ACCURACY_METERS);
                if (bldgLocErr != null) {
                    return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", bldgLocErr, false);
                }
            }
            if (buildingId != null && (bldgLat == null || bldgLon == null)) {
                try {
                    List<Map<String, Object>> bRows = jdbcTemplate.queryForList(
                            "SELECT latitude, longitude FROM clinicqueue.asha_buildings " +
                            "WHERE client_uuid = :bid AND (is_deleted = FALSE OR is_deleted IS NULL) LIMIT 1",
                            new MapSqlParameterSource("bid", buildingId));
                    if (!bRows.isEmpty()) {
                        bldgLat = dbl(bRows.get(0).get("latitude"));
                        bldgLon = dbl(bRows.get(0).get("longitude"));
                    }
                } catch (Exception e) {
                    log.error("Fail-closed building coordinate lookup failed for buildingId={}: {}", buildingId, e.getMessage());
                    return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", "LOCATION_VALIDATION_UNAVAILABLE", false);
                }
            }
        }
        // Phone is optional and may be shared by several households (members inherit the head's phone).
        String storedPhone = phone != null ? truncate(phone, 50) : "";
        try {
            Integer id = jdbcTemplate.queryForObject(
                    "INSERT INTO clinicqueue.family_units (primary_phone, head_name, village_name, house_number, " +
                    "building_name, wing, floor, flat_unit_number, toilet_type, water_source, bpl_card, ration_card_type, ration_card_number, " +
                    "area_name, cluster_type, cluster_name, building_id, latitude, longitude, location_accuracy, location_captured_at, location_provider, location_mocked, " +
                    "building_latitude, building_longitude, building_location_accuracy, building_location_captured_at, building_location_provider, " +
                    "sequential_number, visit_interval_days, next_visit_date, asha_worker_phone, client_uuid, is_deleted, created_at, updated_at) " +
                    "VALUES (:phone, :headName, :village, :house, :buildingName, :wing, :floor, :flatUnitNumber, " +
                    ":toiletType, :waterSource, CAST(:bplCard AS boolean), :rationCardType, :rationCardNumber, " +
                    ":areaName, :clusterType, :clusterName, :buildingId, :famLat, :famLon, :famAcc, :famCap, :famProv, COALESCE(:famMocked, FALSE), " +
                    ":bldgLat, :bldgLon, :bldgAcc, :bldgCap, :bldgProv, " +
                    ":seq, :interval, CAST(:nextVisit AS date), :ashaPhone, :uuid, FALSE, NOW(), NOW()) RETURNING id",
                    new MapSqlParameterSource("phone", storedPhone).addValue("headName", headName).addValue("village", village)
                            .addValue("house", house).addValue("buildingName", buildingName).addValue("wing", wing)
                            .addValue("floor", floor).addValue("flatUnitNumber", flatUnitNumber)
                            .addValue("toiletType", toiletType).addValue("waterSource", waterSource)
                            .addValue("bplCard", bplCard).addValue("rationCardType", rationCardType)
                            .addValue("rationCardNumber", rationCardNumber)
                            .addValue("areaName", areaName).addValue("clusterType", clusterType)
                            .addValue("clusterName", clusterName).addValue("buildingId", buildingId)
                            .addValue("famLat", famLat).addValue("famLon", famLon).addValue("famAcc", famAcc)
                            .addValue("famCap", famCap != null ? Timestamp.from(famCap) : null).addValue("famProv", famProv)
                            .addValue("famMocked", famMocked)
                            .addValue("bldgLat", bldgLat).addValue("bldgLon", bldgLon).addValue("bldgAcc", bldgAcc)
                            .addValue("bldgCap", bldgCap != null ? Timestamp.from(bldgCap) : null).addValue("bldgProv", bldgProv)
                            .addValue("seq", seq).addValue("interval", interval)
                            .addValue("nextVisit", nextVisit).addValue("ashaPhone", ashaPhone).addValue("uuid", uuid),
                    Integer.class);
            return SyncRecordResult.accepted(outboxId, uuid, "FAMILY", id, null);
        } catch (DuplicateKeyException e) {
            // Disambiguate concurrent client_uuid race vs hospital primary_phone uniqueness violation.
            if (uuid != null) {
                List<Map<String, Object>> byUuid = jdbcTemplate.queryForList(
                        "SELECT id, asha_worker_phone FROM clinicqueue.family_units WHERE client_uuid = :uuid",
                        new MapSqlParameterSource("uuid", uuid));
                if (!byUuid.isEmpty()) {
                    Object rawOwner = byUuid.get(0).get("asha_worker_phone");
                    String owner = rawOwner != null ? rawOwner.toString().trim() : null;
                    String caller10 = ChoReferralService.lastTenDigits(ashaPhone);
                    String owner10 = owner != null ? ChoReferralService.lastTenDigits(owner) : "";
                    boolean ownedByCaller = owner != null && (
                            owner.equals(ashaPhone) ||
                            owner.equals(rawPhone) ||
                            (!caller10.isEmpty() && caller10.equals(owner10)));
                    if (!ownedByCaller) {
                        return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", "OWNED_BY_OTHER_WORKER", false);
                    }
                    int existingId = ((Number) byUuid.get(0).get("id")).intValue();
                    String locErr = validateFamilyLocationEvidence(existingId, rec, ashaPhone, true, firstNonNull(outboxId, uuid));
                    if (locErr != null) {
                        return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", locErr, false);
                    }
                    String reason = updateExistingFamily(existingId, headName, village, house,
                            hasBuildingName, buildingName, hasWing, wing, hasFloor, floor,
                            hasFlatUnitNumber, flatUnitNumber,
                            hasToiletType, toiletType, hasWaterSource, waterSource, bplCard,
                            hasRationCardType, rationCardType, hasRationCardNumber, rationCardNumber,
                            seq, interval, nextVisit, phone);
                    return SyncRecordResult.accepted(outboxId, uuid, "FAMILY", existingId, reason);
                }
            }
            return SyncRecordResult.rejected(outboxId, uuid, "FAMILY", "PHONE_IN_USE", false);
        }
    }

    private SyncRecordResult upsertMember(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String uuid = str(rec.get("clientUuid"));
        String famRef = firstNonNull(str(rec.get("familyClientUuid")), str(rec.get("familyUnitId")));
        Integer famId = resolveFamilyIdWithServer(famRef, strictInt(rec.get("familyServerId")), strictInt(rec.get("familySequentialNumber")), ashaPhone, rawPhone);
        if (famId == null) return SyncRecordResult.rejected(outboxId, uuid, "MEMBER", "FAMILY_NOT_FOUND", true);

        String locErr = validateFamilyLocationEvidence(famId, rec, ashaPhone, false, firstNonNull(outboxId, uuid));
        if (locErr != null) {
            return SyncRecordResult.rejected(outboxId, uuid, "MEMBER", locErr, false);
        }

        String name = truncate(str(rec.get("name")), 100);
        String relationship = truncate(str(rec.get("relationship")), 50);
        if (name == null) return SyncRecordResult.rejected(outboxId, uuid, "MEMBER", "MISSING_NAME", false);
        if (relationship == null) return SyncRecordResult.rejected(outboxId, uuid, "MEMBER", "MISSING_RELATIONSHIP", false);

        var caller = currentUser != null ? currentUser.get() : null;
        String callerRole = caller != null ? caller.role() : null;
        boolean canRecordHrp = isAuthorizedClinicalHrpRole(callerRole);
        Boolean requestedIsHrp = ClinicalValueNormalizer.affirmative(rec.get("isHrp"));
        Boolean effectiveIsHrp = canRecordHrp ? requestedIsHrp : null;
        String verifiedHrpBy = null;
        if (canRecordHrp) {
            verifiedHrpBy = truncate(str(rec.get("hrpRecordedBy")), 100);
            if (Boolean.TRUE.equals(effectiveIsHrp) && verifiedHrpBy == null) {
                String callerId = caller.subject() != null ? caller.subject() : ashaPhone;
                verifiedHrpBy = truncate(callerRole + ":" + callerId, 100);
            }
        } else if (Boolean.TRUE.equals(requestedIsHrp)) {
            log.warn("Blocked unauthorized is_hrp=true escalation on member sync by role={} phone={}",
                    callerRole != null ? callerRole : "ASHA", ashaPhone);
        }

        String pregCareJson = null;
        if (rec.get("pregnancyCare") instanceof Map<?, ?>) {
            try {
                pregCareJson = objectMapper.writeValueAsString(rec.get("pregnancyCare"));
            } catch (Exception ignored) {}
        }
        String childVaxJson = null;
        if (rec.get("childVaccinations") instanceof Map<?, ?>) {
            try {
                childVaxJson = objectMapper.writeValueAsString(rec.get("childVaccinations"));
            } catch (Exception ignored) {}
        }

        MapSqlParameterSource p = new MapSqlParameterSource("fid", famId)
                .addValue("uuid", uuid)
                .addValue("name", name)
                .addValue("rel", relationship)
                .addValue("dob", isoDate(rec.get("dob")))
                .addValue("age", strictInt(rec.get("age")))
                .addValue("gender", truncate(str(rec.get("gender")), 10))
                .addValue("phone", truncate(str(rec.get("phone")), 50))
                .addValue("preg", ClinicalValueNormalizer.affirmative(rec.get("isPregnant")))
                .addValue("edd", isoDate(rec.get("expectedDeliveryDate")))
                .addValue("lmpDate", isoDate(rec.get("lmpDate")))
                .addValue("pregRegDate", isoDate(rec.get("pregnancyRegistrationDate")))
                .addValue("delivDate", isoDate(rec.get("deliveryDate")))
                .addValue("delivOutcome", truncate(str(rec.get("deliveryOutcome")), 40))
                .addValue("isHrp", effectiveIsHrp)
                .addValue("hrpBy", verifiedHrpBy)
                .addValue("pregCare", pregCareJson)
                .addValue("childVax", childVaxJson)
                .addValue("chronic", ClinicalValueNormalizer.affirmative(rec.get("hasChronicCondition")))
                .addValue("ctype", truncate(str(rec.get("chronicConditionType")), 100));

        Integer existing = uuid != null ? resolveMemberId(uuid, famId, name, ashaPhone, rawPhone) : null;
        if (existing != null) {
            jdbcTemplate.update("UPDATE clinicqueue.family_members SET family_unit_id = :fid, name = :name, relationship = :rel, " +
                    "dob = COALESCE(CAST(:dob AS date), dob), age = COALESCE(:age, age), gender = COALESCE(:gender, gender), " +
                    "phone = COALESCE(:phone, phone), is_pregnant = COALESCE(CAST(:preg AS boolean), is_pregnant), " +
                    "expected_delivery_date = COALESCE(CAST(:edd AS date), expected_delivery_date), " +
                    "lmp_date = COALESCE(CAST(:lmpDate AS date), lmp_date), " +
                    "pregnancy_registration_date = COALESCE(CAST(:pregRegDate AS date), pregnancy_registration_date), " +
                    "delivery_date = COALESCE(CAST(:delivDate AS date), delivery_date), " +
                    "delivery_outcome = COALESCE(:delivOutcome, delivery_outcome), " +
                    "is_hrp = COALESCE(CAST(:isHrp AS boolean), is_hrp), " +
                    "hrp_recorded_by = COALESCE(:hrpBy, hrp_recorded_by), " +
                    "pregnancy_care = COALESCE(CAST(:pregCare AS jsonb), pregnancy_care), " +
                    "child_vaccinations_json = COALESCE(CAST(:childVax AS jsonb), child_vaccinations_json), " +
                    "has_chronic_condition = COALESCE(CAST(:chronic AS boolean), has_chronic_condition), " +
                    "chronic_condition_type = COALESCE(:ctype, chronic_condition_type), is_deleted = FALSE, updated_at = NOW() WHERE id = :id",
                    p.addValue("id", existing));
            return SyncRecordResult.accepted(outboxId, uuid, "MEMBER", existing, null);
        }

        Integer id = jdbcTemplate.queryForObject(
                "INSERT INTO clinicqueue.family_members (family_unit_id, client_uuid, name, dob, age, gender, relationship, phone, " +
                "is_pregnant, expected_delivery_date, lmp_date, pregnancy_registration_date, delivery_date, delivery_outcome, is_hrp, hrp_recorded_by, pregnancy_care, child_vaccinations_json, has_chronic_condition, chronic_condition_type, is_deleted, created_at, updated_at) " +
                "VALUES (:fid, :uuid, :name, CAST(:dob AS date), :age, :gender, :rel, :phone, CAST(:preg AS boolean), CAST(:edd AS date), " +
                "CAST(:lmpDate AS date), CAST(:pregRegDate AS date), CAST(:delivDate AS date), :delivOutcome, COALESCE(CAST(:isHrp AS boolean), FALSE), :hrpBy, " +
                "COALESCE(CAST(:pregCare AS jsonb), '{}'::jsonb), COALESCE(CAST(:childVax AS jsonb), '{}'::jsonb), " +
                "CAST(:chronic AS boolean), :ctype, FALSE, NOW(), NOW()) " +
                "ON CONFLICT (family_unit_id, name, relationship) DO UPDATE SET " +
                "client_uuid = COALESCE(clinicqueue.family_members.client_uuid, EXCLUDED.client_uuid), " +
                "dob = COALESCE(EXCLUDED.dob, clinicqueue.family_members.dob), " +
                "age = COALESCE(EXCLUDED.age, clinicqueue.family_members.age), " +
                "gender = COALESCE(EXCLUDED.gender, clinicqueue.family_members.gender), " +
                "phone = COALESCE(EXCLUDED.phone, clinicqueue.family_members.phone), " +
                "is_pregnant = COALESCE(EXCLUDED.is_pregnant, clinicqueue.family_members.is_pregnant), " +
                "expected_delivery_date = COALESCE(EXCLUDED.expected_delivery_date, clinicqueue.family_members.expected_delivery_date), " +
                "lmp_date = COALESCE(EXCLUDED.lmp_date, clinicqueue.family_members.lmp_date), " +
                "pregnancy_registration_date = COALESCE(EXCLUDED.pregnancy_registration_date, clinicqueue.family_members.pregnancy_registration_date), " +
                "delivery_date = COALESCE(EXCLUDED.delivery_date, clinicqueue.family_members.delivery_date), " +
                "delivery_outcome = COALESCE(EXCLUDED.delivery_outcome, clinicqueue.family_members.delivery_outcome), " +
                "is_hrp = COALESCE(EXCLUDED.is_hrp, clinicqueue.family_members.is_hrp), " +
                "hrp_recorded_by = COALESCE(EXCLUDED.hrp_recorded_by, clinicqueue.family_members.hrp_recorded_by), " +
                "pregnancy_care = COALESCE(CAST(:pregCare AS jsonb), clinicqueue.family_members.pregnancy_care), " +
                "child_vaccinations_json = COALESCE(CAST(:childVax AS jsonb), clinicqueue.family_members.child_vaccinations_json), " +
                "has_chronic_condition = COALESCE(EXCLUDED.has_chronic_condition, clinicqueue.family_members.has_chronic_condition), " +
                "chronic_condition_type = COALESCE(EXCLUDED.chronic_condition_type, clinicqueue.family_members.chronic_condition_type), " +
                "is_deleted = FALSE, updated_at = NOW() RETURNING id",
                p, Integer.class);
        return SyncRecordResult.accepted(outboxId, uuid, "MEMBER", id, null);
    }

    @SuppressWarnings("unchecked")
    private SyncRecordResult upsertSurvey(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String offlineId = truncate(firstNonNull(str(rec.get("offlineId")), str(rec.get("clientUuid"))), 50);
        if (offlineId == null) return SyncRecordResult.rejected(outboxId, null, "SURVEY", "MISSING_ID", false);

        Integer famId = resolveFamilyIdWithServer(firstNonNull(str(rec.get("familyClientUuid")), str(rec.get("familyUnitId"))),
                strictInt(rec.get("familyServerId")), strictInt(rec.get("familySequentialNumber")), ashaPhone, rawPhone);
        if (famId == null) return SyncRecordResult.rejected(outboxId, offlineId, "SURVEY", "FAMILY_NOT_FOUND", true);

        Integer memId = resolveMemberId(firstNonNull(str(rec.get("memberClientUuid")), str(rec.get("familyMemberId"))),
                famId, str(rec.get("memberName")), ashaPhone, rawPhone);
        if (memId == null) return SyncRecordResult.rejected(outboxId, offlineId, "SURVEY", "MEMBER_NOT_FOUND", true);
        Integer memberFamily = familyOfMember(memId);
        if (memberFamily != null) famId = memberFamily;

        String locErr = validateFamilyLocationEvidence(famId, rec, ashaPhone, false, firstNonNull(outboxId, offlineId));
        if (locErr != null) {
            return SyncRecordResult.rejected(outboxId, offlineId, "SURVEY", locErr, false);
        }

        String code = str(rec.get("categoryCode"));
        code = code != null && CATEGORIES.contains(code.toUpperCase()) ? code.toUpperCase() : "GENERAL";
        Integer templateId = resolveTemplateId(code, strictInt(rec.get("templateId")));
        if (templateId == null) return SyncRecordResult.rejected(outboxId, offlineId, "SURVEY", "TEMPLATE_NOT_FOUND", false);

        Map<String, Object> answers = rec.get("answers") instanceof Map<?, ?> m
                ? new HashMap<>((Map<String, Object>) m) : new HashMap<>();
        if (answers.containsKey("isPregnant")) {
            Boolean preg = ClinicalValueNormalizer.affirmative(answers.get("isPregnant"));
            if (preg != null) answers.put("isPregnant", preg);
        }

        SurveyResponseDto dto = new SurveyResponseDto();
        dto.setFamilyUnitId(famId);
        dto.setFamilyMemberId(memId);
        dto.setTemplateId(templateId);
        dto.setCategoryCode(code);
        dto.setAshaWorkerPhone(ashaPhone);
        dto.setAnswers(answers);
        dto.setOfflineId(offlineId);
        SurveyResponseDto saved = surveyService.submitResponse(dto);
        return SyncRecordResult.accepted(outboxId, offlineId, "SURVEY", saved != null ? saved.getId() : null, null);
    }

    private SyncRecordResult upsertFollowUp(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String offlineId = truncate(firstNonNull(str(rec.get("offlineId")), str(rec.get("clientUuid"))), 50);
        Integer serverId = strictInt(rec.get("serverId"));
        if (offlineId == null && serverId == null) {
            return SyncRecordResult.rejected(outboxId, null, "FOLLOW_UP", "MISSING_ID", false);
        }
        String resultClientUuid = offlineId != null ? offlineId : ("srv-" + serverId);
        String status = truncate(firstNonNull(str(rec.get("status")), "PENDING").toUpperCase(), 20);
        String note = str(rec.get("note"));

        // 1. Status change on a task this ASHA already owns (completion, CHO approval note).
        List<Integer> updated = ids("UPDATE clinicqueue.follow_up_tasks SET status = :status, " +
                "completed_at = CASE WHEN :status = 'COMPLETED' THEN COALESCE(completed_at, NOW()) ELSE NULL END, " +
                "description = CASE WHEN CAST(:note AS text) IS NULL THEN description " +
                "ELSE COALESCE(description || E'\\n', '') || CAST(:note AS text) END " +
                "WHERE (offline_id = :oid OR (CAST(:serverId AS int) IS NOT NULL AND id = CAST(:serverId AS int))) AND " + PHONE_MATCH + " RETURNING id",
                scoped(ashaPhone, rawPhone).addValue("status", status).addValue("note", note).addValue("oid", offlineId).addValue("serverId", serverId));
        if (!updated.isEmpty()) {
            syncFollowUpCompletionToMbmc(updated.get(0), offlineId, status, ashaPhone);
            return SyncRecordResult.accepted(outboxId, resultClientUuid, "FOLLOW_UP", updated.get(0), null);
        }

        // 1b. Recover MHO-assigned task completion if offline_id matches mbmc-assign-<id> even if follow_up_tasks wasn't linked yet
        Integer mbmcAssignId = parseMbmcAssignId(offlineId);
        if (mbmcAssignId != null) {
            try {
                List<Map<String, Object>> assignRows = jdbcTemplate.queryForList(
                        "SELECT id, family_unit_id, family_member_id, task_type, assignment_code, title, instructions, due_at, linked_follow_up_task_id " +
                        "FROM clinicqueue.mbmc_assignments WHERE id = :aid AND " +
                        "(assigned_to_phone = :ashaPhone OR assigned_to_phone = :rawPhone " +
                        " OR (:w10 <> '' AND RIGHT(regexp_replace(COALESCE(assigned_to_phone, ''), '[^0-9]', '', 'g'), 10) = :w10)) LIMIT 1",
                        scoped(ashaPhone, rawPhone).addValue("aid", mbmcAssignId));
                if (!assignRows.isEmpty()) {
                    Map<String, Object> a = assignRows.get(0);
                    Integer linkedFtId = a.get("linked_follow_up_task_id") instanceof Number n ? n.intValue() : null;
                    if (linkedFtId != null) {
                        List<Integer> linkedUpd = ids(
                                "UPDATE clinicqueue.follow_up_tasks SET status = :status, offline_id = COALESCE(offline_id, :oid), " +
                                "completed_at = CASE WHEN :status = 'COMPLETED' THEN COALESCE(completed_at, NOW()) ELSE NULL END, " +
                                "description = CASE WHEN CAST(:note AS text) IS NULL THEN description ELSE COALESCE(description || E'\\n', '') || CAST(:note AS text) END " +
                                "WHERE id = :tid RETURNING id",
                                new MapSqlParameterSource("tid", linkedFtId).addValue("status", status).addValue("oid", offlineId).addValue("note", note));
                        if (!linkedUpd.isEmpty()) {
                            syncFollowUpCompletionToMbmc(linkedUpd.get(0), offlineId, status, ashaPhone);
                            return SyncRecordResult.accepted(outboxId, resultClientUuid, "FOLLOW_UP", linkedUpd.get(0), null);
                        }
                    }
                    String aTitle = "[" + a.get("assignment_code") + "] " + a.get("title");
                    if (aTitle.length() > 200) aTitle = aTitle.substring(0, 200);
                    String aDesc = str(a.get("instructions"));
                    if (note != null) aDesc = aDesc != null ? aDesc + "\n" + note : note;
                    List<Integer> insertedAssignFt = ids(
                            "INSERT INTO clinicqueue.follow_up_tasks (family_unit_id, family_member_id, asha_worker_phone, task_type, title, description, due_date, status, completed_at, offline_id, created_at) " +
                            "VALUES (:fid, :mid, :ashaPhone, :tt, :title, :desc, :due, :status, CASE WHEN :status = 'COMPLETED' THEN NOW() ELSE NULL END, :oid, NOW()) " +
                            "ON CONFLICT (offline_id) DO UPDATE SET status = EXCLUDED.status, completed_at = EXCLUDED.completed_at RETURNING id",
                            new MapSqlParameterSource("fid", a.get("family_unit_id")).addValue("mid", a.get("family_member_id"))
                                    .addValue("ashaPhone", ashaPhone).addValue("tt", a.get("task_type"))
                                    .addValue("title", aTitle).addValue("desc", aDesc)
                                    .addValue("due", a.get("due_at") != null ? a.get("due_at") : LocalDate.now())
                                    .addValue("status", status).addValue("oid", offlineId));
                    if (!insertedAssignFt.isEmpty()) {
                        syncFollowUpCompletionToMbmc(insertedAssignFt.get(0), offlineId, status, ashaPhone);
                        return SyncRecordResult.accepted(outboxId, resultClientUuid, "FOLLOW_UP", insertedAssignFt.get(0), null);
                    }
                }
            } catch (Exception ignored) {
                // Fall through to standard follow-up insert if MBMC tables are absent or mocked.
            }
        }
        if (offlineId == null) {
            return SyncRecordResult.rejected(outboxId, resultClientUuid, "FOLLOW_UP", "TASK_NOT_FOUND", false);
        }

        // 2. New task — must bind to a real family member of this ASHA.
        Integer famId = resolveFamilyIdWithServer(firstNonNull(str(rec.get("familyClientUuid")), str(rec.get("familyUnitId"))),
                strictInt(rec.get("familyServerId")), strictInt(rec.get("familySequentialNumber")), ashaPhone, rawPhone);
        if (famId == null) return SyncRecordResult.rejected(outboxId, resultClientUuid, "FOLLOW_UP", "FAMILY_NOT_FOUND", true);
        Integer memId = resolveMemberId(firstNonNull(str(rec.get("memberClientUuid")), str(rec.get("familyMemberId"))),
                famId, str(rec.get("memberName")), ashaPhone, rawPhone);
        if (memId == null) {
            List<Integer> firstMem = ids(
                    "SELECT id FROM clinicqueue.family_members WHERE family_unit_id = :fid AND " + NOT_DELETED + " ORDER BY id LIMIT 1",
                    new MapSqlParameterSource("fid", famId));
            if (!firstMem.isEmpty()) memId = firstMem.get(0);
        }

        String taskType = truncate(firstNonNull(str(rec.get("taskType")), "FOLLOW_UP"), 50);
        String title = truncate(firstNonNull(str(rec.get("title")), taskType), 200);
        String description = str(rec.get("description"));
        if (note != null) description = description != null ? description + "\n" + note : note;
        String dueDate = firstNonNull(isoDate(rec.get("dueDate")), LocalDate.now().toString());

        List<Integer> inserted = ids("INSERT INTO clinicqueue.follow_up_tasks (family_unit_id, family_member_id, asha_worker_phone, task_type, " +
                "title, description, due_date, status, completed_at, offline_id, created_at) VALUES (:fid, :mid, :ashaPhone, :taskType, :title, " +
                ":description, CAST(:dueDate AS date), :status, CASE WHEN :status = 'COMPLETED' THEN NOW() ELSE NULL END, :oid, NOW()) " +
                "ON CONFLICT (offline_id) DO NOTHING RETURNING id",
                new MapSqlParameterSource("fid", famId).addValue("mid", memId).addValue("ashaPhone", ashaPhone)
                        .addValue("taskType", taskType).addValue("title", title).addValue("description", description)
                        .addValue("dueDate", dueDate).addValue("status", status).addValue("oid", offlineId));
        if (inserted.isEmpty()) {
            // offline_id exists but belongs to another worker — never overwrite it.
            return SyncRecordResult.rejected(outboxId, resultClientUuid, "FOLLOW_UP", "OWNED_BY_OTHER_WORKER", false);
        }
        return SyncRecordResult.accepted(outboxId, resultClientUuid, "FOLLOW_UP", inserted.get(0), null);
    }

    private void syncFollowUpCompletionToMbmc(Integer taskId, String offlineId, String status, String ashaPhone) {
        if (!"COMPLETED".equals(status) || taskId == null) return;
        Integer assignId = parseMbmcAssignId(offlineId);
        try {
            jdbcTemplate.update(
                    "UPDATE clinicqueue.mbmc_assignments SET status = 'PENDING_VERIFICATION', " +
                    "linked_follow_up_task_id = COALESCE(linked_follow_up_task_id, :tid), updated_at = NOW() " +
                    "WHERE (linked_follow_up_task_id = :tid OR (CAST(:aid AS int) IS NOT NULL AND id = CAST(:aid AS int))) " +
                    "AND status IN ('ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'OVERDUE', 'RETURNED')",
                    new MapSqlParameterSource("tid", taskId).addValue("aid", assignId));
            jdbcTemplate.update(
                    "INSERT INTO clinicqueue.mbmc_review_events (entity_type, entity_id, client_event_id, asha_worker_phone, local_event_time, server_received_time, review_status) " +
                    "VALUES ('FOLLOW_UP', :eid, :oid, :asha, NOW(), NOW(), 'PENDING_VERIFICATION') " +
                    "ON CONFLICT (entity_type, entity_id) DO UPDATE SET review_status = 'PENDING_VERIFICATION', server_received_time = NOW()",
                    new MapSqlParameterSource("eid", taskId).addValue("oid", offlineId).addValue("asha", ashaPhone));
        } catch (Exception ignored) {
            // Safe no-op if MBMC tables are absent or mocked in unit tests.
        }
    }

    private static Integer parseMbmcAssignId(String offlineId) {
        if (offlineId == null || !offlineId.startsWith("mbmc-assign-")) return null;
        try {
            return Integer.parseInt(offlineId.substring("mbmc-assign-".length()).trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private SyncRecordResult upsertMeeting(Map<String, Object> rec, String ashaPhone) {
        String outboxId = str(rec.get("outboxId"));
        String uuid = str(rec.get("clientUuid"));
        if (uuid == null) return SyncRecordResult.rejected(outboxId, null, "MEETING", "MISSING_ID", false);
        Object payload = rec.get("payload") != null ? rec.get("payload") : Map.of();
        String json;
        try {
            json = objectMapper.writeValueAsString(payload);
        } catch (Exception e) {
            return SyncRecordResult.rejected(outboxId, uuid, "MEETING", "INVALID_DATA", false);
        }
        List<Integer> saved = ids("INSERT INTO clinicqueue.asha_meetings (client_uuid, asha_worker_phone, meeting_date, payload) " +
                "VALUES (:uuid, :ashaPhone, CAST(:meetingDate AS date), CAST(:payload AS jsonb)) " +
                "ON CONFLICT (client_uuid) DO UPDATE SET payload = EXCLUDED.payload, meeting_date = EXCLUDED.meeting_date, updated_at = NOW() " +
                "WHERE clinicqueue.asha_meetings.asha_worker_phone = EXCLUDED.asha_worker_phone RETURNING id",
                new MapSqlParameterSource("uuid", uuid).addValue("ashaPhone", ashaPhone)
                        .addValue("meetingDate", isoDate(rec.get("meetingDate"))).addValue("payload", json));
        if (saved.isEmpty()) return SyncRecordResult.rejected(outboxId, uuid, "MEETING", "OWNED_BY_OTHER_WORKER", false);
        return SyncRecordResult.accepted(outboxId, uuid, "MEETING", saved.get(0), null);
    }

    private static Instant parseInstant(Object raw) {
        String s = str(raw);
        if (s == null) return null;
        try {
            return Instant.parse(s);
        } catch (Exception ignored) {
            try {
                return Timestamp.valueOf(s).toInstant();
            } catch (Exception ignored2) {
                return null;
            }
        }
    }

    private SyncRecordResult upsertVisitLog(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String offlineId = truncate(firstNonNull(str(rec.get("clientUuid")), str(rec.get("offlineId"))), 64);
        if (offlineId == null) return SyncRecordResult.rejected(outboxId, null, "VISIT_LOG", "MISSING_ID", false);

        String rawStatus = str(rec.get("visitStatus"));
        String canonicalStatus = rawStatus == null ? null : VISIT_STATUS_CANONICAL.get(rawStatus.toLowerCase());
        if (canonicalStatus == null) {
            return SyncRecordResult.rejected(outboxId, offlineId, "VISIT_LOG", "INVALID_VISIT_STATUS", false);
        }

        String famRef = firstNonNull(str(rec.get("familyClientUuid")), str(rec.get("familyUnitId")));
        Integer famServerId = strictInt(rec.get("familyServerId"));
        Integer seqHint = strictInt(rec.get("sequentialNumber"));
        Integer famId = null;
        if (famRef != null || seqHint != null || famServerId != null) {
            famId = resolveFamilyIdWithServer(famRef, famServerId, seqHint, ashaPhone, rawPhone);
            if (famId == null) {
                return SyncRecordResult.rejected(outboxId, offlineId, "VISIT_LOG", "FAMILY_NOT_FOUND", true);
            }
            String locErr = validateFamilyLocationEvidence(famId, rec, ashaPhone, false, firstNonNull(outboxId, offlineId));
            if (locErr != null) {
                return SyncRecordResult.rejected(outboxId, offlineId, "VISIT_LOG", locErr, false);
            }
        } else if (rec.get("locationEvidence") != null
                || rec.get("latitude") != null || rec.get("longitude") != null
                || rec.get("locationAccuracy") != null || isMockedEvidence(evidenceMap(rec), rec)) {
            String locErr = validateLocationRecordAndNonce(rec, ashaPhone, firstNonNull(outboxId, offlineId), false);
            if (locErr != null) {
                return SyncRecordResult.rejected(outboxId, offlineId, "VISIT_LOG", locErr, false);
            }
        }

        String memRef = firstNonNull(str(rec.get("memberClientUuid")), str(rec.get("familyMemberId")));
        Integer memId = memRef != null ? resolveMemberId(memRef, famId, str(rec.get("memberName")), ashaPhone, rawPhone) : null;
        Integer broadcastId = strictInt(rec.get("broadcastId"));

        Instant now = Instant.now();
        Instant startInst = parseInstant(rec.get("startTime"));
        Instant endInst = parseInstant(rec.get("endTime"));
        if (startInst == null) startInst = endInst != null ? endInst : now;
        if (endInst == null) endInst = now;
        Integer explicitDur = strictInt(rec.get("durationMins"));
        int durationMins = explicitDur != null ? Math.max(0, explicitDur)
                : (int) Math.max(0, ChronoUnit.MINUTES.between(startInst, endInst));

        String visitDate = firstNonNull(isoDate(rec.get("visitDate")), startInst.atZone(IST).toLocalDate().toString());
        Timestamp startTs = Timestamp.from(startInst);
        Timestamp endTs = Timestamp.from(endInst);

        MapSqlParameterSource params = new MapSqlParameterSource("oid", offlineId)
                .addValue("ashaPhone", ashaPhone)
                .addValue("fid", famId)
                .addValue("mid", memId)
                .addValue("bid", broadcastId)
                .addValue("bldg", truncate(str(rec.get("buildingName")), 100))
                .addValue("wing", truncate(str(rec.get("wing")), 50))
                .addValue("floor", truncate(str(rec.get("floor")), 20))
                .addValue("flat", truncate(str(rec.get("flatUnitNumber")), 50))
                .addValue("startTs", startTs)
                .addValue("endTs", endTs)
                .addValue("dur", durationMins)
                .addValue("status", canonicalStatus)
                .addValue("outcome", truncate(str(rec.get("outcome")), 100))
                .addValue("notes", str(rec.get("notes")))
                .addValue("vDate", visitDate);

        List<Integer> inserted = ids(
                "INSERT INTO clinicqueue.visit_logs " +
                        "(offline_id, asha_worker_phone, family_unit_id, family_member_id, broadcast_id, " +
                        " building_name, wing, floor, flat_unit_number, start_time, end_time, duration_mins, " +
                        " visit_status, outcome, notes, visit_date, created_at) " +
                        "VALUES (:oid, :ashaPhone, :fid, :mid, :bid, :bldg, :wing, :floor, :flat, " +
                        " :startTs, :endTs, :dur, :status, :outcome, :notes, CAST(:vDate AS date), NOW()) " +
                        "ON CONFLICT (offline_id) WHERE offline_id IS NOT NULL DO NOTHING RETURNING id",
                params);

        Integer savedId;
        if (inserted.isEmpty()) {
            String caller10 = ChoReferralService.lastTenDigits(ashaPhone);
            List<Map<String, Object>> existing = jdbcTemplate.queryForList(
                    "SELECT id, RIGHT(regexp_replace(COALESCE(asha_worker_phone, ''), '[^0-9]', '', 'g'), 10) AS w10 " +
                            "FROM clinicqueue.visit_logs WHERE offline_id = :oid",
                    new MapSqlParameterSource("oid", offlineId));
            if (existing.isEmpty()) {
                return SyncRecordResult.rejected(outboxId, offlineId, "VISIT_LOG", "CONFLICT", true);
            }
            Object owner10 = existing.get(0).get("w10");
            if (owner10 != null && !caller10.isEmpty() && !caller10.equals(owner10.toString())) {
                return SyncRecordResult.rejected(outboxId, offlineId, "VISIT_LOG", "OWNED_BY_OTHER_WORKER", false);
            }
            savedId = ((Number) existing.get(0).get("id")).intValue();
        } else {
            savedId = inserted.get(0);
            try {
                jdbcTemplate.update(
                        "INSERT INTO clinicqueue.mbmc_review_events (entity_type, entity_id, client_event_id, asha_worker_phone, local_event_time, server_received_time, review_status) " +
                        "VALUES ('VISIT_LOG', :eid, :oid, :asha, :localTs, NOW(), 'PENDING_VERIFICATION') " +
                        "ON CONFLICT (entity_type, entity_id) DO NOTHING",
                        new MapSqlParameterSource("eid", savedId).addValue("oid", offlineId)
                                .addValue("asha", ashaPhone).addValue("localTs", endTs));
            } catch (Exception ignored) {
                // Safe no-op if MBMC tables are absent or mocked in unit tests.
            }
        }

        String w10 = ChoReferralService.lastTenDigits(ashaPhone);
        if (w10.isEmpty()) w10 = rawPhone;
        if (w10 != null && !w10.isEmpty()) {
            jdbcTemplate.update(
                    "INSERT INTO clinicqueue.worker_attendance (asha_worker_phone, attendance_date, status, source, marked_by, marked_at) " +
                            "VALUES (:w10, CAST(:vDate AS date), 'PRESENT', 'AUTO', 'SYSTEM_VISIT_LOG', NOW()) " +
                            "ON CONFLICT (asha_worker_phone, attendance_date) DO UPDATE SET " +
                            "status = CASE WHEN clinicqueue.worker_attendance.source = 'MANUAL' THEN clinicqueue.worker_attendance.status ELSE 'PRESENT' END, " +
                            "marked_at = CASE WHEN clinicqueue.worker_attendance.source = 'MANUAL' THEN clinicqueue.worker_attendance.marked_at ELSE NOW() END",
                    new MapSqlParameterSource("w10", w10).addValue("vDate", visitDate));
        }

        if (famId != null && "Completed".equals(canonicalStatus)) {
            jdbcTemplate.update(
                    "UPDATE clinicqueue.family_units SET last_visited_at = COALESCE(:endTs, NOW()), " +
                            "next_visit_date = CASE WHEN visit_interval_days IS NOT NULL AND visit_interval_days > 0 " +
                            "THEN CAST(:vDate AS date) + visit_interval_days ELSE next_visit_date END, " +
                            "updated_at = NOW() WHERE id = :fid",
                    new MapSqlParameterSource("fid", famId)
                            .addValue("endTs", endTs)
                            .addValue("vDate", visitDate));
        }

        return SyncRecordResult.accepted(outboxId, offlineId, "VISIT_LOG", savedId, null);
    }

    private SyncRecordResult deleteFamily(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String uuid = str(rec.get("clientUuid"));
        Integer famId = resolveFamilyIdWithServer(
                uuid,
                strictInt(rec.get("serverId")),
                strictInt(rec.get("sequentialNumber")),
                ashaPhone,
                rawPhone);
        if (famId == null) return SyncRecordResult.accepted(outboxId, uuid, "DELETE_FAMILY", null, "NOT_ON_SERVER");
        String locErr = validateFamilyLocationEvidence(famId, rec, ashaPhone, true, firstNonNull(outboxId, uuid));
        if (locErr != null) {
            return SyncRecordResult.rejected(outboxId, uuid, "DELETE_FAMILY", locErr, false);
        }
        softDeleteFamily(famId);
        return SyncRecordResult.accepted(outboxId, uuid, "DELETE_FAMILY", famId, null);
    }

    private SyncRecordResult deleteMember(Map<String, Object> rec, String ashaPhone, String rawPhone) {
        String outboxId = str(rec.get("outboxId"));
        String uuid = str(rec.get("clientUuid"));
        String famRef = firstNonNull(str(rec.get("familyClientUuid")), str(rec.get("familyUnitId")));
        Integer famServerId = strictInt(rec.get("familyServerId"));
        Integer famId = (famRef != null || famServerId != null)
                ? resolveFamilyIdWithServer(famRef, famServerId, strictInt(rec.get("familySequentialNumber")), ashaPhone, rawPhone)
                : null;
        Integer memId = resolveMemberIdWithServer(
                uuid,
                strictInt(rec.get("serverId")),
                famId,
                str(rec.get("name")),
                ashaPhone,
                rawPhone);
        if (memId == null) return SyncRecordResult.accepted(outboxId, uuid, "DELETE_MEMBER", null, "NOT_ON_SERVER");
        if (famId == null) famId = familyOfMember(memId);
        if (famId == null) {
            return SyncRecordResult.rejected(outboxId, uuid, "DELETE_MEMBER", "LOCATION_VALIDATION_UNAVAILABLE", false);
        }
        String locErr = validateFamilyLocationEvidence(famId, rec, ashaPhone, false, firstNonNull(outboxId, uuid));
        if (locErr != null) {
            return SyncRecordResult.rejected(outboxId, uuid, "DELETE_MEMBER", locErr, false);
        }
        softDeleteMember(memId);
        return SyncRecordResult.accepted(outboxId, uuid, "DELETE_MEMBER", memId, null);
    }

    /** Soft delete only — epidemiological audit trail (no hard deletes). */
    private void softDeleteFamily(int famId) {
        MapSqlParameterSource p = new MapSqlParameterSource("id", famId);
        jdbcTemplate.update("UPDATE clinicqueue.family_units SET is_deleted = TRUE, updated_at = NOW() WHERE id = :id", p);
        jdbcTemplate.update("UPDATE clinicqueue.family_members SET is_deleted = TRUE, updated_at = NOW() WHERE family_unit_id = :id", p);
        jdbcTemplate.update("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED', completed_at = COALESCE(completed_at, NOW()) " +
                "WHERE family_unit_id = :id AND COALESCE(status, 'PENDING') NOT IN ('COMPLETED', 'CANCELLED')", p);
    }

    private void softDeleteMember(int memId) {
        MapSqlParameterSource p = new MapSqlParameterSource("id", memId);
        jdbcTemplate.update("UPDATE clinicqueue.family_members SET is_deleted = TRUE, updated_at = NOW() WHERE id = :id", p);
        jdbcTemplate.update("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED', completed_at = COALESCE(completed_at, NOW()) " +
                "WHERE family_member_id = :id AND COALESCE(status, 'PENDING') NOT IN ('COMPLETED', 'CANCELLED')", p);
    }

    // ------------------------------------------------------------------------------------------
    // Download
    // ------------------------------------------------------------------------------------------

    private static Timestamp parseSinceTimestamp(String since) {
        if (since == null || since.isBlank()) return new Timestamp(0);
        try {
            return Timestamp.from(Instant.parse(since.trim()));
        } catch (Exception e) {
            log.warn("Invalid since timestamp '{}'; falling back to epoch", since);
            return new Timestamp(0);
        }
    }

    private Timestamp queryDbWatermark() {
        try {
            List<Timestamp> rows = jdbcTemplate.query(
                    "SELECT (NOW() - INTERVAL '5 seconds') AS wm",
                    new MapSqlParameterSource(),
                    (rs, rn) -> rs.getTimestamp(1));
            return rows.isEmpty() ? null : rows.get(0);
        } catch (Exception e) {
            log.warn("Could not query DB sync watermark; falling back to JVM clock: {}", e.getMessage());
            return null;
        }
    }

    public SyncDownloadResponse download(String ashaPhone, String since) {
        ensureSyncSchema();
        SyncDownloadResponse response = new SyncDownloadResponse();
        Timestamp sinceTime = parseSinceTimestamp(since);
        Timestamp watermarkTs = queryDbWatermark();
        Instant syncWatermark = watermarkTs != null ? watermarkTs.toInstant() : Instant.now().minusSeconds(5);
        boolean isDelta = sinceTime.getTime() > 0;

        String rawPhone = rawPhoneOf(ashaPhone);
        MapSqlParameterSource params = scoped(ashaPhone, rawPhone)
                .addValue("since", sinceTime);

        // Active buildings/clusters
        try {
            String bldgSql = "SELECT * FROM clinicqueue.asha_buildings WHERE " + PHONE_MATCH + " AND " + NOT_DELETED +
                    (isDelta ? " AND COALESCE(updated_at, created_at) >= :since" : "");
            List<Map<String, Object>> buildings = jdbcTemplate.query(bldgSql, params, (rs, rn) -> {
                Map<String, Object> b = new LinkedHashMap<>();
                b.put("id", rs.getInt("id"));
                b.put("clientUuid", rs.getString("client_uuid"));
                b.put("areaName", rs.getString("area_name"));
                b.put("clusterType", rs.getString("cluster_type"));
                b.put("clusterName", rs.getString("cluster_name"));
                b.put("buildingName", rs.getString("building_name"));
                b.put("wing", rs.getString("wing"));
                b.put("latitude", rs.getObject("latitude", Double.class));
                b.put("longitude", rs.getObject("longitude", Double.class));
                b.put("locationAccuracy", rs.getObject("location_accuracy", Double.class));
                Timestamp cap = rs.getTimestamp("location_captured_at");
                b.put("locationCapturedAt", cap != null ? cap.toInstant().toString() : null);
                b.put("locationProvider", rs.getString("location_provider"));
                b.put("locationMocked", rs.getObject("location_mocked", Boolean.class));
                return b;
            });
            response.setBuildings(buildings);
        } catch (Exception ignored) {
            response.setBuildings(Collections.emptyList());
        }

        // Active families only
        String familiesSql = "SELECT * FROM clinicqueue.family_units " +
                "WHERE " + PHONE_MATCH + " AND " + NOT_DELETED +
                (isDelta ? " AND COALESCE(updated_at, created_at) >= :since" : "");
        List<FamilyDetailDto> families = jdbcTemplate.query(familiesSql, params, (rs, rowNum) -> {
            FamilyDetailDto dto = new FamilyDetailDto();
            dto.setId(rs.getInt("id"));
            dto.setClientUuid(rs.getString("client_uuid"));
            String phone = rs.getString("primary_phone");
            dto.setPrimaryPhone(phone == null || phone.isBlank() || phone.startsWith(NO_PHONE_PREFIX) ? null : phone);
            dto.setHeadName(rs.getString("head_name"));
            dto.setVillageName(rs.getString("village_name"));
            dto.setHouseNumber(rs.getString("house_number"));
            dto.setBuildingName(rs.getString("building_name"));
            dto.setWing(rs.getString("wing"));
            dto.setFloor(rs.getString("floor"));
            dto.setFlatUnitNumber(rs.getString("flat_unit_number"));
            try {
                dto.setAreaName(rs.getString("area_name"));
                dto.setClusterType(rs.getString("cluster_type"));
                dto.setClusterName(rs.getString("cluster_name"));
                dto.setBuildingId(rs.getString("building_id"));
                dto.setLatitude(rs.getObject("latitude", Double.class));
                dto.setLongitude(rs.getObject("longitude", Double.class));
                dto.setLocationAccuracy(rs.getObject("location_accuracy", Double.class));
                Timestamp cap = rs.getTimestamp("location_captured_at");
                if (cap != null) dto.setLocationCapturedAt(cap.toInstant().toString());
                dto.setLocationProvider(rs.getString("location_provider"));
                dto.setLocationMocked(rs.getObject("location_mocked", Boolean.class));
                dto.setBuildingLatitude(rs.getObject("building_latitude", Double.class));
                dto.setBuildingLongitude(rs.getObject("building_longitude", Double.class));
                dto.setBuildingLocationAccuracy(rs.getObject("building_location_accuracy", Double.class));
                Timestamp bcap = rs.getTimestamp("building_location_captured_at");
                if (bcap != null) dto.setBuildingLocationCapturedAt(bcap.toInstant().toString());
                dto.setBuildingLocationProvider(rs.getString("building_location_provider"));
            } catch (Exception ignored) {}
            dto.setToiletType(rs.getString("toilet_type"));
            dto.setWaterSource(rs.getString("water_source"));
            dto.setBplCard(rs.getObject("bpl_card", Boolean.class));
            dto.setRationCardType(rs.getString("ration_card_type"));
            dto.setRationCardNumber(rs.getString("ration_card_number"));
            dto.setSequentialNumber(rs.getObject("sequential_number", Integer.class));
            dto.setVisitIntervalDays(rs.getObject("visit_interval_days", Integer.class));
            java.sql.Date nvd = rs.getDate("next_visit_date");
            if (nvd != null) dto.setNextVisitDate(nvd.toLocalDate());
            java.sql.Timestamp lva = rs.getTimestamp("last_visited_at");
            if (lva != null) dto.setLastVisitedAt(lva.toLocalDateTime());
            return dto;
        });
        response.setFamilies(families);

        // Active members only
        String membersSql = "SELECT m.*, f.client_uuid AS family_client_uuid FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON m.family_unit_id = f.id " +
                "WHERE " + F_PHONE_MATCH + " " +
                "AND (m.is_deleted = FALSE OR m.is_deleted IS NULL) AND (f.is_deleted = FALSE OR f.is_deleted IS NULL)" +
                (isDelta ? " AND COALESCE(m.updated_at, m.created_at) >= :since" : "");
        List<MemberDto> members = jdbcTemplate.query(membersSql, params, (rs, rowNum) -> {
            MemberDto dto = new MemberDto();
            dto.setId(rs.getInt("id"));
            dto.setFamilyUnitId(rs.getInt("family_unit_id"));
            dto.setClientUuid(rs.getString("client_uuid"));
            dto.setFamilyClientUuid(rs.getString("family_client_uuid"));
            dto.setName(rs.getString("name"));
            dto.setPhone(rs.getString("phone"));
            java.sql.Date dob = rs.getDate("dob");
            if (dob != null) dto.setDob(dob.toLocalDate());
            dto.setAge(rs.getObject("age", Integer.class));
            dto.setGender(rs.getString("gender"));
            dto.setRelationship(rs.getString("relationship"));
            dto.setIsPregnant(rs.getBoolean("is_pregnant"));
            java.sql.Date edd = rs.getDate("expected_delivery_date");
            if (edd != null) dto.setExpectedDeliveryDate(edd.toLocalDate());
            java.sql.Date lmp = rs.getDate("lmp_date");
            if (lmp != null) dto.setLmpDate(lmp.toLocalDate());
            dto.setIsHrp(rs.getObject("is_hrp", Boolean.class));
            try {
                java.sql.Date pregReg = rs.getDate("pregnancy_registration_date");
                if (pregReg != null) dto.setPregnancyRegistrationDate(pregReg.toLocalDate());
                java.sql.Date delivDate = rs.getDate("delivery_date");
                if (delivDate != null) dto.setDeliveryDate(delivDate.toLocalDate());
                dto.setDeliveryOutcome(rs.getString("delivery_outcome"));
                dto.setHrpRecordedBy(rs.getString("hrp_recorded_by"));
                String vaxRaw = rs.getString("child_vaccinations_json");
                if (vaxRaw != null && !vaxRaw.isBlank()) {
                    dto.setChildVaccinations(objectMapper.readValue(vaxRaw, new TypeReference<Map<String, Object>>() {}));
                }
            } catch (Exception ignored) {}
            try {
                String careRaw = rs.getString("pregnancy_care");
                if (careRaw != null && !careRaw.isBlank()) {
                    dto.setPregnancyCare(objectMapper.readValue(careRaw, new TypeReference<Map<String, Object>>() {}));
                }
            } catch (Exception ignored) {}
            dto.setHasChronicCondition(rs.getBoolean("has_chronic_condition"));
            dto.setChronicConditionType(rs.getString("chronic_condition_type"));
            dto.setFollowUpReason(rs.getString("follow_up_reason"));
            dto.setAbhaNumber(rs.getString("abha_number"));
            dto.setIsAbhaLinked(rs.getBoolean("is_abha_linked"));
            return dto;
        });
        response.setMembers(members);

        // Tombstones for client-side purging (numeric ids for legacy clients, UUIDs for v2)
        String delFamSql = "SELECT id, client_uuid FROM clinicqueue.family_units WHERE " + PHONE_MATCH + " AND is_deleted = TRUE" +
                (isDelta ? " AND COALESCE(updated_at, created_at) >= :since" : "");
        List<Integer> deletedFamilyIds = new ArrayList<>();
        List<String> deletedFamilyUuids = new ArrayList<>();
        jdbcTemplate.query(delFamSql, params, rs -> {
            deletedFamilyIds.add(rs.getInt("id"));
            String u = rs.getString("client_uuid");
            if (u != null) deletedFamilyUuids.add(u);
        });
        response.setDeletedFamilyIds(deletedFamilyIds);
        response.setDeletedFamilyClientUuids(deletedFamilyUuids);

        String delMemSql = "SELECT m.id, m.client_uuid FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON m.family_unit_id = f.id " +
                "WHERE " + F_PHONE_MATCH + " AND m.is_deleted = TRUE" +
                (isDelta ? " AND COALESCE(m.updated_at, m.created_at) >= :since" : "");
        List<Integer> deletedMemberIds = new ArrayList<>();
        List<String> deletedMemberUuids = new ArrayList<>();
        jdbcTemplate.query(delMemSql, params, rs -> {
            deletedMemberIds.add(rs.getInt("id"));
            String u = rs.getString("client_uuid");
            if (u != null) deletedMemberUuids.add(u);
        });
        response.setDeletedMemberIds(deletedMemberIds);
        response.setDeletedMemberClientUuids(deletedMemberUuids);

        String templatesSql = "SELECT * FROM clinicqueue.survey_templates WHERE is_active = true";
        List<SurveyTemplateDto> templates = jdbcTemplate.query(templatesSql, new MapSqlParameterSource(), (rs, rowNum) -> {
            SurveyTemplateDto dto = new SurveyTemplateDto();
            dto.setId(rs.getInt("id"));
            dto.setCategoryCode(rs.getString("category_code"));
            dto.setCategoryLabel(rs.getString("category_label"));
            try {
                String qJson = rs.getString("questions");
                if (qJson != null) {
                    dto.setQuestions(objectMapper.readValue(qJson, new TypeReference<List<Map<String, Object>>>() {}));
                }
            } catch (Exception e) {}
            return dto;
        });
        response.setTemplates(templates);

        String followUpsSql = "SELECT t.*, f.head_name as family_head_name, f.house_number, fm.name as member_name " +
                "FROM clinicqueue.follow_up_tasks t " +
                "LEFT JOIN clinicqueue.family_units f ON t.family_unit_id = f.id " +
                "LEFT JOIN clinicqueue.family_members fm ON t.family_member_id = fm.id " +
                "WHERE (t.asha_worker_phone = :ashaPhone OR t.asha_worker_phone = :rawPhone " +
                "   OR (:w10 <> '' AND RIGHT(regexp_replace(COALESCE(t.asha_worker_phone, ''), '[^0-9]', '', 'g'), 10) = :w10))" +
                " AND (f.id IS NULL OR f.is_deleted = FALSE OR f.is_deleted IS NULL)" +
                " AND (fm.id IS NULL OR fm.is_deleted = FALSE OR fm.is_deleted IS NULL)" +
                " AND COALESCE(t.status, 'PENDING') <> 'CANCELLED'" +
                (isDelta ? " AND (COALESCE(t.cho_approved_at, t.completed_at, t.created_at) >= :since OR t.created_at >= :since)" : "");
        List<FollowUpTaskDto> followUps = jdbcTemplate.query(followUpsSql, params, (rs, rowNum) -> {
            FollowUpTaskDto dto = new FollowUpTaskDto();
            dto.setId(rs.getInt("id"));
            dto.setFamilyUnitId(rs.getObject("family_unit_id", Integer.class));
            dto.setFamilyMemberId(rs.getObject("family_member_id", Integer.class));
            dto.setTaskType(rs.getString("task_type"));
            dto.setTitle(rs.getString("title"));
            dto.setDescription(rs.getString("description"));
            if (rs.getDate("due_date") != null) {
                dto.setDueDate(rs.getDate("due_date").toLocalDate());
            }
            dto.setStatus(rs.getString("status"));
            dto.setSourceReferralId(rs.getObject("source_referral_id", Integer.class));
            dto.setOfflineId(rs.getString("offline_id"));
            dto.setChoNote(rs.getString("cho_note"));
            dto.setMemberName(rs.getString("member_name"));
            dto.setFamilyHeadName(rs.getString("family_head_name"));
            dto.setHouseNumber(rs.getString("house_number"));
            return dto;
        });
        response.setFollowUps(followUps);

        String w10 = ChoReferralService.lastTenDigits(ashaPhone);
        String visitSql = "SELECT v.* FROM clinicqueue.visit_logs v " +
                "LEFT JOIN clinicqueue.family_units f ON v.family_unit_id = f.id " +
                "WHERE (v.asha_worker_phone = :ashaPhone OR v.asha_worker_phone = :rawPhone " +
                "   OR RIGHT(regexp_replace(COALESCE(v.asha_worker_phone, ''), '[^0-9]', '', 'g'), 10) = :w10) " +
                "  AND (f.id IS NULL OR f.is_deleted = FALSE OR f.is_deleted IS NULL) " +
                "  AND v.visit_date >= CURRENT_DATE - 30" +
                (isDelta ? " AND v.created_at >= :since" : "") +
                " ORDER BY COALESCE(v.end_time, v.created_at) DESC LIMIT 500";
        List<VisitLogDto> visitLogs = jdbcTemplate.query(visitSql,
                scoped(ashaPhone, rawPhone).addValue("w10", w10).addValue("since", sinceTime), (rs, rn) -> {
                    VisitLogDto dto = new VisitLogDto();
                    dto.setId(rs.getInt("id"));
                    dto.setOfflineId(rs.getString("offline_id"));
                    dto.setFamilyUnitId(rs.getObject("family_unit_id", Integer.class));
                    dto.setFamilyMemberId(rs.getObject("family_member_id", Integer.class));
                    dto.setBroadcastId(rs.getObject("broadcast_id", Integer.class));
                    dto.setBuildingName(rs.getString("building_name"));
                    dto.setWing(rs.getString("wing"));
                    dto.setFloor(rs.getString("floor"));
                    dto.setFlatUnitNumber(rs.getString("flat_unit_number"));
                    Timestamp st = rs.getTimestamp("start_time");
                    Timestamp et = rs.getTimestamp("end_time");
                    dto.setStartTime(st != null ? st.toInstant().toString() : null);
                    dto.setEndTime(et != null ? et.toInstant().toString() : null);
                    dto.setDurationMins(rs.getObject("duration_mins", Integer.class));
                    dto.setVisitStatus(rs.getString("visit_status"));
                    dto.setOutcome(rs.getString("outcome"));
                    dto.setNotes(rs.getString("notes"));
                    if (rs.getDate("visit_date") != null) {
                        dto.setVisitDate(rs.getDate("visit_date").toLocalDate().toString());
                    }
                    return dto;
                });
        response.setVisitLogs(visitLogs);

        response.setServerTimestamp(syncWatermark.toString());
        return response;
    }

    @Transactional
    public Map<String, Object> sendToAnm(String ashaPhone, String sectionFilter, String anmPhone) {
        String rawPhone = rawPhoneOf(ashaPhone);
        StringBuilder sql = new StringBuilder("UPDATE clinicqueue.survey_responses SET synced_to_anm = TRUE, target_anm_phone = :anmPhone, synced_at = NOW() " +
                "WHERE " + PHONE_MATCH + " AND synced_to_anm = FALSE ");

        MapSqlParameterSource params = scoped(ashaPhone, rawPhone)
                .addValue("anmPhone", anmPhone);

        if (sectionFilter != null && !"ALL".equals(sectionFilter)) {
            sql.append("AND category_code = :sectionFilter");
            params.addValue("sectionFilter", sectionFilter);
        }

        int count = jdbcTemplate.update(sql.toString(), params);

        Map<String, Object> result = new HashMap<>();
        result.put("sent", count);
        result.put("section", sectionFilter);
        return result;
    }
}
