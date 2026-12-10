package com.qdischarge.clinicqueue.mbmc.controller;

import com.qdischarge.clinicqueue.mbmc.security.MbmcAccessService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcPermission;
import com.qdischarge.clinicqueue.mbmc.security.MbmcRole;
import com.qdischarge.clinicqueue.mbmc.service.MbmcAuditService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSchemaService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSeedService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Organisation hierarchy, MBMC facilities, service areas, buildings, staff user accounts,
 * audit event viewer, and configurable system settings.
 */
@RestController
@RequestMapping("/api/mbmc")
@RequiredArgsConstructor
public class MbmcOrgAndUserController {

    private final NamedParameterJdbcTemplate jdbc;
    private final MbmcAccessService accessService;
    private final MbmcAuditService auditService;
    private final MbmcSchemaService schemaService;
    private final MbmcSeedService seedService;
    private final PasswordEncoder passwordEncoder;

    private void init() {
        schemaService.ensureSchema();
        seedService.ensureBaselineData();
    }

    // -------------------------------------------------------------------------
    // Organisation Units & Facilities
    // -------------------------------------------------------------------------

    @GetMapping("/org/tree")
    public ResponseEntity<Map<String, Object>> orgTree() {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.OVERVIEW_VIEW);
        List<Map<String, Object>> units = jdbc.queryForList(
                "SELECT id, unit_type AS \"unitType\", name, official_code AS \"officialCode\", parent_id AS \"parentId\", " +
                "is_active AS \"isActive\", effective_from AS \"effectiveFrom\", effective_to AS \"effectiveTo\", notes " +
                "FROM clinicqueue.mbmc_org_units ORDER BY id",
                Map.of());

        StringBuilder facSql = new StringBuilder(
                "SELECT f.id, f.facility_type AS \"facilityType\", f.name, f.code, f.org_unit_id AS \"orgUnitId\", " +
                "f.address, f.contact_phone AS \"contactPhone\", f.officer_in_charge AS \"officerInCharge\", " +
                "f.latitude, f.longitude, f.status, f.source_note AS \"sourceNote\", f.effective_from AS \"effectiveFrom\", " +
                "(SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE w.facility_id = f.id AND (w.is_active IS NULL OR w.is_active = TRUE)) AS \"ashaCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_service_areas s WHERE s.facility_id = f.id) AS \"areaCount\" " +
                "FROM clinicqueue.mbmc_facilities f WHERE 1=1");
        MapSqlParameterSource facParams = new MapSqlParameterSource();
        Integer scopedFac = accessService.resolveFacilityScope(p, null);
        if (scopedFac != null) {
            facSql.append(" AND f.id = :fid");
            facParams.addValue("fid", scopedFac);
        }
        facSql.append(" ORDER BY f.facility_type, f.name");
        List<Map<String, Object>> facilities = jdbc.queryForList(facSql.toString(), facParams);

        List<Map<String, Object>> areas = jdbc.queryForList(
                "SELECT s.id, s.facility_id AS \"facilityId\", s.org_unit_id AS \"orgUnitId\", s.area_type AS \"areaType\", " +
                "s.name, s.assigned_asha_phone AS \"assignedAshaPhone\", s.status " +
                "FROM clinicqueue.mbmc_service_areas s " +
                (scopedFac != null ? "WHERE s.facility_id = :fid " : "") +
                "ORDER BY s.name",
                facParams);
        if (!p.can(MbmcPermission.ASHA_VIEW)) {
            areas = areas.stream().map(a -> {
                Map<String, Object> copy = new LinkedHashMap<>(a);
                copy.put("assignedAshaPhone", MbmcAccessService.maskPhone(str(a.get("assignedAshaPhone"))));
                return copy;
            }).toList();
        }

        return ResponseEntity.ok(Map.of(
                "units", units,
                "facilities", facilities,
                "serviceAreas", areas
        ));
    }

    @PostMapping("/org/units")
    public ResponseEntity<Map<String, Object>> createOrgUnit(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ORG_MANAGE);
        String name = str(body.get("name"));
        String unitType = str(body.get("unitType"));
        if (name == null || unitType == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "unitType and name are required");
        }
        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_org_units (unit_type, name, official_code, parent_id, notes, effective_from, created_by, updated_by) " +
                "VALUES (:type, :name, :code, :pid, :notes, :eff, :actor, :actor) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("type", unitType.toUpperCase())
                        .addValue("name", name)
                        .addValue("code", str(body.get("officialCode")))
                        .addValue("pid", intOrNull(body.get("parentId")))
                        .addValue("notes", str(body.get("notes")))
                        .addValue("eff", dateOrToday(body.get("effectiveFrom")))
                        .addValue("actor", p.actorId()),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "ORG_UNIT_CREATED", "ORG_UNIT",
                String.valueOf(id), null, name + " (" + unitType + ")", str(body.get("notes")), "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    @PostMapping("/org/facilities")
    public ResponseEntity<Map<String, Object>> createFacility(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ORG_MANAGE);
        String name = str(body.get("name"));
        String facilityType = str(body.get("facilityType"));
        if (name == null || facilityType == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "facilityType and name are required");
        }
        String code = str(body.get("code"));
        if (code != null) {
            Integer dup = jdbc.queryForObject("SELECT COUNT(*) FROM clinicqueue.mbmc_facilities WHERE LOWER(code) = LOWER(:c)",
                    new MapSqlParameterSource("c", code), Integer.class);
            if (dup != null && dup > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Facility code already exists");
            }
        }
        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_facilities (facility_type, name, code, org_unit_id, address, contact_phone, officer_in_charge, source_note, effective_from, created_by, updated_by) " +
                "VALUES (:type, :name, :code, :oid, :addr, :phone, :oic, :note, :eff, :actor, :actor) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("type", facilityType.toUpperCase())
                        .addValue("name", name)
                        .addValue("code", code)
                        .addValue("oid", intOrNull(body.get("orgUnitId")))
                        .addValue("addr", str(body.get("address")))
                        .addValue("phone", str(body.get("contactPhone")))
                        .addValue("oic", str(body.get("officerInCharge")))
                        .addValue("note", str(body.get("sourceNote")))
                        .addValue("eff", dateOrToday(body.get("effectiveFrom")))
                        .addValue("actor", p.actorId()),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "FACILITY_CREATED", "FACILITY",
                String.valueOf(id), null, name + " (" + facilityType + ")", str(body.get("sourceNote")), "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    @PatchMapping("/org/facilities/{id}/status")
    public ResponseEntity<Map<String, Object>> toggleFacilityStatus(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ORG_MANAGE);
        String status = str(body.get("status"));
        if (status == null || (!"ACTIVE".equalsIgnoreCase(status) && !"INACTIVE".equalsIgnoreCase(status))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status must be ACTIVE or INACTIVE");
        }
        int updated = jdbc.update(
                "UPDATE clinicqueue.mbmc_facilities SET status = :st, updated_by = :actor, updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("st", status.toUpperCase()).addValue("actor", p.actorId()).addValue("id", id));
        if (updated == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Facility not found");
        auditService.record(p.actorId(), p.mbmcRole().name(), "FACILITY_STATUS_CHANGED", "FACILITY",
                String.valueOf(id), null, status.toUpperCase(), str(body.get("reason")), "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    @PostMapping("/org/service-areas")
    public ResponseEntity<Map<String, Object>> createServiceArea(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ORG_MANAGE);
        String name = str(body.get("name"));
        Integer facilityId = intOrNull(body.get("facilityId"));
        if (name == null || facilityId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "name and facilityId are required");
        }
        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_service_areas (facility_id, org_unit_id, area_type, name, assigned_asha_phone) " +
                "VALUES (:fid, :oid, :type, :name, :asha) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("fid", facilityId)
                        .addValue("oid", intOrNull(body.get("orgUnitId")))
                        .addValue("type", str(body.get("areaType")) != null ? str(body.get("areaType")).toUpperCase() : "LOCALITY")
                        .addValue("name", name)
                        .addValue("asha", str(body.get("assignedAshaPhone"))),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "SERVICE_AREA_CREATED", "SERVICE_AREA",
                String.valueOf(id), null, name, null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    // -------------------------------------------------------------------------
    // User & Role Management
    // -------------------------------------------------------------------------

    @GetMapping("/users/roles")
    public ResponseEntity<List<Map<String, Object>>> listRoles() {
        init();
        accessService.require(MbmcPermission.USER_VIEW);
        return ResponseEntity.ok(Arrays.stream(MbmcRole.values()).map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("role", r.name());
            m.put("displayName", r.getDisplayName());
            m.put("departmentWideByDefault", r.isDepartmentWideByDefault());
            m.put("permissions", r.getPermissions().stream().map(Enum::name).sorted().toList());
            return m;
        }).toList());
    }

    @GetMapping("/users")
    public ResponseEntity<List<Map<String, Object>>> listUsers(
            @RequestParam(required = false) String role,
            @RequestParam(required = false) Boolean active) {
        init();
        accessService.require(MbmcPermission.USER_VIEW);
        StringBuilder sql = new StringBuilder(
                "SELECT u.id, u.username, u.full_name AS \"fullName\", u.employee_code AS \"employeeCode\", " +
                "u.phone, u.email, u.role, u.facility_id AS \"facilityId\", f.name AS \"facilityName\", " +
                "u.org_unit_id AS \"orgUnitId\", o.name AS \"orgUnitName\", u.is_active AS \"isActive\", " +
                "u.mfa_enabled AS \"mfaEnabled\", u.last_login_at AS \"lastLoginAt\", u.created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_staff_users u " +
                "LEFT JOIN clinicqueue.mbmc_facilities f ON f.id = u.facility_id " +
                "LEFT JOIN clinicqueue.mbmc_org_units o ON o.id = u.org_unit_id WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (role != null && !role.isBlank()) {
            sql.append(" AND u.role = :role");
            params.addValue("role", role.trim().toUpperCase());
        }
        if (active != null) {
            sql.append(" AND u.is_active = :active");
            params.addValue("active", active);
        }
        sql.append(" ORDER BY u.id DESC");
        return ResponseEntity.ok(jdbc.queryForList(sql.toString(), params));
    }

    @PostMapping("/users")
    public ResponseEntity<Map<String, Object>> createUser(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.USER_MANAGE);
        String username = str(body.get("username"));
        String fullName = str(body.get("fullName"));
        String password = str(body.get("password"));
        MbmcRole targetRole = MbmcRole.parseOrNull(str(body.get("role")));
        if (username == null || fullName == null || password == null || password.length() < 8 || targetRole == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "username, fullName, valid role, and password (min 8 chars) are required");
        }
        Integer exists = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.mbmc_staff_users WHERE LOWER(username) = LOWER(:u)",
                new MapSqlParameterSource("u", username), Integer.class);
        if (exists != null && exists > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username already exists");
        }

        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_staff_users (username, full_name, employee_code, phone, email, password_hash, role, facility_id, org_unit_id, mfa_enabled, created_by) " +
                "VALUES (:u, :name, :emp, :phone, :email, :hash, :role, :fid, :oid, :mfa, :actor) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("u", username)
                        .addValue("name", fullName)
                        .addValue("emp", str(body.get("employeeCode")))
                        .addValue("phone", str(body.get("phone")))
                        .addValue("email", str(body.get("email")))
                        .addValue("hash", passwordEncoder.encode(password))
                        .addValue("role", targetRole.name())
                        .addValue("fid", intOrNull(body.get("facilityId")))
                        .addValue("oid", intOrNull(body.get("orgUnitId")))
                        .addValue("mfa", Boolean.TRUE.equals(body.get("mfaEnabled")))
                        .addValue("actor", p.actorId()),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "USER_CREATED", "STAFF_USER",
                String.valueOf(id), null, username + " role=" + targetRole.name(), null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    @PatchMapping("/users/{id}")
    public ResponseEntity<Map<String, Object>> updateUser(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.USER_MANAGE);
        List<Map<String, Object>> existing = jdbc.queryForList(
                "SELECT username, role, facility_id, is_active FROM clinicqueue.mbmc_staff_users WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (existing.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found");

        StringBuilder upd = new StringBuilder("UPDATE clinicqueue.mbmc_staff_users SET updated_at = NOW()");
        MapSqlParameterSource params = new MapSqlParameterSource("id", id);

        if (body.containsKey("isActive")) {
            upd.append(", is_active = :active");
            params.addValue("active", Boolean.TRUE.equals(body.get("isActive")));
        }
        if (body.containsKey("role") && str(body.get("role")) != null) {
            MbmcRole newRole = MbmcRole.parseOrNull(str(body.get("role")));
            if (newRole == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid role");
            upd.append(", role = :role");
            params.addValue("role", newRole.name());
        }
        if (body.containsKey("facilityId")) {
            upd.append(", facility_id = :fid");
            params.addValue("fid", intOrNull(body.get("facilityId")));
        }
        if (body.containsKey("orgUnitId")) {
            upd.append(", org_unit_id = :oid");
            params.addValue("oid", intOrNull(body.get("orgUnitId")));
        }
        if (body.containsKey("newPassword") && str(body.get("newPassword")) != null) {
            String np = str(body.get("newPassword"));
            if (np.length() < 8) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password min 8 chars");
            upd.append(", password_hash = :hash");
            params.addValue("hash", passwordEncoder.encode(np));
        }
        upd.append(" WHERE id = :id");
        jdbc.update(upd.toString(), params);

        auditService.record(p.actorId(), p.mbmcRole().name(), "USER_UPDATED", "STAFF_USER",
                String.valueOf(id), existing.get(0).toString(), body.keySet().toString(), str(body.get("reason")), "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    // -------------------------------------------------------------------------
    // Audit Logs & System Settings
    // -------------------------------------------------------------------------

    @GetMapping("/audit")
    public ResponseEntity<List<Map<String, Object>>> auditEvents(
            @RequestParam(required = false) String actor,
            @RequestParam(required = false) String action,
            @RequestParam(required = false) String entityType,
            @RequestParam(defaultValue = "200") int limit) {
        init();
        accessService.require(MbmcPermission.AUDIT_VIEW);
        return ResponseEntity.ok(auditService.list(actor, action, entityType, limit));
    }

    @GetMapping("/settings")
    public ResponseEntity<Map<String, Object>> getSettings() {
        init();
        accessService.require(MbmcPermission.SETTINGS_VIEW);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT setting_key AS \"settingKey\", value_json::text AS \"valueJson\", updated_by AS \"updatedBy\", updated_at AS \"updatedAt\" " +
                "FROM clinicqueue.mbmc_system_settings ORDER BY setting_key",
                Map.of());
        return ResponseEntity.ok(Map.of("settings", rows));
    }

    @PutMapping("/settings/{key}")
    public ResponseEntity<Map<String, Object>> updateSetting(@PathVariable String key, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.SETTINGS_MANAGE);
        String json = str(body.get("valueJson"));
        if (json == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "valueJson required");
        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_system_settings (setting_key, value_json, updated_by, updated_at) " +
                "VALUES (:k, CAST(:v AS jsonb), :actor, NOW()) " +
                "ON CONFLICT (setting_key) DO UPDATE SET value_json = CAST(:v AS jsonb), updated_by = :actor, updated_at = NOW()",
                new MapSqlParameterSource("k", key.trim()).addValue("v", json).addValue("actor", p.actorId()));
        auditService.record(p.actorId(), p.mbmcRole().name(), "SETTINGS_UPDATED", "SETTING",
                key, null, json, str(body.get("reason")), "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }

    private static Integer intOrNull(Object o) {
        if (o instanceof Number n) return n.intValue();
        if (o == null) return null;
        try {
            String s = o.toString().trim();
            return s.isEmpty() ? null : Integer.parseInt(s);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static LocalDate dateOrToday(Object o) {
        String s = str(o);
        if (s == null) return LocalDate.now();
        return LocalDate.parse(s);
    }
}
