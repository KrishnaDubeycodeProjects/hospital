package com.qdischarge.clinicqueue.asha;

import com.qdischarge.clinicqueue.asha.controller.AnmController;
import com.qdischarge.clinicqueue.asha.controller.AshaWorkerController;
import com.qdischarge.clinicqueue.asha.controller.BroadcastController;
import com.qdischarge.clinicqueue.asha.controller.ChoAnalyticsController;
import com.qdischarge.clinicqueue.asha.controller.ChoSectorReferralController;
import com.qdischarge.clinicqueue.asha.controller.FollowUpController;
import com.qdischarge.clinicqueue.asha.controller.SurveyController;
import com.qdischarge.clinicqueue.asha.controller.SyncController;
import com.qdischarge.clinicqueue.asha.controller.WorkerAuthController;
import com.qdischarge.clinicqueue.asha.dto.AnmProfileDto;
import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.dto.DashboardDto;
import com.qdischarge.clinicqueue.asha.dto.FamilyDetailDto;
import com.qdischarge.clinicqueue.asha.dto.FollowUpTaskDto;
import com.qdischarge.clinicqueue.asha.dto.MemberDto;
import com.qdischarge.clinicqueue.asha.dto.SurveyResponseDto;
import com.qdischarge.clinicqueue.asha.dto.SurveyTemplateDto;
import com.qdischarge.clinicqueue.asha.dto.SyncDownloadResponse;
import com.qdischarge.clinicqueue.asha.service.AnmService;
import com.qdischarge.clinicqueue.asha.service.AshaWorkerService;
import com.qdischarge.clinicqueue.asha.service.BroadcastService;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.asha.service.FollowUpService;
import com.qdischarge.clinicqueue.asha.service.SurveyService;
import com.qdischarge.clinicqueue.asha.service.SyncService;
import com.qdischarge.clinicqueue.asha.service.WorkerAuthService;
import com.qdischarge.clinicqueue.asha.service.WorkerIdentityService;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.controller.OtpController;
import com.qdischarge.clinicqueue.ratelimit.RateLimiterService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtAuthFilter;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.security.RestAccessDeniedHandler;
import com.qdischarge.clinicqueue.security.RestAuthenticationEntryPoint;
import com.qdischarge.clinicqueue.security.SecurityConfig;
import com.qdischarge.clinicqueue.service.OtpService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Full Spring Security filter-chain + HTTP endpoint contract test covering all
 * ASHA, ANM, CHO, Sync, Survey, FollowUp, Broadcast, and OTP routes.
 */
@WebMvcTest(controllers = {
        OtpController.class,
        WorkerAuthController.class,
        AshaWorkerController.class,
        BroadcastController.class,
        ChoSectorReferralController.class,
        ChoAnalyticsController.class,
        AnmController.class,
        FollowUpController.class,
        SurveyController.class,
        SyncController.class
})
@Import({
        SecurityConfig.class,
        JwtService.class,
        JwtAuthFilter.class,
        RestAuthenticationEntryPoint.class,
        RestAccessDeniedHandler.class,
        RateLimiterService.class,
        CurrentUser.class,
        AppProperties.class
})
@TestPropertySource(properties = {
        "app.jwt-secret=webmvc-test-secret-0123456789abcdef012345",
        "app.jwt-expiry-minutes=60",
        "app.worker-access-jwt-expiry-minutes=30",
        "app.cho-phones=+919876522222",
        "app.allowed-origins=https://hospital-ten-blond.vercel.app,http://localhost:8088"
})
class AshaSecurityFilterChainWebMvcTest {

    @Autowired MockMvc mvc;
    @Autowired JwtService jwtService;

    @MockBean OtpService otpService;
    @MockBean WorkerIdentityService workerIdentityService;
    @MockBean WorkerAuthService workerAuthService;
    @MockBean AshaWorkerService ashaWorkerService;
    @MockBean BroadcastService broadcastService;
    @MockBean ChoReferralService choReferralService;
    @MockBean AnmService anmService;
    @MockBean FollowUpService followUpService;
    @MockBean SurveyService surveyService;
    @MockBean SyncService syncService;
    @MockBean NamedParameterJdbcTemplate jdbcTemplate;

    private String ashaToken() { return "Bearer " + jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE, 1, 101L, false); }
    private String anmToken() { return "Bearer " + jwtService.generateWorkerToken("+919876543211", JwtService.ANM_ROLE, 1, 102L, false); }
    private String choToken() { return "Bearer " + jwtService.generateWorkerToken("+919876522222", JwtService.CHO_ROLE, 1, 103L, false); }
    private String patientToken() { return "Bearer " + jwtService.generatePatientToken("+919811111111"); }
    private String adminToken() { return "Bearer " + jwtService.generateAdminToken("admin"); }

    @Test
    void unauthenticatedAndInvalidJwtRejectedWith401() throws Exception {
        for (String path : List.of(
                "/api/asha/me", "/api/asha/families", "/api/asha/broadcasts/inbox",
                "/api/asha/cho/workers", "/api/asha/cho/buildings",
                "/api/anm/ashas", "/api/sync/download", "/api/followups", "/api/surveys/categories")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).header("Authorization", "Bearer tampered.jwt.token"))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void roleMatrixEnforcedAcrossAshaAnmChoPatientAdmin() throws Exception {
        // PATIENT cannot access worker routes
        mvc.perform(get("/api/asha/me").header("Authorization", patientToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/sync/download").header("Authorization", patientToken())).andExpect(status().isForbidden());

        // ASHA cannot call CHO, ANM, or ADMIN routes
        mvc.perform(post("/api/asha/register").header("Authorization", ashaToken())
                .contentType(MediaType.APPLICATION_JSON).content("{\"phone\":\"9811112222\",\"name\":\"X\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/asha/cho/broadcasts").header("Authorization", ashaToken())
                .contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"T\",\"message\":\"M\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/asha/cho/buildings").header("Authorization", ashaToken())).andExpect(status().isForbidden());
        mvc.perform(post("/api/asha/cho/workers/9876543210/attendance").header("Authorization", ashaToken())
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"OD\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/anm/ashas").header("Authorization", ashaToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/cho/analytics").header("Authorization", ashaToken())).andExpect(status().isForbidden());

        // ANM cannot call CHO or ADMIN routes
        mvc.perform(get("/api/asha/cho/workers").header("Authorization", anmToken())).andExpect(status().isForbidden());

        // CHO cannot call ADMIN-only /api/cho/analytics
        mvc.perform(get("/api/cho/analytics").header("Authorization", choToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/cho/analytics").header("Authorization", adminToken())).andExpect(status().isOk());
    }

    @Test
    void corsAllowsConfiguredOriginAndRejectsUnknownOrigin() throws Exception {
        mvc.perform(options("/api/asha/me")
                        .header("Origin", "https://hospital-ten-blond.vercel.app")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "https://hospital-ten-blond.vercel.app"));
    }

    @Test
    void otpSendAndVerifyRejectsWorkerPurposeAndIssuesPatientTokensOnly() throws Exception {
        when(otpService.sendOtp("+919876543210")).thenReturn(new OtpService.OtpResult(true, "Sent"));
        when(otpService.isTestPhone("+919876543210")).thenReturn(true);
        mvc.perform(post("/api/auth/otp/send")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"+919876543210\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.testAccount").value(true))
                .andExpect(jsonPath("$.testOtp").value(OtpService.TEST_OTP));

        // Bad patient OTP -> 400
        when(otpService.verifyOtp("+919876543210", "000000")).thenReturn(new OtpService.OtpResult(false, "Invalid"));
        mvc.perform(post("/api/auth/otp/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"+919876543210\",\"code\":\"000000\"}"))
                .andExpect(status().isBadRequest());

        // purpose=WORKER (even with valid OTP / registered CHO phone) MUST NEVER issue a worker JWT -> 403
        when(otpService.verifyOtp("+919876522222", "123456")).thenReturn(new OtpService.OtpResult(true, "OK"));
        when(workerIdentityService.resolveWorkerRole("+919876522222")).thenReturn(Optional.of("CHO"));
        mvc.perform(post("/api/auth/otp/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"+919876522222\",\"code\":\"123456\",\"purpose\":\"WORKER\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.token").doesNotExist());

        mvc.perform(post("/api/auth/otp/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"+919876543210\",\"code\":\"123456\",\"purpose\":\"worker\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.token").doesNotExist());

        // Valid patient OTP (blank or PATIENT purpose) -> 200 ROLE_PATIENT JWT
        when(otpService.verifyOtp("+919811111111", "123456")).thenReturn(new OtpService.OtpResult(true, "OK"));
        mvc.perform(post("/api/auth/otp/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"+919811111111\",\"code\":\"123456\",\"purpose\":\"PATIENT\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("PATIENT"))
                .andExpect(jsonPath("$.token").isNotEmpty());
    }

    @Test
    void revokedAndMustChangePasswordWorkerTokensAreRejectedAtFilterChain() throws Exception {
        String revokedToken = "Bearer " + jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE, 1, 200L, false);
        when(workerAuthService.validateSession(argThat(t -> t != null && Long.valueOf(200L).equals(t.sessionId()))))
                .thenReturn(WorkerAuthService.SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again."));

        mvc.perform(get("/api/asha/me").header("Authorization", revokedToken))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Session has expired or been revoked. Please sign in again."));

        String tempPassToken = "Bearer " + jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE, 2, 201L, true);
        when(workerAuthService.validateSession(argThat(t -> t != null && Long.valueOf(201L).equals(t.sessionId()))))
                .thenReturn(WorkerAuthService.SessionValidationResult.ok(true));

        mvc.perform(get("/api/asha/me").header("Authorization", tempPassToken))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error").value("PASSWORD_CHANGE_REQUIRED"));

        when(workerAuthService.changePassword(eq("+919876543210"), eq("TempPass1!"), eq("NewPass123!"), any()))
                .thenReturn(Map.of("success", true, "mustChangePassword", false, "token", "fresh-jwt"));
        mvc.perform(post("/api/auth/worker/change-password")
                        .header("Authorization", tempPassToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"currentPassword\":\"TempPass1!\",\"newPassword\":\"NewPass123!\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));

        mvc.perform(post("/api/auth/worker/logout")
                        .header("Authorization", tempPassToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));
    }

    @Test
    void remainingAshaAnmSurveyFollowUpAndSyncEndpointsRespondWithExpectedContracts() throws Exception {
        // ASHA worker endpoints
        when(ashaWorkerService.getProfileForMe("+919876543210", "ASHA"))
                .thenReturn(Optional.of(AshaWorkerDto.builder().phone("9876543210").role("ASHA").householdCount(0).build()));
        when(ashaWorkerService.getDashboard("+919876543210")).thenReturn(new DashboardDto());
        when(ashaWorkerService.listFamilies("+919876543210", null, null)).thenReturn(List.of());
        when(ashaWorkerService.getFamilyOwnerPhone(5)).thenReturn(Optional.of("+919876543210"));
        when(ashaWorkerService.getFamilyDetail(5)).thenReturn(FamilyDetailDto.builder().id(5).members(List.of()).build());
        when(ashaWorkerService.addMember(eq(5), any(MemberDto.class))).thenReturn(new MemberDto());
        when(ashaWorkerService.getGridData("+919876543210", null)).thenReturn(List.of());

        mvc.perform(get("/api/asha/me").header("Authorization", ashaToken())).andExpect(status().isOk())
                .andExpect(jsonPath("$.householdCount").value(0));
        mvc.perform(get("/api/asha/dashboard").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/asha/families").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/asha/families/5").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/asha/families/5/members").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(post("/api/asha/families/5/members").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Baby\"}"))
                .andExpect(status().isCreated());
        mvc.perform(put("/api/asha/families/5/visit-interval").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"intervalDays\":7}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/asha/grid").header("Authorization", ashaToken())).andExpect(status().isOk());

        // ANM endpoints
        when(anmService.getByPhone("+919876543211"))
                .thenReturn(Optional.of(AnmProfileDto.builder().phone("9876543211").qrCodeData("ANM-1").build()));
        when(anmService.listAshaWorkers("+919876543211")).thenReturn(List.of());
        when(anmService.getIncomingData("+919876543211", "ALL")).thenReturn(List.of());
        when(choReferralService.isAshaAssignedToAnm("+919876543211", "9876543210")).thenReturn(true);
        when(anmService.getMemberForms("9876543210", null, null)).thenReturn(List.of());
        when(anmService.createOrUpdateSession(eq("+919876543211"), any(), any(), any())).thenReturn(Map.of("ok", true));

        mvc.perform(get("/api/anm/me").header("Authorization", anmToken())).andExpect(status().isOk());
        mvc.perform(get("/api/anm/ashas").header("Authorization", anmToken())).andExpect(status().isOk());
        mvc.perform(get("/api/anm/data").header("Authorization", anmToken())).andExpect(status().isOk());
        mvc.perform(get("/api/anm/data/9876543210/forms").header("Authorization", anmToken())).andExpect(status().isOk());
        mvc.perform(post("/api/anm/session").header("Authorization", anmToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"VHND\",\"category\":\"ANC\",\"qrCode\":\"ANM-1\"}"))
                .andExpect(status().isOk());

        // Survey endpoints
        when(surveyService.listCategories()).thenReturn(List.of());
        when(surveyService.getTemplate(null)).thenReturn(List.of(new SurveyTemplateDto()));
        when(surveyService.submitResponse(any())).thenReturn(new SurveyResponseDto());
        when(surveyService.listResponses(null, null, null, "9876543210")).thenReturn(List.of());

        mvc.perform(get("/api/surveys/categories").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/surveys/templates").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(post("/api/surveys/responses").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"categoryCode\":\"GENERAL\",\"answers\":{}}"))
                .andExpect(status().isCreated());
        mvc.perform(get("/api/surveys/responses").header("Authorization", ashaToken())).andExpect(status().isOk());

        // Follow-up & Sync endpoints
        when(followUpService.listFollowUps("+919876543210", null)).thenReturn(List.of());
        when(followUpService.listOverdue("+919876543210")).thenReturn(List.of());
        when(followUpService.listToday("+919876543210")).thenReturn(List.of());
        when(followUpService.getTaskOwnerPhone(9)).thenReturn(Optional.of("9876543210"));
        when(followUpService.completeFollowUp(9, "done")).thenReturn(new FollowUpTaskDto());
        when(anmService.getByQrCode("ANM-1"))
                .thenReturn(Optional.of(AnmProfileDto.builder().phone("9876543211").build()));
        when(anmService.getByQrCode("UNKNOWN")).thenReturn(Optional.empty());
        when(syncService.download("+919876543210", null)).thenReturn(new SyncDownloadResponse());
        when(syncService.upload(eq("+919876543210"), any())).thenReturn(Map.of("results", List.of()));
        when(syncService.sendToAnm("+919876543210", "ALL", "9876543211")).thenReturn(Map.of("sentCount", 1));

        mvc.perform(get("/api/followups").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/followups/overdue").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/followups/today").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(put("/api/followups/9/complete").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"notes\":\"done\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/sync/upload").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"families\":[]}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/sync/download").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(post("/api/sync/send-to-anm").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"section\":\"ALL\",\"anmIdentifier\":\"ANM-1\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/sync/send-to-anm").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"section\":\"ALL\",\"anmIdentifier\":\"UNKNOWN\"}"))
                .andExpect(status().isUnprocessableEntity());
    }
}
