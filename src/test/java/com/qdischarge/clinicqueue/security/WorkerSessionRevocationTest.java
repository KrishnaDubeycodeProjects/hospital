package com.qdischarge.clinicqueue.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.service.AshaWorkerService;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.asha.service.WorkerAuthService;
import com.qdischarge.clinicqueue.config.AppProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Verifies Finding 2 (short-lived worker access JWTs + immediate DB-backed session revocation via
 * token_version, is_active, and refresh session revocation) and Finding 3 (server-side
 * mustChangePassword enforcement in JwtAuthFilter + WorkerAuthService#changePassword).
 */
class WorkerSessionRevocationTest {

    private static final String TEST_SECRET = "revocation-test-secret-0123456789abcdef0123456789";

    private AppProperties props;
    private JwtService jwtService;
    private NamedParameterJdbcTemplate jdbc;
    private PasswordEncoder passwordEncoder;
    private AshaWorkerService ashaWorkerService;
    private ChoReferralService choReferralService;
    private WorkerAuthService workerAuthService;
    private JwtAuthFilter jwtAuthFilter;

    // Simulated mutable DB state for one worker and their refresh sessions
    private final AtomicInteger dbTokenVersion = new AtomicInteger(1);
    private final AtomicBoolean dbIsActive = new AtomicBoolean(true);
    private final AtomicBoolean dbMustChangePassword = new AtomicBoolean(false);
    private final AtomicReference<String> dbPasswordHash = new AtomicReference<>();
    private final AtomicLong nextSessionId = new AtomicLong(500);
    private final Map<Long, Map<String, Object>> dbSessionsById = new HashMap<>();
    private final Map<String, Long> dbSessionIdByHash = new HashMap<>();

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        props = new AppProperties();
        props.setJwtSecret(TEST_SECRET);
        props.setJwtExpiryMinutes(60);
        props.setWorkerAccessJwtExpiryMinutes(30);

        jwtService = new JwtService(props);
        jwtService.init();

        passwordEncoder = new BCryptPasswordEncoder();
        dbPasswordHash.set(passwordEncoder.encode("Asha@2026"));

        jdbc = mock(NamedParameterJdbcTemplate.class);
        JdbcTemplate plainJdbc = mock(JdbcTemplate.class);
        when(jdbc.getJdbcTemplate()).thenReturn(plainJdbc);

        ashaWorkerService = mock(AshaWorkerService.class);
        choReferralService = mock(ChoReferralService.class);

        when(ashaWorkerService.getProfileForMe(anyString(), anyString()))
                .thenReturn(Optional.of(AshaWorkerDto.builder()
                        .workerId("ASHA-3210")
                        .phone("+919876543210")
                        .role("ASHA")
                        .name("Sunita Devi")
                        .build()));

        when(jdbc.query(contains("FROM clinicqueue.cho_officers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenReturn(List.of());

        when(jdbc.query(contains("FROM clinicqueue.asha_workers"), any(SqlParameterSource.class), any(RowMapper.class)))
                .thenAnswer(inv -> {
                    RowMapper<Object> rm = inv.getArgument(2);
                    ResultSet rs = mock(ResultSet.class);
                    when(rs.getInt("id")).thenReturn(1);
                    when(rs.getString("worker_id")).thenReturn("ASHA-3210");
                    when(rs.getString("phone")).thenReturn("+919876543210");
                    when(rs.getString("role")).thenReturn("ASHA");
                    when(rs.getString("password_hash")).thenReturn(dbPasswordHash.get());
                    when(rs.getBoolean("is_active")).thenReturn(dbIsActive.get());
                    when(rs.getBoolean("must_change_password")).thenReturn(dbMustChangePassword.get());
                    when(rs.getInt("failed_login_attempts")).thenReturn(0);
                    when(rs.getTimestamp("locked_until")).thenReturn(null);
                    when(rs.getTimestamp("password_updated_at")).thenReturn(null);
                    when(rs.getObject("token_version")).thenReturn(dbTokenVersion.get());
                    when(rs.getInt("token_version")).thenReturn(dbTokenVersion.get());
                    return List.of(rm.mapRow(rs, 0));
                });

        when(jdbc.update(anyString(), any(SqlParameterSource.class))).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            MapSqlParameterSource params = (MapSqlParameterSource) inv.getArgument(1);
            if (sql.contains("INSERT INTO clinicqueue.worker_refresh_tokens")) {
                long sid = nextSessionId.incrementAndGet();
                String th = String.valueOf(params.getValue("th"));
                Map<String, Object> row = new HashMap<>();
                row.put("id", sid);
                row.put("token_hash", th);
                row.put("worker_id", params.getValue("wid"));
                row.put("worker_phone", params.getValue("phone"));
                row.put("role", params.getValue("role"));
                row.put("device_id", params.getValue("did"));
                row.put("expires_at", params.getValue("exp"));
                row.put("revoked_at", null);
                dbSessionsById.put(sid, row);
                dbSessionIdByHash.put(th, sid);
            } else if (sql.contains("UPDATE clinicqueue.worker_refresh_tokens SET revoked_at = NOW() WHERE token_hash = :h")) {
                Long sid = dbSessionIdByHash.get(String.valueOf(params.getValue("h")));
                if (sid != null && dbSessionsById.containsKey(sid)) {
                    dbSessionsById.get(sid).put("revoked_at", Timestamp.from(Instant.now()));
                }
            } else if (sql.contains("UPDATE clinicqueue.worker_refresh_tokens SET revoked_at = NOW() WHERE UPPER(worker_id) = :wid")) {
                Timestamp now = Timestamp.from(Instant.now());
                dbSessionsById.values().forEach(r -> r.put("revoked_at", now));
            } else if (sql.contains("UPDATE clinicqueue.asha_workers")) {
                if (sql.contains("must_change_password = FALSE")) {
                    dbMustChangePassword.set(false);
                } else if (sql.contains("must_change_password = TRUE")) {
                    dbMustChangePassword.set(true);
                }
                if (sql.contains("is_active = FALSE")) {
                    dbIsActive.set(false);
                }
                if (params.hasValue("hash")) {
                    dbPasswordHash.set(String.valueOf(params.getValue("hash")));
                }
                if (sql.contains("token_version = COALESCE(token_version, 1) + 1")) {
                    dbTokenVersion.incrementAndGet();
                }
            }
            return 1;
        });

        when(jdbc.queryForList(contains("SELECT id FROM clinicqueue.worker_refresh_tokens WHERE token_hash = :th"),
                any(SqlParameterSource.class), eq(Long.class)))
                .thenAnswer(inv -> {
                    MapSqlParameterSource params = (MapSqlParameterSource) inv.getArgument(1);
                    Long sid = dbSessionIdByHash.get(String.valueOf(params.getValue("th")));
                    return sid != null ? List.of(sid) : List.of();
                });

        when(jdbc.queryForList(contains("FROM clinicqueue.worker_refresh_tokens WHERE token_hash = :h"),
                any(SqlParameterSource.class)))
                .thenAnswer(inv -> {
                    MapSqlParameterSource params = (MapSqlParameterSource) inv.getArgument(1);
                    Long sid = dbSessionIdByHash.get(String.valueOf(params.getValue("h")));
                    return sid != null ? List.of(dbSessionsById.get(sid)) : List.of();
                });

        when(jdbc.queryForList(contains("SELECT revoked_at, expires_at FROM clinicqueue.worker_refresh_tokens WHERE id = :sid"),
                any(SqlParameterSource.class)))
                .thenAnswer(inv -> {
                    MapSqlParameterSource params = (MapSqlParameterSource) inv.getArgument(1);
                    Long sid = ((Number) params.getValue("sid")).longValue();
                    Map<String, Object> row = dbSessionsById.get(sid);
                    return row != null ? List.of(row) : List.of();
                });

        workerAuthService = new WorkerAuthService(jdbc, passwordEncoder, jwtService, props, ashaWorkerService, choReferralService);
        jwtAuthFilter = new JwtAuthFilter(jwtService, props, workerAuthService, new ObjectMapper());
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        RequestContextHolder.resetRequestAttributes();
    }

    private MockHttpServletResponse runFilter(String method, String path, String bearerToken) throws Exception {
        SecurityContextHolder.clearContext();
        MockHttpServletRequest req = new MockHttpServletRequest(method, path);
        if (bearerToken != null) {
            req.addHeader("Authorization", "Bearer " + bearerToken);
        }
        MockHttpServletResponse res = new MockHttpServletResponse();
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
        FilterChain chain = mock(FilterChain.class);
        jwtAuthFilter.doFilter(req, res, chain);
        return res;
    }

    @Test
    void loginIssuesShortLived30MinAccessJwtWithSessionClaims() throws Exception {
        Map<String, Object> loginRes = workerAuthService.login("ASHA-3210", "Asha@2026", "dev-1");
        String token = (String) loginRes.get("token");
        assertNotNull(token);

        Claims claims = Jwts.parser()
                .verifyWith(io.jsonwebtoken.security.Keys.hmacShaKeyFor(TEST_SECRET.getBytes(StandardCharsets.UTF_8)))
                .build()
                .parseSignedClaims(token)
                .getPayload();

        long ttlSeconds = ChronoUnit.SECONDS.between(claims.getIssuedAt().toInstant(), claims.getExpiration().toInstant());
        assertEquals(30 * 60L, ttlSeconds, "Worker access JWT must expire in 30 minutes, not 30 days");
        assertEquals(1, ((Number) claims.get("tv")).intValue());
        assertEquals(501L, ((Number) claims.get("sid")).longValue());
        assertEquals(Boolean.FALSE, claims.get("mcp"));

        // Valid token populates SecurityContext
        MockHttpServletResponse res = runFilter("GET", "/api/asha/me", token);
        assertEquals(200, res.getStatus());
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void limitlessWorkerJwtWhenExpiryZeroOmitsExpClaimAndStillRevokesServerSide() throws Exception {
        props.setWorkerAccessJwtExpiryMinutes(0);
        Map<String, Object> loginRes = workerAuthService.login("ASHA-3210", "Asha@2026", "dev-limitless");
        String token = (String) loginRes.get("token");
        String refreshToken = (String) loginRes.get("refreshToken");
        assertNotNull(token);

        Claims claims = Jwts.parser()
                .verifyWith(io.jsonwebtoken.security.Keys.hmacShaKeyFor(TEST_SECRET.getBytes(StandardCharsets.UTF_8)))
                .build()
                .parseSignedClaims(token)
                .getPayload();

        assertNull(claims.getExpiration(), "Limitless mobile worker JWT (expiry=0) must omit JWT exp claim");
        assertEquals(1, ((Number) claims.get("tv")).intValue());

        MockHttpServletResponse res = runFilter("GET", "/api/asha/me", token);
        assertEquals(200, res.getStatus());
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());

        // Logout immediately revokes even a limitless JWT via token_version / sid check
        workerAuthService.logout(refreshToken, "+919876543210");
        MockHttpServletResponse afterLogout = runFilter("GET", "/api/asha/me", token);
        assertEquals(401, afterLogout.getStatus());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void logoutWithOrWithoutRefreshTokenImmediatelyRevokesExistingAccessJwt() throws Exception {
        Map<String, Object> loginRes = workerAuthService.login("ASHA-3210", "Asha@2026", "dev-1");
        String accessToken = (String) loginRes.get("token");
        String refreshToken = (String) loginRes.get("refreshToken");

        // Logout with refreshToken revokes session and bumps token_version -> old JWT gets 401 immediately
        workerAuthService.logout(refreshToken, "+919876543210");
        MockHttpServletResponse afterLogout = runFilter("GET", "/api/asha/families", accessToken);
        assertEquals(401, afterLogout.getStatus());
        assertTrue(afterLogout.getContentAsString().contains("Session has expired or been revoked"));
        assertNull(SecurityContextHolder.getContext().getAuthentication());

        // New login works at tv=2; logout WITHOUT refreshToken (subject only) also revokes immediately
        Map<String, Object> login2 = workerAuthService.login("ASHA-3210", "Asha@2026", "dev-1");
        String accessToken2 = (String) login2.get("token");
        assertEquals(2, jwtService.decode(accessToken2).tokenVersion());

        workerAuthService.logout(null, "+919876543210");
        MockHttpServletResponse afterSubjectLogout = runFilter("GET", "/api/asha/me", accessToken2);
        assertEquals(401, afterSubjectLogout.getStatus());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void supervisorPasswordResetAndDeactivationImmediatelyInvalidateActiveJwts() throws Exception {
        Map<String, Object> loginRes = workerAuthService.login("ASHA-3210", "Asha@2026", "dev-1");
        String accessToken = (String) loginRes.get("token");

        // Supervisor/admin reset bumps token_version and sets must_change_password=TRUE
        workerAuthService.adminResetPassword("ASHA-3210", "TempPass99!", "ADMIN", "ADMIN");
        MockHttpServletResponse afterReset = runFilter("GET", "/api/asha/me", accessToken);
        assertEquals(401, afterReset.getStatus());

        // Worker logs in with temporary password -> receives mcp=true token
        Map<String, Object> tempLogin = workerAuthService.login("ASHA-3210", "TempPass99!", "dev-1");
        String tempJwt = (String) tempLogin.get("token");
        assertEquals(Boolean.TRUE, tempLogin.get("mustChangePassword"));
        assertEquals(Boolean.TRUE, jwtService.decode(tempJwt).mustChangePassword());

        // Deactivation immediately invalidates existing JWT even if within 30m window
        workerAuthService.deactivateWorker("ASHA-3210");
        MockHttpServletResponse afterDeactivate = runFilter("POST", "/api/auth/worker/change-password", tempJwt);
        assertEquals(401, afterDeactivate.getStatus());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void mustChangePasswordRejectsDataRoutesWith403AndChangePasswordIssuesClearedJwt() throws Exception {
        dbMustChangePassword.set(true);
        Map<String, Object> tempLogin = workerAuthService.login("ASHA-3210", "Asha@2026", "dev-1");
        String tempJwt = (String) tempLogin.get("token");

        // Blocked on data/sync routes with exact JSON contract
        for (String blockedPath : List.of("/api/asha/me", "/api/asha/families", "/api/sync/upload", "/api/followups")) {
            MockHttpServletResponse blockedRes = runFilter("GET", blockedPath, tempJwt);
            assertEquals(403, blockedRes.getStatus(), blockedPath + " must return 403 when mustChangePassword=true");
            String body = blockedRes.getContentAsString();
            assertTrue(body.contains("\"error\":\"PASSWORD_CHANGE_REQUIRED\""), body);
            assertTrue(body.contains("Temporary password active. Change your password before accessing application data."), body);
            assertNull(SecurityContextHolder.getContext().getAuthentication());
        }

        // Allowed on change-password, refresh, logout
        for (String allowedPath : List.of("/api/auth/worker/change-password", "/api/auth/worker/refresh", "/api/auth/worker/logout")) {
            MockHttpServletResponse allowedRes = runFilter("POST", allowedPath, tempJwt);
            assertEquals(200, allowedRes.getStatus(), allowedPath + " must be permitted during password change");
            assertNotNull(SecurityContextHolder.getContext().getAuthentication());
        }

        // Changing password clears mustChangePassword, bumps token_version, revokes old JWT, issues fresh mcp=false JWT
        Map<String, Object> changed = workerAuthService.changePassword("+919876543210", "Asha@2026", "StrongPass#2026", "dev-1");
        assertEquals(Boolean.FALSE, changed.get("mustChangePassword"));
        String freshJwt = (String) changed.get("token");
        JwtService.DecodedToken freshDecoded = jwtService.decode(freshJwt);
        assertNotNull(freshDecoded);
        assertEquals(Boolean.FALSE, freshDecoded.mustChangePassword());
        assertEquals(2, freshDecoded.tokenVersion());

        // Old temp JWT is now 401
        MockHttpServletResponse oldAfterChange = runFilter("GET", "/api/asha/me", tempJwt);
        assertEquals(401, oldAfterChange.getStatus());

        // Fresh JWT accesses data routes cleanly
        MockHttpServletResponse freshRes = runFilter("GET", "/api/asha/families", freshJwt);
        assertEquals(200, freshRes.getStatus());
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void legacyWorkerTokenWithoutTokenVersionIsRejectedByDbSessionValidation() throws Exception {
        @SuppressWarnings("deprecation")
        String legacyToken = jwtService.generateWorkerToken("+919876543210", JwtService.ASHA_ROLE);
        MockHttpServletResponse res = runFilter("GET", "/api/asha/me", legacyToken);
        assertEquals(401, res.getStatus());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }
}
