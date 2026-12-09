package com.jansamvaad.asha;

import com.jansamvaad.asha.config.AppProperties;
import com.jansamvaad.asha.config.SecurityConfig;
import com.jansamvaad.asha.controller.AnmController;
import com.jansamvaad.asha.controller.AshaWorkerController;
import com.jansamvaad.asha.controller.ChoAnalyticsController;
import com.jansamvaad.asha.controller.FollowUpController;
import com.jansamvaad.asha.controller.SurveyController;
import com.jansamvaad.asha.controller.SyncController;
import com.jansamvaad.asha.dto.AnmProfileDto;
import com.jansamvaad.asha.dto.AshaWorkerDto;
import com.jansamvaad.asha.dto.SyncDownloadResponse;
import com.jansamvaad.asha.security.CurrentUser;
import com.jansamvaad.asha.security.JwtAuthFilter;
import com.jansamvaad.asha.security.JwtService;
import com.jansamvaad.asha.service.AnmService;
import com.jansamvaad.asha.service.AshaWorkerService;
import com.jansamvaad.asha.service.FollowUpService;
import com.jansamvaad.asha.service.SurveyService;
import com.jansamvaad.asha.service.SyncService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(controllers = {
        AshaWorkerController.class,
        AnmController.class,
        ChoAnalyticsController.class,
        FollowUpController.class,
        SurveyController.class,
        SyncController.class
})
@Import({
        SecurityConfig.class,
        JwtService.class,
        JwtAuthFilter.class,
        CurrentUser.class,
        AppProperties.class
})
@TestPropertySource(properties = {
        "app.jwt-secret=asha-backend-webmvc-test-secret-0123456789abcdef",
        "app.jwt-expiry-minutes=60",
        "app.allowed-origins=http://localhost:5173,http://localhost:8089"
})
class AshaBackendSecurityTest {

    @Autowired MockMvc mvc;
    @Autowired JwtService jwtService;
    @Autowired CurrentUser currentUser;

    @MockBean AshaWorkerService ashaWorkerService;
    @MockBean AnmService anmService;
    @MockBean FollowUpService followUpService;
    @MockBean SurveyService surveyService;
    @MockBean SyncService syncService;
    @MockBean NamedParameterJdbcTemplate jdbcTemplate;

    @AfterEach
    void clearSecurity() {
        SecurityContextHolder.clearContext();
    }

    private String ashaToken() { return "Bearer " + jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE); }
    private String anmToken() { return "Bearer " + jwtService.generateWorkerToken("+919876543211", JwtService.ANM_ROLE); }
    private String choToken() { return "Bearer " + jwtService.generateWorkerToken("+919876522222", JwtService.CHO_ROLE); }
    private String patientToken() { return "Bearer " + jwtService.generatePatientToken("+919811111111"); }

    @Test
    void unauthenticatedAndHeaderBypassAttemptsAreRejectedWith401() throws Exception {
        for (String path : List.of(
                "/api/asha/me", "/api/sync/download", "/api/surveys/categories",
                "/api/followups/overdue", "/api/anm/me", "/api/cho/analytics")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        }

        // Header-identity bypasses must never authenticate
        mvc.perform(get("/api/asha/me").header("X-ASHA-Phone", "9876543210"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/anm/me").header("X-ANM-Phone", "9876543211"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/cho/analytics").header("X-User-Role", "ADMIN"))
                .andExpect(status().isUnauthorized());

        // Registration endpoints must not be permitAll
        mvc.perform(post("/api/asha/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"9876543210\",\"name\":\"Test\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/anm/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"9876543211\",\"name\":\"Test\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void patientAndCrossRoleAccessIsForbidden() throws Exception {
        // PATIENT role cannot access any worker endpoints
        mvc.perform(get("/api/asha/me").header("Authorization", patientToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/surveys/categories").header("Authorization", patientToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/followups/overdue").header("Authorization", patientToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/sync/download").header("Authorization", patientToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/anm/me").header("Authorization", patientToken())).andExpect(status().isForbidden());

        // ASHA cannot register workers or access ANM/CHO routes
        mvc.perform(post("/api/asha/register").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"9876543210\",\"name\":\"Test\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/anm/register").header("Authorization", ashaToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"9876543211\",\"name\":\"Test\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/anm/me").header("Authorization", ashaToken())).andExpect(status().isForbidden());
        mvc.perform(get("/api/cho/analytics").header("Authorization", ashaToken())).andExpect(status().isForbidden());
    }

    @Test
    void authorizedWorkerAndChoRoutesWork() throws Exception {
        when(ashaWorkerService.getByPhone("+919876543210")).thenReturn(Optional.of(new AshaWorkerDto()));
        when(syncService.download("+919876543210", null)).thenReturn(new SyncDownloadResponse());
        when(ashaWorkerService.register(any())).thenReturn(new AshaWorkerDto());
        when(anmService.register(any(), any(), any())).thenReturn(new AnmProfileDto());
        when(jdbcTemplate.queryForList(anyString(), anyMap())).thenReturn(List.of());

        mvc.perform(get("/api/asha/me").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(get("/api/sync/download").header("Authorization", ashaToken())).andExpect(status().isOk());
        mvc.perform(post("/api/asha/register").header("Authorization", choToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"9876543210\",\"name\":\"Test\"}"))
                .andExpect(status().isCreated());
        mvc.perform(post("/api/anm/register").header("Authorization", choToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phone\":\"9876543211\",\"name\":\"Test\",\"phcName\":\"PHC\"}"))
                .andExpect(status().isCreated());
        mvc.perform(get("/api/cho/analytics").header("Authorization", choToken())).andExpect(status().isOk());
        mvc.perform(get("/api/anm/ashas").header("Authorization", anmToken())).andExpect(status().isOk());
    }

    @Test
    void currentUserRejectsUnauthenticatedAndPatientOrDoctorRolesWithoutDefaultFallback() {
        SecurityContextHolder.clearContext();
        assertNull(currentUser.getAshaPhone());
        ResponseStatusException unauth = assertThrows(ResponseStatusException.class, currentUser::requireAshaPhone);
        assertEquals(HttpStatus.UNAUTHORIZED, unauth.getStatusCode());

        var patientAuth = new UsernamePasswordAuthenticationToken("+919111111111", null, List.of());
        patientAuth.setDetails(new JwtService.DecodedToken("+919111111111", JwtService.PATIENT_ROLE, null));
        SecurityContextHolder.getContext().setAuthentication(patientAuth);
        assertNull(currentUser.getAshaPhone());
        assertThrows(ResponseStatusException.class, currentUser::requireAshaPhone);

        var doctorAuth = new UsernamePasswordAuthenticationToken("+919222222222", null, List.of());
        doctorAuth.setDetails(new JwtService.DecodedToken("+919222222222", JwtService.DOCTOR_ROLE, 7));
        SecurityContextHolder.getContext().setAuthentication(doctorAuth);
        assertNull(currentUser.getAshaPhone());
        assertThrows(ResponseStatusException.class, currentUser::requireAshaPhone);

        var ashaAuth = new UsernamePasswordAuthenticationToken("+919876543210", null, List.of());
        ashaAuth.setDetails(new JwtService.DecodedToken("+919876543210", JwtService.ASHA_ROLE, null));
        SecurityContextHolder.getContext().setAuthentication(ashaAuth);
        assertEquals("+919876543210", currentUser.requireAshaPhone());
    }
}
