package com.qdischarge.clinicqueue.mbmc;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcDocumentController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcFinanceAndReportsController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcOperationsController;
import com.qdischarge.clinicqueue.mbmc.controller.MbmcRegistryController;
import com.qdischarge.clinicqueue.mbmc.security.MbmcAccessService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcPermission;
import com.qdischarge.clinicqueue.mbmc.security.MbmcRole;
import com.qdischarge.clinicqueue.mbmc.service.MbmcAuditService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSampleDocumentHelper;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSchemaService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSeedService;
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
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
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
}
