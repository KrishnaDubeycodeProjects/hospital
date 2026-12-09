package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Unit tests for Worker ID + Password authentication rules, refresh token device binding,
 * existing DB account auth in prod, and fail-closed SyncService server-side location validation.
 */
class WorkerAuthAndLocationSyncTest {

    private NamedParameterJdbcTemplate jdbc;
    private SyncService syncService;
    private WorkerAuthService authService;
    private AshaWorkerService ashaWorkerService;
    private JwtService jwt;
    private PasswordEncoder encoder;
    private AppProperties props;

    @BeforeEach
    void setUp() {
        jdbc = mock(NamedParameterJdbcTemplate.class);
        when(jdbc.getJdbcTemplate()).thenReturn(mock(JdbcTemplate.class));
        syncService = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class));

        props = new AppProperties();
        props.setJwtSecret("unit-test-secret-unit-test-secret-0123456789");
        props.setJwtExpiryMinutes(60);
        props.setWorkerJwtExpiryDays(30);
        props.setDemoMode(false);
        jwt = mock(JwtService.class);
        when(jwt.generateWorkerToken(anyString(), anyString())).thenReturn("mock-jwt-token");
        encoder = new BCryptPasswordEncoder();
        ashaWorkerService = mock(AshaWorkerService.class);

        authService = new WorkerAuthService(
                jdbc,
                encoder,
                jwt,
                props,
                ashaWorkerService,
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
                        "accuracy", 8.0,
                        "capturedAt", Instant.now().toString()))));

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
    @SuppressWarnings("unchecked")
    void updateFamilyFailsClosedWhenLocationLookupThrows() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenThrow(new DataAccessResourceFailureException("DB down"));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setFamilies(List.of(Map.of(
                "outboxId", "ob-loc-db",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil")));

        List<SyncRecordResult> results = (List<SyncRecordResult>) syncService.upload("9876543210", req).get("results");
        assertEquals(SyncRecordResult.REJECTED, results.get(0).status());
        assertEquals("LOCATION_VALIDATION_UNAVAILABLE", results.get(0).reason());
    }

    @Test
    @SuppressWarnings("unchecked")
    void updateFamilyRejectsMissingOrPoorAccuracy() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        // Missing accuracy -> must NOT pass
        SyncUploadRequest missingAcc = new SyncUploadRequest();
        missingAcc.setFamilies(List.of(Map.of(
                "outboxId", "ob-acc-null",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "capturedAt", Instant.now().toString()))));
        List<SyncRecordResult> rNull = (List<SyncRecordResult>) syncService.upload("9876543210", missingAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rNull.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rNull.get(0).reason());

        // Accuracy > 100m -> rejected
        SyncUploadRequest poorAcc = new SyncUploadRequest();
        poorAcc.setFamilies(List.of(Map.of(
                "outboxId", "ob-acc-poor",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 150.0,
                        "capturedAt", Instant.now().toString()))));
        List<SyncRecordResult> rPoor = (List<SyncRecordResult>) syncService.upload("9876543210", poorAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rPoor.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rPoor.get(0).reason());
    }

    @Test
    @SuppressWarnings("unchecked")
    void updateFamilyEnforcesLocationCapturedAtFreshnessAndAllowsOfflineWindow() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        // Missing capturedAt -> rejected
        SyncUploadRequest missingCap = new SyncUploadRequest();
        missingCap.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-missing",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0))));
        List<SyncRecordResult> rMissing = (List<SyncRecordResult>) syncService.upload("9876543210", missingCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rMissing.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rMissing.get(0).reason());

        // 8 days old (> 7 day offline window) -> rejected
        SyncUploadRequest oldCap = new SyncUploadRequest();
        oldCap.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-old",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", Instant.now().minus(8, ChronoUnit.DAYS).toString()))));
        List<SyncRecordResult> rOld = (List<SyncRecordResult>) syncService.upload("9876543210", oldCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rOld.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rOld.get(0).reason());

        // 15 minutes in future (> 5 min clock skew) -> rejected
        SyncUploadRequest futureCap = new SyncUploadRequest();
        futureCap.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-future",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", Instant.now().plus(15, ChronoUnit.MINUTES).toString()))));
        List<SyncRecordResult> rFuture = (List<SyncRecordResult>) syncService.upload("9876543210", futureCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rFuture.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rFuture.get(0).reason());

        // 3 days old (within 7 day offline outbox window) and within 50m -> accepted
        SyncUploadRequest offlineValid = new SyncUploadRequest();
        offlineValid.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-ok",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", Instant.now().minus(3, ChronoUnit.DAYS).toString()))));
        List<SyncRecordResult> rOk = (List<SyncRecordResult>) syncService.upload("9876543210", offlineValid).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, rOk.get(0).status());
    }

    @Test
    @SuppressWarnings("unchecked")
    void insertNewFamilyWithBuildingOrLocationValidatesCoordinatesAccuracyAndFreshness() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_units"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(105);

        // Building linked, but family GPS missing -> LOCATION_EVIDENCE_MISSING
        SyncUploadRequest missingCoords = new SyncUploadRequest();
        missingCoords.setFamilies(List.of(Map.of(
                "outboxId", "ob-new-1",
                "clientUuid", "fam-new-1",
                "headName", "Meena",
                "buildingId", "bldg-uuid-1")));
        List<SyncRecordResult> rMissing = (List<SyncRecordResult>) syncService.upload("9876543210", missingCoords).get("results");
        assertEquals(SyncRecordResult.REJECTED, rMissing.get(0).status());
        assertEquals("LOCATION_EVIDENCE_MISSING", rMissing.get(0).reason());

        // Coordinates provided without accuracy -> LOCATION_ACCURACY_POOR
        SyncUploadRequest noAcc = new SyncUploadRequest();
        noAcc.setFamilies(List.of(Map.of(
                "outboxId", "ob-new-2",
                "clientUuid", "fam-new-2",
                "headName", "Meena",
                "latitude", 19.2952,
                "longitude", 72.8544,
                "locationCapturedAt", Instant.now().toString())));
        List<SyncRecordResult> rNoAcc = (List<SyncRecordResult>) syncService.upload("9876543210", noAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rNoAcc.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rNoAcc.get(0).reason());

        // Complete valid GPS + accuracy + timestamp -> accepted
        SyncUploadRequest validNew = new SyncUploadRequest();
        Map<String, Object> validMap = new HashMap<>();
        validMap.put("outboxId", "ob-new-3");
        validMap.put("clientUuid", "fam-new-3");
        validMap.put("headName", "Meena");
        validMap.put("buildingId", "bldg-uuid-1");
        validMap.put("latitude", 19.2952);
        validMap.put("longitude", 72.8544);
        validMap.put("locationAccuracy", 15.0);
        validMap.put("locationCapturedAt", Instant.now().toString());
        validNew.setFamilies(List.of(validMap));
        List<SyncRecordResult> rValid = (List<SyncRecordResult>) syncService.upload("9876543210", validNew).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, rValid.get(0).status());
        assertEquals(105, rValid.get(0).serverId());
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

    @Test
    @SuppressWarnings("unchecked")
    void loginBindsDeviceIdAndExistingAccountAuthenticatesInProdWithoutSeeding() {
        String bcryptHash = encoder.encode("Asha@2026");
        when(jdbc.query(contains("FROM clinicqueue.cho_officers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.query(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenAnswer(inv -> {
                    RowMapper<Object> rm = inv.getArgument(2);
                    var rs = mock(java.sql.ResultSet.class);
                    when(rs.getInt("id")).thenReturn(1);
                    when(rs.getString("worker_id")).thenReturn("ASHA-3210");
                    when(rs.getString("phone")).thenReturn("+919876543210");
                    when(rs.getString("role")).thenReturn("ASHA");
                    when(rs.getString("password_hash")).thenReturn(bcryptHash);
                    when(rs.getBoolean("is_active")).thenReturn(true);
                    when(rs.getBoolean("must_change_password")).thenReturn(false);
                    when(rs.getInt("failed_login_attempts")).thenReturn(0);
                    when(rs.getTimestamp("locked_until")).thenReturn(null);
                    when(rs.getTimestamp("password_updated_at")).thenReturn(null);
                    return List.of(rm.mapRow(rs, 0));
                });
        when(ashaWorkerService.getProfileForMe("+919876543210", "ASHA"))
                .thenReturn(Optional.of(AshaWorkerDto.builder().phone("9876543210").role("ASHA").name("Sunita Devi").build()));

        Map<String, Object> res = authService.login("ASHA-3210", "Asha@2026", "  device-abc-123  ");
        assertEquals(Boolean.TRUE, res.get("success"));
        assertEquals("ASHA-3210", res.get("workerId"));

        ArgumentCaptor<MapSqlParameterSource> insertParams = ArgumentCaptor.forClass(MapSqlParameterSource.class);
        verify(jdbc).update(contains("INSERT INTO clinicqueue.worker_refresh_tokens"), insertParams.capture());
        assertEquals("device-abc-123", insertParams.getValue().getValue("did"));
        verify(jdbc, never()).update(contains("INSERT INTO clinicqueue.cho_officers"), any(SqlParameterSource.class));
    }

    @Test
    @SuppressWarnings("unchecked")
    void refreshRejectsDeviceMismatchAndRevokesSuspiciousToken() {
        Map<String, Object> boundTokenRow = new HashMap<>();
        boundTokenRow.put("id", 77);
        boundTokenRow.put("worker_id", "ASHA-3210");
        boundTokenRow.put("worker_phone", "+919876543210");
        boundTokenRow.put("role", "ASHA");
        boundTokenRow.put("device_id", "device-1");
        boundTokenRow.put("expires_at", Timestamp.from(Instant.now().plus(5, ChronoUnit.DAYS)));
        boundTokenRow.put("revoked_at", null);
        boundTokenRow.put("created_at", Timestamp.from(Instant.now().minus(1, ChronoUnit.HOURS)));

        when(jdbc.queryForList(contains("FROM clinicqueue.worker_refresh_tokens"), any(SqlParameterSource.class)))
                .thenReturn(List.of(boundTokenRow));

        // Mismatched device -> 401 and revokes token
        ResponseStatusException mismatch = assertThrows(ResponseStatusException.class,
                () -> authService.refresh("raw-refresh-token", "device-attacker"));
        assertEquals(HttpStatus.UNAUTHORIZED, mismatch.getStatusCode());
        assertEquals("Session is bound to another device. Please sign in again.", mismatch.getReason());
        verify(jdbc).update(contains("SET revoked_at = NOW() WHERE id = :id"), any(SqlParameterSource.class));

        // Missing deviceId when token is bound -> 401
        ResponseStatusException missing = assertThrows(ResponseStatusException.class,
                () -> authService.refresh("raw-refresh-token", "   "));
        assertEquals(HttpStatus.UNAUTHORIZED, missing.getStatusCode());
    }

    @Test
    @SuppressWarnings("unchecked")
    void refreshSucceedsWhenDeviceIdMatchesBoundDevice() {
        Map<String, Object> boundTokenRow = new HashMap<>();
        boundTokenRow.put("id", 78);
        boundTokenRow.put("worker_id", "ASHA-3210");
        boundTokenRow.put("worker_phone", "+919876543210");
        boundTokenRow.put("role", "ASHA");
        boundTokenRow.put("device_id", "device-1");
        boundTokenRow.put("expires_at", Timestamp.from(Instant.now().plus(5, ChronoUnit.DAYS)));
        boundTokenRow.put("revoked_at", null);
        boundTokenRow.put("created_at", Timestamp.from(Instant.now().minus(1, ChronoUnit.HOURS)));

        when(jdbc.queryForList(contains("FROM clinicqueue.worker_refresh_tokens"), any(SqlParameterSource.class)))
                .thenReturn(List.of(boundTokenRow));
        when(jdbc.query(contains("FROM clinicqueue.cho_officers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.query(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenAnswer(inv -> {
                    RowMapper<Object> rm = inv.getArgument(2);
                    var rs = mock(java.sql.ResultSet.class);
                    when(rs.getInt("id")).thenReturn(1);
                    when(rs.getString("worker_id")).thenReturn("ASHA-3210");
                    when(rs.getString("phone")).thenReturn("+919876543210");
                    when(rs.getString("role")).thenReturn("ASHA");
                    when(rs.getString("password_hash")).thenReturn("hash");
                    when(rs.getBoolean("is_active")).thenReturn(true);
                    when(rs.getBoolean("must_change_password")).thenReturn(false);
                    when(rs.getInt("failed_login_attempts")).thenReturn(0);
                    when(rs.getTimestamp("locked_until")).thenReturn(null);
                    when(rs.getTimestamp("password_updated_at")).thenReturn(null);
                    return List.of(rm.mapRow(rs, 0));
                });

        Map<String, Object> res = authService.refresh("raw-refresh-token", "device-1");
        assertEquals(Boolean.TRUE, res.get("success"));
        assertNotNull(res.get("refreshToken"));
        verify(jdbc).update(contains("SET revoked_at = NOW() WHERE id = :id"), any(SqlParameterSource.class));
        verify(jdbc).update(contains("INSERT INTO clinicqueue.worker_refresh_tokens"), any(SqlParameterSource.class));
    }
}
