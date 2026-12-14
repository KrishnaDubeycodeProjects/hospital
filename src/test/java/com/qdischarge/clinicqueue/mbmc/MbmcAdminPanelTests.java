package com.qdischarge.clinicqueue.mbmc;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.dto.SyncDownloadResponse;
import com.qdischarge.clinicqueue.asha.dto.SyncRecordResult;
import com.qdischarge.clinicqueue.asha.dto.SyncUploadRequest;
import com.qdischarge.clinicqueue.asha.service.SurveyService;
import com.qdischarge.clinicqueue.asha.service.SyncService;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcAuthController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcDocumentController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcFinanceAndReportsController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcOperationsController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcOrgAndUserController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcRegistryController;
import com.qdischarge.clinicqueue.mbmc.security.MbmcAccessService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcPermission;
import com.qdischarge.clinicqueue.mbmc.security.MbmcRole;
import com.qdischarge.clinicqueue.mbmc.service.MbmcAuditService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSampleDocumentHelper;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSchemaService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSeedService;
import com.qdischarge.clinicqueue.security.AdminAuthService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtAuthFilter;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.service.DocumentStorageService;
import com.qdischarge.clinicqueue.service.impl.FileSystemDocumentStorageService;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MbmcAdminPanelTests {

    private AppProperties props;
    private JwtService jwtService;
    private JwtAuthFilter jwtFilter;
    private CurrentUser currentUser;
    private MbmcAccessService accessService;
    private NamedParameterJdbcTemplate jdbc;
    private MbmcAuditService auditService;
    private MbmcSchemaService schemaService;
    private MbmcSeedService seedService;

    @BeforeEach
    void setUp() {
        props = new AppProperties();
        props.setJwtSecret("mbmc-unit-test-secret-key-0123456789abcdef");
        props.setJwtExpiryMinutes(60);
        props.setWorkerJwtExpiryDays(30);
        jwtService = new JwtService(props);
        ReflectionTestUtils.invokeMethod(jwtService, "init");
        jwtFilter = new JwtAuthFilter(jwtService, props);
        currentUser = new CurrentUser();
        accessService = new MbmcAccessService(currentUser);

        jdbc = mock(NamedParameterJdbcTemplate.class);
        when(jdbc.getJdbcTemplate()).thenReturn(mock(JdbcTemplate.class));
        when(jdbc.query(anyString(), any(SqlParameterSource.class), any(RowMapper.class))).thenReturn(Collections.emptyList());

        auditService = mock(MbmcAuditService.class);
        schemaService = mock(MbmcSchemaService.class);
        seedService = mock(MbmcSeedService.class);
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private Authentication authenticateWithToken(String token) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.addHeader("Authorization", "Bearer " + token);
        jwtFilter.doFilter(req, new MockHttpServletResponse(), mock(FilterChain.class));
        return SecurityContextHolder.getContext().getAuthentication();
    }

    @Test
    void mbmcStaffJwtRoundTripsRoleAndFacilityScope() throws Exception {
        String token = jwtService.generateMbmcStaffToken("mo_navghar", "UHC_MEDICAL_OFFICER", 12, 5, 2);
        Authentication auth = authenticateWithToken(token);
        assertNotNull(auth);
        assertTrue(auth.getAuthorities().contains(new SimpleGrantedAuthority("ROLE_MBMC_STAFF")));
        assertTrue(auth.getAuthorities().contains(new SimpleGrantedAuthority("ROLE_MBMC_UHC_MEDICAL_OFFICER")));

        MbmcAccessService.MbmcPrincipal p = accessService.requirePrincipal();
        assertEquals("mo_navghar", p.actorId());
        assertEquals(MbmcRole.UHC_MEDICAL_OFFICER, p.mbmcRole());
        assertEquals(5, p.facilityId());
        assertEquals(2, p.orgUnitId());
        assertFalse(p.departmentWide());
    }

    @Test
    void serverEnforcesRbacAndFacilityScopeAcrossRoles() throws Exception {
        // 1. Accounts officer denied clinical/assignment/beneficiary access
        authenticateWithToken(jwtService.generateMbmcStaffToken("accounts_mbmc", "ACCOUNTS_OFFICER", 4, null, 1));
        assertThrows(ResponseStatusException.class, () -> accessService.require(MbmcPermission.BENEFICIARY_VIEW));
        assertThrows(ResponseStatusException.class, () -> accessService.require(MbmcPermission.ASSIGNMENT_CREATE));
        assertDoesNotThrow(() -> accessService.require(MbmcPermission.INCENTIVE_ACCOUNTS_APPROVE));

        // 2. Facility-scoped MO cannot read another facility
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("mo_navghar", "UHC_MEDICAL_OFFICER", 2, 1, 2));
        MbmcAccessService.MbmcPrincipal mo = accessService.requirePrincipal();
        assertEquals(1, accessService.resolveFacilityScope(mo, null));
        ResponseStatusException crossFac = assertThrows(ResponseStatusException.class,
                () -> accessService.resolveFacilityScope(mo, 2));
        assertEquals(HttpStatus.FORBIDDEN, crossFac.getStatusCode());

        // 3. ASHA worker role cannot access MBMC Admin Panel
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE));
        assertThrows(ResponseStatusException.class, () -> accessService.requirePrincipal());
    }

    @Test
    void phoneMaskingProtectsUnauthorisedCallers() {
        assertEquals("******3210", MbmcAccessService.maskPhone("+919876543210"));
        assertEquals("—", MbmcAccessService.maskPhone(""));
    }

    @Test
    void assignmentCreationValidatesInactiveWorkersDatesAndDuplicates() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcOperationsController ctrl = new MbmcOperationsController(jdbc, accessService, auditService, schemaService, seedService, new ObjectMapper());

        // Invalid date range: dueAt before startDate
        ResponseStatusException badDates = assertThrows(ResponseStatusException.class, () ->
                ctrl.createAssignment(Map.of(
                        "title", "ANC Sweep",
                        "taskType", "ANC_FOLLOWUP",
                        "priority", "HIGH",
                        "assignedToPhone", "9876543210",
                        "startDate", "2026-12-10",
                        "dueAt", "2026-12-05"
                )));
        assertEquals(HttpStatus.BAD_REQUEST, badDates.getStatusCode());

        // Inactive worker rejected
        when(jdbc.queryForList(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("phone", "+919876543210", "name", "Sunita", "facility_id", 1, "is_active", false)));
        ResponseStatusException inactiveEx = assertThrows(ResponseStatusException.class, () ->
                ctrl.createAssignment(Map.of(
                        "title", "ANC Sweep",
                        "taskType", "ANC_FOLLOWUP",
                        "priority", "HIGH",
                        "assignedToPhone", "9876543210",
                        "startDate", "2026-12-09",
                        "dueAt", "2026-12-15"
                )));
        assertEquals(HttpStatus.BAD_REQUEST, inactiveEx.getStatusCode());

        // Duplicate open assignment rejected with 409 Conflict
        when(jdbc.queryForList(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("phone", "+919876543210", "name", "Sunita", "facility_id", 1, "is_active", true)));
        when(jdbc.queryForObject(contains("FROM clinicqueue.mbmc_assignments"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(1);
        ResponseStatusException dupEx = assertThrows(ResponseStatusException.class, () ->
                ctrl.createAssignment(Map.of(
                        "title", "ANC Sweep",
                        "taskType", "ANC_FOLLOWUP",
                        "priority", "HIGH",
                        "assignedToPhone", "9876543210",
                        "buildingName", "Sai Residency",
                        "startDate", "2026-12-09",
                        "dueAt", "2026-12-15"
                )));
        assertEquals(HttpStatus.CONFLICT, dupEx.getStatusCode());
    }

    @Test
    void visitReviewEnforcesMandatoryReasonAndSeparationOfDuties() throws Exception {
        MbmcOperationsController ctrl = new MbmcOperationsController(jdbc, accessService, auditService, schemaService, seedService, new ObjectMapper());

        // Reviewer returning visit without reason -> 400 Bad Request
        authenticateWithToken(jwtService.generateMbmcStaffToken("mo_navghar", "UHC_MEDICAL_OFFICER", 2, 1, 2));
        ResponseStatusException noReason = assertThrows(ResponseStatusException.class, () ->
                ctrl.reviewVisit(10, Map.of("decision", "RETURNED")));
        assertEquals(HttpStatus.BAD_REQUEST, noReason.getStatusCode());

        // Separation of duties: worker phone == actor phone -> 403 Forbidden
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateWorkerToken("+919876543210", JwtService.CHO_ROLE));
        when(jdbc.queryForList(contains("FROM clinicqueue.visit_logs"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of(
                        "id", 10,
                        "offline_id", "v-10",
                        "asha_worker_phone", "+919876543210",
                        "end_time", Timestamp.from(Instant.now()),
                        "created_at", Timestamp.from(Instant.now())
                )));
        ResponseStatusException selfReview = assertThrows(ResponseStatusException.class, () ->
                ctrl.reviewVisit(10, Map.of("decision", "VERIFIED")));
        assertEquals(HttpStatus.FORBIDDEN, selfReview.getStatusCode());
    }

    @Test
    void incentiveCalculationRespectsVerifiedVisitsAndCapAndAuditedExport() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcFinanceAndReportsController ctrl = new MbmcFinanceAndReportsController(jdbc, accessService, auditService, schemaService, seedService);

        when(jdbc.queryForList(contains("FROM clinicqueue.asha_workers WHERE"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("phone", "+919876543210", "name", "Sunita", "facility_id", 1)));
        // 50 verified visits, capped at 30 in rate version
        when(jdbc.queryForObject(contains("FROM clinicqueue.visit_logs"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(50);
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_incentive_rate_versions"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of(
                        "id", 7,
                        "task_code", "ANC_FOLLOWUP_VERIFIED",
                        "task_name", "ANC Demo",
                        "amount", new BigDecimal("100.00"),
                        "monthly_cap", 30,
                        "source_document", "DEMO RATE",
                        "is_demo_rate", true
                )));
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.mbmc_incentive_claims"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(99);
        when(jdbc.queryForObject(contains("FROM clinicqueue.worker_attendance"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(0);

        ResponseEntity<Map<String, Object>> calcRes = ctrl.calculateClaim(Map.of(
                "ashaWorkerPhone", "9876543210",
                "claimPeriod", "2026-12"
        ));
        assertEquals(HttpStatus.CREATED, calcRes.getStatusCode());
        assertEquals(new BigDecimal("3000.00"), calcRes.getBody().get("grossAmount"));

        // Audited report export logs to MbmcAuditService
        when(jdbc.queryForList(anyString(), any(SqlParameterSource.class))).thenReturn(List.of(Map.of("ASHA Worker", "Sunita")));
        ResponseEntity<Map<String, Object>> exportRes = ctrl.exportReport("daily_activity", null);
        assertEquals(HttpStatus.OK, exportRes.getStatusCode());
        assertThat(exportRes.getBody()).containsKey("exportReceipt");
        verify(auditService, atLeastOnce()).record(eq("mho_admin"), eq("DEPT_ADMIN"), eq("REPORT_EXPORTED"),
                eq("REPORT"), eq("daily_activity"), isNull(), anyString(), anyString(), eq("WEB_ADMIN"));
    }

    @Test
    void inventoryDeductionRejectsInsufficientStock() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcFinanceAndReportsController ctrl = new MbmcFinanceAndReportsController(jdbc, accessService, auditService, schemaService, seedService);

        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_inventory_batches"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("quantity_on_hand", 3, "facility_id", 1)));

        ResponseStatusException insufficient = assertThrows(ResponseStatusException.class, () ->
                ctrl.postInventoryTransaction(Map.of(
                        "itemId", 1,
                        "facilityId", 1,
                        "batchId", 5,
                        "txType", "ISSUE_TO_ASHA",
                        "quantity", 10,
                        "reason", "Kit issue"
                )));
        assertEquals(HttpStatus.BAD_REQUEST, insufficient.getStatusCode());
    }

    @Test
    void documentManagementEnforcesRbacFacilityScopeAndSafeStorage(@TempDir Path tempDir) throws Exception {
        AppProperties docProps = new AppProperties();
        docProps.setStorageUploadDir(tempDir.toString());
        docProps.setStorageMaxFileSizeMb(5);
        docProps.setStorageAllowedTypes("application/pdf,image/jpeg,image/png");
        FileSystemDocumentStorageService storage = new FileSystemDocumentStorageService(docProps);
        storage.init();

        MbmcDocumentController ctrl = new MbmcDocumentController(jdbc, accessService, auditService, schemaService, seedService, storage);

        // 1. Unauthenticated caller -> 401
        SecurityContextHolder.clearContext();
        ResponseStatusException unauth = assertThrows(ResponseStatusException.class,
                () -> ctrl.listDocuments(null, null, null, null, null, null, null, null, null, null, null, 0, 20));
        assertEquals(HttpStatus.UNAUTHORIZED, unauth.getStatusCode());

        // 2. ASHA worker cannot access MBMC document endpoints -> 403
        authenticateWithToken(jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE));
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> ctrl.listDocuments(null, null, null, null, null, null, null, null, null, null, null, 0, 20)).getStatusCode());

        // 3. ACCOUNTS_OFFICER denied clinical/programme documents -> 403
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("accounts_mbmc", "ACCOUNTS_OFFICER", 4, null, 1));
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> ctrl.listDocuments(null, null, null, null, null, null, null, null, null, null, null, 0, 20)).getStatusCode());

        // 4. AUDITOR has DOCUMENT_VIEW but not DOCUMENT_MANAGE -> upload denied with 403
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("auditor_mbmc", "AUDITOR", 5, null, 1));
        byte[] pdfBytes = MbmcSampleDocumentHelper.buildSamplePdfBytes("ANC Protocol", List.of(List.of("Line 1", "Line 2")));
        MockMultipartFile pdfPart = new MockMultipartFile("file", "anc_protocol.pdf", "application/pdf", pdfBytes);
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> ctrl.uploadMultipart(pdfPart, "ANC Protocol", "PROGRAMME_GUIDELINE", "PROGRAMME",
                        null, 1, null, null, null, "MATERNAL", null)).getStatusCode());

        // 5. Facility-scoped MO (facility 1) can upload & stream facility 1 PDF, but is denied facility 2 doc
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("mo_navghar", "UHC_MEDICAL_OFFICER", 2, 1, 2));

        // Disallowed text file rejected by Apache Tika magic byte validation -> 400
        MockMultipartFile txtPart = new MockMultipartFile("file", "notes.txt", "text/plain", "hello".getBytes(StandardCharsets.UTF_8));
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ResponseStatusException.class,
                () -> ctrl.uploadMultipart(txtPart, "Bad", "OTHER", "GENERAL", null, 1, null, null, null, null, null)).getStatusCode());

        // Cross-facility upload rejected -> 403
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> ctrl.uploadMultipart(pdfPart, "Cross Fac", "OTHER", "FACILITY", 2, 2, null, null, null, null, null)).getStatusCode());

        // Valid multipart PDF upload for facility 1 succeeds without exposing storagePath
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.mbmc_documents"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(42);
        ResponseEntity<Map<String, Object>> upRes = ctrl.uploadMultipart(
                pdfPart, "ANC Protocol", "PROGRAMME_GUIDELINE", "PROGRAMME",
                null, 1, 10, 20, null, "MATERNAL", "Verified guide");
        assertEquals(HttpStatus.CREATED, upRes.getStatusCode());
        assertNotNull(upRes.getBody());
        assertEquals(42, upRes.getBody().get("id"));
        assertEquals("application/pdf", upRes.getBody().get("contentType"));
        assertFalse(upRes.getBody().containsKey("storagePath"));
        verify(auditService).record(eq("mo_navghar"), eq("UHC_MEDICAL_OFFICER"), eq("DOCUMENT_UPLOADED"),
                eq("DOCUMENT"), eq("42"), isNull(), contains("application/pdf"), isNull(), eq("WEB_ADMIN"));

        // JSON base64 PNG upload succeeds too
        byte[] pngBytes = MbmcSampleDocumentHelper.buildSamplePngBytes(120, 80);
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.mbmc_documents"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(43);
        ResponseEntity<Map<String, Object>> pngRes = ctrl.uploadJson(Map.of(
                "title", "Vector Card",
                "docType", "OUTREACH_NOTICE",
                "fileName", "vector_card.png",
                "base64Content", "data:image/png;base64," + Base64.getEncoder().encodeToString(pngBytes),
                "facilityId", 1
        ));
        assertEquals(HttpStatus.CREATED, pngRes.getStatusCode());
        assertEquals("image/png", pngRes.getBody().get("contentType"));

        // Store a real file via DocumentStorageService to test inline streaming, download, audit, and cross-facility denial
        DocumentStorageService.StoredFile storedOnDisk = storage.storeFile(pdfPart, "mbmc-docs");
        Map<String, Object> dbDocFac1 = new LinkedHashMap<>();
        dbDocFac1.put("id", 42);
        dbDocFac1.put("title", "ANC Protocol");
        dbDocFac1.put("docType", "PROGRAMME_GUIDELINE");
        dbDocFac1.put("facilityId", 1);
        dbDocFac1.put("fileName", "anc_protocol.pdf");
        dbDocFac1.put("contentType", "application/pdf");
        dbDocFac1.put("fileSize", storedOnDisk.fileSize());
        dbDocFac1.put("storagePath", storedOnDisk.storagePath());
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_documents"), any(SqlParameterSource.class)))
                .thenReturn(List.of(dbDocFac1));

        ResponseEntity<Map<String, Object>> metaRes = ctrl.getMetadata(42);
        assertEquals(HttpStatus.OK, metaRes.getStatusCode());
        assertThat(metaRes.getBody()).containsEntry("id", 42);
        assertTrue(((List<?>) metaRes.getBody().get("allowedMimeTypes"))
                .containsAll(List.of("application/pdf", "image/png", "image/jpeg")));

        // Inline view streams bytes and logs DOCUMENT_VIEWED
        ResponseEntity<byte[]> inlineRes = ctrl.streamContent(42, false);
        assertEquals(HttpStatus.OK, inlineRes.getStatusCode());
        assertArrayEquals(pdfBytes, inlineRes.getBody());
        assertEquals(MediaType.APPLICATION_PDF, inlineRes.getHeaders().getContentType());
        assertTrue(inlineRes.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION).startsWith("inline"));
        assertEquals("nosniff", inlineRes.getHeaders().getFirst("X-Content-Type-Options"));
        verify(auditService).record(eq("mo_navghar"), eq("UHC_MEDICAL_OFFICER"), eq("DOCUMENT_VIEWED"),
                eq("DOCUMENT"), eq("42"), isNull(), contains("anc_protocol.pdf"), isNull(), eq("WEB_ADMIN"));

        // Download streams attachment and logs DOCUMENT_DOWNLOADED
        ResponseEntity<byte[]> dlRes = ctrl.streamContent(42, true);
        assertEquals(HttpStatus.OK, dlRes.getStatusCode());
        assertTrue(dlRes.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION).startsWith("attachment"));
        verify(auditService).record(eq("mo_navghar"), eq("UHC_MEDICAL_OFFICER"), eq("DOCUMENT_DOWNLOADED"),
                eq("DOCUMENT"), eq("42"), isNull(), contains("anc_protocol.pdf"), isNull(), eq("WEB_ADMIN"));

        // Cross-facility document access denied -> 403
        Map<String, Object> dbDocFac2 = new LinkedHashMap<>(dbDocFac1);
        dbDocFac2.put("id", 99);
        dbDocFac2.put("facilityId", 2);
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_documents"), any(SqlParameterSource.class)))
                .thenReturn(List.of(dbDocFac2));
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> ctrl.streamContent(99, false)).getStatusCode());
    }

    @Test
    void buildingHierarchyCollapsesWingAndFloorDuplicatesAndPreservesTotals() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcRegistryController ctrl = new MbmcRegistryController(jdbc, accessService, auditService, schemaService, seedService);

        List<Map<String, Object>> collapsedRows = List.of(
                Map.of("facilityName", "Navghar Urban Health Centre", "locality", "BP Road", "buildingName", "BP Road Residency",
                        "wingCount", 3, "householdCount", 210, "visited30d", 95, "overdueCount", 98),
                Map.of("facilityName", "Navghar Urban Health Centre", "locality", "Navghar East", "buildingName", "Sai Residency",
                        "wingCount", 2, "householdCount", 212, "visited30d", 104, "overdueCount", 100)
        );
        when(jdbc.queryForList(contains("FROM clinicqueue.family_units f"), any(SqlParameterSource.class)))
                .thenReturn(collapsedRows);

        ResponseEntity<List<Map<String, Object>>> res = ctrl.buildingHierarchy(null);
        assertEquals(HttpStatus.OK, res.getStatusCode());
        assertNotNull(res.getBody());
        assertEquals(2, res.getBody().size());
        assertEquals(422, res.getBody().stream().mapToInt(r -> ((Number) r.get("householdCount")).intValue()).sum());
        assertEquals(198, res.getBody().stream().mapToInt(r -> ((Number) r.get("overdueCount")).intValue()).sum());

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForList(sqlCaptor.capture(), any(SqlParameterSource.class));
        String sql = sqlCaptor.getValue();
        assertTrue(sql.contains("COALESCE(fac.name, 'Unassigned Facility')"), sql);
        assertTrue(sql.contains("LOWER(COALESCE(NULLIF(TRIM(f.village_name), ''), 'Unspecified Locality'))"), sql);
        assertTrue(sql.contains("LOWER(COALESCE(NULLIF(TRIM(f.building_name), ''), 'Independent Houses'))"), sql);
        assertTrue(sql.contains("AS \"wingCount\""), sql);
        assertFalse(sql.contains("GROUP BY fac.name, f.village_name, f.building_name, f.wing, f.floor"), sql);
    }

    @Test
    @SuppressWarnings("unchecked")
    void inventoryOverviewComputesDynamicStockStatusesAndSupportsFacilityFiltering() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcFinanceAndReportsController ctrl = new MbmcFinanceAndReportsController(jdbc, accessService, auditService, schemaService, seedService);

        LocalDate today = LocalDate.now();
        List<Map<String, Object>> mockBatches = List.of(
                Map.ofEntries(
                        Map.entry("batchId", 1), Map.entry("itemId", 10), Map.entry("itemCode", "KIT-1"),
                        Map.entry("itemName", "BP Monitor"), Map.entry("category", "ASHA_KIT"), Map.entry("unit", "Units"),
                        Map.entry("reorderThreshold", 5), Map.entry("facilityId", 1), Map.entry("facilityName", "Navghar UHC"),
                        Map.entry("batchNumber", "B-0"), Map.entry("expiryDate", java.sql.Date.valueOf(today.plusDays(180))),
                        Map.entry("quantityOnHand", 0)),
                Map.ofEntries(
                        Map.entry("batchId", 2), Map.entry("itemId", 11), Map.entry("itemCode", "CON-1"),
                        Map.entry("itemName", "ORS Packets"), Map.entry("category", "CONSUMABLE"), Map.entry("unit", "Packets"),
                        Map.entry("reorderThreshold", 20), Map.entry("facilityId", 1), Map.entry("facilityName", "Navghar UHC"),
                        Map.entry("batchNumber", "B-LOW"), Map.entry("expiryDate", java.sql.Date.valueOf(today.plusDays(120))),
                        Map.entry("quantityOnHand", 10)),
                Map.ofEntries(
                        Map.entry("batchId", 3), Map.entry("itemId", 12), Map.entry("itemCode", "DIAG-1"),
                        Map.entry("itemName", "Malaria RDT"), Map.entry("category", "DIAGNOSTIC"), Map.entry("unit", "Kits"),
                        Map.entry("reorderThreshold", 10), Map.entry("facilityId", 1), Map.entry("facilityName", "Navghar UHC"),
                        Map.entry("batchNumber", "B-EXP"), Map.entry("expiryDate", java.sql.Date.valueOf(today.minusDays(5))),
                        Map.entry("quantityOnHand", 25)),
                Map.ofEntries(
                        Map.entry("batchId", 4), Map.entry("itemId", 13), Map.entry("itemCode", "MED-1"),
                        Map.entry("itemName", "IFA Tablets"), Map.entry("category", "CONSUMABLE"), Map.entry("unit", "Strips"),
                        Map.entry("reorderThreshold", 10), Map.entry("facilityId", 1), Map.entry("facilityName", "Navghar UHC"),
                        Map.entry("batchNumber", "B-NEAR"), Map.entry("expiryDate", java.sql.Date.valueOf(today.plusDays(15))),
                        Map.entry("quantityOnHand", 30)),
                Map.ofEntries(
                        Map.entry("batchId", 5), Map.entry("itemId", 14), Map.entry("itemCode", "MED-2"),
                        Map.entry("itemName", "Calcium"), Map.entry("category", "CONSUMABLE"), Map.entry("unit", "Strips"),
                        Map.entry("reorderThreshold", 10), Map.entry("facilityId", 1), Map.entry("facilityName", "Navghar UHC"),
                        Map.entry("batchNumber", "B-OK"), Map.entry("expiryDate", java.sql.Date.valueOf(today.plusDays(300))),
                        Map.entry("quantityOnHand", 45))
        );
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_inventory_batches b"), any(SqlParameterSource.class)))
                .thenReturn(mockBatches);
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_inventory_ledger l"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("id", 100, "itemName", "ORS Packets", "txType", "RECEIPT", "quantityDelta", 10)));
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_inventory_items i"), any(SqlParameterSource.class)))
                .thenReturn(List.of(
                        Map.of("id", 10, "itemCode", "KIT-1", "name", "BP Monitor", "reorderThreshold", 5, "totalOnHand", 0, "batchCount", 1),
                        Map.of("id", 14, "itemCode", "MED-2", "name", "Calcium", "reorderThreshold", 10, "totalOnHand", 45, "batchCount", 1)
                ));

        ResponseEntity<Map<String, Object>> res = ctrl.inventoryOverview(1);
        assertEquals(HttpStatus.OK, res.getStatusCode());
        Map<String, Object> body = res.getBody();
        assertNotNull(body);
        assertEquals(1, body.get("facilityId"));

        Map<String, Object> summary = (Map<String, Object>) body.get("summary");
        assertEquals(5, summary.get("totalBatches"));
        assertEquals(1, summary.get("inStockCount"));
        assertEquals(1, summary.get("lowStockCount"));
        assertEquals(1, summary.get("outOfStockCount"));
        assertEquals(1, summary.get("nearExpiryCount"));
        assertEquals(1, summary.get("expiredCount"));

        List<Map<String, Object>> stock = (List<Map<String, Object>>) body.get("stock");
        assertEquals("OUT_OF_STOCK", stock.get(0).get("stockStatus"));
        assertEquals("LOW_STOCK", stock.get(1).get("stockStatus"));
        assertEquals("EXPIRED", stock.get(2).get("stockStatus"));
        assertEquals("NEAR_EXPIRY", stock.get(3).get("stockStatus"));
        assertEquals("IN_STOCK", stock.get(4).get("stockStatus"));

        List<Map<String, Object>> items = (List<Map<String, Object>>) body.get("items");
        assertEquals("OUT_OF_STOCK", items.get(0).get("stockStatus"));
        assertEquals("IN_STOCK", items.get(1).get("stockStatus"));

        ArgumentCaptor<String> sqlCap = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SqlParameterSource> paramCap = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc, times(3)).queryForList(sqlCap.capture(), paramCap.capture());
        assertTrue(sqlCap.getAllValues().get(0).contains("b.facility_id = :fid"));
        assertTrue(sqlCap.getAllValues().get(1).contains("l.facility_id = :fid"));
        assertTrue(sqlCap.getAllValues().get(2).contains("b.facility_id = :fid"));
        assertEquals(1, ((MapSqlParameterSource) paramCap.getAllValues().get(2)).getValue("fid"));

        // Facility-scoped MO denied cross-facility inventory view
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("mo_navghar", "UHC_MEDICAL_OFFICER", 2, 1, 2));
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> ctrl.inventoryOverview(2)).getStatusCode());
    }

    @Test
    @SuppressWarnings("unchecked")
    void overviewActionQueueOrgTreeAndAuthMeAreStrictlyRoleScoped() throws Exception {
        MbmcOperationsController opsCtrl = new MbmcOperationsController(jdbc, accessService, auditService, schemaService, seedService, new ObjectMapper());
        MbmcOrgAndUserController orgCtrl = new MbmcOrgAndUserController(jdbc, accessService, auditService, schemaService, seedService, mock(PasswordEncoder.class));
        MbmcAuthController authCtrl = new MbmcAuthController(jdbc, mock(PasswordEncoder.class), mock(AdminAuthService.class),
                jwtService, accessService, auditService, schemaService, seedService, props);

        when(jdbc.queryForObject(anyString(), any(SqlParameterSource.class), eq(Integer.class))).thenReturn(4);
        when(jdbc.queryForList(anyString(), any(SqlParameterSource.class))).thenReturn(Collections.emptyList());
        when(jdbc.queryForMap(anyString(), any(SqlParameterSource.class))).thenReturn(Map.of("householdCount", 0L, "openAssignments", 0L));

        // 1. DEPT_ADMIN sees all authorized alert categories
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        List<String> adminCats = ((List<Map<String, Object>>) opsCtrl.overview(null).getBody().get("actionQueue"))
                .stream().map(a -> String.valueOf(a.get("category"))).toList();
        assertThat(adminCats).containsExactlyInAnyOrder(
                "MATERNAL_HRP", "OVERDUE_ASSIGNMENT", "VERIFICATION", "INCENTIVE_APPROVE", "INVENTORY_LOW_STOCK");

        // 2. ACCOUNTS_OFFICER sees ONLY INCENTIVE_APPROVE in actionQueue, and can load /org/tree cleanly without 403
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("accounts_mbmc", "ACCOUNTS_OFFICER", 4, null, 1));
        List<String> accountsCats = ((List<Map<String, Object>>) opsCtrl.overview(null).getBody().get("actionQueue"))
                .stream().map(a -> String.valueOf(a.get("category"))).toList();
        assertThat(accountsCats).containsExactly("INCENTIVE_APPROVE");

        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_org_units"), anyMap())).thenReturn(List.of(Map.of("id", 1, "name", "MBMC")));
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_facilities f"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("id", 1, "name", "Navghar Urban Health Centre")));
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_service_areas s"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("id", 1, "name", "Navghar Nagar", "assignedAshaPhone", "+919876543210")));
        ResponseEntity<Map<String, Object>> orgRes = orgCtrl.orgTree();
        assertEquals(HttpStatus.OK, orgRes.getStatusCode());
        List<Map<String, Object>> areas = (List<Map<String, Object>>) orgRes.getBody().get("serviceAreas");
        assertEquals("******3210", areas.get(0).get("assignedAshaPhone"));

        // 3. AUDITOR sees ONLY INCENTIVE_APPROVE and INVENTORY_LOW_STOCK
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("auditor_mbmc", "AUDITOR", 5, null, 1));
        List<String> auditorCats = ((List<Map<String, Object>>) opsCtrl.overview(null).getBody().get("actionQueue"))
                .stream().map(a -> String.valueOf(a.get("category"))).toList();
        assertThat(auditorCats).containsExactlyInAnyOrder("INCENTIVE_APPROVE", "INVENTORY_LOW_STOCK");

        // 4. SYSTEM_ADMIN sees no clinical/incentive/inventory/visit-confirm alerts
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("sys_admin", "SYSTEM_ADMIN", 6, null, 1));
        List<Map<String, Object>> sysAlerts = (List<Map<String, Object>>) opsCtrl.overview(null).getBody().get("actionQueue");
        assertTrue(sysAlerts.isEmpty());

        // 5. UHC_MEDICAL_OFFICER /auth/me returns facilityName
        SecurityContextHolder.clearContext();
        authenticateWithToken(jwtService.generateMbmcStaffToken("mo_navghar", "UHC_MEDICAL_OFFICER", 2, 1, 2));
        when(jdbc.queryForList(contains("FROM clinicqueue.mbmc_staff_users"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("id", 2, "full_name", "Dr. Rajesh Patil", "facility_name", "Navghar Urban Health Centre")));
        Map<String, Object> meUser = (Map<String, Object>) authCtrl.me().getBody().get("user");
        assertEquals("Navghar Urban Health Centre", meUser.get("facilityName"));
        assertEquals(1, meUser.get("facilityId"));
    }

    @Test
    void mhoAssignmentSyncsToFollowUpTasksReopensAndTransitionsToPendingVerificationOnAshaCompletion() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcOperationsController opsCtrl = new MbmcOperationsController(jdbc, accessService, auditService, schemaService, seedService, new ObjectMapper());

        when(jdbc.queryForList(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of("phone", "+919876543210", "name", "Sunita", "facility_id", 1, "is_active", true)));
        when(jdbc.queryForObject(contains("FROM clinicqueue.mbmc_assignments"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(0);
        when(jdbc.queryForObject(contains("INSERT INTO clinicqueue.mbmc_assignments"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(55);
        when(jdbc.queryForList(contains("FROM clinicqueue.family_units"), any(SqlParameterSource.class), eq(Integer.class)))
                .thenReturn(Collections.emptyList()); // ASHA has no families yet -> family_unit_id null must still sync!
        when(jdbc.query(contains("INSERT INTO clinicqueue.follow_up_tasks"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(701));

        ResponseEntity<Map<String, Object>> createRes = opsCtrl.createAssignment(Map.of(
                "title", "BP Road Mosquito Check",
                "taskType", "VECTOR_CONTROL",
                "priority", "HIGH",
                "assignedToPhone", "9876543210",
                "buildingName", "BP Road Residency",
                "startDate", "2026-12-10",
                "dueAt", "2026-12-12",
                "instructions", "Check terrace tanks"
        ));
        assertEquals(HttpStatus.CREATED, createRes.getStatusCode());
        assertEquals(701, createRes.getBody().get("linkedFollowUpTaskId"));

        ArgumentCaptor<String> upsertSqlCap = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(upsertSqlCap.capture(), any(SqlParameterSource.class), any(RowMapper.class));
        String upsertSql = upsertSqlCap.getValue();
        assertTrue(upsertSql.contains("ON CONFLICT (offline_id) DO UPDATE"), upsertSql);
        assertTrue(upsertSql.contains("status = 'PENDING'"), upsertSql);
        assertTrue(upsertSql.contains("completed_at = NULL"), upsertSql);
        assertTrue(upsertSql.contains("asha_worker_phone = EXCLUDED.asha_worker_phone"), upsertSql);

        // Reopen / return assignment resets follow_up_tasks back to PENDING
        when(jdbc.queryForList(contains("SELECT * FROM clinicqueue.mbmc_assignments WHERE id = :id"), any(SqlParameterSource.class)))
                .thenReturn(List.of(Map.of(
                        "id", 55,
                        "assignment_code", "MBMC-20261210-AAA111",
                        "status", "PENDING_VERIFICATION",
                        "facility_id", 1,
                        "assigned_to_phone", "+919876543210",
                        "task_type", "VECTOR_CONTROL",
                        "title", "BP Road Mosquito Check",
                        "instructions", "Re-check wing B",
                        "due_at", java.sql.Date.valueOf("2026-12-14")
                )));
        ResponseEntity<Map<String, Object>> retRes = opsCtrl.verifyAssignment(55, Map.of(
                "decision", "RETURNED",
                "reason", "Need Wing B confirmation"
        ));
        assertEquals(HttpStatus.OK, retRes.getStatusCode());
        assertEquals("RETURNED", retRes.getBody().get("status"));
        assertEquals(701, retRes.getBody().get("linkedFollowUpTaskId"));

        // ASHA completes mbmc-assign-55 via SyncService -> updates follow_up_tasks AND mbmc_assignments -> PENDING_VERIFICATION
        SyncService syncService = new SyncService(jdbc, new ObjectMapper(), mock(SurveyService.class));
        when(jdbc.query(contains("UPDATE clinicqueue.follow_up_tasks SET status = :status"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of(701));
        SyncUploadRequest uploadReq = new SyncUploadRequest();
        uploadReq.setFollowUps(List.of(Map.of(
                "outboxId", "ob-assign-55",
                "offlineId", "mbmc-assign-55",
                "status", "COMPLETED",
                "note", "Checked Wing B"
        )));
        Map<String, Object> upRes = syncService.upload("+919876543210", uploadReq);
        List<SyncRecordResult> results = (List<SyncRecordResult>) upRes.get("results");
        assertEquals(SyncRecordResult.ACCEPTED, results.get(0).status());
        assertEquals(701, results.get(0).serverId());

        ArgumentCaptor<String> updSqlCap = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SqlParameterSource> updParamCap = ArgumentCaptor.forClass(SqlParameterSource.class);
        verify(jdbc, atLeastOnce()).update(updSqlCap.capture(), updParamCap.capture());
        int assignUpdIdx = -1;
        for (int i = 0; i < updSqlCap.getAllValues().size(); i++) {
            if (updSqlCap.getAllValues().get(i).contains("UPDATE clinicqueue.mbmc_assignments SET status = 'PENDING_VERIFICATION'")) {
                assignUpdIdx = i;
                break;
            }
        }
        assertTrue(assignUpdIdx >= 0, "Expected mbmc_assignments transition to PENDING_VERIFICATION");
        MapSqlParameterSource assignParams = (MapSqlParameterSource) updParamCap.getAllValues().get(assignUpdIdx);
        assertEquals(701, assignParams.getValue("tid"));
        assertEquals(55, assignParams.getValue("aid"));

        // Delta download includes reopened/updated follow_up_tasks via created_at fallback
        SyncDownloadResponse dl = syncService.download("+919876543210", "2026-12-09T00:00:00Z");
        assertNotNull(dl.getServerTimestamp());
        ArgumentCaptor<String> dlSqlCap = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).query(dlSqlCap.capture(), any(SqlParameterSource.class), any(RowMapper.class));
        assertTrue(dlSqlCap.getAllValues().stream().anyMatch(s ->
                s.contains("FROM clinicqueue.follow_up_tasks t")
                        && s.contains("COALESCE(t.cho_approved_at, t.completed_at, t.created_at) >= :since OR t.created_at >= :since")));
    }

    @Test
    void duplicateCandidatesEnrichCrossAshaMatchingAndMergePreservesHistory() throws Exception {
        authenticateWithToken(jwtService.generateMbmcStaffToken("mho_admin", "DEPT_ADMIN", 1, null, 1));
        MbmcRegistryController regCtrl = new MbmcRegistryController(jdbc, accessService, auditService, schemaService, seedService);

        Map<String, Object> memA = new LinkedHashMap<>();
        memA.put("id", 101);
        memA.put("name", "Pooja Deshmukh");
        memA.put("age", 28);
        memA.put("gender", "female");
        memA.put("relationship", "Wife");
        memA.put("phone", "9876510101");
        memA.put("familyUnitId", 11);
        memA.put("headName", "Prakash Deshmukh");
        memA.put("building", "Navghar Nagar - Building A");
        memA.put("flat", "204");
        memA.put("village", "Navghar Nagar, Bhayandar East");
        memA.put("ashaPhone", "+919876543210");
        memA.put("facility", "Navghar Urban Health Centre");

        Map<String, Object> memB = new LinkedHashMap<>();
        memB.put("id", 205);
        memB.put("name", "Pooja Deshmukh");
        memB.put("age", 28);
        memB.put("gender", "female");
        memB.put("relationship", "Wife");
        memB.put("phone", "+919876510101");
        memB.put("familyUnitId", 22);
        memB.put("headName", "Prakash Deshmukh");
        memB.put("building", "Navghar Nagar - Building A");
        memB.put("flat", "204");
        memB.put("village", "Bhayandar East");
        memB.put("ashaPhone", "+919876543209");
        memB.put("facility", "Navghar Urban Health Centre");

        when(jdbc.queryForList(contains("FROM clinicqueue.family_members m"), any(SqlParameterSource.class)))
                .thenReturn(List.of(memB, memA));
        when(jdbc.queryForList(contains("FROM clinicqueue.asha_workers"), anyMap()))
                .thenReturn(List.of(
                        Map.of("phone", "+919876543210", "name", "Sunita Devi (ASHA)"),
                        Map.of("phone", "+919876543209", "name", "Kavita Shinde (ASHA)")
                ));

        ResponseEntity<List<Map<String, Object>>> res = regCtrl.findDuplicateCandidates(null, false);
        assertEquals(HttpStatus.OK, res.getStatusCode());
        assertEquals(1, res.getBody().size());
        Map<String, Object> enriched = res.getBody().get(0);
        assertEquals(Boolean.TRUE, enriched.get("crossAsha"));
        assertTrue(((Number) enriched.get("matchScore")).intValue() >= 85);
        assertEquals("******0101", enriched.get("phoneA"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> criteria = (List<Map<String, Object>>) enriched.get("matchedCriteria");
        assertEquals(6, criteria.size());
        assertTrue(criteria.stream().anyMatch(c -> "name".equals(c.get("key")) && Boolean.TRUE.equals(c.get("matched"))));
        assertTrue(criteria.stream().anyMatch(c -> "phone".equals(c.get("key")) && Boolean.TRUE.equals(c.get("matched"))));
        assertTrue(criteria.stream().anyMatch(c -> "asha".equals(c.get("key")) && Boolean.TRUE.equals(c.get("matched"))));

        ResponseEntity<Map<String, Object>> mergeRes = regCtrl.resolveDuplicate(Map.of(
                "keepMemberId", 101,
                "archiveMemberId", 205,
                "decision", "ARCHIVE_DUPLICATE",
                "reason", "Same person across two ASHA records"
        ));
        assertEquals(HttpStatus.OK, mergeRes.getStatusCode());
        verify(jdbc).update(contains("UPDATE clinicqueue.follow_up_tasks SET family_member_id = :keepId"), any(SqlParameterSource.class));
        verify(jdbc).update(contains("UPDATE clinicqueue.visit_logs SET family_member_id = :keepId"), any(SqlParameterSource.class));
        verify(jdbc).update(contains("UPDATE clinicqueue.family_members SET is_deleted = TRUE"), any(SqlParameterSource.class));
    }
}
