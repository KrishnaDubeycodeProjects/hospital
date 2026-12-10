package com.qdischarge.clinicqueue.mbmc.controller;

import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.mbmc.security.MbmcAccessService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcPermission;
import com.qdischarge.clinicqueue.mbmc.security.MbmcRole;
import com.qdischarge.clinicqueue.mbmc.service.MbmcAuditService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSchemaService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSeedService;
import com.qdischarge.clinicqueue.security.AdminAuthService;
import com.qdischarge.clinicqueue.security.JwtService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Authentication and session introspection for the MBMC Public Health Administrative Panel.
 * Supports MBMC staff accounts (BCrypt password), bootstrap ADMIN credentials, and OTP-verified CHO/ANM tokens.
 */
@RestController
@RequestMapping("/api/mbmc/auth")
@RequiredArgsConstructor
public class MbmcAuthController {

    private final NamedParameterJdbcTemplate jdbc;
    private final PasswordEncoder passwordEncoder;
    private final AdminAuthService adminAuthService;
    private final JwtService jwtService;
    private final MbmcAccessService accessService;
    private final MbmcAuditService auditService;
    private final MbmcSchemaService schemaService;
    private final MbmcSeedService seedService;
    private final AppProperties appProperties;

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody Map<String, String> body) {
        schemaService.ensureSchema();
        seedService.ensureBaselineData();
        String username = body != null && body.get("username") != null ? body.get("username").trim() : "";
        String password = body != null ? body.get("password") : "";
        if (username.isEmpty() || password == null || password.isBlank()) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("success", false, "message", "Username and password are required."));
        }

        // 1. Check MBMC staff users table
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT u.id, u.username, u.full_name, u.employee_code, u.password_hash, u.role, u.facility_id, u.org_unit_id, u.is_active, " +
                "f.name AS facility_name " +
                "FROM clinicqueue.mbmc_staff_users u " +
                "LEFT JOIN clinicqueue.mbmc_facilities f ON f.id = u.facility_id " +
                "WHERE LOWER(u.username) = LOWER(:u) LIMIT 1",
                new MapSqlParameterSource("u", username));

        if (!rows.isEmpty()) {
            Map<String, Object> u = rows.get(0);
            boolean active = Boolean.TRUE.equals(u.get("is_active"));
            String hash = (String) u.get("password_hash");
            if (!active) {
                auditService.record(username, String.valueOf(u.get("role")), "LOGIN_BLOCKED_INACTIVE", "STAFF_USER",
                        String.valueOf(u.get("id")), null, null, "Account deactivated", "WEB_ADMIN");
                return ResponseEntity.status(HttpStatus.FORBIDDEN)
                        .body(Map.of("success", false, "message", "Account is deactivated. Contact System Administrator."));
            }
            if (hash == null || !passwordEncoder.matches(password, hash)) {
                auditService.record(username, String.valueOf(u.get("role")), "LOGIN_FAILED", "STAFF_USER",
                        String.valueOf(u.get("id")), null, null, "Invalid credentials", "WEB_ADMIN");
                return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body(Map.of("success", false, "message", "Invalid username or password."));
            }
            Integer staffId = ((Number) u.get("id")).intValue();
            Integer facId = u.get("facility_id") instanceof Number n ? n.intValue() : null;
            Integer orgId = u.get("org_unit_id") instanceof Number n ? n.intValue() : null;
            String roleStr = String.valueOf(u.get("role"));
            MbmcRole mbmcRole = MbmcRole.parseOrNull(roleStr);
            if (mbmcRole == null) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN)
                        .body(Map.of("success", false, "message", "Invalid role configuration."));
            }

            jdbc.update("UPDATE clinicqueue.mbmc_staff_users SET last_login_at = NOW() WHERE id = :id",
                    new MapSqlParameterSource("id", staffId));
            String token = jwtService.generateMbmcStaffToken(
                    String.valueOf(u.get("username")), mbmcRole.name(), staffId, facId, orgId);
            auditService.record(String.valueOf(u.get("username")), mbmcRole.name(), "LOGIN_SUCCESS",
                    "STAFF_USER", String.valueOf(staffId), null, "Signed in", null, "WEB_ADMIN");

            Map<String, Object> userDto = new LinkedHashMap<>();
            userDto.put("id", staffId);
            userDto.put("username", u.get("username"));
            userDto.put("fullName", u.get("full_name"));
            userDto.put("employeeCode", u.get("employee_code"));
            userDto.put("mbmcRole", mbmcRole.name());
            userDto.put("roleLabel", mbmcRole.getDisplayName());
            userDto.put("facilityId", facId);
            userDto.put("facilityName", u.get("facility_name"));
            userDto.put("orgUnitId", orgId);
            userDto.put("departmentWide", mbmcRole.isDepartmentWideByDefault() && facId == null);
            userDto.put("permissions", mbmcRole.getPermissions().stream().map(Enum::name).sorted().toList());

            return ResponseEntity.ok(Map.of("success", true, "token", token, "user", userDto));
        }

        // 2. Fallback to bootstrap ADMIN credentials (preserves existing admin login)
        if (adminAuthService.authenticate(username, password)) {
            String token = jwtService.generateAdminToken(username);
            auditService.record(username, "DEPT_ADMIN", "LOGIN_SUCCESS", "ADMIN", username, null, "Bootstrap admin login", null, "WEB_ADMIN");
            Map<String, Object> userDto = new LinkedHashMap<>();
            userDto.put("username", username);
            userDto.put("fullName", "MBMC Department Administrator");
            userDto.put("mbmcRole", MbmcRole.DEPT_ADMIN.name());
            userDto.put("roleLabel", MbmcRole.DEPT_ADMIN.getDisplayName());
            userDto.put("facilityName", null);
            userDto.put("departmentWide", true);
            userDto.put("permissions", MbmcRole.DEPT_ADMIN.getPermissions().stream().map(Enum::name).sorted().toList());
            return ResponseEntity.ok(Map.of("success", true, "token", token, "user", userDto));
        }

        auditService.record(username, "UNKNOWN", "LOGIN_FAILED", "STAFF_USER", username, null, null, "Unknown user or bad password", "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(Map.of("success", false, "message", "Invalid username or password."));
    }

    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me() {
        schemaService.ensureSchema();
        seedService.ensureBaselineData();
        MbmcAccessService.MbmcPrincipal p = accessService.requirePrincipal();

        String fullName = p.actorId();
        Integer staffId = null;
        String facilityName = null;
        if (JwtService.MBMC_STAFF_ROLE.equals(p.rawJwtRole())) {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT u.id, u.full_name, f.name AS facility_name " +
                    "FROM clinicqueue.mbmc_staff_users u " +
                    "LEFT JOIN clinicqueue.mbmc_facilities f ON f.id = u.facility_id " +
                    "WHERE LOWER(u.username) = LOWER(:u) LIMIT 1",
                    new MapSqlParameterSource("u", p.actorId()));
            if (!rows.isEmpty()) {
                staffId = ((Number) rows.get(0).get("id")).intValue();
                fullName = String.valueOf(rows.get(0).get("full_name"));
                if (rows.get(0).get("facility_name") != null) {
                    facilityName = String.valueOf(rows.get(0).get("facility_name"));
                }
            }
        } else if (JwtService.ADMIN_ROLE.equals(p.rawJwtRole())) {
            fullName = "MBMC Department Administrator";
        }
        if (facilityName == null && p.facilityId() != null) {
            try {
                List<Map<String, Object>> facs = jdbc.queryForList(
                        "SELECT name FROM clinicqueue.mbmc_facilities WHERE id = :fid LIMIT 1",
                        new MapSqlParameterSource("fid", p.facilityId()));
                if (!facs.isEmpty() && facs.get(0).get("name") != null) {
                    facilityName = String.valueOf(facs.get(0).get("name"));
                }
            } catch (Exception ignored) {}
        }

        Map<String, Object> userDto = new LinkedHashMap<>();
        userDto.put("id", staffId);
        userDto.put("username", p.actorId());
        userDto.put("fullName", fullName);
        userDto.put("mbmcRole", p.mbmcRole().name());
        userDto.put("roleLabel", p.mbmcRole().getDisplayName());
        userDto.put("facilityId", p.facilityId());
        userDto.put("facilityName", facilityName);
        userDto.put("orgUnitId", p.orgUnitId());
        userDto.put("sectorPhone", p.sectorPhone());
        userDto.put("departmentWide", p.departmentWide());
        userDto.put("permissions", p.mbmcRole().getPermissions().stream().map(MbmcPermission::name).sorted().toList());
        userDto.put("demoMode", appProperties.isDemoMode());
        return ResponseEntity.ok(Map.of("success", true, "user", userDto));
    }
}
