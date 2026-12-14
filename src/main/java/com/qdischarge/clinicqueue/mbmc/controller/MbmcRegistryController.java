package com.qdischarge.clinicqueue.mbmc.controller;

import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcAccessService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcPermission;
import com.qdischarge.clinicqueue.mbmc.service.MbmcAuditService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSchemaService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSeedService;
import com.qdischarge.clinicqueue.util.PhoneNormalizer;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.*;

/**
 * ASHA Worker Management, Household/Building Hierarchy, and Beneficiary Registry APIs.
 * Enforces server-side RBAC, facility/sector scoping, field masking, and audit logging.
 */
@RestController
@RequestMapping("/api/mbmc")
@RequiredArgsConstructor
public class MbmcRegistryController {

    private final NamedParameterJdbcTemplate jdbc;
    private final MbmcAccessService accessService;
    private final MbmcAuditService auditService;
    private final MbmcSchemaService schemaService;
    private final MbmcSeedService seedService;

    private static final String D10 = "RIGHT(regexp_replace(COALESCE(%s, ''), '[^0-9]', '', 'g'), 10)";

    private static String d10(String col) {
        return String.format(D10, col);
    }

    private void init() {
        schemaService.ensureSchema();
        seedService.ensureBaselineData();
    }

    private void appendWorkerScope(StringBuilder sql, MapSqlParameterSource params,
                                   MbmcAccessService.MbmcPrincipal p, Integer requestedFac, String alias) {
        Integer facId = accessService.resolveFacilityScope(p, requestedFac);
        if (facId != null) {
            sql.append(" AND ").append(alias).append(".facility_id = :facId");
            params.addValue("facId", facId);
        }
        if (!p.departmentWide() && p.sectorPhone() != null && p.facilityId() == null) {
            String c10 = ChoReferralService.lastTenDigits(p.sectorPhone());
            sql.append(" AND (").append(d10(alias + ".anm_phone")).append(" = :cho10 OR ")
               .append(d10(alias + ".supervisor_phone")).append(" = :cho10 OR ")
               .append(d10(alias + ".anm_phone")).append(" IN (SELECT ").append(d10("b.phone"))
               .append(" FROM clinicqueue.asha_workers b WHERE ").append(d10("b.anm_phone")).append(" = :cho10))");
            params.addValue("cho10", c10);
        }
    }

    // -------------------------------------------------------------------------
    // ASHA Worker Management
    // -------------------------------------------------------------------------

    @GetMapping("/ashas")
    public ResponseEntity<List<Map<String, Object>>> listAshas(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String search) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASHA_VIEW);
        StringBuilder sql = new StringBuilder(
                "SELECT w.id, w.phone, w.name, w.employee_code AS \"employeeCode\", w.village_name AS \"villageName\", " +
                "w.block_name AS \"blockName\", w.district_name AS \"districtName\", w.anm_phone AS \"anmPhone\", " +
                "w.supervisor_phone AS \"supervisorPhone\", w.facility_id AS \"facilityId\", f.name AS \"facilityName\", " +
                "UPPER(COALESCE(w.role, 'ASHA')) AS role, COALESCE(w.is_active, TRUE) AS \"isActive\", " +
                "COALESCE(w.availability_status, 'ACTIVE') AS \"availabilityStatus\", " +
                "w.joining_date AS \"joiningDate\", " +
                "w.coverage_area AS \"coverageArea\", w.preferred_language AS \"preferredLanguage\" " +
                "FROM clinicqueue.asha_workers w " +
                "LEFT JOIN clinicqueue.mbmc_facilities f ON f.id = w.facility_id WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource();
        appendWorkerScope(sql, params, p, facilityId, "w");
        if (status != null && !status.isBlank()) {
            sql.append(" AND UPPER(COALESCE(w.availability_status, 'ACTIVE')) = UPPER(:av)");
            params.addValue("av", status.trim());
        }
        if (search != null && !search.isBlank()) {
            sql.append(" AND (LOWER(w.name) LIKE LOWER(:q) OR w.phone LIKE :q OR LOWER(COALESCE(w.employee_code,'')) LIKE LOWER(:q) OR LOWER(COALESCE(w.village_name,'')) LIKE LOWER(:q))");
            params.addValue("q", "%" + search.trim() + "%");
        }
        sql.append(" ORDER BY w.name");
        List<Map<String, Object>> baseRows = jdbc.queryForList(sql.toString(), params);
        if (baseRows.isEmpty()) {
            return ResponseEntity.ok(baseRows);
        }

        // Batch-aggregate attendance, households, assignments, and visits once across indexed columns (zero N*5 correlated scans)
        Map<String, String> attByP10 = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT asha_worker_phone AS phone, status FROM clinicqueue.worker_attendance " +
                "WHERE attendance_date = CURRENT_DATE ORDER BY marked_at DESC", Map.of())) {
            String k = digits10(str(r.get("phone")));
            if (!k.isEmpty()) attByP10.putIfAbsent(k, Optional.ofNullable(str(r.get("status"))).orElse("NOT_MARKED"));
        }

        Map<String, Long> famByP10 = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT asha_worker_phone AS phone, COUNT(*) AS cnt FROM clinicqueue.family_units " +
                "WHERE (is_deleted IS NULL OR is_deleted = FALSE) AND asha_worker_phone IS NOT NULL GROUP BY asha_worker_phone", Map.of())) {
            String k = digits10(str(r.get("phone")));
            if (!k.isEmpty()) famByP10.merge(k, ((Number) r.get("cnt")).longValue(), Long::sum);
        }

        Map<String, Long> openAsgByP10 = new HashMap<>();
        Map<String, Long> overdueAsgByP10 = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT assigned_to_phone AS phone, " +
                "COUNT(*) FILTER (WHERE status IN ('ASSIGNED','ACCEPTED','IN_PROGRESS','OVERDUE')) AS open_cnt, " +
                "COUNT(*) FILTER (WHERE status NOT IN ('VERIFIED','COMPLETED','CANCELLED') AND due_at < CURRENT_DATE) AS overdue_cnt " +
                "FROM clinicqueue.mbmc_assignments GROUP BY assigned_to_phone", Map.of())) {
            String k = digits10(str(r.get("phone")));
            if (!k.isEmpty()) {
                openAsgByP10.merge(k, ((Number) r.get("open_cnt")).longValue(), Long::sum);
                overdueAsgByP10.merge(k, ((Number) r.get("overdue_cnt")).longValue(), Long::sum);
            }
        }

        Map<String, Long> visits30ByP10 = new HashMap<>();
        Map<String, Object> lastSyncByP10 = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT asha_worker_phone AS phone, " +
                "COUNT(*) FILTER (WHERE visit_date >= CURRENT_DATE - 30) AS v30, " +
                "MAX(COALESCE(end_time, created_at)) AS last_sync " +
                "FROM clinicqueue.visit_logs WHERE asha_worker_phone IS NOT NULL GROUP BY asha_worker_phone", Map.of())) {
            String k = digits10(str(r.get("phone")));
            if (!k.isEmpty()) {
                visits30ByP10.merge(k, ((Number) r.get("v30")).longValue(), Long::sum);
                Object cur = r.get("last_sync");
                if (cur != null) {
                    Object prev = lastSyncByP10.get(k);
                    if (prev == null || String.valueOf(cur).compareTo(String.valueOf(prev)) > 0) {
                        lastSyncByP10.put(k, cur);
                    }
                }
            }
        }

        boolean canUnmask = p.can(MbmcPermission.BENEFICIARY_SENSITIVE_UNMASK) || p.can(MbmcPermission.ASHA_MANAGE);
        List<Map<String, Object>> out = new ArrayList<>(baseRows.size());
        for (Map<String, Object> r : baseRows) {
            Map<String, Object> copy = new LinkedHashMap<>(r);
            String p10 = digits10(str(r.get("phone")));
            copy.put("todayAttendance", attByP10.getOrDefault(p10, "NOT_MARKED"));
            copy.put("householdCount", famByP10.getOrDefault(p10, 0L));
            copy.put("openAssignments", openAsgByP10.getOrDefault(p10, 0L));
            copy.put("overdueAssignments", overdueAsgByP10.getOrDefault(p10, 0L));
            copy.put("visits30d", visits30ByP10.getOrDefault(p10, 0L));
            copy.put("lastSyncAt", lastSyncByP10.get(p10));
            if (!canUnmask) {
                copy.put("phone", MbmcAccessService.maskPhone(String.valueOf(r.get("phone"))));
            }
            out.add(copy);
        }
        return ResponseEntity.ok(out);
    }

    @GetMapping("/ashas/{phone}/profile")
    public ResponseEntity<Map<String, Object>> ashaProfile(@PathVariable String phone) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASHA_VIEW);
        String p10 = ChoReferralService.lastTenDigits(phone);
        if (p10.length() != 10) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid phone");

        List<Map<String, Object>> workers = jdbc.queryForList(
                "SELECT w.*, f.name AS facility_name FROM clinicqueue.asha_workers w " +
                "LEFT JOIN clinicqueue.mbmc_facilities f ON f.id = w.facility_id " +
                "WHERE " + d10("w.phone") + " = :p10 LIMIT 1",
                new MapSqlParameterSource("p10", p10));
        if (workers.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "ASHA worker not found");
        Map<String, Object> worker = new LinkedHashMap<>(workers.get(0));
        Integer wFac = worker.get("facility_id") instanceof Number n ? n.intValue() : null;
        accessService.resolveFacilityScope(p, wFac);

        List<Map<String, Object>> households = jdbc.queryForList(
                "SELECT id, head_name AS \"headName\", house_number AS \"houseNumber\", village_name AS \"villageName\", " +
                "building_name AS \"buildingName\", wing, floor, flat_unit_number AS \"flatUnitNumber\", " +
                "next_visit_date AS \"nextVisitDate\", last_visited_at AS \"lastVisitedAt\" " +
                "FROM clinicqueue.family_units WHERE " + d10("asha_worker_phone") + " = :p10 AND (is_deleted IS NULL OR is_deleted = FALSE) " +
                "ORDER BY building_name NULLS LAST, house_number LIMIT 100",
                new MapSqlParameterSource("p10", p10));

        List<Map<String, Object>> assignments = jdbc.queryForList(
                "SELECT id, assignment_code AS \"assignmentCode\", title, task_type AS \"taskType\", priority, status, " +
                "building_name AS \"buildingName\", due_at AS \"dueAt\", start_date AS \"startDate\", created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_assignments WHERE " + d10("assigned_to_phone") + " = :p10 ORDER BY created_at DESC LIMIT 100",
                new MapSqlParameterSource("p10", p10));

        List<Map<String, Object>> visits = jdbc.queryForList(
                "SELECT v.id, v.visit_date AS \"visitDate\", v.visit_status AS \"visitStatus\", v.outcome, v.notes, " +
                "v.building_name AS \"buildingName\", v.flat_unit_number AS \"flatUnitNumber\", v.duration_mins AS \"durationMins\", " +
                "v.start_time AS \"startTime\", v.created_at AS \"serverReceivedTime\" " +
                "FROM clinicqueue.visit_logs v WHERE " + d10("v.asha_worker_phone") + " = :p10 ORDER BY v.created_at DESC LIMIT 100",
                new MapSqlParameterSource("p10", p10));

        List<Map<String, Object>> beneficiaries = p.can(MbmcPermission.BENEFICIARY_VIEW)
                ? jdbc.queryForList(
                        "SELECT m.id, m.name, m.age, m.gender, m.relationship, m.is_pregnant AS \"isPregnant\", " +
                        "m.is_hrp AS \"isHrp\", m.has_chronic_condition AS \"hasChronicCondition\", " +
                        "m.chronic_condition_type AS \"chronicConditionType\", f.building_name AS \"buildingName\" " +
                        "FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                        "WHERE " + d10("f.asha_worker_phone") + " = :p10 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) LIMIT 150",
                        new MapSqlParameterSource("p10", p10))
                : List.of();

        List<Map<String, Object>> claims = p.can(MbmcPermission.INCENTIVE_VIEW)
                ? jdbc.queryForList(
                        "SELECT id, claim_number AS \"claimNumber\", claim_period AS \"claimPeriod\", status, " +
                        "gross_amount AS \"grossAmount\", net_amount AS \"netAmount\", created_at AS \"createdAt\" " +
                        "FROM clinicqueue.mbmc_incentive_claims WHERE " + d10("asha_worker_phone") + " = :p10 ORDER BY claim_period DESC",
                        new MapSqlParameterSource("p10", p10))
                : List.of();

        List<Map<String, Object>> audit = p.can(MbmcPermission.AUDIT_VIEW)
                ? jdbc.queryForList(
                        "SELECT id, actor_id AS \"actorId\", action, entity_type AS \"entityType\", reason, created_at AS \"createdAt\" " +
                        "FROM clinicqueue.mbmc_audit_events WHERE entity_id LIKE :pat ORDER BY created_at DESC LIMIT 50",
                        new MapSqlParameterSource("pat", "%" + p10 + "%"))
                : List.of();

        return ResponseEntity.ok(Map.of(
                "worker", worker,
                "households", households,
                "assignments", assignments,
                "visits", visits,
                "beneficiaries", beneficiaries,
                "incentives", claims,
                "auditHistory", audit
        ));
    }

    @PostMapping("/ashas")
    public ResponseEntity<Map<String, Object>> createAsha(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASHA_MANAGE);
        String name = str(body.get("name"));
        String rawPhone = str(body.get("phone"));
        String p10 = ChoReferralService.lastTenDigits(rawPhone);
        if (name == null || p10.length() != 10) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid name and 10-digit phone are required");
        }
        String normPhone = PhoneNormalizer.normalize(p10);
        Integer dupPhone = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.asha_workers WHERE " + d10("phone") + " = :p10",
                new MapSqlParameterSource("p10", p10), Integer.class);
        if (dupPhone != null && dupPhone > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Worker phone already exists");
        }
        String empCode = str(body.get("employeeCode"));
        if (empCode != null) {
            Integer dupEmp = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.asha_workers WHERE LOWER(employee_code) = LOWER(:emp)",
                    new MapSqlParameterSource("emp", empCode), Integer.class);
            if (dupEmp != null && dupEmp > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Worker identifier already exists");
            }
        }
        Integer facId = accessService.resolveFacilityScope(p, intOrNull(body.get("facilityId")));
        String role = "ANM".equalsIgnoreCase(str(body.get("role"))) ? "ANM" : "ASHA";
        String village = Optional.ofNullable(str(body.get("villageName"))).orElse("MBMC Area");

        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.asha_workers " +
                "(phone, name, employee_code, village_name, facility_id, supervisor_phone, anm_phone, role, availability_status, coverage_area, joining_date, preferred_language, is_active) " +
                "VALUES (:phone, :name, :emp, :village, :fid, :sup, :anm, :role, :av, :cov, :jd, :lang, TRUE) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("phone", normPhone)
                        .addValue("name", name)
                        .addValue("emp", empCode)
                        .addValue("village", village)
                        .addValue("fid", facId)
                        .addValue("sup", str(body.get("supervisorPhone")))
                        .addValue("anm", Optional.ofNullable(str(body.get("anmPhone"))).orElse(p.sectorPhone()))
                        .addValue("role", role)
                        .addValue("av", Optional.ofNullable(str(body.get("availabilityStatus"))).orElse("ACTIVE"))
                        .addValue("cov", str(body.get("coverageArea")))
                        .addValue("jd", dateOrNull(body.get("joiningDate")))
                        .addValue("lang", Optional.ofNullable(str(body.get("preferredLanguage"))).orElse("mr")),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASHA_CREATED", "ASHA_WORKER",
                normPhone, null, name + " fac=" + facId, null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id, "phone", normPhone));
    }

    @PatchMapping("/ashas/{phone}")
    public ResponseEntity<Map<String, Object>> updateAsha(@PathVariable String phone, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASHA_MANAGE);
        String p10 = ChoReferralService.lastTenDigits(phone);
        List<Map<String, Object>> existing = jdbc.queryForList(
                "SELECT id, phone, facility_id, supervisor_phone, availability_status, is_active " +
                "FROM clinicqueue.asha_workers WHERE " + d10("phone") + " = :p10 LIMIT 1",
                new MapSqlParameterSource("p10", p10));
        if (existing.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Worker not found");

        Integer curFac = existing.get(0).get("facility_id") instanceof Number n ? n.intValue() : null;
        accessService.resolveFacilityScope(p, curFac);

        StringBuilder upd = new StringBuilder("UPDATE clinicqueue.asha_workers SET updated_at = NOW()");
        MapSqlParameterSource params = new MapSqlParameterSource("p10", p10);
        if (body.containsKey("facilityId")) {
            Integer newFac = accessService.resolveFacilityScope(p, intOrNull(body.get("facilityId")));
            upd.append(", facility_id = :fid");
            params.addValue("fid", newFac);
        }
        if (body.containsKey("supervisorPhone")) {
            upd.append(", supervisor_phone = :sup");
            params.addValue("sup", str(body.get("supervisorPhone")));
        }
        if (body.containsKey("anmPhone")) {
            upd.append(", anm_phone = :anm");
            params.addValue("anm", str(body.get("anmPhone")));
        }
        if (body.containsKey("availabilityStatus") && str(body.get("availabilityStatus")) != null) {
            upd.append(", availability_status = :av");
            params.addValue("av", str(body.get("availabilityStatus")).toUpperCase());
        }
        if (body.containsKey("isActive")) {
            upd.append(", is_active = :act");
            params.addValue("act", Boolean.TRUE.equals(body.get("isActive")));
        }
        if (body.containsKey("coverageArea")) {
            upd.append(", coverage_area = :cov");
            params.addValue("cov", str(body.get("coverageArea")));
        }
        if (body.containsKey("trainingJson")) {
            upd.append(", training_json = CAST(:tr AS jsonb)");
            params.addValue("tr", str(body.get("trainingJson")));
        }
        upd.append(" WHERE " + d10("phone") + " = :p10");
        jdbc.update(upd.toString(), params);

        auditService.record(p.actorId(), p.mbmcRole().name(), "ASHA_UPDATED", "ASHA_WORKER",
                p10, existing.get(0).toString(), body.toString(), str(body.get("reason")), "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    // -------------------------------------------------------------------------
    // Households & Building Hierarchy
    // -------------------------------------------------------------------------

    @GetMapping("/households")
    public ResponseEntity<List<Map<String, Object>>> listHouseholds(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(required = false) String buildingName,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) Boolean incompleteOnly) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.HOUSEHOLD_VIEW);
        StringBuilder sql = new StringBuilder(
                "SELECT f.id, f.head_name AS \"headName\", f.house_number AS \"houseNumber\", f.village_name AS \"villageName\", " +
                "f.building_name AS \"buildingName\", f.wing, f.floor, f.flat_unit_number AS \"flatUnitNumber\", " +
                "f.primary_phone AS \"primaryPhone\", f.asha_worker_phone AS \"ashaWorkerPhone\", " +
                "f.facility_id AS \"facilityId\", fac.name AS \"facilityName\", " +
                "f.next_visit_date AS \"nextVisitDate\", f.last_visited_at AS \"lastVisitedAt\", " +
                "f.verification_status AS \"verificationStatus\", " +
                "COALESCE(mc.cnt, 0) AS \"memberCount\" " +
                "FROM clinicqueue.family_units f " +
                "LEFT JOIN (SELECT family_unit_id, COUNT(*) AS cnt FROM clinicqueue.family_members WHERE (is_deleted IS NULL OR is_deleted = FALSE) GROUP BY family_unit_id) mc ON mc.family_unit_id = f.id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE)");
        MapSqlParameterSource params = new MapSqlParameterSource();
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        if (scopedFac != null) {
            sql.append(" AND f.facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if (buildingName != null && !buildingName.isBlank()) {
            sql.append(" AND LOWER(COALESCE(TRIM(f.building_name), '')) = LOWER(:bname)");
            params.addValue("bname", buildingName.trim());
        }
        if (Boolean.TRUE.equals(incompleteOnly)) {
            sql.append(" AND (COALESCE(f.house_number,'') = '' OR COALESCE(f.village_name,'') = '' OR (COALESCE(f.building_name,'') <> '' AND COALESCE(f.flat_unit_number,'') = ''))");
        }
        if (search != null && !search.isBlank()) {
            sql.append(" AND (LOWER(COALESCE(f.head_name,'')) LIKE LOWER(:q) OR LOWER(COALESCE(f.building_name,'')) LIKE LOWER(:q) " +
                       "OR LOWER(COALESCE(f.village_name,'')) LIKE LOWER(:q) OR LOWER(COALESCE(f.house_number,'')) LIKE LOWER(:q) " +
                       "OR LOWER(COALESCE(f.flat_unit_number,'')) LIKE LOWER(:q))");
            params.addValue("q", "%" + search.trim() + "%");
        }
        sql.append(" ORDER BY f.building_name NULLS LAST, f.wing NULLS LAST, f.floor NULLS LAST, f.flat_unit_number NULLS LAST, f.house_number LIMIT 1000");

        List<Map<String, Object>> rows = jdbc.queryForList(sql.toString(), params);
        Map<String, String> workerNameByP10 = workerNameMap();
        boolean canUnmask = p.can(MbmcPermission.BENEFICIARY_SENSITIVE_UNMASK);
        List<Map<String, Object>> out = new ArrayList<>(rows.size());
        for (Map<String, Object> r : rows) {
            Map<String, Object> copy = new LinkedHashMap<>(r);
            String w10 = digits10(str(r.get("ashaWorkerPhone")));
            copy.put("ashaWorkerName", workerNameByP10.get(w10));
            if (!canUnmask) {
                copy.put("primaryPhone", MbmcAccessService.maskPhone(str(r.get("primaryPhone"))));
            }
            out.add(copy);
        }
        return ResponseEntity.ok(out);
    }

    @GetMapping("/households/hierarchy")
    public ResponseEntity<List<Map<String, Object>>> buildingHierarchy(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.HOUSEHOLD_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        StringBuilder sql = new StringBuilder(
                "SELECT COALESCE(fac.name, 'Unassigned Facility') AS \"facilityName\", " +
                "MIN(COALESCE(NULLIF(TRIM(f.village_name), ''), 'Unspecified Locality')) AS \"locality\", " +
                "MIN(COALESCE(NULLIF(TRIM(f.building_name), ''), 'Independent Houses')) AS \"buildingName\", " +
                "COUNT(DISTINCT NULLIF(TRIM(f.wing), '')) AS \"wingCount\", " +
                "COUNT(*) AS \"householdCount\", " +
                "COUNT(*) FILTER (WHERE f.last_visited_at >= NOW() - INTERVAL '30 days') AS \"visited30d\", " +
                "COUNT(*) FILTER (WHERE (f.next_visit_date IS NOT NULL AND f.next_visit_date <= CURRENT_DATE) OR (f.next_visit_date IS NULL AND f.last_visited_at IS NULL)) AS \"overdueCount\" " +
                "FROM clinicqueue.family_units f " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE)");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (scopedFac != null) {
            sql.append(" AND f.facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        sql.append(" GROUP BY COALESCE(fac.name, 'Unassigned Facility'), " +
                   "LOWER(COALESCE(NULLIF(TRIM(f.village_name), ''), 'Unspecified Locality')), " +
                   "LOWER(COALESCE(NULLIF(TRIM(f.building_name), ''), 'Independent Houses')) " +
                   "ORDER BY \"facilityName\", \"locality\", \"buildingName\"");
        return ResponseEntity.ok(jdbc.queryForList(sql.toString(), params));
    }

    @PostMapping("/households")
    public ResponseEntity<Map<String, Object>> createHousehold(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.HOUSEHOLD_MANAGE);
        String headName = str(body.get("headName"));
        String houseNumber = str(body.get("houseNumber"));
        String villageName = str(body.get("villageName"));
        String ashaPhone = str(body.get("ashaWorkerPhone"));
        if (headName == null || houseNumber == null || villageName == null || ashaPhone == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "headName, houseNumber, villageName, and ashaWorkerPhone are required");
        }
        Integer facId = accessService.resolveFacilityScope(p, intOrNull(body.get("facilityId")));
        String normAsha = PhoneNormalizer.normalize(ashaPhone);
        String clientUuid = UUID.randomUUID().toString();
        String primaryPhone = Optional.ofNullable(str(body.get("primaryPhone"))).orElse("");

        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.family_units " +
                "(client_uuid, primary_phone, head_name, house_number, village_name, building_name, wing, floor, flat_unit_number, " +
                " asha_worker_phone, facility_id, service_area_id, verification_status) " +
                "VALUES (:uuid, :phone, :head, :house, :village, :bldg, :wing, :floor, :flat, :asha, :fid, :aid, 'VERIFIED') RETURNING id",
                new MapSqlParameterSource()
                        .addValue("uuid", clientUuid)
                        .addValue("phone", primaryPhone)
                        .addValue("head", headName)
                        .addValue("house", houseNumber)
                        .addValue("village", villageName)
                        .addValue("bldg", str(body.get("buildingName")))
                        .addValue("wing", str(body.get("wing")))
                        .addValue("floor", str(body.get("floor")))
                        .addValue("flat", str(body.get("flatUnitNumber")))
                        .addValue("asha", normAsha)
                        .addValue("fid", facId)
                        .addValue("aid", intOrNull(body.get("serviceAreaId"))),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "HOUSEHOLD_CREATED", "HOUSEHOLD",
                String.valueOf(id), null, headName + " (" + villageName + ")", null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    // -------------------------------------------------------------------------
    // Beneficiary Registry & Duplicate Review
    // -------------------------------------------------------------------------

    @GetMapping("/beneficiaries")
    public ResponseEntity<List<Map<String, Object>>> listBeneficiaries(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(required = false) String programme,
            @RequestParam(required = false) String search,
            @RequestParam(defaultValue = "false") boolean unmask) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.BENEFICIARY_VIEW);
        boolean canUnmask = unmask && p.can(MbmcPermission.BENEFICIARY_SENSITIVE_UNMASK);
        if (unmask && !canUnmask) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not authorised to unmask beneficiary contact details");
        }
        if (canUnmask) {
            auditService.record(p.actorId(), p.mbmcRole().name(), "SENSITIVE_UNMASK_VIEW", "BENEFICIARY_LIST",
                    "LIST", null, "Unmasked phone numbers viewed", null, "WEB_ADMIN");
        }

        StringBuilder sql = new StringBuilder(
                "SELECT m.id, m.family_unit_id AS \"familyUnitId\", m.name, m.age, m.gender, m.relationship, " +
                "COALESCE(NULLIF(m.phone,''), f.primary_phone) AS phone, m.is_pregnant AS \"isPregnant\", " +
                "m.is_hrp AS \"isHrp\", m.expected_delivery_date AS \"expectedDeliveryDate\", " +
                "m.has_chronic_condition AS \"hasChronicCondition\", m.chronic_condition_type AS \"chronicConditionType\", " +
                "m.is_abha_linked AS \"isAbhaLinked\", m.last_survey_date AS \"lastSurveyDate\", " +
                "f.head_name AS \"familyHeadName\", f.house_number AS \"houseNumber\", f.village_name AS \"villageName\", " +
                "f.building_name AS \"buildingName\", f.flat_unit_number AS \"flatUnitNumber\", " +
                "f.facility_id AS \"facilityId\", f.asha_worker_phone AS \"ashaWorkerPhone\" " +
                "FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                "WHERE (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) " +
                "AND f.asha_worker_phone IS NOT NULL");
        MapSqlParameterSource params = new MapSqlParameterSource();
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        if (scopedFac != null) {
            sql.append(" AND f.facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if ("MATERNAL".equalsIgnoreCase(programme)) sql.append(" AND m.is_pregnant = TRUE");
        else if ("HRP".equalsIgnoreCase(programme)) sql.append(" AND m.is_hrp = TRUE");
        else if ("CHILD".equalsIgnoreCase(programme)) sql.append(" AND m.age IS NOT NULL AND m.age <= 5");
        else if ("NCD".equalsIgnoreCase(programme)) sql.append(" AND m.has_chronic_condition = TRUE");

        if (search != null && !search.isBlank()) {
            sql.append(" AND (LOWER(m.name) LIKE LOWER(:q) OR LOWER(COALESCE(f.head_name,'')) LIKE LOWER(:q) OR LOWER(COALESCE(f.building_name,'')) LIKE LOWER(:q))");
            params.addValue("q", "%" + search.trim() + "%");
        }
        sql.append(" ORDER BY m.id DESC LIMIT 250");
        List<Map<String, Object>> rows = jdbc.queryForList(sql.toString(), params);
        return ResponseEntity.ok(rows.stream().map(r -> {
            Map<String, Object> copy = new LinkedHashMap<>(r);
            if (!canUnmask) {
                copy.put("phone", MbmcAccessService.maskPhone(str(r.get("phone"))));
            }
            return copy;
        }).toList());
    }

    @GetMapping("/beneficiaries/{id}")
    public ResponseEntity<Map<String, Object>> beneficiaryDetail(@PathVariable int id) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.BENEFICIARY_VIEW);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT m.*, f.head_name, f.house_number, f.village_name, f.building_name, f.wing, f.floor, " +
                "f.flat_unit_number, f.facility_id, f.asha_worker_phone, fac.name AS facility_name " +
                "FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "WHERE m.id = :id AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Beneficiary not found");
        Map<String, Object> ben = new LinkedHashMap<>(rows.get(0));
        Integer facId = ben.get("facility_id") instanceof Number n ? n.intValue() : null;
        accessService.resolveFacilityScope(p, facId);
        if (!p.can(MbmcPermission.BENEFICIARY_SENSITIVE_UNMASK)) {
            ben.put("phone", MbmcAccessService.maskPhone(str(ben.get("phone"))));
            ben.put("pregnancy_care", null);
        }

        List<Map<String, Object>> enrolments = jdbc.queryForList(
                "SELECT id, programme, risk_level AS \"riskLevel\", risk_source AS \"riskSource\", risk_reason AS \"riskReason\", " +
                "status, next_due_date AS \"nextDueDate\", created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_programme_enrolments WHERE family_member_id = :id ORDER BY created_at DESC",
                new MapSqlParameterSource("id", id));
        List<Map<String, Object>> followUps = jdbc.queryForList(
                "SELECT id, task_type AS \"taskType\", title, status, due_date AS \"dueDate\", completed_at AS \"completedAt\", cho_note AS \"choNote\" " +
                "FROM clinicqueue.follow_up_tasks WHERE family_member_id = :id ORDER BY created_at DESC LIMIT 50",
                new MapSqlParameterSource("id", id));
        List<Map<String, Object>> visits = jdbc.queryForList(
                "SELECT id, visit_date AS \"visitDate\", visit_status AS \"visitStatus\", outcome, notes, start_time AS \"localTime\", created_at AS \"serverTime\" " +
                "FROM clinicqueue.visit_logs WHERE family_member_id = :id ORDER BY created_at DESC LIMIT 50",
                new MapSqlParameterSource("id", id));

        return ResponseEntity.ok(Map.of(
                "beneficiary", ben,
                "enrolments", enrolments,
                "followUps", followUps,
                "visits", visits
        ));
    }

    private Map<String, String> workerNameMap() {
        Map<String, String> map = new HashMap<>();
        for (Map<String, Object> w : jdbc.queryForList(
                "SELECT phone, name FROM clinicqueue.asha_workers WHERE phone IS NOT NULL", Map.of())) {
            String p10 = digits10(str(w.get("phone")));
            String nm = str(w.get("name"));
            if (!p10.isEmpty() && nm != null) {
                map.putIfAbsent(p10, nm);
            }
        }
        return map;
    }

    @GetMapping("/beneficiaries/duplicates")
    public ResponseEntity<List<Map<String, Object>>> findDuplicateCandidates(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(defaultValue = "false") boolean unmask) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.BENEFICIARY_VIEW);
        boolean canUnmask = unmask && p.can(MbmcPermission.BENEFICIARY_SENSITIVE_UNMASK);
        if (unmask && !canUnmask) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not authorised to unmask beneficiary contact details");
        }
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);

        // Single fast indexed query + O(N) Java bucket matching (avoids O(N^2) DB regex self-joins and statement timeouts)
        List<Map<String, Object>> members = jdbc.queryForList(
                "SELECT m.id, m.name, m.age, m.gender, m.relationship, " +
                "COALESCE(NULLIF(m.phone,''), NULLIF(f.primary_phone,'')) AS phone, " +
                "m.is_pregnant AS \"pregnant\", m.is_hrp AS \"hrp\", " +
                "m.has_chronic_condition AS \"chronic\", m.chronic_condition_type AS \"chronicType\", " +
                "f.id AS \"familyUnitId\", f.head_name AS \"headName\", f.house_number AS \"houseNumber\", " +
                "f.building_name AS \"building\", f.flat_unit_number AS \"flat\", " +
                "COALESCE(NULLIF(f.area_name,''), f.village_name) AS \"village\", " +
                "f.facility_id AS \"facilityId\", f.asha_worker_phone AS \"ashaPhone\", " +
                "COALESCE(fac.name, 'Health Centre') AS \"facility\" " +
                "FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "WHERE (m.is_deleted IS NULL OR m.is_deleted = FALSE) " +
                "AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) " +
                "AND f.asha_worker_phone IS NOT NULL " +
                "AND LOWER(TRIM(m.name)) <> 'primary user' " +
                "ORDER BY m.id DESC LIMIT 2000",
                new MapSqlParameterSource());
        if (members.size() < 2) {
            return ResponseEntity.ok(List.of());
        }

        Map<String, String> workerNames = workerNameMap();
        Map<String, List<Map<String, Object>>> byFullName = new HashMap<>();
        Map<String, List<Map<String, Object>>> byPhone10 = new HashMap<>();

        for (Map<String, Object> m : members) {
            String rawName = str(m.get("name"));
            if (rawName != null) {
                byFullName.computeIfAbsent(rawName.toLowerCase(Locale.ROOT), k -> new ArrayList<>()).add(m);
            }
            String p10 = digits10(str(m.get("phone")));
            if (p10.length() == 10) {
                byPhone10.computeIfAbsent(p10, k -> new ArrayList<>()).add(m);
            }
        }

        Set<String> seenPairs = new HashSet<>();
        List<Map<String, Object>> candidates = new ArrayList<>();

        for (List<Map<String, Object>> group : byFullName.values()) {
            if (group.size() < 2) continue;
            for (int i = 0; i < group.size(); i++) {
                for (int j = i + 1; j < group.size(); j++) {
                    addDuplicatePair(group.get(i), group.get(j), scopedFac, seenPairs, candidates, workerNames, canUnmask);
                }
            }
        }

        for (List<Map<String, Object>> group : byPhone10.values()) {
            if (group.size() < 2) continue;
            for (int i = 0; i < group.size(); i++) {
                Map<String, Object> x = group.get(i);
                for (int j = i + 1; j < group.size(); j++) {
                    Map<String, Object> y = group.get(j);
                    String nA = str(x.get("name"));
                    String nB = str(y.get("name"));
                    boolean firstMatch = nA != null && nB != null
                            && nA.split("\\s+")[0].equalsIgnoreCase(nB.split("\\s+")[0]);
                    Integer aA = intOrNull(x.get("age"));
                    Integer aB = intOrNull(y.get("age"));
                    boolean ageClose = aA != null && aB != null && Math.abs(aA - aB) <= 2;
                    if (firstMatch || ageClose) {
                        addDuplicatePair(x, y, scopedFac, seenPairs, candidates, workerNames, canUnmask);
                    }
                }
            }
        }

        candidates.sort((c1, c2) -> {
            int cross = Boolean.compare(Boolean.TRUE.equals(c2.get("crossAsha")), Boolean.TRUE.equals(c1.get("crossAsha")));
            if (cross != 0) return cross;
            int sc = Integer.compare(intOrZero(c2.get("matchScore")), intOrZero(c1.get("matchScore")));
            if (sc != 0) return sc;
            return Integer.compare(intOrZero(c2.get("memberBId")), intOrZero(c1.get("memberBId")));
        });
        return ResponseEntity.ok(candidates.size() > 50 ? candidates.subList(0, 50) : candidates);
    }

    private static void addDuplicatePair(
            Map<String, Object> m1,
            Map<String, Object> m2,
            Integer scopedFac,
            Set<String> seenPairs,
            List<Map<String, Object>> out,
            Map<String, String> workerNames,
            boolean canUnmask) {
        int id1 = intOrZero(m1.get("id"));
        int id2 = intOrZero(m2.get("id"));
        if (id1 <= 0 || id2 <= 0 || id1 == id2) return;
        Map<String, Object> a = id1 < id2 ? m1 : m2;
        Map<String, Object> b = id1 < id2 ? m2 : m1;
        String key = a.get("id") + ":" + b.get("id");
        if (!seenPairs.add(key)) return;

        if (scopedFac != null) {
            Integer fA = intOrNull(a.get("facilityId"));
            Integer fB = intOrNull(b.get("facilityId"));
            if (!scopedFac.equals(fA) && !scopedFac.equals(fB)) return;
        }

        String ashaPhoneA = str(a.get("ashaPhone"));
        String ashaPhoneB = str(b.get("ashaPhone"));
        String ashaNameA = Optional.ofNullable(workerNames.get(digits10(ashaPhoneA))).orElse(ashaPhoneA);
        String ashaNameB = Optional.ofNullable(workerNames.get(digits10(ashaPhoneB))).orElse(ashaPhoneB);

        Map<String, Object> pair = new LinkedHashMap<>();
        pair.put("memberAId", a.get("id"));
        pair.put("memberAName", a.get("name"));
        pair.put("memberAAge", a.get("age"));
        pair.put("memberAGender", a.get("gender"));
        pair.put("memberARelationship", a.get("relationship"));
        pair.put("phoneA", a.get("phone"));
        pair.put("pregnantA", a.get("pregnant"));
        pair.put("hrpA", a.get("hrp"));
        pair.put("chronicA", a.get("chronic"));
        pair.put("chronicTypeA", a.get("chronicType"));
        pair.put("familyUnitIdA", a.get("familyUnitId"));
        pair.put("headNameA", a.get("headName"));
        pair.put("houseNumberA", a.get("houseNumber"));
        pair.put("buildingA", a.get("building"));
        pair.put("flatA", a.get("flat"));
        pair.put("villageA", a.get("village"));
        pair.put("ashaPhoneA", ashaPhoneA);
        pair.put("ashaNameA", ashaNameA);
        pair.put("facilityA", a.get("facility"));

        pair.put("memberBId", b.get("id"));
        pair.put("memberBName", b.get("name"));
        pair.put("memberBAge", b.get("age"));
        pair.put("memberBGender", b.get("gender"));
        pair.put("memberBRelationship", b.get("relationship"));
        pair.put("phoneB", b.get("phone"));
        pair.put("pregnantB", b.get("pregnant"));
        pair.put("hrpB", b.get("hrp"));
        pair.put("chronicB", b.get("chronic"));
        pair.put("chronicTypeB", b.get("chronicType"));
        pair.put("familyUnitIdB", b.get("familyUnitId"));
        pair.put("headNameB", b.get("headName"));
        pair.put("houseNumberB", b.get("houseNumber"));
        pair.put("buildingB", b.get("building"));
        pair.put("flatB", b.get("flat"));
        pair.put("villageB", b.get("village"));
        pair.put("ashaPhoneB", ashaPhoneB);
        pair.put("ashaNameB", ashaNameB);
        pair.put("facilityB", b.get("facility"));

        out.add(enrichDuplicateCandidate(pair, canUnmask));
    }

    private static int intOrZero(Object o) {
        Integer v = intOrNull(o);
        return v != null ? v : 0;
    }

    private static Map<String, Object> enrichDuplicateCandidate(Map<String, Object> row, boolean canUnmask) {
        Map<String, Object> out = new LinkedHashMap<>(row);
        String rawPhoneA = str(row.get("phoneA"));
        String rawPhoneB = str(row.get("phoneB"));
        String dA = digits10(rawPhoneA);
        String dB = digits10(rawPhoneB);
        String dispPhoneA = canUnmask ? (rawPhoneA != null ? rawPhoneA : "—") : MbmcAccessService.maskPhone(rawPhoneA);
        String dispPhoneB = canUnmask ? (rawPhoneB != null ? rawPhoneB : "—") : MbmcAccessService.maskPhone(rawPhoneB);
        out.put("phoneA", dispPhoneA);
        out.put("phoneB", dispPhoneB);

        String nameA = str(row.get("memberAName"));
        String nameB = str(row.get("memberBName"));
        boolean exactName = nameA != null && nameB != null && nameA.equalsIgnoreCase(nameB);
        boolean firstNameMatch = !exactName && nameA != null && nameB != null
                && nameA.split("\\s+")[0].equalsIgnoreCase(nameB.split("\\s+")[0]);
        boolean phoneMatch = dA.length() == 10 && dA.equals(dB);

        String headA = str(row.get("headNameA"));
        String headB = str(row.get("headNameB"));
        boolean headMatch = headA != null && headB != null
                && (headA.equalsIgnoreCase(headB) || lastWord(headA).equalsIgnoreCase(lastWord(headB)));

        Integer ageA = intOrNull(row.get("memberAAge"));
        Integer ageB = intOrNull(row.get("memberBAge"));
        String genA = str(row.get("memberAGender"));
        String genB = str(row.get("memberBGender"));
        boolean ageClose = ageA != null && ageB != null && Math.abs(ageA - ageB) <= 2;
        boolean genderMatch = genA == null || genB == null || genA.equalsIgnoreCase(genB);

        String addrA = joinAddr(str(row.get("buildingA")), str(row.get("flatA")), str(row.get("villageA")));
        String addrB = joinAddr(str(row.get("buildingB")), str(row.get("flatB")), str(row.get("villageB")));
        String bA = str(row.get("buildingA"));
        String bB = str(row.get("buildingB"));
        String vA = str(row.get("villageA"));
        String vB = str(row.get("villageB"));
        boolean addressMatch = (bA != null && bB != null && bA.equalsIgnoreCase(bB))
                || (vA != null && vB != null && vA.equalsIgnoreCase(vB));

        String asha10A = digits10(str(row.get("ashaPhoneA")));
        String asha10B = digits10(str(row.get("ashaPhoneB")));
        boolean crossAsha = !asha10A.isEmpty() && !asha10B.isEmpty() && !asha10A.equals(asha10B);

        int score = 35;
        if (exactName) score += 25;
        else if (firstNameMatch) score += 12;
        if (phoneMatch) score += 20;
        if (headMatch) score += 10;
        if (ageClose && genderMatch) score += 6;
        if (addressMatch) score += 4;
        score = Math.min(99, score);

        List<Map<String, Object>> criteria = new ArrayList<>();
        criteria.add(criterion("name", "Member Name", nameA, nameB, exactName || firstNameMatch,
                exactName ? "Exact Name Match" : firstNameMatch ? "Same First Name" : "Different Name"));
        criteria.add(criterion("phone", "Mobile Number", dispPhoneA, dispPhoneB, phoneMatch,
                phoneMatch ? "Same Number" : "Different Number"));
        criteria.add(criterion("family", "Family Record", headA, headB, headMatch,
                headMatch ? "Matching Family Record" : "Different Family Head"));
        criteria.add(criterion("ageGender", "Age & Sex",
                (ageA != null ? ageA + " yrs" : "?") + (genA != null ? " · " + genA : ""),
                (ageB != null ? ageB + " yrs" : "?") + (genB != null ? " · " + genB : ""),
                ageClose && genderMatch,
                ageClose && genderMatch ? "Same Age Group" : "Age / Sex Differs"));
        criteria.add(criterion("address", "Building / Area", addrA, addrB, addressMatch,
                addressMatch ? "Same Locality / Building" : "Nearby Area"));
        criteria.add(criterion("asha", "Assigned ASHA",
                str(row.get("ashaNameA")), str(row.get("ashaNameB")), crossAsha,
                crossAsha ? "2 Different ASHA Workers" : "Same ASHA Worker"));

        out.put("matchScore", score);
        out.put("crossAsha", crossAsha);
        out.put("addressA", addrA);
        out.put("addressB", addrB);
        out.put("matchedCriteria", criteria);
        return out;
    }

    private static Map<String, Object> criterion(String key, String label, String valA, String valB, boolean matched, String badge) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("key", key);
        m.put("label", label);
        m.put("valueA", valA != null ? valA : "—");
        m.put("valueB", valB != null ? valB : "—");
        m.put("matched", matched);
        m.put("badge", badge);
        return m;
    }

    private static String digits10(String raw) {
        if (raw == null) return "";
        String d = raw.replaceAll("[^0-9]", "");
        return d.length() >= 10 ? d.substring(d.length() - 10) : d;
    }

    private static String lastWord(String s) {
        if (s == null || s.isBlank()) return "";
        String[] parts = s.trim().split("\\s+");
        return parts[parts.length - 1];
    }

    private static String joinAddr(String building, String flat, String village) {
        List<String> parts = new ArrayList<>();
        if (building != null && !building.isBlank()) parts.add(building);
        if (flat != null && !flat.isBlank()) parts.add("Flat " + flat);
        if (village != null && !village.isBlank()) parts.add(village);
        return parts.isEmpty() ? "—" : String.join(" · ", parts);
    }

    @PostMapping("/beneficiaries/duplicates/resolve")
    public ResponseEntity<Map<String, Object>> resolveDuplicate(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.HOUSEHOLD_MANAGE);
        Integer keepId = intOrNull(body.get("keepMemberId"));
        Integer archiveId = intOrNull(body.get("archiveMemberId"));
        String decision = str(body.get("decision")); // ARCHIVE_DUPLICATE | NOT_DUPLICATE
        String reason = str(body.get("reason"));
        if (keepId == null || archiveId == null || Objects.equals(keepId, archiveId) || decision == null || reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "distinct keepMemberId, archiveMemberId, decision, and mandatory reason are required");
        }
        if ("ARCHIVE_DUPLICATE".equalsIgnoreCase(decision)) {
            MapSqlParameterSource mergeParams = new MapSqlParameterSource()
                    .addValue("keepId", keepId)
                    .addValue("archiveId", archiveId);
            // Re-link clinical history so zero field records are lost on merge
            jdbc.update("UPDATE clinicqueue.follow_up_tasks SET family_member_id = :keepId WHERE family_member_id = :archiveId", mergeParams);
            jdbc.update("UPDATE clinicqueue.visit_logs SET family_member_id = :keepId WHERE family_member_id = :archiveId", mergeParams);
            jdbc.update("UPDATE clinicqueue.mbmc_programme_enrolments SET family_member_id = :keepId WHERE family_member_id = :archiveId", mergeParams);
            jdbc.update("UPDATE clinicqueue.family_members SET is_deleted = TRUE, updated_at = NOW() WHERE id = :archiveId", mergeParams);
        }
        auditService.record(p.actorId(), p.mbmcRole().name(), "DUPLICATE_RESOLUTION_" + decision.toUpperCase(),
                "BENEFICIARY", keepId + "/" + archiveId, null, decision, reason, "WEB_ADMIN");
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

    private static LocalDate dateOrNull(Object o) {
        String s = str(o);
        return s == null ? null : LocalDate.parse(s);
    }
}
