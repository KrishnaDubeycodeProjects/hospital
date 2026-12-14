package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.controller.AshaWorkerController;
import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.dto.MemberDto;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.mock.web.MockHttpServletRequest;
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
    void updateFamilyOutside500mIsRejectedByServer() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        // ~756m away (> 500m) -> REJECTED
        SyncUploadRequest req = new SyncUploadRequest();
        req.setFamilies(List.of(Map.of(
                "outboxId", "ob-loc-1",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "houseNumber", "101",
                "locationEvidence", Map.of(
                        "latitude", 19.3020,
                        "longitude", 72.8544,
                        "accuracy", 8.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "nonce-out-of-range"))));

        Map<String, Object> response = syncService.upload("9876543210", req);
        List<SyncRecordResult> results = (List<SyncRecordResult>) response.get("results");
        assertEquals(1, results.size());
        assertEquals(SyncRecordResult.REJECTED, results.get(0).status());
        assertEquals("LOCATION_OUT_OF_RANGE", results.get(0).reason());

        // ~200m away (<= 500m) -> ACCEPTED
        SyncUploadRequest reqWithin500 = new SyncUploadRequest();
        reqWithin500.setFamilies(List.of(Map.of(
                "outboxId", "ob-loc-within-500",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "houseNumber", "101",
                "locationEvidence", Map.of(
                        "latitude", 19.2970,
                        "longitude", 72.8544,
                        "accuracy", 8.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "nonce-within-500"))));

        Map<String, Object> res500 = syncService.upload("9876543210", reqWithin500);
        List<SyncRecordResult> results500 = (List<SyncRecordResult>) res500.get("results");
        assertEquals(1, results500.size());
        assertEquals(SyncRecordResult.ACCEPTED, results500.get(0).status());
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
    void updateFamilyRejectsMissingZeroOrOver35mAccuracyAndAccepts35mBoundary() {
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
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "n-null"))));
        List<SyncRecordResult> rNull = (List<SyncRecordResult>) syncService.upload("9876543210", missingAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rNull.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rNull.get(0).reason());

        // Zero accuracy (<= 0) -> rejected
        SyncUploadRequest zeroAcc = new SyncUploadRequest();
        zeroAcc.setFamilies(List.of(Map.of(
                "outboxId", "ob-acc-zero",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 0.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "n-zero"))));
        List<SyncRecordResult> rZero = (List<SyncRecordResult>) syncService.upload("9876543210", zeroAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rZero.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rZero.get(0).reason());

        // Accuracy > 35.0m -> rejected
        SyncUploadRequest poorAcc = new SyncUploadRequest();
        poorAcc.setFamilies(List.of(Map.of(
                "outboxId", "ob-acc-poor",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 36.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "n-36"))));
        List<SyncRecordResult> rPoor = (List<SyncRecordResult>) syncService.upload("9876543210", poorAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rPoor.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rPoor.get(0).reason());

        // Exact 35.0m boundary with valid nonce -> accepted
        SyncUploadRequest okAcc = new SyncUploadRequest();
        okAcc.setFamilies(List.of(Map.of(
                "outboxId", "ob-acc-ok",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 35.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "n-35-ok"))));
        List<SyncRecordResult> rOk = (List<SyncRecordResult>) syncService.upload("9876543210", okAcc).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, rOk.get(0).status());
    }

    @Test
    @SuppressWarnings("unchecked")
    void buildingGpsAllowsUpTo150mWhileFamilyGpsRemainsStrict35m() {
        when(jdbc.queryForList(contains("FROM clinicqueue.asha_buildings"), any(SqlParameterSource.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.query(contains("FROM clinicqueue.asha_buildings"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.query(contains("INTO clinicqueue.asha_buildings"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(77));
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_units"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(88);

        // Building with 85m accuracy (matches mobile <= 150m capture rule) -> ACCEPTED
        SyncUploadRequest bldgOk = new SyncUploadRequest();
        bldgOk.setBuildings(List.of(Map.of(
                "outboxId", "ob-bldg-85",
                "clientUuid", "bldg-uuid-85",
                "areaName", "Gurudwara Road",
                "buildingName", "Shanti Sadan",
                "latitude", 19.3109,
                "longitude", 72.8608,
                "locationAccuracy", 85.0,
                "locationCapturedAt", Instant.now().toString())));
        List<SyncRecordResult> bResOk = (List<SyncRecordResult>) syncService.upload("9876543210", bldgOk).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, bResOk.get(0).status(), "Unexpected reason: " + bResOk.get(0).reason());

        // Building > 150m (e.g. 160m) -> REJECTED with LOCATION_ACCURACY_POOR
        SyncUploadRequest bldgPoor = new SyncUploadRequest();
        bldgPoor.setBuildings(List.of(Map.of(
                "outboxId", "ob-bldg-160",
                "clientUuid", "bldg-uuid-160",
                "areaName", "Gurudwara Road",
                "buildingName", "Shanti Sadan",
                "latitude", 19.3109,
                "longitude", 72.8608,
                "locationAccuracy", 160.0,
                "locationCapturedAt", Instant.now().toString())));
        List<SyncRecordResult> bResPoor = (List<SyncRecordResult>) syncService.upload("9876543210", bldgPoor).get("results");
        assertEquals(SyncRecordResult.REJECTED, bResPoor.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", bResPoor.get(0).reason());

        // New family with <= 35m family evidence + 85m attached building location -> ACCEPTED
        SyncUploadRequest famWithBldg = new SyncUploadRequest();
        famWithBldg.setFamilies(List.of(Map.ofEntries(
                Map.entry("outboxId", "ob-fam-bldg-85"),
                Map.entry("clientUuid", "fam-uuid-bldg-85"),
                Map.entry("headName", "Ramesh More"),
                Map.entry("buildingLatitude", 19.3109),
                Map.entry("buildingLongitude", 72.8608),
                Map.entry("buildingLocationAccuracy", 85.0),
                Map.entry("buildingLocationCapturedAt", Instant.now().toString()),
                Map.entry("locationEvidence", Map.of(
                        "latitude", 19.3109,
                        "longitude", 72.8608,
                        "accuracy", 14.0,
                        "capturedAt", Instant.now().toString(),
                        "operationTimestamp", Instant.now().toString(),
                        "evidenceNonce", "nonce-fam-bldg-85")))));
        List<SyncRecordResult> fResOk = (List<SyncRecordResult>) syncService.upload("9876543210", famWithBldg).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, fResOk.get(0).status());

        // New family inside an existing/saved building with indoor 85m GPS accuracy -> ACCEPTED (<= 150m)
        SyncUploadRequest famIndoorBldg = new SyncUploadRequest();
        famIndoorBldg.setFamilies(List.of(Map.ofEntries(
                Map.entry("outboxId", "ob-fam-indoor-85"),
                Map.entry("clientUuid", "fam-uuid-indoor-85"),
                Map.entry("headName", "Sunita Indoor"),
                Map.entry("buildingId", "bldg-uuid-85"),
                Map.entry("locationEvidence", Map.of(
                        "latitude", 19.3109,
                        "longitude", 72.8608,
                        "accuracy", 85.0,
                        "capturedAt", Instant.now().toString(),
                        "operationTimestamp", Instant.now().toString(),
                        "evidenceNonce", "nonce-fam-indoor-85")))));
        List<SyncRecordResult> fResIndoor = (List<SyncRecordResult>) syncService.upload("9876543210", famIndoorBldg).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, fResIndoor.get(0).status(), "Unexpected reason: " + fResIndoor.get(0).reason());
    }

    @Test
    @SuppressWarnings("unchecked")
    void updateFamilyEnforcesLocationCapturedAtFreshnessOperationDriftAndOfflineWindow() {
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
                        "accuracy", 12.0,
                        "evidenceNonce", "n-cap-miss"))));
        List<SyncRecordResult> rMissing = (List<SyncRecordResult>) syncService.upload("9876543210", missingCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rMissing.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rMissing.get(0).reason());

        // 49 hours old (> 48h offline window) -> rejected
        SyncUploadRequest oldCap = new SyncUploadRequest();
        oldCap.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-old",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", Instant.now().minus(49, ChronoUnit.HOURS).toString(),
                        "evidenceNonce", "n-cap-old"))));
        List<SyncRecordResult> rOld = (List<SyncRecordResult>) syncService.upload("9876543210", oldCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rOld.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rOld.get(0).reason());

        // 3 minutes in future (> 2 min clock skew) -> rejected
        SyncUploadRequest futureCap = new SyncUploadRequest();
        futureCap.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-future",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", Instant.now().plus(3, ChronoUnit.MINUTES).toString(),
                        "evidenceNonce", "n-cap-future"))));
        List<SyncRecordResult> rFuture = (List<SyncRecordResult>) syncService.upload("9876543210", futureCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rFuture.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rFuture.get(0).reason());

        // |capturedAt - operationTimestamp| > 10 minutes -> rejected (old cached GPS point)
        Instant opTime = Instant.now().minus(1, ChronoUnit.HOURS);
        SyncUploadRequest driftCap = new SyncUploadRequest();
        driftCap.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-drift",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", opTime.minus(11, ChronoUnit.MINUTES).toString(),
                        "operationTimestamp", opTime.toString(),
                        "evidenceNonce", "n-cap-drift"))));
        List<SyncRecordResult> rDrift = (List<SyncRecordResult>) syncService.upload("9876543210", driftCap).get("results");
        assertEquals(SyncRecordResult.REJECTED, rDrift.get(0).status());
        assertEquals("LOCATION_EVIDENCE_STALE", rDrift.get(0).reason());

        // 36 hours old (within 48h offline window), within 10m of operationTimestamp, within 50m -> accepted
        Instant validCap = Instant.now().minus(36, ChronoUnit.HOURS);
        SyncUploadRequest offlineValid = new SyncUploadRequest();
        offlineValid.setFamilies(List.of(Map.of(
                "outboxId", "ob-cap-ok",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 12.0,
                        "capturedAt", validCap.toString(),
                        "operationTimestamp", validCap.plus(2, ChronoUnit.MINUTES).toString(),
                        "evidenceNonce", "n-cap-ok"))));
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
                "locationCapturedAt", Instant.now().toString(),
                "evidenceNonce", "n-new-2")));
        List<SyncRecordResult> rNoAcc = (List<SyncRecordResult>) syncService.upload("9876543210", noAcc).get("results");
        assertEquals(SyncRecordResult.REJECTED, rNoAcc.get(0).status());
        assertEquals("LOCATION_ACCURACY_POOR", rNoAcc.get(0).reason());

        // Complete valid GPS + accuracy + timestamp + evidenceNonce -> accepted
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
        validMap.put("evidenceNonce", "n-new-3");
        validNew.setFamilies(List.of(validMap));
        List<SyncRecordResult> rValid = (List<SyncRecordResult>) syncService.upload("9876543210", validNew).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, rValid.get(0).status());
        assertEquals(105, rValid.get(0).serverId());
    }

    @Test
    @SuppressWarnings("unchecked")
    void mockGpsAndMissingOrReplayedEvidenceNonceAreRejected() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        // Mocked GPS -> LOCATION_MOCK_DETECTED
        SyncUploadRequest mockedReq = new SyncUploadRequest();
        mockedReq.setFamilies(List.of(Map.of(
                "outboxId", "ob-mock-1",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 5.0,
                        "capturedAt", Instant.now().toString(),
                        "mocked", true,
                        "evidenceNonce", "n-mock-1"))));
        List<SyncRecordResult> rMock = (List<SyncRecordResult>) syncService.upload("9876543210", mockedReq).get("results");
        assertEquals(SyncRecordResult.REJECTED, rMock.get(0).status());
        assertEquals("LOCATION_MOCK_DETECTED", rMock.get(0).reason());

        // Missing evidenceNonce -> LOCATION_EVIDENCE_MISSING
        SyncUploadRequest missingNonce = new SyncUploadRequest();
        missingNonce.setFamilies(List.of(Map.of(
                "outboxId", "ob-nonce-miss",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 8.0,
                        "capturedAt", Instant.now().toString()))));
        List<SyncRecordResult> rNoNonce = (List<SyncRecordResult>) syncService.upload("9876543210", missingNonce).get("results");
        assertEquals(SyncRecordResult.REJECTED, rNoNonce.get(0).status());
        assertEquals("LOCATION_EVIDENCE_MISSING", rNoNonce.get(0).reason());

        // Replayed evidenceNonce -> LOCATION_EVIDENCE_REPLAYED
        when(jdbc.update(contains("INSERT INTO clinicqueue.worker_location_nonces"), any(SqlParameterSource.class)))
                .thenReturn(1)
                .thenThrow(new DuplicateKeyException("uq_worker_nonce"));

        SyncUploadRequest firstUse = new SyncUploadRequest();
        firstUse.setFamilies(List.of(Map.of(
                "outboxId", "ob-nonce-1",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 8.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "shared-nonce-1"))));
        List<SyncRecordResult> rFirst = (List<SyncRecordResult>) syncService.upload("9876543210", firstUse).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, rFirst.get(0).status());

        SyncUploadRequest replayUse = new SyncUploadRequest();
        replayUse.setFamilies(List.of(Map.of(
                "outboxId", "ob-nonce-2",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 8.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "shared-nonce-1"))));
        List<SyncRecordResult> rReplay = (List<SyncRecordResult>) syncService.upload("9876543210", replayUse).get("results");
        assertEquals(SyncRecordResult.REJECTED, rReplay.get(0).status());
        assertEquals("LOCATION_EVIDENCE_REPLAYED", rReplay.get(0).reason());
    }

    @Test
    @SuppressWarnings("unchecked")
    void legacyFamilyWithoutSavedGpsRequiresBaselineCaptureAndRejectsOtherMutations() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE client_uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(42));
        Map<String, Object> nullGpsRow = new HashMap<>();
        nullGpsRow.put("latitude", null);
        nullGpsRow.put("longitude", null);
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(nullGpsRow));

        // 1. Update without BASELINE_CAPTURE -> LOCATION_BASELINE_REQUIRED
        SyncUploadRequest plainUpdate = new SyncUploadRequest();
        plainUpdate.setFamilies(List.of(Map.of(
                "outboxId", "ob-base-req",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil")));
        List<SyncRecordResult> rPlain = (List<SyncRecordResult>) syncService.upload("9876543210", plainUpdate).get("results");
        assertEquals(SyncRecordResult.REJECTED, rPlain.get(0).status());
        assertEquals("LOCATION_BASELINE_REQUIRED", rPlain.get(0).reason());

        // 2. Member upsert on legacy family without GPS -> LOCATION_BASELINE_REQUIRED
        SyncUploadRequest memberUpdate = new SyncUploadRequest();
        memberUpdate.setMembers(List.of(Map.of(
                "outboxId", "ob-mem-nobase",
                "clientUuid", "mem-uuid-1",
                "familyClientUuid", "fam-uuid-42",
                "name", "Suman",
                "relationship", "Wife")));
        List<SyncRecordResult> rMem = (List<SyncRecordResult>) syncService.upload("9876543210", memberUpdate).get("results");
        assertEquals(SyncRecordResult.REJECTED, rMem.get(0).status());
        assertEquals("LOCATION_BASELINE_REQUIRED", rMem.get(0).reason());

        // 3. Delete on legacy family without baseline -> LOCATION_BASELINE_REQUIRED
        SyncUploadRequest delWithoutBase = new SyncUploadRequest();
        delWithoutBase.setDeletedFamilies(List.of(Map.of(
                "outboxId", "ob-del-nobase",
                "clientUuid", "fam-uuid-42")));
        List<SyncRecordResult> rDel = (List<SyncRecordResult>) syncService.upload("9876543210", delWithoutBase).get("results");
        assertEquals(SyncRecordResult.REJECTED, rDel.get(0).status());
        assertEquals("LOCATION_BASELINE_REQUIRED", rDel.get(0).reason());

        // 4. Explicit BASELINE_CAPTURE with high-accuracy non-mocked GPS + nonce -> ACCEPTED & sets baseline WHERE NULL
        SyncUploadRequest baselineUpdate = new SyncUploadRequest();
        baselineUpdate.setFamilies(List.of(Map.of(
                "outboxId", "ob-base-ok",
                "clientUuid", "fam-uuid-42",
                "headName", "Suman Patil",
                "locationEvidence", Map.of(
                        "latitude", 19.2952,
                        "longitude", 72.8544,
                        "accuracy", 14.0,
                        "capturedAt", Instant.now().toString(),
                        "mocked", false,
                        "captureType", "BASELINE_CAPTURE",
                        "evidenceNonce", "nonce-baseline-42"))));
        List<SyncRecordResult> rBase = (List<SyncRecordResult>) syncService.upload("9876543210", baselineUpdate).get("results");
        assertEquals(SyncRecordResult.ACCEPTED, rBase.get(0).status());
        verify(jdbc).update(contains("WHERE id = :id AND (latitude IS NULL OR longitude IS NULL)"), any(SqlParameterSource.class));
    }

    @Test
    void restDeleteEnforcesLocationEvidenceForAshaAndExemptsSupervisor() {
        AshaWorkerService workerSvc = mock(AshaWorkerService.class);
        ChoReferralService choSvc = mock(ChoReferralService.class);
        CurrentUser cu = mock(CurrentUser.class);
        when(workerSvc.getFamilyOwnerPhone(42)).thenReturn(Optional.of("+919876543210"));
        when(workerSvc.isMemberInFamily(42, 99)).thenReturn(true);
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        AshaWorkerController ctrl = new AshaWorkerController(workerSvc, choSvc, null, cu, syncService);

        // ASHA without location headers or body -> 400 LOCATION_EVIDENCE_MISSING
        when(cu.get()).thenReturn(new JwtService.DecodedToken("+919876543210", JwtService.ASHA_ROLE, null));
        when(cu.requireAshaPhone()).thenReturn("+919876543210");
        ResponseStatusException noLoc = assertThrows(ResponseStatusException.class,
                () -> ctrl.deleteFamily(42, null, new MockHttpServletRequest()));
        assertEquals(HttpStatus.BAD_REQUEST, noLoc.getStatusCode());
        assertEquals("LOCATION_EVIDENCE_MISSING", noLoc.getReason());
        verify(workerSvc, never()).deleteFamily(anyInt());

        // ASHA with mocked X-Location-Mocked header -> 403 LOCATION_MOCK_DETECTED
        MockHttpServletRequest mockedReq = new MockHttpServletRequest();
        mockedReq.addHeader("X-Location-Latitude", "19.2952");
        mockedReq.addHeader("X-Location-Longitude", "72.8544");
        mockedReq.addHeader("X-Location-Accuracy", "10");
        mockedReq.addHeader("X-Location-Captured-At", Instant.now().toString());
        mockedReq.addHeader("X-Location-Mocked", "true");
        mockedReq.addHeader("X-Location-Evidence-Nonce", "rest-nonce-mock");
        ResponseStatusException mockEx = assertThrows(ResponseStatusException.class,
                () -> ctrl.deleteMember(42, 99, null, mockedReq));
        assertEquals(HttpStatus.FORBIDDEN, mockEx.getStatusCode());
        assertEquals("LOCATION_MOCK_DETECTED", mockEx.getReason());
        verify(workerSvc, never()).deleteMember(anyInt());

        // ASHA with valid X-Location-* headers -> 204 No Content
        MockHttpServletRequest validHeadersReq = new MockHttpServletRequest();
        validHeadersReq.addHeader("X-Location-Latitude", "19.2952");
        validHeadersReq.addHeader("X-Location-Longitude", "72.8544");
        validHeadersReq.addHeader("X-Location-Accuracy", "12.5");
        validHeadersReq.addHeader("X-Location-Captured-At", Instant.now().toString());
        validHeadersReq.addHeader("X-Location-Evidence-Nonce", "rest-nonce-ok-1");
        ResponseEntity<Void> okFam = ctrl.deleteFamily(42, null, validHeadersReq);
        assertEquals(HttpStatus.NO_CONTENT, okFam.getStatusCode());
        verify(workerSvc).deleteFamily(42);

        // ASHA with valid JSON body locationEvidence on deleteMember -> 204 No Content
        Map<String, Object> body = Map.of("locationEvidence", Map.of(
                "latitude", 19.2952,
                "longitude", 72.8544,
                "accuracy", 15.0,
                "capturedAt", Instant.now().toString(),
                "evidenceNonce", "rest-nonce-ok-2"));
        ResponseEntity<Void> okMem = ctrl.deleteMember(42, 99, body, new MockHttpServletRequest());
        assertEquals(HttpStatus.NO_CONTENT, okMem.getStatusCode());
        verify(workerSvc).deleteMember(99);

        // CHO supervisor can delete without physical GPS headers -> 204 No Content
        when(cu.get()).thenReturn(new JwtService.DecodedToken("+919876522222", JwtService.CHO_ROLE, null));
        when(cu.requireAshaPhone()).thenReturn("+919876522222");
        when(choSvc.isAshaInSector("+919876522222", "+919876543210")).thenReturn(true);
        assertEquals(HttpStatus.NO_CONTENT, ctrl.deleteFamily(42, null, new MockHttpServletRequest()).getStatusCode());
        verify(workerSvc, times(2)).deleteFamily(42);
    }

    @Test
    @SuppressWarnings("unchecked")
    void ashaWorkerServiceBlocksAshaIsHrpOnAddAndUpdateAndAllowsCho() {
        CurrentUser cu = mock(CurrentUser.class);
        AshaWorkerService svc = new AshaWorkerService(jdbc, encoder, cu);
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_members"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(11);
        when(jdbc.queryForObject(contains("SELECT * FROM clinicqueue.family_members WHERE id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(MemberDto.builder().id(11).name("Suman").isHrp(false).build());

        // ASHA cannot set isHrp = true on addMember or updateMember
        when(cu.get()).thenReturn(new JwtService.DecodedToken("+919876543210", JwtService.ASHA_ROLE, null));
        MemberDto ashaPayload = MemberDto.builder()
                .name("Suman")
                .relationship("Wife")
                .isPregnant(true)
                .isHrp(true)
                .hrpRecordedBy("FORGED-CHO")
                .build();
        svc.addMember(5, ashaPayload);
        svc.updateMember(11, ashaPayload);

        ArgumentCaptor<SqlParameterSource> insertCap = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc).queryForObject(contains("INSERT INTO clinicqueue.family_members"), insertCap.capture(), eq(Integer.class));
        assertEquals(Boolean.FALSE, ((MapSqlParameterSource) insertCap.getValue()).getValue("isHrp"));
        assertNull(((MapSqlParameterSource) insertCap.getValue()).getValue("hrpRecordedBy"));

        ArgumentCaptor<SqlParameterSource> updateCap = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc).update(contains("UPDATE clinicqueue.family_members SET name = :name"), updateCap.capture());
        assertNull(((MapSqlParameterSource) updateCap.getValue()).getValue("isHrp"));
        assertNull(((MapSqlParameterSource) updateCap.getValue()).getValue("hrpRecordedBy"));

        // CHO CAN set isHrp = true with server-verified hrpRecordedBy
        when(cu.get()).thenReturn(new JwtService.DecodedToken("+919876522222", JwtService.CHO_ROLE, null));
        svc.updateMember(11, MemberDto.builder().name("Suman").relationship("Wife").isPregnant(true).isHrp(true).build());
        verify(jdbc, times(2)).update(contains("UPDATE clinicqueue.family_members SET name = :name"), updateCap.capture());
        MapSqlParameterSource choParams = (MapSqlParameterSource) updateCap.getAllValues().get(2);
        assertEquals(Boolean.TRUE, choParams.getValue("isHrp"));
        assertEquals("CHO:+919876522222", choParams.getValue("hrpRecordedBy"));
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
