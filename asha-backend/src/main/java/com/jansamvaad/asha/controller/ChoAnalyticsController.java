package com.jansamvaad.asha.controller;

import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.sql.Date;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/cho")
@RequiredArgsConstructor
@Slf4j
public class ChoAnalyticsController {

    private final NamedParameterJdbcTemplate jdbcTemplate;

    @GetMapping("/analytics")
    public ResponseEntity<List>> getAnalytics() {
        log.info("Fetching CHO analytics with daily work progress");
        String sql = """
            SELECT a.phone AS asha_phone,
                   a.name AS asha_name,
                   a.village_name,
                   (SELECT COUNT(*) FROM family_units f WHERE f.asha_worker_phone = a.phone) AS family_count,
                   (SELECT COUNT(*) FROM survey_responses s WHERE s.asha_worker_phone = a.phone) AS survey_count,
                   (SELECT COUNT(*) FROM follow_up_tasks t WHERE t.asha_worker_phone = a.phone AND t.task_type = 'REFERRAL_MISSED') AS referral_missed_count,
                   (SELECT COALESCE(SUM(d.visits_conducted), 0) FROM daily_work_logs d WHERE d.asha_worker_phone = a.phone AND d.log_date = CURRENT_DATE) AS today_visits,
                   (SELECT COALESCE(SUM(d.surveys_completed), 0) FROM daily_work_logs d WHERE d.asha_worker_phone = a.phone AND d.log_date = CURRENT_DATE) AS today_surveys,
                   (SELECT COALESCE(SUM(d.follow_ups_resolved), 0) FROM daily_work_logs d WHERE d.asha_worker_phone = a.phone AND d.log_date = CURRENT_DATE) AS today_followups,
                   (SELECT COUNT(*) FROM daily_work_logs d WHERE d.asha_worker_phone = a.phone) AS total_work_logs,
                   (SELECT MAX(d.log_date) FROM daily_work_logs d WHERE d.asha_worker_phone = a.phone) AS last_log_date
            FROM asha_workers a
            ORDER BY a.name ASC
        """;
        List> analytics = jdbcTemplate.queryForList(sql, Map.of());
        return ResponseEntity.ok(analytics);
    }

    @GetMapping("/daily-logs")
    public ResponseEntity<List>> getDailyLogs(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String ward) {
        StringBuilder sql = new StringBuilder("""
            SELECT d.*, COALESCE(a.name, d.asha_worker_name) AS worker_name
            FROM daily_work_logs d
            LEFT JOIN asha_workers a ON a.phone = d.asha_worker_phone
            WHERE 1=1
        """);
        MapSqlParameterSource params = new MapSqlParameterSource();

        if (date != null && !date.isBlank()) {
            sql.append(" AND d.log_date = :logDate");
            params.addValue("logDate", Date.valueOf(date.trim()));
        }
        if (ward != null && !ward.isBlank() && !"ALL".equalsIgnoreCase(ward.trim())) {
            sql.append(" AND LOWER(d.village_or_ward) LIKE LOWER(:ward)");
            params.addValue("ward", "%" + ward.trim() + "%");
        }
        sql.append(" ORDER BY d.log_date DESC, d.created_at DESC LIMIT 200");

        return ResponseEntity.ok(jdbcTemplate.queryForList(sql.toString(), params));
    }

    @GetMapping("/broadcasts")
    public ResponseEntity<List>> listBroadcasts() {
        String sql = """
            SELECT b.*,
                   (SELECT COUNT(*) FROM cho_broadcast_acks ack WHERE ack.broadcast_id = b.id) AS acknowledged_count
            FROM cho_broadcasts b
            ORDER BY b.created_at DESC
            LIMIT 100
        """;
        return ResponseEntity.ok(jdbcTemplate.queryForList(sql, Map.of()));
    }

    @PostMapping("/broadcasts")
    public ResponseEntity> createBroadcast(@RequestBody CreateBroadcastRequest req) {
        LocalDate due = (req.getDueDate() != null && !req.getDueDate().isBlank())
                ? LocalDate.parse(req.getDueDate().trim())
                : null;

        String insertSql = """
            INSERT INTO cho_broadcasts
            (cho_phone, cho_name, title, message, priority, target_area, due_date, offline_id, created_at)
            VALUES
            (:choPhone, :choName, :title, :message, :priority, :targetArea, :dueDate, :offlineId, NOW())
            ON CONFLICT (offline_id) DO NOTHING
            RETURNING id, cho_phone, cho_name, title, message, priority, target_area, due_date, offline_id, created_at
        """;

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("choPhone", req.getChoPhone() != null ? req.getChoPhone() : "")
                .addValue("choName", req.getChoName() != null ? req.getChoName() : "CHO Officer")
                .addValue("title", req.getTitle())
                .addValue("message", req.getMessage())
                .addValue("priority", req.getPriority() != null ? req.getPriority() : "NORMAL")
                .addValue("targetArea", req.getTargetArea() != null && !req.getTargetArea().isBlank() ? req.getTargetArea() : "ALL")
                .addValue("dueDate", due != null ? Date.valueOf(due) : null)
                .addValue("offlineId", req.getOfflineId());

        List> rows = jdbcTemplate.queryForList(insertSql, params);
        if (!rows.isEmpty()) {
            return ResponseEntity.ok(rows.get(0));
        }
        return ResponseEntity.ok(Map.of("status", "duplicate_ignored", "offlineId", req.getOfflineId()));
    }

    @Data
    public static class CreateBroadcastRequest {
        private String choPhone;
        private String choName;
        private String title;
        private String message;
        private String priority;
        private String targetArea;
        private String dueDate;
        private String offlineId;
    }
}