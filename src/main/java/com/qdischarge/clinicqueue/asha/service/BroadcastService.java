package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * NHM broadcasts & CHO Initiatives: a CHO (to her sector) or an ADMIN (to everyone) sends a work
 * message or field initiative (optional date window, target buildings, assigned ASHAs, and
 * voice-note attachment) to ASHA / ANM workers; each worker can mark it read / done.
 * Soft-delete only (is_deleted), never DELETE FROM.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BroadcastService {

    public static final Set<String> PRIORITIES = Set.of("NORMAL", "URGENT");
    public static final Set<String> AUDIENCES = Set.of("ALL", "ASHA", "ANM");
    public static final Set<String> INITIATIVE_TYPES = Set.of("BROADCAST", "INITIATIVE", "CAMPAIGN", "DRIVE");
    public static final int MAX_AUDIO_BYTES = 2 * 1024 * 1024; // 2 MB cap
    static final int MAX_TITLE = 120;
    static final int MAX_MESSAGE = 2000;

    private static final String D10 = "RIGHT(regexp_replace(COALESCE(%s, ''), '[^0-9]', '', 'g'), 10)";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final TypeReference<List<String>> LIST_STRING = new TypeReference<>() {};

    private final NamedParameterJdbcTemplate jdbc;
    private final AtomicBoolean schemaReady = new AtomicBoolean(false);

    private static String d10(String column) {
        return String.format(D10, column);
    }

    public static String lastTenDigits(String phone) {
        return ChoReferralService.lastTenDigits(phone);
    }

    public void ensureSchema() {
        if (schemaReady.get()) return;
        try {
            Integer readyCount = jdbc.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM information_schema.columns " +
                    "WHERE table_schema = 'clinicqueue' AND (" +
                    "  (table_name = 'nhm_broadcasts' AND column_name IN ('initiative_type', 'target_buildings', 'assigned_ashas', 'audio_duration_sec')) OR " +
                    "  (table_name = 'nhm_broadcast_acks' AND column_name = 'done_at') OR " +
                    "  (table_name = 'nhm_broadcast_audio' AND column_name = 'audio_data')" +
                    ")",
                    Integer.class);
            if (readyCount != null && readyCount >= 6) {
                schemaReady.set(true);
                return;
            }
        } catch (Exception ignored) {
            // Mocked JdbcTemplate or embedded DB falls through to idempotent DDL below.
        }
        String[] ddl = {
            "CREATE TABLE IF NOT EXISTS clinicqueue.nhm_broadcasts (" +
                "id SERIAL PRIMARY KEY, sender_phone VARCHAR(50) NOT NULL, sender_role VARCHAR(10) NOT NULL, " +
                "sender_name VARCHAR(150), title VARCHAR(150) NOT NULL, message TEXT NOT NULL, " +
                "priority VARCHAR(10) NOT NULL DEFAULT 'NORMAL', audience VARCHAR(10) NOT NULL DEFAULT 'ALL', " +
                "due_date DATE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, " +
                "is_deleted BOOLEAN NOT NULL DEFAULT FALSE)",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS initiative_type VARCHAR(30) DEFAULT 'BROADCAST'",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS start_date DATE",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS end_date DATE",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS target_buildings JSONB",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS assigned_ashas JSONB",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS has_voice_note BOOLEAN NOT NULL DEFAULT FALSE",
            "ALTER TABLE clinicqueue.nhm_broadcasts ADD COLUMN IF NOT EXISTS audio_duration_sec INT",
            "CREATE INDEX IF NOT EXISTS idx_nb_sender ON clinicqueue.nhm_broadcasts (sender_phone)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.nhm_broadcast_acks (" +
                "broadcast_id INT NOT NULL REFERENCES clinicqueue.nhm_broadcasts(id), " +
                "worker_phone VARCHAR(20) NOT NULL, read_at TIMESTAMP, done_at TIMESTAMP, " +
                "PRIMARY KEY (broadcast_id, worker_phone))",
            "CREATE TABLE IF NOT EXISTS clinicqueue.nhm_broadcast_audio (" +
                "broadcast_id INT PRIMARY KEY REFERENCES clinicqueue.nhm_broadcasts(id), " +
                "content_type VARCHAR(64) NOT NULL, file_size INT NOT NULL, duration_sec INT, " +
                "audio_data BYTEA NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
        };
        for (String sql : ddl) jdbc.getJdbcTemplate().execute(sql);
        schemaReady.set(true);
    }

    /** Validated input for a broadcast or CHO initiative. */
    public record NewBroadcast(
            String title,
            String message,
            String priority,
            String audience,
            LocalDate dueDate,
            String initiativeType,
            LocalDate startDate,
            LocalDate endDate,
            List<String> targetBuildings,
            List<String> assignedAshas) {
        public NewBroadcast(String title, String message, String priority, String audience, LocalDate dueDate) {
            this(title, message, priority, audience, dueDate, "BROADCAST", null, dueDate, List.of(), List.of());
        }
    }

    public record AudioBlob(String contentType, Integer durationSec, byte[] data) {}

    private static String toJsonArray(List<String> items) {
        List<String> safe = items == null ? List.of() : items;
        try {
            return JSON.writeValueAsString(safe);
        } catch (Exception e) {
            return "[]";
        }
    }

    private static List<String> parseJsonArray(Object raw) {
        if (raw == null) return List.of();
        if (raw instanceof List<?> list) {
            return list.stream().map(Object::toString).toList();
        }
        String str = raw.toString().trim();
        if (str.isEmpty() || "null".equals(str)) return List.of();
        try {
            List<String> parsed = JSON.readValue(str, LIST_STRING);
            return parsed != null ? parsed : List.of();
        } catch (Exception e) {
            return List.of();
        }
    }

    private static List<Map<String, Object>> hydrateRows(List<Map<String, Object>> rows) {
        if (rows == null || rows.isEmpty()) return Collections.emptyList();
        List<Map<String, Object>> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            Map<String, Object> copy = new LinkedHashMap<>(row);
            copy.put("targetBuildings", parseJsonArray(copy.get("targetBuildings")));
            copy.put("assignedAshas", parseJsonArray(copy.get("assignedAshas")));
            out.add(copy);
        }
        return out;
    }

    /** @return the new broadcast id. */
    public int create(String senderPhone, String senderRole, String senderName, NewBroadcast b) {
        ensureSchema();
        String initType = (b.initiativeType() == null || b.initiativeType().isBlank()) ? "BROADCAST" : b.initiativeType();
        LocalDate effectiveDue = b.dueDate() != null ? b.dueDate() : b.endDate();
        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.nhm_broadcasts " +
                        "(sender_phone, sender_role, sender_name, title, message, priority, audience, due_date, " +
                        " initiative_type, start_date, end_date, target_buildings, assigned_ashas) " +
                        "VALUES (:phone, :role, :name, :title, :message, :priority, :audience, :due, " +
                        " :initType, :startDate, :endDate, CAST(:targetBuildings AS jsonb), CAST(:assignedAshas AS jsonb)) " +
                        "RETURNING id",
                new MapSqlParameterSource("phone", senderPhone)
                        .addValue("role", senderRole)
                        .addValue("name", senderName)
                        .addValue("title", b.title())
                        .addValue("message", b.message())
                        .addValue("priority", b.priority())
                        .addValue("audience", b.audience())
                        .addValue("due", effectiveDue)
                        .addValue("initType", initType)
                        .addValue("startDate", b.startDate())
                        .addValue("endDate", b.endDate())
                        .addValue("targetBuildings", toJsonArray(b.targetBuildings()))
                        .addValue("assignedAshas", toJsonArray(b.assignedAshas())),
                Integer.class);
        log.info("Broadcast {} ({}) created by {} {} for {}", id, initType, senderRole, senderPhone, b.audience());
        return id != null ? id : 0;
    }

    /** Store / replace audio instruction for an existing broadcast owned by senderPhone. */
    public boolean saveAudio(int broadcastId, String senderPhone, String contentType, byte[] data, Integer durationSec) {
        ensureSchema();
        Integer owned = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.nhm_broadcasts WHERE id = :id AND is_deleted = FALSE AND " + d10("sender_phone") + " = :s",
                new MapSqlParameterSource("id", broadcastId).addValue("s", lastTenDigits(senderPhone)),
                Integer.class);
        if (owned == null || owned == 0) return false;

        jdbc.update(
                "INSERT INTO clinicqueue.nhm_broadcast_audio (broadcast_id, content_type, file_size, duration_sec, audio_data) " +
                        "VALUES (:id, :ct, :sz, :dur, :data) " +
                        "ON CONFLICT (broadcast_id) DO UPDATE SET content_type = EXCLUDED.content_type, " +
                        "file_size = EXCLUDED.file_size, duration_sec = EXCLUDED.duration_sec, audio_data = EXCLUDED.audio_data",
                new MapSqlParameterSource("id", broadcastId)
                        .addValue("ct", contentType)
                        .addValue("sz", data.length)
                        .addValue("dur", durationSec)
                        .addValue("data", data));
        jdbc.update(
                "UPDATE clinicqueue.nhm_broadcasts SET has_voice_note = TRUE, audio_duration_sec = :dur WHERE id = :id",
                new MapSqlParameterSource("id", broadcastId).addValue("dur", durationSec));
        return true;
    }

    public Optional<AudioBlob> getAudio(int broadcastId) {
        ensureSchema();
        List<AudioBlob> rows = jdbc.query(
                "SELECT a.content_type, a.duration_sec, a.audio_data " +
                        "FROM clinicqueue.nhm_broadcast_audio a " +
                        "JOIN clinicqueue.nhm_broadcasts b ON b.id = a.broadcast_id " +
                        "WHERE a.broadcast_id = :id AND b.is_deleted = FALSE",
                new MapSqlParameterSource("id", broadcastId),
                (rs, rn) -> new AudioBlob(
                        rs.getString("content_type"),
                        rs.getObject("duration_sec", Integer.class),
                        rs.getBytes("audio_data")));
        return rows.stream().findFirst();
    }

    public boolean isSender(int broadcastId, String senderPhone) {
        ensureSchema();
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.nhm_broadcasts WHERE id = :id AND is_deleted = FALSE AND " + d10("sender_phone") + " = :s",
                new MapSqlParameterSource("id", broadcastId).addValue("s", lastTenDigits(senderPhone)),
                Integer.class);
        return n != null && n > 0;
    }

    /** SQL for the 10-digit phones of everyone a broadcast from this worker's CHO / ANM chain may come from. */
    private static final String SENDERS_OF_WORKER =
            "SELECT " + d10("a.anm_phone") + " FROM clinicqueue.asha_workers a WHERE " + d10("a.phone") + " = :w " +
            "UNION SELECT " + d10("b.anm_phone") + " FROM clinicqueue.asha_workers a " +
            "JOIN clinicqueue.asha_workers b ON " + d10("b.phone") + " = " + d10("a.anm_phone") +
            " WHERE " + d10("a.phone") + " = :w";

    private static final String ASSIGNED_MATCH =
            "(b.assigned_ashas IS NULL OR jsonb_array_length(b.assigned_ashas) = 0 OR jsonb_exists(b.assigned_ashas, :w))";

    /** Broadcasts & allotted initiatives addressed to this worker with her read/done state. */
    public List<Map<String, Object>> inbox(String workerPhone, String workerRole) {
        ensureSchema();
        String sql = """
            SELECT b.id AS "id", b.title AS "title", b.message AS "message", b.priority AS "priority",
                   b.audience AS "audience", b.due_date AS "dueDate", b.created_at AS "createdAt",
                   b.sender_role AS "senderRole", b.sender_name AS "senderName",
                   COALESCE(b.initiative_type, 'BROADCAST') AS "initiativeType",
                   b.start_date AS "startDate", b.end_date AS "endDate",
                   b.target_buildings AS "targetBuildings", b.assigned_ashas AS "assignedAshas",
                   COALESCE(b.has_voice_note, FALSE) AS "hasVoiceNote",
                   b.audio_duration_sec AS "audioDurationSec",
                   k.read_at AS "readAt", k.done_at AS "doneAt"
            FROM clinicqueue.nhm_broadcasts b
            LEFT JOIN clinicqueue.nhm_broadcast_acks k ON k.broadcast_id = b.id AND k.worker_phone = :w
            WHERE b.is_deleted = FALSE
              AND b.audience IN ('ALL', :role)
              AND %s
              AND (b.sender_role = 'ADMIN' OR %s IN (%s))
            ORDER BY (k.done_at IS NOT NULL), (b.priority = 'URGENT') DESC, b.created_at DESC
            LIMIT 100
            """.formatted(ASSIGNED_MATCH, d10("b.sender_phone"), SENDERS_OF_WORKER);
        return hydrateRows(jdbc.queryForList(sql,
                new MapSqlParameterSource("w", lastTenDigits(workerPhone)).addValue("role", workerRole)));
    }

    /** True when the broadcast exists and is addressed to this worker. */
    public boolean isAddressedTo(int broadcastId, String workerPhone, String workerRole) {
        ensureSchema();
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.nhm_broadcasts b WHERE b.id = :id AND b.is_deleted = FALSE " +
                        "AND b.audience IN ('ALL', :role) AND " + ASSIGNED_MATCH + " AND (b.sender_role = 'ADMIN' OR " +
                        d10("b.sender_phone") + " IN (" + SENDERS_OF_WORKER + "))",
                new MapSqlParameterSource("id", broadcastId).addValue("w", lastTenDigits(workerPhone)).addValue("role", workerRole),
                Integer.class);
        return n != null && n > 0;
    }

    /** Idempotent read / done mark (done implies read). */
    public void acknowledge(int broadcastId, String workerPhone, boolean done) {
        ensureSchema();
        jdbc.update(
                "INSERT INTO clinicqueue.nhm_broadcast_acks (broadcast_id, worker_phone, read_at, done_at) " +
                        "VALUES (:id, :w, CURRENT_TIMESTAMP, CASE WHEN CAST(:done AS BOOLEAN) THEN CURRENT_TIMESTAMP END) " +
                        "ON CONFLICT (broadcast_id, worker_phone) DO UPDATE SET " +
                        "read_at = COALESCE(clinicqueue.nhm_broadcast_acks.read_at, EXCLUDED.read_at), " +
                        "done_at = COALESCE(clinicqueue.nhm_broadcast_acks.done_at, EXCLUDED.done_at)",
                new MapSqlParameterSource("id", broadcastId).addValue("w", lastTenDigits(workerPhone)).addValue("done", done));
    }

    /** Broadcasts/initiatives this sender created, with how many workers read / completed each. */
    public List<Map<String, Object>> sent(String senderPhone) {
        ensureSchema();
        return hydrateRows(jdbc.queryForList("""
            SELECT b.id AS "id", b.title AS "title", b.message AS "message", b.priority AS "priority",
                   b.audience AS "audience", b.due_date AS "dueDate", b.created_at AS "createdAt",
                   COALESCE(b.initiative_type, 'BROADCAST') AS "initiativeType",
                   b.start_date AS "startDate", b.end_date AS "endDate",
                   b.target_buildings AS "targetBuildings", b.assigned_ashas AS "assignedAshas",
                   COALESCE(b.has_voice_note, FALSE) AS "hasVoiceNote",
                   b.audio_duration_sec AS "audioDurationSec",
                   COUNT(k.read_at) AS "readCount", COUNT(k.done_at) AS "doneCount"
            FROM clinicqueue.nhm_broadcasts b
            LEFT JOIN clinicqueue.nhm_broadcast_acks k ON k.broadcast_id = b.id
            WHERE b.is_deleted = FALSE AND %s = :s
            GROUP BY b.id ORDER BY b.created_at DESC LIMIT 100
            """.formatted(d10("b.sender_phone")),
                new MapSqlParameterSource("s", lastTenDigits(senderPhone))));
    }

    /** Distinct urban buildings managed by ASHAs inside the CHO's sector. */
    public List<Map<String, Object>> listSectorBuildings(String choPhone) {
        ensureSchema();
        String sql = "SELECT TRIM(f.building_name) AS \"buildingName\", " +
                "COUNT(*) AS \"totalFlats\", " +
                "COUNT(DISTINCT NULLIF(TRIM(f.wing), '')) AS \"wingCount\", " +
                "COUNT(DISTINCT NULLIF(TRIM(f.asha_worker_phone), '')) AS \"workerCount\" " +
                "FROM clinicqueue.family_units f " +
                "WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) " +
                "  AND f.building_name IS NOT NULL AND TRIM(f.building_name) <> '' " +
                "  AND " + d10("f.asha_worker_phone") + " IN (" +
                "    SELECT " + d10("a.phone") + " FROM clinicqueue.asha_workers a " +
                "    WHERE (a.is_active IS NULL OR a.is_active = TRUE) AND (" +
                "      " + d10("a.anm_phone") + " = :cho OR " + d10("a.anm_phone") + " IN (" +
                "        SELECT " + d10("b.phone") + " FROM clinicqueue.asha_workers b WHERE " + d10("b.anm_phone") + " = :cho))" +
                "  ) " +
                "GROUP BY TRIM(f.building_name) ORDER BY TRIM(f.building_name)";
        return jdbc.queryForList(sql, new MapSqlParameterSource("cho", lastTenDigits(choPhone)));
    }

    /** Soft-delete (withdraw) a broadcast; only its own sender may do so. */
    public boolean withdraw(int broadcastId, String senderPhone) {
        ensureSchema();
        return jdbc.update(
                "UPDATE clinicqueue.nhm_broadcasts SET is_deleted = TRUE WHERE id = :id AND is_deleted = FALSE AND " +
                        d10("sender_phone") + " = :s",
                new MapSqlParameterSource("id", broadcastId).addValue("s", lastTenDigits(senderPhone))) > 0;
    }
}
