package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.controller.BroadcastController;
import com.qdischarge.clinicqueue.asha.controller.ChoSectorReferralController;
import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;

import java.time.LocalDate;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class Subtask5BackendTest {

    private static final String CHO = "9000000001";
    private static final String ASHA = "9000000002";
    private static final String OUTSIDE = "9111111111";

    private NamedParameterJdbcTemplate jdbc;
    private BroadcastService broadcastService;
    private SyncService syncService;
    private ChoReferralService choService;
    private CurrentUser currentUser;

    @BeforeEach
    void setUp() {
        jdbc = mock(NamedParameterJdbcTemplate.class);
        when(jdbc.getJdbcTemplate()).thenReturn(mock(JdbcTemplate.class));
        when(jdbc.query(anyString(), any(SqlParameterSource.class), any(RowMapper.class))).thenReturn(Collections.emptyList());
        broadcastService = new BroadcastService(jdbc);
        syncService = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class));
        choService = new ChoReferralService(jdbc, syncService);
        currentUser = mock(CurrentUser.class);
    }

    @Test
    void initiativeValidatesDateRangeAndAssignedAshaSector() {
        ChoReferralService mockCho = mock(ChoReferralService.class);
        AshaWorkerService mockWorkers = mock(AshaWorkerService.class);
        BroadcastController ctrl = new BroadcastController(broadcastService, mockCho, mockWorkers, currentUser);

        when(currentUser.get()).thenReturn(new JwtService.DecodedToken(CHO, JwtService.CHO_ROLE, null));
        when(currentUser.getChoPhone()).thenReturn(CHO);
        when(mockCho.sectorSize(CHO)).thenReturn(2);
        when(mockCho.isAshaInSector(CHO, ASHA)).thenReturn(true);
        when(mockCho.isAshaInSector(CHO, OUTSIDE)).thenReturn(false);
        when(mockWorkers.getProfileForMe(CHO, JwtService.CHO_ROLE))
                .thenReturn(Optional.of(AshaWorkerDto.builder().name("Dr. Rao").build()));

        // Invalid date range (end < start)
        ResponseEntity<Map<String, Object>> badDate = ctrl.create(Map.of(
                "title", "Dengue Drive",
                "message", "Check water containers",
                "initiativeType", "DRIVE",
                "startDate", "2026-12-10",
                "endDate", "2026-12-08"
        ));
        assertThat(badDate.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(badDate.getBody()).containsEntry("error", "INVALID_DATE_RANGE");

        // Assigned ASHA outside CHO sector
        ResponseEntity<Map<String, Object>> outsideRes = ctrl.create(Map.of(
                "title", "Dengue Drive",
                "message", "Check water containers",
                "initiativeType", "DRIVE",
                "assignedAshas", List.of(ASHA, OUTSIDE)
        ));
        assertThat(outsideRes.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(outsideRes.getBody()).containsEntry("error", "WORKER_OUTSIDE_SECTOR");

        // Valid initiative persists targetBuildings & assignedAshas
        when(jdbc.queryForObject(startsWith("INSERT INTO clinicqueue.nhm_broadcasts"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(55);
        ResponseEntity<Map<String, Object>> ok = ctrl.create(Map.of(
                "title", "Pulse Polio",
                "message", "Visit Sai Residency",
                "initiativeType", "INITIATIVE",
                "startDate", "2026-12-10",
                "endDate", "2026-12-12",
                "targetBuildings", List.of("Sai Residency"),
                "assignedAshas", List.of("+91 " + ASHA)
        ));
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(ok.getBody()).containsEntry("id", 55);
    }

    @Test
    void audioUploadAndDownloadEnforceSizeMimeAndAccess() {
        BroadcastService mockBs = mock(BroadcastService.class);
        BroadcastController ctrl = new BroadcastController(mockBs, mock(ChoReferralService.class), mock(AshaWorkerService.class), currentUser);

        when(currentUser.get()).thenReturn(new JwtService.DecodedToken(CHO, JwtService.CHO_ROLE, null));
        when(currentUser.getChoPhone()).thenReturn(CHO);

        String validB64 = Base64.getEncoder().encodeToString("fake-m4a-bytes".getBytes());
        ResponseEntity<Map<String, Object>> badMime = ctrl.uploadAudio(10, Map.of(
                "base64Audio", validB64, "contentType", "application/octet-stream"));
        assertThat(badMime.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(badMime.getBody()).containsEntry("error", "UNSUPPORTED_AUDIO_TYPE");

        when(mockBs.saveAudio(eq(10), eq(CHO), eq("audio/mp4"), any(), eq(12))).thenReturn(true);
        ResponseEntity<Map<String, Object>> uploaded = ctrl.uploadAudio(10, Map.of(
                "base64Audio", "data:audio/mp4;base64," + validB64,
                "contentType", "audio/mp4;codecs=mp4a",
                "durationSec", 12));
        assertThat(uploaded.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(uploaded.getBody()).containsEntry("success", true);

        // Unauthorized / outside ASHA cannot download audio
        when(currentUser.get()).thenReturn(new JwtService.DecodedToken(OUTSIDE, JwtService.ASHA_ROLE, null));
        when(currentUser.getAshaPhone()).thenReturn(OUTSIDE);
        when(mockBs.isAddressedTo(10, OUTSIDE, JwtService.ASHA_ROLE)).thenReturn(false);
        assertThat(ctrl.downloadAudio(10).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        // Addressed ASHA downloads audio bytes with Content-Type
        when(currentUser.get()).thenReturn(new JwtService.DecodedToken(ASHA, JwtService.ASHA_ROLE, null));
        when(currentUser.getAshaPhone()).thenReturn(ASHA);
        when(mockBs.isAddressedTo(10, ASHA, JwtService.ASHA_ROLE)).thenReturn(true);
        when(mockBs.getAudio(10)).thenReturn(Optional.of(new BroadcastService.AudioBlob("audio/mp4", 12, "fake-m4a-bytes".getBytes())));
        ResponseEntity<?> dl = ctrl.downloadAudio(10);
        assertThat(dl.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(dl.getHeaders().getContentType().toString()).isEqualTo("audio/mp4");
    }

    @Test
    @SuppressWarnings("unchecked")
    void syncVisitLogValidatesStatusAutoMarksAttendanceAndUpdatesLastVisitedOnlyOnCompleted() {
        // 1. Invalid status is rejected (non-retryable)
        SyncUploadRequest badStatus = new SyncUploadRequest();
        badStatus.setVisitLogs(List.of(Map.of(
                "outboxId", "ob-1",
                "clientUuid", "vl-bad",
                "visitStatus", "UNKNOWN")));
        SyncRecordResult r1 = ((List<SyncRecordResult>) syncService.upload(ASHA, badStatus).get("results")).get(0);
        assertEquals(SyncRecordResult.REJECTED, r1.status());
        assertEquals("INVALID_VISIT_STATUS", r1.reason());
        assertFalse(r1.retryable());

        // 2. Unknown family is rejected as retryable
        SyncUploadRequest missingFam = new SyncUploadRequest();
        missingFam.setVisitLogs(List.of(Map.of(
                "outboxId", "ob-2",
                "clientUuid", "vl-nofam",
                "familyClientUuid", "missing-fam-uuid",
                "visitStatus", "Completed")));
        SyncRecordResult r2 = ((List<SyncRecordResult>) syncService.upload(ASHA, missingFam).get("results")).get(0);
        assertEquals(SyncRecordResult.REJECTED, r2.status());
        assertEquals("FAMILY_NOT_FOUND", r2.reason());
        assertTrue(r2.retryable());

        // 3. House Locked marks attendance AUTO PRESENT without overwriting family last_visited_at
        when(jdbc.query(contains("INSERT INTO clinicqueue.visit_logs"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn((List) List.of(101));
        SyncUploadRequest lockedReq = new SyncUploadRequest();
        lockedReq.setVisitLogs(List.of(Map.of(
                "outboxId", "ob-3",
                "clientUuid", "vl-locked",
                "buildingName", "Sai Residency",
                "flatUnitNumber", "102",
                "visitStatus", "House Locked",
                "startTime", "2026-12-04T09:00:00Z",
                "endTime", "2026-12-04T09:05:00Z")));
        SyncRecordResult r3 = ((List<SyncRecordResult>) syncService.upload(ASHA, lockedReq).get("results")).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, r3.status());
        assertEquals(101, r3.serverId());

        ArgumentCaptor<String> updates = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).update(updates.capture(), any(SqlParameterSource.class));
        assertTrue(updates.getAllValues().stream().anyMatch(s ->
                s.contains("INSERT INTO clinicqueue.worker_attendance") &&
                        s.contains("source = 'MANUAL'")),
                "AUTO PRESENT upsert must preserve MANUAL OD/ABSENT overrides");
        assertTrue(updates.getAllValues().stream().noneMatch(s ->
                s.contains("UPDATE clinicqueue.family_units SET last_visited_at")),
                "House Locked must not update family last_visited_at");
    }

    @Test
    void choAttendanceOverrideAndDailyVisitsRespectSectorAndValidation() {
        ChoReferralService mockCho = mock(ChoReferralService.class);
        ChoSectorReferralController ctrl = new ChoSectorReferralController(mockCho, currentUser);
        when(currentUser.getChoPhone()).thenReturn(CHO);
        when(mockCho.sectorSize(CHO)).thenReturn(3);

        // Invalid attendance status
        ResponseEntity<Map<String, Object>> bad = ctrl.markAttendance(ASHA, Map.of("status", "HOLIDAY"));
        assertThat(bad.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(bad.getBody()).containsEntry("error", "INVALID_ATTENDANCE_STATUS");

        // Outside sector fails 404
        when(mockCho.markAttendance(CHO, OUTSIDE, null, "OD", "PHC training")).thenReturn(false);
        ResponseEntity<Map<String, Object>> outside = ctrl.markAttendance(OUTSIDE, Map.of("status", "OD", "note", "PHC training"));
        assertThat(outside.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        // Inside sector succeeds
        when(mockCho.markAttendance(CHO, ASHA, LocalDate.of(2026, 12, 4), "OD", "PHC training")).thenReturn(true);
        ResponseEntity<Map<String, Object>> ok = ctrl.markAttendance(ASHA, Map.of(
                "status", "OD", "date", "2026-12-04", "note", "PHC training"));
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ok.getBody()).containsEntry("status", "OD");

        // Daily visits invalid date
        ResponseEntity<?> badDate = ctrl.workerDailyVisits(ASHA, "not-a-date");
        assertThat(badDate.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }
}
