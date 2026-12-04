package com.qdischarge.clinicqueue.asha;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.controller.BroadcastController;
import com.qdischarge.clinicqueue.asha.controller.ChoSectorReferralController;
import com.qdischarge.clinicqueue.asha.controller.SyncController;
import com.qdischarge.clinicqueue.asha.dto.SyncDownloadResponse;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.asha.service.AnmService;
import com.qdischarge.clinicqueue.asha.service.AshaWorkerService;
import com.qdischarge.clinicqueue.asha.service.BroadcastService;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.asha.service.SurveyService;
import com.qdischarge.clinicqueue.asha.service.SyncService;
import com.qdischarge.clinicqueue.asha.service.WorkerIdentityService;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtAuthFilter;
import com.qdischarge.clinicqueue.security.JwtService;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.util.StreamUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

/**
 * Real PostgreSQL E2E verification for Stage 3 / Subtask #5:
 *   - CHO sector buildings + 4-day initiative creation + audio BYTEA upload/download
 *   - ASHA inbox (jsonb_exists assignedAshas filter) + cross-sector / cross-worker isolation
 *   - VisitLog Sync v2 upload (House Locked vs Completed), duplicate offlineId idempotency,
 *     cross-worker offlineId rejection, auto PRESENT attendance + manual OD preservation
 *   - CHO monitoring metrics, daily flat-level visits & 14-day activity SQL on PostgreSQL
 *
 * Skips when -De2e.jdbcUrl is not set; uses an isolated throwaway DB per run.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class Subtask5PostgresE2ETest {

    static final String SUDHA = "9876543210";
    static final String OUTSIDE_ASHA = "9876543999";
    static final String CHO = "9876522222";
    static final String OUTSIDE_CHO = "9000000000";

    Connection admin;
    String dbName;
    Connection conn;
    NamedParameterJdbcTemplate jdbc;
    JwtService jwt;
    JwtAuthFilter filter;
    final CurrentUser currentUser = new CurrentUser();

    SyncService syncService;
    ChoReferralService choService;
    BroadcastService broadcastService;
    AshaWorkerService ashaWorkerService;
    WorkerIdentityService identity;
    SyncController syncController;
    ChoSectorReferralController choController;
    BroadcastController broadcastController;

    @BeforeAll
    void startDatabase() throws Exception {
        String url = System.getProperty("e2e.jdbcUrl");
        Assumptions.assumeTrue(url != null && !url.isBlank(), "set -De2e.jdbcUrl to run Subtask5PostgresE2ETest");
        admin = java.sql.DriverManager.getConnection(url);
        dbName = "aarogya_s5_e2e_" + System.currentTimeMillis();
        try (var st = admin.createStatement()) {
            st.execute("CREATE DATABASE " + dbName);
        }
        conn = java.sql.DriverManager.getConnection(url.replaceFirst("/[A-Za-z0-9_]+(\\?|$)", "/" + dbName + "$1"));
        conn.setAutoCommit(true);
        try (var st = conn.createStatement()) {
            st.execute("CREATE SCHEMA IF NOT EXISTS clinicqueue");
            st.execute("SET search_path TO clinicqueue, public");
        }
        jdbc = new NamedParameterJdbcTemplate(new SingleConnectionDataSource(conn, true));

        String script = StreamUtils.copyToString(new ClassPathResource("schema.sql").getInputStream(), StandardCharsets.UTF_8);
        for (String stmt : script.split(";")) {
            String cleaned = Arrays.stream(stmt.split("\n"))
                    .map(l -> { int i = l.indexOf("--"); return i >= 0 ? l.substring(0, i) : l; })
                    .collect(Collectors.joining("\n")).trim();
            if (cleaned.isEmpty()) continue;
            try { jdbc.getJdbcTemplate().execute(cleaned); } catch (Exception ignored) { }
        }

        AppProperties props = new AppProperties();
        props.setJwtSecret("e2e-subtask5-secret-e2e-subtask5-secret-0123456789");
        props.setJwtExpiryMinutes(60);
        props.setWorkerJwtExpiryDays(30);
        props.setChoPhones("+919876522222," + OUTSIDE_CHO);
        jwt = new JwtService(props);
        var m = JwtService.class.getDeclaredMethod("init");
        m.setAccessible(true);
        m.invoke(jwt);
        filter = new JwtAuthFilter(jwt, props);

        ObjectMapper om = new ObjectMapper().findAndRegisterModules();
        syncService = new SyncService(jdbc, om, new SurveyService(jdbc, om));
        choService = new ChoReferralService(jdbc, syncService);
        broadcastService = new BroadcastService(jdbc);
        ashaWorkerService = new AshaWorkerService(jdbc);
        identity = new WorkerIdentityService(jdbc, props, syncService);

        syncController = new SyncController(syncService, mock(AnmService.class), currentUser);
        choController = new ChoSectorReferralController(choService, currentUser);
        broadcastController = new BroadcastController(broadcastService, choService, ashaWorkerService, currentUser);

        syncService.ensureSyncSchema();
        broadcastService.ensureSchema();

        jdbc.update("INSERT INTO clinicqueue.asha_workers (phone, name, village_name, anm_phone, role, is_active) " +
                "VALUES ('9876543210', 'Sudha Pawar', 'Sector 1', '+91 98765 22222', 'ASHA', TRUE)", new MapSqlParameterSource());
        jdbc.update("INSERT INTO clinicqueue.asha_workers (phone, name, village_name, anm_phone, role, is_active) " +
                "VALUES ('9876543999', 'Other Asha', 'Sector 2', '9000000000', 'ASHA', TRUE)", new MapSqlParameterSource());
    }

    @AfterAll
    void stop() throws Exception {
        if (conn != null) conn.close();
        if (admin != null) {
            try (var st = admin.createStatement()) {
                st.execute("DROP DATABASE IF EXISTS " + dbName);
            }
            admin.close();
        }
    }

    @AfterEach
    void clearAuth() {
        SecurityContextHolder.clearContext();
        RequestContextHolder.resetRequestAttributes();
    }

    private void as(String bearer) throws Exception {
        SecurityContextHolder.clearContext();
        MockHttpServletRequest req = new MockHttpServletRequest();
        if (bearer != null) req.addHeader("Authorization", "Bearer " + bearer);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
        filter.doFilter(req, new MockHttpServletResponse(), mock(FilterChain.class));
    }

    private String token(String phone) {
        String role = identity.resolveWorkerRole(phone).orElseThrow();
        return jwt.generateWorkerToken("+91" + phone, role);
    }

    @Test
    void fullChoToAshaToChoSubtask5AcceptanceFlowOnRealPostgres() throws Exception {
        String choTok = token(CHO);
        String sudhaTok = token(SUDHA);
        String outsideAshaTok = token(OUTSIDE_ASHA);
        String outsideChoTok = token(OUTSIDE_CHO);

        // 1. Sudha registers Kesar (Flat 402, Wing A, Floor 4) and Amrut (Flat 101)
        as(sudhaTok);
        SyncUploadRequest famReq = new SyncUploadRequest();
        famReq.setFamilies(List.of(
                new HashMap<>(Map.of(
                        "outboxId", "ob-kesar", "clientUuid", "fam-kesar-402",
                        "headName", "Ramesh Kulkarni", "villageName", "Sector 1",
                        "houseNumber", "402", "buildingName", "Kesar",
                        "wing", "A", "floor", "4", "flatUnitNumber", "402")),
                new HashMap<>(Map.of(
                        "outboxId", "ob-amrut", "clientUuid", "fam-amrut-101",
                        "headName", "Sneha Joshi", "villageName", "Sector 1",
                        "houseNumber", "101", "buildingName", "Amrut",
                        "wing", "B", "floor", "1", "flatUnitNumber", "101"))));
        ResponseEntity<Map<String, Object>> famUploadRes = syncController.upload(famReq);
        assertEquals(HttpStatus.OK, famUploadRes.getStatusCode());
        @SuppressWarnings("unchecked")
        List<SyncRecordResult> famResults = (List<SyncRecordResult>) famUploadRes.getBody().get("results");
        assertEquals(2, famResults.size());
        assertTrue(famResults.stream().allMatch(r -> SyncRecordResult.ACCEPTED.equals(r.status())));

        // 2. CHO fetches sector buildings -> sees Amrut and Kesar
        as(choTok);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> bldgs = (List<Map<String, Object>>) broadcastController.buildings().getBody();
        assertNotNull(bldgs);
        assertEquals(List.of("Amrut", "Kesar"), bldgs.stream().map(b -> b.get("buildingName")).toList());

        // Security: CHO cannot assign worker outside sector to initiative
        ResponseEntity<Map<String, Object>> crossSectorInit = broadcastController.create(Map.of(
                "title", "Bad Drive",
                "message", "Outside worker test",
                "audience", "ASHA",
                "initiativeType", "INITIATIVE",
                "assignedAshas", List.of(OUTSIDE_ASHA)));
        assertEquals(HttpStatus.FORBIDDEN, crossSectorInit.getStatusCode());
        assertEquals("WORKER_OUTSIDE_SECTOR", crossSectorInit.getBody().get("error"));

        // 3. CHO creates 4-day Polio Awareness Drive targeting Kesar & Amrut, assigned to Sudha
        String start = LocalDate.now(ZoneId.of("Asia/Kolkata")).toString();
        String end = LocalDate.now(ZoneId.of("Asia/Kolkata")).plusDays(3).toString();
        ResponseEntity<Map<String, Object>> initRes = broadcastController.create(Map.of(
                "title", "Polio Awareness Drive",
                "message", "Cover Kesar and Amrut buildings in 4 days",
                "priority", "URGENT",
                "audience", "ASHA",
                "initiativeType", "INITIATIVE",
                "startDate", start,
                "endDate", end,
                "targetBuildings", List.of("Kesar", "Amrut"),
                "assignedAshas", List.of(SUDHA)));
        assertEquals(HttpStatus.CREATED, initRes.getStatusCode());
        int broadcastId = ((Number) initRes.getBody().get("id")).intValue();

        // 4. CHO uploads MP4 voice instructions (BYTEA)
        byte[] sampleAudio = new byte[] { 0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32 };
        ResponseEntity<Map<String, Object>> audioUp = broadcastController.uploadAudio(broadcastId, Map.of(
                "base64Audio", Base64.getEncoder().encodeToString(sampleAudio),
                "contentType", "audio/mp4; codecs=mp4a.40.2",
                "durationSec", 14));
        assertEquals(HttpStatus.OK, audioUp.getStatusCode());

        // 5. Security: outside-sector ASHA cannot see initiative or download its audio
        as(outsideAshaTok);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> outsideInbox = (List<Map<String, Object>>) broadcastController.inbox().getBody();
        assertTrue(outsideInbox == null || outsideInbox.stream().noneMatch(b -> ((Number) b.get("id")).intValue() == broadcastId));
        assertEquals(HttpStatus.NOT_FOUND, broadcastController.downloadAudio(broadcastId).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, broadcastController.ack(broadcastId, Map.of("done", false)).getStatusCode());

        // 6. Sudha fetches inbox (exercises PostgreSQL jsonb_exists(b.assigned_ashas, :w)!) & downloads audio
        as(sudhaTok);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sudhaInbox = (List<Map<String, Object>>) broadcastController.inbox().getBody();
        assertNotNull(sudhaInbox);
        Map<String, Object> drive = sudhaInbox.stream()
                .filter(b -> ((Number) b.get("id")).intValue() == broadcastId)
                .findFirst().orElseThrow();
        assertEquals("INITIATIVE", drive.get("initiativeType"));
        assertEquals(List.of("Kesar", "Amrut"), drive.get("targetBuildings"));
        assertEquals(Boolean.TRUE, drive.get("hasVoiceNote"));
        ResponseEntity<?> audioDl = broadcastController.downloadAudio(broadcastId);
        assertEquals(HttpStatus.OK, audioDl.getStatusCode());
        assertArrayEquals(sampleAudio, (byte[]) audioDl.getBody());
        assertEquals(HttpStatus.OK, broadcastController.ack(broadcastId, Map.of("done", false)).getStatusCode());

        // 7. Sudha logs a "House Locked" visit at Kesar Wing A Floor 4 Flat 402
        String todayIst = LocalDate.now(ZoneId.of("Asia/Kolkata")).toString();
        Instant t1 = Instant.now().minusSeconds(600);
        Instant t2 = Instant.now().minusSeconds(300);
        SyncUploadRequest v1 = new SyncUploadRequest();
        v1.setVisitLogs(List.of(new HashMap<>(Map.ofEntries(
                Map.entry("outboxId", "ob-vlog-1"),
                Map.entry("clientUuid", "vlog-kesar-locked"),
                Map.entry("familyClientUuid", "fam-kesar-402"),
                Map.entry("broadcastId", broadcastId),
                Map.entry("buildingName", "Kesar"),
                Map.entry("wing", "A"),
                Map.entry("floor", "4"),
                Map.entry("flatUnitNumber", "402"),
                Map.entry("startTime", t1.toString()),
                Map.entry("endTime", t2.toString()),
                Map.entry("durationMins", 5),
                Map.entry("visitStatus", "House Locked"),
                Map.entry("outcome", "House Locked"),
                Map.entry("visitDate", todayIst)))));
        @SuppressWarnings("unchecked")
        List<SyncRecordResult> v1Res = (List<SyncRecordResult>) syncController.upload(v1).getBody().get("results");
        assertEquals(SyncRecordResult.ACCEPTED, v1Res.get(0).status());
        Integer vlog1ServerId = v1Res.get(0).serverId();
        assertNotNull(vlog1ServerId);

        // Duplicate retry idempotency: same worker, same offlineId -> same serverId, still 1 DB row
        @SuppressWarnings("unchecked")
        List<SyncRecordResult> v1Dup = (List<SyncRecordResult>) syncController.upload(v1).getBody().get("results");
        assertEquals(SyncRecordResult.ACCEPTED, v1Dup.get(0).status());
        assertEquals(vlog1ServerId, v1Dup.get(0).serverId());
        Integer rowCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.visit_logs WHERE offline_id = 'vlog-kesar-locked'",
                new MapSqlParameterSource(), Integer.class);
        assertEquals(1, rowCount);

        // Cross-worker offlineId theft protection: outside ASHA reusing vlog-kesar-locked must be rejected
        as(outsideAshaTok);
        SyncUploadRequest stolen = new SyncUploadRequest();
        stolen.setVisitLogs(List.of(new HashMap<>(Map.of(
                "outboxId", "ob-stolen", "clientUuid", "vlog-kesar-locked",
                "visitStatus", "Completed", "visitDate", todayIst))));
        @SuppressWarnings("unchecked")
        List<SyncRecordResult> stolenRes = (List<SyncRecordResult>) syncController.upload(stolen).getBody().get("results");
        assertEquals(SyncRecordResult.REJECTED, stolenRes.get(0).status());
        assertEquals("OWNED_BY_OTHER_WORKER", stolenRes.get(0).reason());

        // 8. CHO checks monitoring: House Locked -> visitsLoggedToday=1, completedFlatsToday=0, AUTO attendance=PRESENT
        as(choTok);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> wList1 = (List<Map<String, Object>>) choController.sectorWorkers().getBody();
        Map<String, Object> sudhaRow1 = wList1.stream()
                .filter(w -> ChoReferralService.lastTenDigits(String.valueOf(w.get("phone"))).equals(SUDHA))
                .findFirst().orElseThrow();
        assertEquals(1, ((Number) sudhaRow1.get("visitsLoggedToday")).intValue());
        assertEquals(0, ((Number) sudhaRow1.get("completedFlatsToday")).intValue());
        assertEquals(5, ((Number) sudhaRow1.get("totalFieldMinsToday")).intValue());
        assertEquals("PRESENT", sudhaRow1.get("attendanceStatus"));
        assertEquals("AUTO", sudhaRow1.get("attendanceSource"));

        // CHO marks manual OD override
        ResponseEntity<Map<String, Object>> odRes = choController.markAttendance(
                SUDHA, Map.of("status", "OD", "note", "Polio camp duty"));
        assertEquals(HttpStatus.OK, odRes.getStatusCode());

        // Security: Outside CHO cannot view Sudha's daily visits, activity, or override her attendance (404 NOT_IN_SECTOR)
        as(outsideChoTok);
        assertEquals(HttpStatus.NOT_FOUND, choController.workerDailyVisits(SUDHA, null).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, choController.workerActivity(SUDHA).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, choController.markAttendance(SUDHA, Map.of("status", "ABSENT")).getStatusCode());

        // 9. Sudha logs a "Completed" visit at Amrut Flat 101; manual OD MUST survive later auto sync
        as(sudhaTok);
        SyncUploadRequest v2 = new SyncUploadRequest();
        v2.setVisitLogs(List.of(new HashMap<>(Map.ofEntries(
                Map.entry("outboxId", "ob-vlog-2"),
                Map.entry("clientUuid", "vlog-amrut-done"),
                Map.entry("familyClientUuid", "fam-amrut-101"),
                Map.entry("broadcastId", broadcastId),
                Map.entry("buildingName", "Amrut"),
                Map.entry("wing", "B"),
                Map.entry("floor", "1"),
                Map.entry("flatUnitNumber", "101"),
                Map.entry("startTime", Instant.now().minusSeconds(720).toString()),
                Map.entry("endTime", Instant.now().toString()),
                Map.entry("durationMins", 12),
                Map.entry("visitStatus", "Completed"),
                Map.entry("outcome", "Drive Completed"),
                Map.entry("visitDate", todayIst)))));
        @SuppressWarnings("unchecked")
        List<SyncRecordResult> v2Res = (List<SyncRecordResult>) syncController.upload(v2).getBody().get("results");
        assertEquals(SyncRecordResult.ACCEPTED, v2Res.get(0).status());

        // Download includes both visit logs cleanly
        SyncDownloadResponse dl = syncController.download(null).getBody();
        assertNotNull(dl.getVisitLogs());
        assertEquals(2, dl.getVisitLogs().size());

        // 10. CHO checks updated metrics + daily visits + 14-day activity on real PostgreSQL
        as(choTok);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> wList2 = (List<Map<String, Object>>) choController.sectorWorkers().getBody();
        Map<String, Object> sudhaRow2 = wList2.stream()
                .filter(w -> ChoReferralService.lastTenDigits(String.valueOf(w.get("phone"))).equals(SUDHA))
                .findFirst().orElseThrow();
        assertEquals(2, ((Number) sudhaRow2.get("visitsLoggedToday")).intValue());
        assertEquals(1, ((Number) sudhaRow2.get("completedFlatsToday")).intValue());
        assertEquals(1, ((Number) sudhaRow2.get("completedDrivesToday")).intValue());
        assertEquals(17, ((Number) sudhaRow2.get("totalFieldMinsToday")).intValue());
        assertEquals("OD", sudhaRow2.get("attendanceStatus"));
        assertEquals("MANUAL", sudhaRow2.get("attendanceSource"));

        @SuppressWarnings("unchecked")
        Map<String, Object> daily = (Map<String, Object>) choController.workerDailyVisits(SUDHA, todayIst).getBody();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> visits = (List<Map<String, Object>>) daily.get("visits");
        assertEquals(2, visits.size());

        ResponseEntity<?> actRes = choController.workerActivity(SUDHA);
        assertEquals(HttpStatus.OK, actRes.getStatusCode());
        @SuppressWarnings("unchecked")
        Map<String, Object> actMap = (Map<String, Object>) actRes.getBody();
        assertEquals(14, ((List<?>) actMap.get("daily")).size());
    }
}
