package com.qdischarge.clinicqueue.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.qdischarge.clinicqueue.asha.service.WorkerAuthService;
import com.qdischarge.clinicqueue.config.AppProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.lang.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Parses "Authorization: Bearer <jwt>" and, if valid, populates the
 * SecurityContext with a ROLE_ADMIN / ROLE_PATIENT / ROLE_DOCTOR / ROLE_ASHA /
 * ROLE_ANM / ROLE_CHO authentication (see JwtService). Field workers authenticate
 * via Worker ID + password; for worker JWTs, DB session state (token_version,
 * is_active, refresh-session revocation) and must_change_password are enforced
 * on every request. The X-ASHA-Phone header is honoured as identity solely when
 * app.allow-header-identity=true (local development).
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {

    private static final Set<String> PASSWORD_CHANGE_ALLOWED_PATHS = Set.of(
            "/api/auth/worker/change-password",
            "/api/auth/worker/refresh",
            "/api/auth/worker/logout"
    );

    private static final Set<String> PUBLIC_WORKER_AUTH_PATHS = Set.of(
            "/api/auth/worker/login",
            "/api/auth/worker/refresh",
            "/api/auth/worker/forgot-password"
    );

    private final JwtService jwtService;
    private final AppProperties appProperties;
    private final WorkerAuthService workerAuthService;
    private final ObjectMapper objectMapper;

    public JwtAuthFilter(JwtService jwtService, AppProperties appProperties) {
        this(jwtService, appProperties, null, null);
    }

    @Autowired
    public JwtAuthFilter(
            JwtService jwtService,
            AppProperties appProperties,
            @Autowired(required = false) WorkerAuthService workerAuthService,
            @Autowired(required = false) ObjectMapper objectMapper) {
        this.jwtService = jwtService;
        this.appProperties = appProperties;
        this.workerAuthService = workerAuthService;
        this.objectMapper = objectMapper;
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) return a;
        if (b != null && !b.isBlank()) return b;
        return null;
    }

    private static String extractPath(HttpServletRequest request) {
        String uri = request.getRequestURI();
        if (uri == null) return "";
        String ctx = request.getContextPath();
        if (ctx != null && !ctx.isEmpty() && uri.startsWith(ctx)) {
            uri = uri.substring(ctx.length());
        }
        return uri;
    }

    private void writeJsonError(HttpServletResponse response, int status, String errorCode, String message) throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", false);
        if (errorCode != null) {
            body.put("error", errorCode);
        }
        body.put("message", message);
        if (objectMapper != null) {
            objectMapper.writeValue(response.getWriter(), body);
        } else {
            String escapedMsg = message.replace("\\", "\\\\").replace("\"", "\\\"");
            String errPart = errorCode != null ? "\"error\":\"" + errorCode + "\"," : "";
            response.getWriter().write("{\"success\":false," + errPart + "\"message\":\"" + escapedMsg + "\"}");
        }
    }

    @Override
    protected void doFilterInternal(@NonNull HttpServletRequest request,
                                     @NonNull HttpServletResponse response,
                                     @NonNull FilterChain filterChain) throws ServletException, IOException {
        String authHeader = request.getHeader(HttpHeaders.AUTHORIZATION);

        if (authHeader != null && authHeader.startsWith("Bearer ")) {
            String token = authHeader.substring(7);
            JwtService.DecodedToken decoded = jwtService.decode(token);
            if (decoded != null) {
                String path = extractPath(request);
                if (JwtService.isWorkerRole(decoded.role())) {
                    boolean mustChangePassword = Boolean.TRUE.equals(decoded.mustChangePassword());
                    if (workerAuthService != null) {
                        WorkerAuthService.SessionValidationResult validation = workerAuthService.validateSession(decoded);
                        if (validation != null) {
                            if (!validation.valid()) {
                                SecurityContextHolder.clearContext();
                                if (PUBLIC_WORKER_AUTH_PATHS.contains(path)) {
                                    filterChain.doFilter(request, response);
                                    return;
                                }
                                writeJsonError(
                                        response,
                                        HttpServletResponse.SC_UNAUTHORIZED,
                                        "SESSION_REVOKED",
                                        "Session has expired or been revoked. Please sign in again.");
                                return;
                            }
                            mustChangePassword = mustChangePassword || validation.mustChangePassword();
                        }
                    }

                    if (mustChangePassword && !PASSWORD_CHANGE_ALLOWED_PATHS.contains(path)) {
                        SecurityContextHolder.clearContext();
                        writeJsonError(
                                response,
                                HttpServletResponse.SC_FORBIDDEN,
                                "PASSWORD_CHANGE_REQUIRED",
                                "Temporary password active. Change your password before accessing application data.");
                        return;
                    }
                }

                java.util.List<SimpleGrantedAuthority> authorities = new java.util.ArrayList<>();
                authorities.add(new SimpleGrantedAuthority("ROLE_" + decoded.role()));
                if (JwtService.MBMC_STAFF_ROLE.equals(decoded.role()) && decoded.mbmcRole() != null) {
                    authorities.add(new SimpleGrantedAuthority("ROLE_MBMC_" + decoded.mbmcRole()));
                }
                var authentication = new UsernamePasswordAuthenticationToken(
                        decoded.subject(), null, authorities);
                authentication.setDetails(decoded);
                SecurityContextHolder.getContext().setAuthentication(authentication);
            }
        } else if (appProperties.isAllowHeaderIdentity()) {
            // LOCAL DEVELOPMENT ONLY (app.allow-header-identity=true): accept X-ASHA-Phone /
            // X-ANM-Phone as identity without a token. Optional X-Worker-Role picks ASHA/ANM/CHO.
            // In production this branch is disabled and identity comes only from the OTP JWT.
            String phone = firstNonBlank(request.getHeader("X-ASHA-Phone"), request.getHeader("X-ANM-Phone"));
            if (phone != null) {
                String cleanPhone = com.qdischarge.clinicqueue.util.PhoneNormalizer.normalize(phone);
                String requestedRole = request.getHeader("X-Worker-Role");
                String role = requestedRole != null && JwtService.isWorkerRole(requestedRole.trim().toUpperCase())
                        ? requestedRole.trim().toUpperCase() : JwtService.ASHA_ROLE;
                JwtService.DecodedToken devToken = new JwtService.DecodedToken(cleanPhone, role, null);
                var authentication = new UsernamePasswordAuthenticationToken(
                        cleanPhone, null, List.of(new SimpleGrantedAuthority("ROLE_" + role)));
                authentication.setDetails(devToken);
                SecurityContextHolder.getContext().setAuthentication(authentication);
            }
        }

        filterChain.doFilter(request, response);
    }
}
