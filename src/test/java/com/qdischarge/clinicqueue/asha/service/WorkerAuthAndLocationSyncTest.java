package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Unit tests for Worker ID + Password authentication rules and SyncService 50-metre
 * server-side geodesic proximity validation.
 */
class WorkerAuthAndLocationSyncTest {

    private NamedParameterJdbcTemplate jdbc;
    private SyncService syncService;
    private WorkerAuthService authService;
    private PasswordEncoder encoder;

    @BeforeEach
    void setUp() {
        jdbc = mock(NamedParameterJdbcTemplate.class);
        when(jdbc.getJdbcTemplate()).thenReturn(mock(JdbcTemplate.class));
        syncService = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class));

        AppProperties props = new AppProperties();
        props.setJwtSecret("unit-test-secret-unit-test-secret-0123456789");
        props.setJwtExpiryMinutes(60);
        props.setWorkerJwtExpiryDays(30);
        props.setDemoMode(false);
        JwtService jwt = mock(JwtService.class);
        encoder = new BCryptPasswordEncoder();

        authService = new WorkerAuthService(
                jdbc,
                encoder,
                jwt,
                props,
                mock(AshaWorkerService.class),
                mock(ChoReferralService.class));
    }

    @Test
    void haversineDistanceComputesAccurateMeters() {
        assertEquals(0.0, SyncService.haversineMeters(19.2952, 72.8544, 19.2952, 72.8544), 0.01);
        double meters111 = SyncService.haversineMeters(19.2952, 72.8544, 19.2962, 72.8544);
        assertTrue(meters111 > 105.0 && meters111 < 118.0, "Expected ~111m, got " + meters111);
    }

    @Test
    @SuppressWarnings("unchecked")
    void updateFamilyOutside50mIsRejectedByServer() {
        // Resolve family by clientUuid -> returns serverId 42
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setFamilies(List.of(Map.of(
                "outboxId", "ob-loc-1",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "houseNumber", "101",
                "locationEvidence", Map.of(
                        "latitude", 19.2970, // ~200m away (> 50m)
                        "longitude", 72.8544,
                        "accuracy", 8.0))));

        Map<String, Object> response = syncService.upload("9876543210", req);
        List<SyncRecordResult> results = (List<SyncRecordResult>) response.get("results");
        assertEquals(1, results.size());
        assertEquals(SyncRecordResult.REJECTED, results.get(0).status());
        assertEquals("LOCATION_OUT_OF_RANGE", results.get(0).reason());
    }

    @Test
    @SuppressWarnings("unchecked")
    void updateFamilyMissingLocationEvidenceWhenGpsSavedIsRejected() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setFamilies(List.of(Map.of(
                "outboxId", "ob-loc-2",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "houseNumber", "101")));

        Map<String, Object> response = syncService.upload("9876543210", req);
        List<SyncRecordResult> results = (List<SyncRecordResult>) response.get("results");
        assertEquals(SyncRecordResult.REJECTED, results.get(0).status());
        assertEquals("LOCATION_EVIDENCE_MISSING", results.get(0).reason());
    }

    @Test
    void loginRejectsEmptyOrUnknownWorkerId() {
        ResponseStatusException badReq = assertThrows(ResponseStatusException.class,
                () -> authService.login("", "secret123", "dev-1"));
        assertEquals(HttpStatus.BAD_REQUEST, badReq.getStatusCode());

        when(jdbc.query(contains("FROM clinicqueue.cho_officers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.query(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());

        ResponseStatusException unauth = assertThrows(ResponseStatusException.class,
                () -> authService.login("ASHA-9999", "wrongpass", "dev-1"));
        assertEquals(HttpStatus.UNAUTHORIZED, unauth.getStatusCode());
    }
}
