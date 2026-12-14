package com.qdischarge.clinicqueue.asha.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.dto.SyncDownloadResponse;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Contract-level checks for sync v2 that do not need a database: unresolvable references are
 * rejected (never bound to "family 1"), and every lookup is scoped to the caller's phone.
 */
class SyncServiceContractTest {

    private NamedParameterJdbcTemplate jdbc;
    private SyncService service;

    @BeforeEach
    void setUp() {
        jdbc = mock(NamedParameterJdbcTemplate.class);
        when(jdbc.getJdbcTemplate()).thenReturn(mock(JdbcTemplate.class));
        // Every lookup finds nothing.
        when(jdbc.query(anyString(), any(SqlParameterSource.class), any(RowMapper.class))).thenReturn(Collections.emptyList());
        service = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class));
    }

    @SuppressWarnings("unchecked")
    private static List<SyncRecordResult> results(Map<String, Object> response) {
        return (List<SyncRecordResult>) response.get("results");
    }

    @Test
    void memberWithUnknownFamilyIsRejectedAsRetryable() {
        SyncUploadRequest req = new SyncUploadRequest();
        req.setMembers(List.of(Map.of(
                "outboxId", "ob-1",
                "clientUuid", "8b0f3c1e-member",
                "familyClientUuid", "f012-0000-0000-0012",
                "name", "सुमन",
                "relationship", "पत्नी")));

        Map<String, Object> response = service.upload("9876543210", req);
        SyncRecordResult r = results(response).get(0);

        assertEquals("ob-1", r.outboxId());
        assertEquals("8b0f3c1e-member", r.clientUuid());
        assertEquals(SyncRecordResult.REJECTED, r.status());
        assertEquals("FAMILY_NOT_FOUND", r.reason());
        assertTrue(r.retryable());
        assertNull(r.serverId());
        assertEquals(2, response.get("contractVersion"));
        // No INSERT may have been attempted against a guessed family.
        verify(jdbc, never()).queryForObject(contains("INSERT INTO clinicqueue.family_members"), any(SqlParameterSource.class), eq(Integer.class));
    }

    @Test
    void surveyWithUnknownMemberIsRejectedNotDefaultedToOne() {
        SyncUploadRequest req = new SyncUploadRequest();
        req.setSurveys(List.of(Map.of(
                "outboxId", "ob-2",
                "offlineId", "survey-uuid",
                "familyClientUuid", "fam-uuid",
                "memberClientUuid", "mem-uuid",
                "categoryCode", "PREGNANCY",
                "answers", Map.of("isPregnant", "हाँ"))));

        SyncRecordResult r = results(service.upload("9876543210", req)).get(0);
        assertEquals(SyncRecordResult.REJECTED, r.status());
        assertEquals("FAMILY_NOT_FOUND", r.reason());
        assertEquals("survey-uuid", r.clientUuid());
    }

    @Test
    void lookupsAreScopedToCallerAndUuidIsNotParsedAsId() {
        SyncUploadRequest req = new SyncUploadRequest();
        req.setMembers(List.of(Map.of("outboxId", "ob-3", "clientUuid", "m-uuid",
                "familyClientUuid", "f012-0000-0000-0012", "name", "राम", "relationship", "पुत्र")));
        service.upload("+919876543210", req);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SqlParameterSource> params = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc, atLeastOnce()).query(sql.capture(), params.capture(), any(RowMapper.class));

        String familyLookup = sql.getAllValues().stream().filter(s -> s.contains("family_units")).findFirst().orElseThrow();
        assertTrue(familyLookup.contains("client_uuid = :uuid"), familyLookup);
        assertTrue(familyLookup.contains("asha_worker_phone = :ashaPhone"), familyLookup);
        MapSqlParameterSource p = (MapSqlParameterSource) params.getAllValues().get(sql.getAllValues().indexOf(familyLookup));
        assertEquals("f012-0000-0000-0012", p.getValue("uuid"));
        assertEquals("9876543210", p.getValue("rawPhone"));
        assertFalse(p.hasValue("id"), "a client UUID must never be digit-scraped into a numeric id");
    }

    @Test
    void deleteOfRecordNeverUploadedIsAcceptedAsNotOnServer() {
        SyncUploadRequest req = new SyncUploadRequest();
        req.setDeletedMembers(List.of(Map.of("outboxId", "ob-4", "clientUuid", "never-synced")));
        SyncRecordResult r = results(service.upload("9876543210", req)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, r.status());
        assertEquals("NOT_ON_SERVER", r.reason());
        verify(jdbc, never()).update(contains("is_deleted = TRUE"), any(SqlParameterSource.class));
    }

    @Test
    void downloadFallsBackToEpochOnMalformedSinceAndPreservesPhoneMatch() {
        SyncDownloadResponse res = service.download("9876543210", "not-a-valid-timestamp");
        assertNotNull(res.getServerTimestamp());

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SqlParameterSource> params = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc, atLeastOnce()).query(sql.capture(), params.capture(), any(RowMapper.class));

        String familiesSql = sql.getAllValues().stream()
                .filter(s -> s.contains("FROM clinicqueue.family_units"))
                .findFirst()
                .orElseThrow();
        assertTrue(familiesSql.contains("asha_worker_phone = :ashaPhone"), familiesSql);
        assertFalse(familiesSql.contains("COALESCE(updated_at, created_at) >= :since"),
                "Epoch fallback should perform full download without delta filter");

        int idx = sql.getAllValues().indexOf(familiesSql);
        MapSqlParameterSource p = (MapSqlParameterSource) params.getAllValues().get(idx);
        assertEquals(new Timestamp(0), p.getValue("since"));
    }

    @Test
    void downloadAppliesDeltaFiltersWhenValidSinceProvided() {
        SyncDownloadResponse res = service.download("9876543210", "2026-12-01T00:00:00Z");
        assertNotNull(res.getServerTimestamp());

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).query(sql.capture(), any(SqlParameterSource.class), any(RowMapper.class));

        List<String> queries = sql.getAllValues();
        assertTrue(queries.stream().anyMatch(s -> s.contains("FROM clinicqueue.family_units")
                && s.contains("asha_worker_phone = :ashaPhone")
                && s.contains("COALESCE(updated_at, created_at) >= :since")));
        assertTrue(queries.stream().anyMatch(s -> s.contains("FROM clinicqueue.family_members")
                && s.contains("COALESCE(m.updated_at, m.created_at) >= :since")));
        assertTrue(queries.stream().anyMatch(s -> s.contains("FROM clinicqueue.follow_up_tasks")
                && s.contains("COALESCE(t.cho_approved_at, t.completed_at, t.created_at) >= :since")));
        assertTrue(queries.stream().anyMatch(s -> s.contains("FROM clinicqueue.visit_logs")
                && s.contains("created_at >= :since")));
    }

    private static Map<String, Object> validLocationEvidence(String nonce) {
        return Map.of(
                "latitude", 19.2952,
                "longitude", 72.8544,
                "accuracy", 12.0,
                "capturedAt", Instant.now().toString(),
                "mocked", false,
                "evidenceNonce", nonce);
    }

    @Test
    void upsertFamilyRecoversOwnedClientUuidConflictOnInsert() {
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_units"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenThrow(new DuplicateKeyException("idx_fu_client_uuid"));
        when(jdbc.queryForList(contains("WHERE client_uuid = :uuid"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("id", 42, "asha_worker_phone", "9876543210")));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setFamilies(List.of(Map.of(
                "outboxId", "ob-race-1",
                "clientUuid", "fam-race-uuid",
                "headName", "Ramesh",
                "houseNumber", "12",
                "locationEvidence", validLocationEvidence("nonce-race-1"))));

        SyncRecordResult r = results(service.upload("9876543210", req)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, r.status());
        assertEquals(42, r.serverId());
        verify(jdbc).update(contains("UPDATE clinicqueue.family_units SET head_name"), any(SqlParameterSource.class));
    }

    @Test
    void upsertFamilyRejectsClientUuidOwnedByAnotherWorkerAndPhoneCollision() {
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_units"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenThrow(new DuplicateKeyException("duplicate"));
        when(jdbc.queryForList(contains("WHERE client_uuid = :uuid"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("id", 99, "asha_worker_phone", "9999999999")))
                .thenReturn(Collections.emptyList());

        SyncUploadRequest otherWorkerReq = new SyncUploadRequest();
        otherWorkerReq.setFamilies(List.of(Map.of(
                "outboxId", "ob-race-2",
                "clientUuid", "fam-other-uuid",
                "headName", "Sita")));
        SyncRecordResult rOther = results(service.upload("9876543210", otherWorkerReq)).get(0);
        assertEquals(SyncRecordResult.REJECTED, rOther.status());
        assertEquals("OWNED_BY_OTHER_WORKER", rOther.reason());
        assertFalse(rOther.retryable());

        SyncUploadRequest phoneConflictReq = new SyncUploadRequest();
        phoneConflictReq.setFamilies(List.of(Map.of(
                "outboxId", "ob-phone-1",
                "clientUuid", "fam-phone-uuid",
                "headName", "Gita",
                "primaryPhone", "9123456789")));
        SyncRecordResult rPhone = results(service.upload("9876543210", phoneConflictReq)).get(0);
        assertEquals(SyncRecordResult.REJECTED, rPhone.status());
        assertEquals("PHONE_IN_USE", rPhone.reason());
        assertFalse(rPhone.retryable());
    }

    @Test
    void upsertFollowUpMatchesByServerIdAndTruncatesOfflineIdToFiftyChars() {
        when(jdbc.query(contains("UPDATE clinicqueue.follow_up_tasks"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(321));

        String longOfflineId = "x".repeat(75);
        SyncUploadRequest req = new SyncUploadRequest();
        req.setFollowUps(List.of(Map.of(
                "outboxId", "ob-flw-srv",
                "offlineId", longOfflineId,
                "serverId", 321,
                "status", "COMPLETED")));

        SyncRecordResult r = results(service.upload("+919876543210", req)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, r.status());
        assertEquals(321, r.serverId());
        assertEquals(50, r.clientUuid().length());

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SqlParameterSource> params = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc, atLeastOnce()).query(sql.capture(), params.capture(), any(RowMapper.class));
        int idx = sql.getAllValues().indexOf(sql.getAllValues().stream()
                .filter(s -> s.contains("UPDATE clinicqueue.follow_up_tasks")).findFirst().orElseThrow());
        String updateSql = sql.getAllValues().get(idx);
        MapSqlParameterSource p = (MapSqlParameterSource) params.getAllValues().get(idx);
        assertTrue(updateSql.contains("id = CAST(:serverId AS int)"), updateSql);
        assertTrue(updateSql.contains("RIGHT(regexp_replace"), updateSql);
        assertEquals(321, p.getValue("serverId"));
        assertEquals("9876543210", p.getValue("w10"));
    }

    @Test
    void upsertVisitLogUsesFamilyServerIdFallbackAdvancesNextVisitDateAndDownloadQueriesDbWatermark() {
        when(jdbc.query(contains("WHERE id = :id AND"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(44));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));
        when(jdbc.query(contains("INSERT INTO clinicqueue.visit_logs"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(901));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setVisitLogs(List.of(Map.of(
                "outboxId", "ob-vl-srv",
                "clientUuid", "vl-uuid-srv",
                "familyClientUuid", "legacy-unmapped-uuid",
                "familyServerId", 44,
                "visitStatus", "Completed",
                "visitDate", "2026-12-07",
                "locationEvidence", validLocationEvidence("nonce-vl-44"))));

        SyncRecordResult r = results(service.upload("9876543210", req)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, r.status());
        assertEquals(901, r.serverId());

        ArgumentCaptor<String> updates = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).update(updates.capture(), any(SqlParameterSource.class));
        assertTrue(updates.getAllValues().stream().anyMatch(s ->
                s.contains("UPDATE clinicqueue.family_units SET last_visited_at")
                        && s.contains("next_visit_date = CASE WHEN visit_interval_days IS NOT NULL")),
                "Completed visit should advance next_visit_date when visit_interval_days is set");

        Timestamp dbWm = Timestamp.from(java.time.Instant.parse("2026-12-07T11:30:00Z"));
        when(jdbc.query(contains("SELECT (NOW() - INTERVAL '5 seconds') AS wm"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(dbWm));
        SyncDownloadResponse dl = service.download("9876543210", null);
        assertEquals("2026-12-07T11:30:00Z", dl.getServerTimestamp());
    }

    @Test
    void upsertFamilyAndMemberPersistSanitationRationAndPregnancyCareAndFollowUpFallsBackWithoutMember() {
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_units"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(501);
        SyncUploadRequest famReq = new SyncUploadRequest();
        famReq.setFamilies(List.of(Map.of(
                "outboxId", "ob-fam-1",
                "clientUuid", "fam-san-uuid",
                "headName", "Kamble",
                "houseNumber", "77",
                "toiletType", "Septic Tank",
                "waterSource", "Tap Water",
                "rationCardType", "AAY",
                "rationCardNumber", "MH-99")));
        SyncRecordResult fr = results(service.upload("9876543210", famReq)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, fr.status());
        assertEquals(501, fr.serverId());

        ArgumentCaptor<SqlParameterSource> famParams = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc).queryForObject(contains("toilet_type, water_source, bpl_card, ration_card_type, ration_card_number"),
                famParams.capture(), eq(Integer.class));
        MapSqlParameterSource fp = (MapSqlParameterSource) famParams.getValue();
        assertEquals("Septic Tank", fp.getValue("toiletType"));
        assertEquals("Tap Water", fp.getValue("waterSource"));
        assertEquals("AAY", fp.getValue("rationCardType"));
        assertEquals(Boolean.TRUE, fp.getValue("bplCard"));

        // Follow-up task for a family with no resolved member falls back instead of rejecting MEMBER_NOT_FOUND
        when(jdbc.query(contains("WHERE client_uuid = :uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(501));
        when(jdbc.query(contains("INSERT INTO clinicqueue.follow_up_tasks"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(801));
        SyncUploadRequest flwReq = new SyncUploadRequest();
        flwReq.setFollowUps(List.of(Map.of(
                "outboxId", "ob-flw-nomem",
                "offlineId", "flw-nomem-1",
                "familyClientUuid", "fam-san-uuid",
                "status", "COMPLETED")));
        SyncRecordResult flr = results(service.upload("9876543210", flwReq)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, flr.status());
        assertEquals(801, flr.serverId());
    }

    @Test
    void upsertMemberWithNullPregnancyCareUsesTypedJsonbCastInConflictUpdate() {
        when(jdbc.query(contains("WHERE client_uuid = :uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(501));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_members"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(601);

        SyncUploadRequest req = new SyncUploadRequest();
        req.setMembers(List.of(Map.of(
                "outboxId", "ob-mem-plain",
                "clientUuid", "mem-plain-uuid",
                "familyClientUuid", "fam-san-uuid",
                "name", "Aarav Patil",
                "relationship", "Child",
                "age", 2,
                "gender", "Male",
                "isPregnant", false,
                "locationEvidence", validLocationEvidence("nonce-mem-501"))));

        SyncRecordResult r = results(service.upload("9876543210", req)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, r.status());
        assertEquals(601, r.serverId());

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sqlCaptor.capture(), any(SqlParameterSource.class), eq(Integer.class));
        String insertSql = sqlCaptor.getValue();
        assertFalse(insertSql.contains("WHEN :pregCare IS NOT NULL"),
                "Untyped WHEN :pregCare IS NOT NULL causes PostgreSQL parameter type errors when pregnancyCare is null");
        assertTrue(insertSql.contains("COALESCE(CAST(:pregCare AS jsonb), clinicqueue.family_members.pregnancy_care)"), insertSql);
    }

    @Test
    void deleteFamilyAndMemberFallBackToServerIdWhenClientUuidUnmappedAndFilterFollowUps() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE id = :id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(77));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));
        when(jdbc.query(contains("FROM clinicqueue.family_members m JOIN clinicqueue.family_units f"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList());
        when(jdbc.query(contains("WHERE m.id = :id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(88));
        when(jdbc.query(contains("SELECT family_unit_id FROM clinicqueue.family_members WHERE id = :id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(77));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setDeletedFamilies(List.of(Map.of(
                "outboxId", "ob-del-fam",
                "clientUuid", "legacy-local-uuid",
                "serverId", 77,
                "locationEvidence", validLocationEvidence("nonce-del-fam-77"))));
        req.setDeletedMembers(List.of(Map.of(
                "outboxId", "ob-del-mem",
                "clientUuid", "legacy-member-uuid",
                "serverId", 88,
                "locationEvidence", validLocationEvidence("nonce-del-mem-88"))));

        List<SyncRecordResult> res = results(service.upload("9876543210", req));
        assertEquals(SyncRecordResult.ACCEPTED, res.get(0).status());
        assertEquals(77, res.get(0).serverId());
        assertNull(res.get(0).reason());
        assertEquals(SyncRecordResult.ACCEPTED, res.get(1).status());
        assertEquals(88, res.get(1).serverId());
        assertNull(res.get(1).reason());

        ArgumentCaptor<String> updates = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).update(updates.capture(), any(SqlParameterSource.class));
        assertTrue(updates.getAllValues().stream().anyMatch(s -> s.contains("UPDATE clinicqueue.family_units SET is_deleted = TRUE")));
        assertTrue(updates.getAllValues().stream().anyMatch(s -> s.contains("UPDATE clinicqueue.family_members SET is_deleted = TRUE")));
        assertTrue(updates.getAllValues().stream().anyMatch(s -> s.contains("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED'")));

        service.download("9876543210", null);
        ArgumentCaptor<String> queries = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).query(queries.capture(), any(SqlParameterSource.class), any(RowMapper.class));
        assertTrue(queries.getAllValues().stream().anyMatch(s ->
                s.contains("FROM clinicqueue.follow_up_tasks t")
                        && s.contains("f.is_deleted = FALSE")
                        && s.contains("fm.is_deleted = FALSE")));
        assertTrue(queries.getAllValues().stream().anyMatch(s ->
                s.contains("FROM clinicqueue.visit_logs v")
                        && s.contains("f.is_deleted = FALSE")));
    }

    @Test
    void deleteFamilyAndMemberAndLegacyDeletionsRejectWithoutValidLocationEvidence() {
        when(jdbc.query(contains("FROM clinicqueue.family_units WHERE id = :id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(77));
        when(jdbc.query(contains("SELECT id FROM clinicqueue.family_units WHERE (id = :id OR sequential_number = :id)"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(77));
        when(jdbc.query(contains("WHERE m.id = :id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(88));
        when(jdbc.query(contains("FROM clinicqueue.family_members m JOIN clinicqueue.family_units f"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(Collections.emptyList())
                .thenReturn(List.of(88));
        when(jdbc.query(contains("SELECT family_unit_id FROM clinicqueue.family_members WHERE id = :id"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(77));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));

        SyncUploadRequest req = new SyncUploadRequest();
        req.setDeletedFamilies(List.of(Map.of(
                "outboxId", "ob-del-fam-noloc",
                "clientUuid", "legacy-local-uuid",
                "serverId", 77)));
        req.setDeletedMembers(List.of(Map.of(
                "outboxId", "ob-del-mem-far",
                "clientUuid", "legacy-member-uuid",
                "serverId", 88,
                "locationEvidence", Map.of(
                        "latitude", 19.3020, // ~756m away (> 500m)
                        "longitude", 72.8544,
                        "accuracy", 10.0,
                        "capturedAt", Instant.now().toString(),
                        "evidenceNonce", "nonce-far-del"))));
        req.setDeletedFamilyIds(List.of(77));
        req.setDeletedMemberIds(List.of(88));

        List<SyncRecordResult> res = results(service.upload("9876543210", req));
        assertEquals(4, res.size());
        assertEquals(SyncRecordResult.REJECTED, res.get(0).status());
        assertEquals("LOCATION_EVIDENCE_MISSING", res.get(0).reason());
        assertEquals(SyncRecordResult.REJECTED, res.get(1).status());
        assertEquals("LOCATION_OUT_OF_RANGE", res.get(1).reason());
        assertEquals(SyncRecordResult.REJECTED, res.get(2).status());
        assertEquals("LOCATION_EVIDENCE_MISSING", res.get(2).reason());
        assertEquals(SyncRecordResult.REJECTED, res.get(3).status());
        assertEquals("LOCATION_EVIDENCE_MISSING", res.get(3).reason());
        verify(jdbc, never()).update(contains("is_deleted = TRUE"), any(SqlParameterSource.class));
    }

    @Test
    void upsertMemberBlocksAshaIsHrpEscalationWhilePreservingScreeningAlertsAndAllowsChoHrp() {
        when(jdbc.query(contains("WHERE client_uuid = :uuid"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(501));
        when(jdbc.queryForList(contains("SELECT latitude, longitude FROM clinicqueue.family_units WHERE id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("latitude", 19.2952, "longitude", 72.8544)));
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.family_members"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(601);

        // 1. ASHA caller attempts to set isHrp = true and forge hrpRecordedBy
        CurrentUser ashaUser = mock(CurrentUser.class);
        when(ashaUser.get()).thenReturn(new JwtService.DecodedToken("+919876543210", JwtService.ASHA_ROLE, null));
        SyncService ashaSync = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class), ashaUser);

        SyncUploadRequest ashaReq = new SyncUploadRequest();
        ashaReq.setMembers(List.of(Map.ofEntries(
                Map.entry("outboxId", "ob-hrp-asha"),
                Map.entry("clientUuid", "mem-hrp-asha"),
                Map.entry("familyClientUuid", "fam-san-uuid"),
                Map.entry("name", "Suman"),
                Map.entry("relationship", "Wife"),
                Map.entry("isPregnant", true),
                Map.entry("isHrp", true),
                Map.entry("hrpRecordedBy", "DR-FORGED"),
                Map.entry("pregnancyCare", Map.of("screeningAlert", true, "hb", 6.5)),
                Map.entry("locationEvidence", validLocationEvidence("nonce-asha-hrp")))));

        SyncRecordResult ashaRes = results(ashaSync.upload("+919876543210", ashaReq)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, ashaRes.status());

        ArgumentCaptor<SqlParameterSource> ashaParams = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc).queryForObject(contains("INSERT INTO clinicqueue.family_members"), ashaParams.capture(), eq(Integer.class));
        MapSqlParameterSource ap = (MapSqlParameterSource) ashaParams.getValue();
        assertNull(ap.getValue("isHrp"), "ASHA payload must NOT set is_hrp=true");
        assertNull(ap.getValue("hrpBy"), "ASHA payload must NOT forge hrp_recorded_by");
        assertTrue(String.valueOf(ap.getValue("pregCare")).contains("screeningAlert"));

        // 2. CHO caller IS authorized to record formal isHrp = true + verified hrp_recorded_by
        CurrentUser choUser = mock(CurrentUser.class);
        when(choUser.get()).thenReturn(new JwtService.DecodedToken("+919876522222", JwtService.CHO_ROLE, null));
        SyncService choSync = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class), choUser);

        SyncUploadRequest choReq = new SyncUploadRequest();
        choReq.setMembers(List.of(Map.ofEntries(
                Map.entry("outboxId", "ob-hrp-cho"),
                Map.entry("clientUuid", "mem-hrp-cho"),
                Map.entry("familyClientUuid", "fam-san-uuid"),
                Map.entry("name", "Meera"),
                Map.entry("relationship", "Wife"),
                Map.entry("isPregnant", true),
                Map.entry("isHrp", true),
                Map.entry("locationEvidence", validLocationEvidence("nonce-cho-hrp")))));

        SyncRecordResult choRes = results(choSync.upload("+919876543210", choReq)).get(0);
        assertEquals(SyncRecordResult.ACCEPTED, choRes.status());

        ArgumentCaptor<SqlParameterSource> choParams = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc, times(2)).queryForObject(contains("INSERT INTO clinicqueue.family_members"), choParams.capture(), eq(Integer.class));
        MapSqlParameterSource cp = (MapSqlParameterSource) choParams.getAllValues().get(1);
        assertEquals(Boolean.TRUE, cp.getValue("isHrp"));
        assertEquals("CHO:+919876522222", cp.getValue("hrpBy"));
    }
}
