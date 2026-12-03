package com.jansamvaad.asha.controller;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.sql.Date;
import java.time.LocalDate;

import com.jansamvaad.asha.dto.AshaWorkerDto;
import com.jansamvaad.asha.dto.DashboardDto;
import com.jansamvaad.asha.dto.FamilyDetailDto;
import com.jansamvaad.asha.dto.FamilyGridDto;
import com.jansamvaad.asha.dto.MemberDto;
import com.jansamvaad.asha.security.CurrentUser;
import com.jansamvaad.asha.service.AshaWorkerService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/asha")
@RequiredArgsConstructor
@Slf4j
public class AshaWorkerController {

    private final AshaWorkerService ashaWorkerService;
    private final CurrentUser currentUser;
    private final NamedParameterJdbcTemplate jdbcTemplate;

    @PostMapping("/register")
    public ResponseEntity<AshaWorkerDto> register(@RequestBody AshaWorkerDto body) {
        log.info("Registering ASHA worker");
        return ResponseEntity.status(HttpStatus.CREATED).body(ashaWorkerService.register(body));
    }

    @GetMapping("/me")
    public ResponseEntity<AshaWorkerDto> getByPhone() {
        String phone = currentUser.requireAshaPhone();
        log.info("Fetching ASHA worker profile for phone: {}", phone);
        Optional<AshaWorkerDto> worker = ashaWorkerService.getByPhone(phone);
        return worker.map(ResponseEntity::ok).orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping("/dashboard")
    public ResponseEntity<DashboardDto> getDashboard() {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(ashaWorkerService.getDashboard(phone));
    }

    @GetMapping("/families")
    public ResponseEntity<List<FamilyDetailDto>> listFamilies(
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String sort) {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(ashaWorkerService.listFamilies(phone, search, sort));
    }

    @GetMapping("/families/{id}")
    public ResponseEntity<FamilyDetailDto> getFamilyDetail(@PathVariable Integer id) {
        return ResponseEntity.ok(ashaWorkerService.getFamilyDetail(id));
    }

    @GetMapping("/families/{id}/members")
    public ResponseEntity<List<MemberDto>> getFamilyMembers(@PathVariable Integer id) {
        return ResponseEntity.ok(ashaWorkerService.getFamilyDetail(id).getMembers());
    }

    @PostMapping("/families")
    public ResponseEntity<FamilyDetailDto> createFamily(@RequestBody FamilyGridDto body) {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(ashaWorkerService.createFamily(phone, body));
    }

    @PostMapping("/families/{id}/members")
    public ResponseEntity<MemberDto> addMember(@PathVariable Integer id, @RequestBody MemberDto body) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ashaWorkerService.addMember(id, body));
    }

    @PutMapping("/families/{familyId}/members/{memberId}")
    public ResponseEntity<MemberDto> updateMember(@PathVariable Integer familyId, @PathVariable Integer memberId, @RequestBody MemberDto body) {
        return ResponseEntity.ok(ashaWorkerService.updateMember(memberId, body));
    }

    @DeleteMapping("/families/{familyId}/members/{memberId}")
    public ResponseEntity<Void> deleteMember(@PathVariable Integer familyId, @PathVariable Integer memberId) {
        ashaWorkerService.deleteMember(memberId);
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/families/{id}/visit-interval")
    public ResponseEntity<Void> setVisitInterval(@PathVariable Integer id, @RequestBody Map<String, Integer> body) {
        Integer intervalDays = body != null ? body.get("intervalDays") : null;
        ashaWorkerService.setVisitInterval(id, intervalDays);
        return ResponseEntity.ok().build();
    }

    @GetMapping("/grid")
    public ResponseEntity<List<FamilyGridDto>> getGridData(@RequestParam(required = false) String section) {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(ashaWorkerService.getGridData(phone, section));
    }

    @GetMapping("/daily-work-logs")
    public ResponseEntity<List>> listMyDailyWorkLogs(
            @RequestParam(required = false) Integer limit) {
        String phone = currentUser.requireAshaPhone();
        int maxRows = (limit != null && limit > 0 && limit <= 100) ? limit : 30;
        String sql = """
            SELECT *
            FROM daily_work_logs
            WHERE asha_worker_phone = :phone
            ORDER BY log_date DESC, created_at DESC
            LIMIT :maxRows
        """;
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("phone", phone)
                .addValue("maxRows", maxRows);
        return ResponseEntity.ok(jdbcTemplate.queryForList(sql, params));
    }

    @PostMapping("/daily-work-logs")
    public ResponseEntity> upsertDailyWorkLog(@RequestBody Map<String, Object> body) {
        String phone = currentUser.requireAshaPhone();
        String workerName = body.get("ashaWorkerName") != null ? String.valueOf(body.get("ashaWorkerName")) : null;
        String villageOrWard = body.get("villageOrWard") != null && !String.valueOf(body.get("villageOrWard")).isBlank()
                ? String.valueOf(body.get("villageOrWard")).trim()
                : "MBMC Urban Sector";
        String logDateStr = body.get("logDate") != null ? String.valueOf(body.get("logDate")).trim() : LocalDate.now().toString();
        LocalDate logDate = LocalDate.parse(logDateStr);

        int visitsConducted = toIntOrZero(body.get("visitsConducted"));
        int surveysCompleted = toIntOrZero(body.get("surveysCompleted"));
        int followUpsResolved = toIntOrZero(body.get("followUpsResolved"));
        int referralsIssued = toIntOrZero(body.get("referralsIssued"));
        String workSummary = body.get("workSummary") != null ? String.valueOf(body.get("workSummary")) : "";
        String challengesFaced = body.get("challengesFaced") != null ? String.valueOf(body.get("challengesFaced")) : null;
        String voiceNoteTranscript = body.get("voiceNoteTranscript") != null ? String.valueOf(body.get("voiceNoteTranscript")) : null;
        String offlineId = body.get("offlineId") != null ? String.valueOf(body.get("offlineId")) : null;

        String sql = """
            INSERT INTO daily_work_logs
            (asha_worker_phone, asha_worker_name, village_or_ward, log_date,
             visits_conducted, surveys_completed, follow_ups_resolved, referrals_issued,
             work_summary, challenges_faced, voice_note_transcript, synced_to_cho, offline_id, created_at, updated_at)
            VALUES
            (:phone, :workerName, :villageOrWard, :logDate,
             :visitsConducted, :surveysCompleted, :followUpsResolved, :referralsIssued,
             :workSummary, :challengesFaced, :voiceNoteTranscript, TRUE, :offlineId, NOW(), NOW())
            ON CONFLICT (offline_id) WHERE offline_id IS NOT NULL
            DO UPDATE SET
             village_or_ward = EXCLUDED.village_or_ward,
             log_date = EXCLUDED.log_date,
             visits_conducted = EXCLUDED.visits_conducted,
             surveys_completed = EXCLUDED.surveys_completed,
             follow_ups_resolved = EXCLUDED.follow_ups_resolved,
             referrals_issued = EXCLUDED.referrals_issued,
             work_summary = EXCLUDED.work_summary,
             challenges_faced = EXCLUDED.challenges_faced,
             voice_note_transcript = COALESCE(EXCLUDED.voice_note_transcript, daily_work_logs.voice_note_transcript),
             synced_to_cho = TRUE,
             updated_at = NOW()
            RETURNING *
        """;

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("phone", phone)
                .addValue("workerName", workerName)
                .addValue("villageOrWard", villageOrWard)
                .addValue("logDate", Date.valueOf(logDate))
                .addValue("visitsConducted", visitsConducted)
                .addValue("surveysCompleted", surveysCompleted)
                .addValue("followUpsResolved", followUpsResolved)
                .addValue("referralsIssued", referralsIssued)
                .addValue("workSummary", workSummary)
                .addValue("challengesFaced", challengesFaced)
                .addValue("voiceNoteTranscript", voiceNoteTranscript)
                .addValue("offlineId", offlineId);

        List> rows = jdbcTemplate.queryForList(sql, params);
        Map<String, Object> saved = rows.isEmpty() ? Map.of("status", "saved") : rows.get(0);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @GetMapping("/broadcasts")
    public ResponseEntity<List>> listBroadcastsForAsha(
            @RequestParam(required = false) String area) {
        String phone = currentUser.requireAshaPhone();
        String sql = """
            SELECT b.*,
                   CASE WHEN ack.id IS NOT NULL THEN TRUE ELSE FALSE END AS acknowledged_by_me,
                   ack.acknowledged_at,
                   (SELECT COUNT(*) FROM cho_broadcast_acks c2 WHERE c2.broadcast_id = b.id) AS acknowledged_count
            FROM cho_broadcasts b
            LEFT JOIN cho_broadcast_acks ack
              ON ack.broadcast_id = b.id AND ack.asha_worker_phone = :phone
            WHERE (:area IS NULL OR :area = '' OR UPPER(b.target_area) = 'ALL' OR LOWER(b.target_area) LIKE LOWER(:areaPattern))
            ORDER BY b.created_at DESC
            LIMIT 100
        """;
        String cleanArea = area != null ? area.trim() : "";
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("phone", phone)
                .addValue("area", cleanArea)
                .addValue("areaPattern", "%" + cleanArea + "%");
        return ResponseEntity.ok(jdbcTemplate.queryForList(sql, params));
    }

    @PostMapping("/broadcasts/{broadcastId}/ack")
    public ResponseEntity> acknowledgeBroadcast(@PathVariable Integer broadcastId) {
        String phone = currentUser.requireAshaPhone();
        String sql = """
            INSERT INTO cho_broadcast_acks (broadcast_id, asha_worker_phone, acknowledged_at)
            VALUES (:broadcastId, :phone, NOW())
            ON CONFLICT (broadcast_id, asha_worker_phone) DO NOTHING
        """;
        jdbcTemplate.update(sql, new MapSqlParameterSource()
                .addValue("broadcastId", broadcastId)
                .addValue("phone", phone));
        return ResponseEntity.ok(Map.of(
                "broadcastId", broadcastId,
                "ashaWorkerPhone", phone,
                "acknowledged", true
        ));
    }

    private int toIntOrZero(Object val) {
        if (val == null) return 0;
        if (val instanceof Number) return ((Number) val).intValue();
        try {
            return Integer.parseInt(String.valueOf(val).trim());
        } catch (NumberFormatException ex) {
            return 0;
        }
    }
}
