package com.qdischarge.clinicqueue.mbmc.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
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
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.*;

/**
 * Operational Command Centre: Overview KPIs, Assignment lifecycle & ASHA mobile sync bridge,
 * Field Visit Monitoring, and Supervisor Verification Queue (with separation of duties).
 */
@RestController
@RequestMapping("/api/mbmc")
@RequiredArgsConstructor
public class MbmcOperationsController {

    private final NamedParameterJdbcTemplate jdbc;
    private final MbmcAccessService accessService;
    private final MbmcAuditService auditService;
    private final MbmcSchemaService schemaService;
    private final MbmcSeedService seedService;
    private final ObjectMapper objectMapper;

    private static final String D10 = "RIGHT(regexp_replace(COALESCE(%s, ''), '[^0-9]', '', 'g'), 10)";
    private static final Set<String> PRIORITIES = Set.of("ROUTINE", "DUE_SOON", "HIGH", "URGENT");
    private static final Set<String> TASK_TYPES = Set.of(
            "HOUSEHOLD_SURVEY", "ANC_FOLLOWUP", "IMMUNIZATION_DUE", "NCD_SCREENING",
            "TB_REFERRAL_FOLLOWUP", "VECTOR_CONTROL", "OUTREACH_MOBILIZATION", "GENERAL_VISIT");

    private static String d10(String col) {
        return String.format(D10, col);
    }

    private void init() {
        schemaService.ensureSchema();
        seedService.ensureBaselineData();
    }

    // -------------------------------------------------------------------------
    // Overview Command Centre
    // -------------------------------------------------------------------------

    @GetMapping("/overview")
    public ResponseEntity<Map<String, Object>> overview(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.OVERVIEW_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null
                ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        String facFilterW = scopedFac != null ? " AND w.facility_id = :fid" : "";
        String facFilterA = scopedFac != null ? " AND a.facility_id = :fid" : "";
        String facFilterF = scopedFac != null ? " AND f.facility_id = :fid" : "";

        // Fetch all 12 scalar KPIs in ONE DB round trip instead of 12 sequential WAN round trips
        String kpiSql =
                "SELECT " +
                "(SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE (w.is_active IS NULL OR w.is_active = TRUE) AND COALESCE(w.availability_status,'ACTIVE') = 'ACTIVE'" + facFilterW + ") AS \"activeAshas\", " +
                "(SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE (w.is_active IS NULL OR w.is_active = TRUE)" + facFilterW + ") AS \"totalAshas\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE)" + facFilterF + ") AS \"householdsCovered\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND ((f.next_visit_date IS NOT NULL AND f.next_visit_date <= CURRENT_DATE) OR (f.next_visit_date IS NULL AND f.last_visited_at IS NULL))" + facFilterF + ") AS \"householdsDue\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.due_at = CURRENT_DATE AND a.status IN ('ASSIGNED','ACCEPTED','IN_PROGRESS')" + facFilterA + ") AS \"assignmentsDueToday\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED','DRAFT')" + facFilterA + ") AS \"openAssignments\", " +
                "(SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " WHERE COALESCE(v.visit_date, v.created_at::date) >= CURRENT_DATE - 30 AND v.visit_status = 'Completed'" + facFilterW + ") AS \"completedVisits30d\", " +
                "(SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " LEFT JOIN clinicqueue.mbmc_review_events r ON r.entity_type = 'VISIT_LOG' AND r.entity_id = v.id WHERE COALESCE(r.review_status, 'PENDING_VERIFICATION') = 'PENDING_VERIFICATION'" + facFilterW + ") AS \"pendingReviews\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.due_at < CURRENT_DATE AND a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED')" + facFilterA + ") AS \"overdueAssignments\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)" + facFilterF + ") AS \"highRiskPregnancies\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims c WHERE c.status IN ('DRAFT','VERIFIED','MO_APPROVED')" + (scopedFac != null ? " AND c.facility_id = :fid" : "") + ") AS \"pendingIncentiveClaims\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_inventory_batches b JOIN clinicqueue.mbmc_inventory_items i ON i.id = b.item_id WHERE (b.quantity_on_hand <= i.reorder_threshold OR (b.expiry_date IS NOT NULL AND b.expiry_date < CURRENT_DATE))" + (scopedFac != null ? " AND b.facility_id = :fid" : "") + ") AS \"lowStock\"";

        List<Map<String, Object>> kpiRows = jdbc.queryForList(kpiSql, fp);
        Map<String, Object> kpis = new LinkedHashMap<>();
        int lowStockCount;
        if (!kpiRows.isEmpty()) {
            Map<String, Object> kr = kpiRows.get(0);
            kpis.put("activeAshas", intOrZero(kr.get("activeAshas")));
            kpis.put("totalAshas", intOrZero(kr.get("totalAshas")));
            kpis.put("householdsCovered", intOrZero(kr.get("householdsCovered")));
            kpis.put("householdsDue", intOrZero(kr.get("householdsDue")));
            kpis.put("assignmentsDueToday", intOrZero(kr.get("assignmentsDueToday")));
            kpis.put("openAssignments", intOrZero(kr.get("openAssignments")));
            kpis.put("completedVisits30d", intOrZero(kr.get("completedVisits30d")));
            kpis.put("pendingReviews", intOrZero(kr.get("pendingReviews")));
            kpis.put("overdueAssignments", intOrZero(kr.get("overdueAssignments")));
            kpis.put("highRiskPregnancies", intOrZero(kr.get("highRiskPregnancies")));
            kpis.put("pendingIncentiveClaims", intOrZero(kr.get("pendingIncentiveClaims")));
            lowStockCount = intOrZero(kr.get("lowStock"));
        } else {
            kpis.put("activeAshas", queryInt("SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE (w.is_active IS NULL OR w.is_active = TRUE) AND COALESCE(w.availability_status,'ACTIVE') = 'ACTIVE'" + facFilterW, fp));
            kpis.put("totalAshas", queryInt("SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE (w.is_active IS NULL OR w.is_active = TRUE)" + facFilterW, fp));
            kpis.put("householdsCovered", queryInt("SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE)" + facFilterF, fp));
            kpis.put("householdsDue", queryInt("SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND ((f.next_visit_date IS NOT NULL AND f.next_visit_date <= CURRENT_DATE) OR (f.next_visit_date IS NULL AND f.last_visited_at IS NULL))" + facFilterF, fp));
            kpis.put("assignmentsDueToday", queryInt("SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.due_at = CURRENT_DATE AND a.status IN ('ASSIGNED','ACCEPTED','IN_PROGRESS')" + facFilterA, fp));
            kpis.put("openAssignments", queryInt("SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED','DRAFT')" + facFilterA, fp));
            kpis.put("completedVisits30d", queryInt("SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " WHERE COALESCE(v.visit_date, v.created_at::date) >= CURRENT_DATE - 30 AND v.visit_status = 'Completed'" + facFilterW, fp));
            kpis.put("pendingReviews", queryInt(
                    "SELECT COUNT(*) FROM clinicqueue.visit_logs v " +
                    "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " " +
                    "LEFT JOIN clinicqueue.mbmc_review_events r ON r.entity_type = 'VISIT_LOG' AND r.entity_id = v.id " +
                    "WHERE COALESCE(r.review_status, 'PENDING_VERIFICATION') = 'PENDING_VERIFICATION'" +
                    facFilterW, fp));
            kpis.put("overdueAssignments", queryInt("SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.due_at < CURRENT_DATE AND a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED')" + facFilterA, fp));
            kpis.put("highRiskPregnancies", queryInt("SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)" + facFilterF, fp));
            kpis.put("pendingIncentiveClaims", queryInt("SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims c WHERE c.status IN ('DRAFT','VERIFIED','MO_APPROVED')" + (scopedFac != null ? " AND c.facility_id = :fid" : ""), fp));
            lowStockCount = p.can(MbmcPermission.INVENTORY_VIEW)
                    ? queryInt("SELECT COUNT(*) FROM clinicqueue.mbmc_inventory_batches b JOIN clinicqueue.mbmc_inventory_items i ON i.id = b.item_id WHERE (b.quantity_on_hand <= i.reorder_threshold OR (b.expiry_date IS NOT NULL AND b.expiry_date < CURRENT_DATE))" + (scopedFac != null ? " AND b.facility_id = :fid" : ""), fp)
                    : 0;
        }

        // Facility comparison using pre-grouped joins (single pass per table instead of N*6 subqueries)
        List<Map<String, Object>> facilityComparison = new ArrayList<>(jdbc.queryForList(
                "SELECT fac.id, fac.name, fac.facility_type AS \"facilityType\", " +
                "COALESCE(wc.cnt, 0) AS \"ashaCount\", " +
                "COALESCE(fc.total_cnt, 0) AS \"householdCount\", " +
                "COALESCE(fc.due_cnt, 0) AS \"householdsDue\", " +
                "COALESCE(ac.comp_cnt, 0) AS \"completedAssignments\", " +
                "COALESCE(ac.open_cnt, 0) AS \"openAssignments\", " +
                "COALESCE(ac.overdue_cnt, 0) AS \"overdueAssignments\" " +
                "FROM clinicqueue.mbmc_facilities fac " +
                "LEFT JOIN (SELECT facility_id, COUNT(*) AS cnt FROM clinicqueue.asha_workers WHERE (is_active IS NULL OR is_active = TRUE) GROUP BY facility_id) wc ON wc.facility_id = fac.id " +
                "LEFT JOIN (SELECT facility_id, COUNT(*) AS total_cnt, " +
                "  COUNT(*) FILTER (WHERE (next_visit_date IS NOT NULL AND next_visit_date <= CURRENT_DATE) OR (next_visit_date IS NULL AND last_visited_at IS NULL)) AS due_cnt " +
                "  FROM clinicqueue.family_units WHERE (is_deleted IS NULL OR is_deleted = FALSE) GROUP BY facility_id) fc ON fc.facility_id = fac.id " +
                "LEFT JOIN (SELECT facility_id, " +
                "  COUNT(*) FILTER (WHERE status IN ('COMPLETED','VERIFIED')) AS comp_cnt, " +
                "  COUNT(*) FILTER (WHERE status NOT IN ('VERIFIED','COMPLETED','CANCELLED','DRAFT')) AS open_cnt, " +
                "  COUNT(*) FILTER (WHERE due_at < CURRENT_DATE AND status NOT IN ('VERIFIED','COMPLETED','CANCELLED')) AS overdue_cnt " +
                "  FROM clinicqueue.mbmc_assignments GROUP BY facility_id) ac ON ac.facility_id = fac.id " +
                (scopedFac != null ? "WHERE fac.id = :fid " : "WHERE fac.status = 'ACTIVE' ") +
                "ORDER BY fac.facility_type, fac.name", fp));
        if (scopedFac == null) {
            String fFacUnassigned = "(f.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = f.facility_id AND fx.status = 'ACTIVE'))";
            String aFacUnassigned = "(a.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = a.facility_id AND fx.status = 'ACTIVE'))";
            Map<String, Object> extraComp = jdbc.queryForMap(
                    "SELECT 0 AS id, 'Other / Unassigned Area' AS name, 'UNASSIGNED' AS \"facilityType\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE (w.is_active IS NULL OR w.is_active = TRUE) AND (w.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = w.facility_id AND fx.status = 'ACTIVE'))) AS \"ashaCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + fFacUnassigned + ") AS \"householdCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + fFacUnassigned + " AND ((f.next_visit_date IS NOT NULL AND f.next_visit_date <= CURRENT_DATE) OR (f.next_visit_date IS NULL AND f.last_visited_at IS NULL))) AS \"householdsDue\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + aFacUnassigned + " AND a.status IN ('COMPLETED','VERIFIED')) AS \"completedAssignments\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + aFacUnassigned + " AND a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED','DRAFT')) AS \"openAssignments\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + aFacUnassigned + " AND a.due_at < CURRENT_DATE AND a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED')) AS \"overdueAssignments\"",
                    fp);
            long extraHouses = extraComp.get("householdCount") instanceof Number n ? n.longValue() : 0L;
            long extraOpen = extraComp.get("openAssignments") instanceof Number n ? n.longValue() : 0L;
            if (extraHouses > 0 || extraOpen > 0) {
                facilityComparison.add(extraComp);
            }
        }

        // Daily visit completion trend (full 14-day series with exact camelCase keys)
        List<Map<String, Object>> rawTrend = jdbc.queryForList(
                "SELECT COALESCE(v.visit_date, v.created_at::date)::text AS date, " +
                "COUNT(*) FILTER (WHERE v.visit_status = 'Completed') AS completed, " +
                "COUNT(*) FILTER (WHERE v.visit_status <> 'Completed') AS \"followUpOrLocked\" " +
                "FROM clinicqueue.visit_logs v " +
                "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " " +
                "WHERE COALESCE(v.visit_date, v.created_at::date) >= CURRENT_DATE - 13 " + facFilterW +
                " GROUP BY COALESCE(v.visit_date, v.created_at::date) ORDER BY date", fp);
        Map<String, Map<String, Object>> trendByDate = new LinkedHashMap<>();
        for (Map<String, Object> rt : rawTrend) {
            trendByDate.put(String.valueOf(rt.get("date")), rt);
        }
        List<Map<String, Object>> dailyTrend = new ArrayList<>();
        LocalDate endDay = LocalDate.now();
        for (int i = 13; i >= 0; i--) {
            String ds = endDay.minusDays(i).toString();
            Map<String, Object> existing = trendByDate.get(ds);
            long comp = existing != null && existing.get("completed") instanceof Number n ? n.longValue() : 0L;
            Object fuRaw = existing != null ? (existing.get("followUpOrLocked") != null ? existing.get("followUpOrLocked") : existing.get("followuporlocked")) : null;
            long fu = fuRaw instanceof Number n ? n.longValue() : 0L;
            dailyTrend.add(Map.of("date", ds, "completed", comp, "followUpOrLocked", fu));
        }

        // Actionable alerts summary (strictly scoped to signed-in officer's permissions)
        List<Map<String, Object>> actionQueue = new ArrayList<>();
        int hrpCount = ((Number) kpis.get("highRiskPregnancies")).intValue();
        if ((p.can(MbmcPermission.PROGRAMME_MCH_VIEW) || p.can(MbmcPermission.BENEFICIARY_VIEW)) && hrpCount > 0) {
            actionQueue.add(Map.of(
                    "category", "MATERNAL_HRP",
                    "severity", "HIGH",
                    "title", hrpCount + " High-Risk Pregnancy cases tracked",
                    "actionRoute", p.can(MbmcPermission.PROGRAMME_MCH_VIEW) ? "/mbmc/programmes/mch" : "/mbmc/beneficiaries"));
        }
        int dueHomes = ((Number) kpis.get("householdsDue")).intValue();
        if (p.can(MbmcPermission.HOUSEHOLD_VIEW) && dueHomes > 0) {
            actionQueue.add(Map.of(
                    "category", "OVERDUE_ASSIGNMENT",
                    "severity", "MEDIUM",
                    "title", dueHomes + " households due for routine visit",
                    "actionRoute", "/mbmc/households"));
        }
        int pendingRev = ((Number) kpis.get("pendingReviews")).intValue();
        int openTasks = ((Number) kpis.get("openAssignments")).intValue();
        if (p.can(MbmcPermission.ASSIGNMENT_VERIFY) && (pendingRev > 0 || openTasks > 0)) {
            actionQueue.add(Map.of(
                    "category", "VERIFICATION",
                    "severity", "MEDIUM",
                    "title", (pendingRev + openTasks) + " field work items ready to review or confirm",
                    "actionRoute", "/mbmc/assignments"));
        }
        int pendingClaims = ((Number) kpis.get("pendingIncentiveClaims")).intValue();
        if (p.can(MbmcPermission.INCENTIVE_VIEW) && pendingClaims > 0) {
            actionQueue.add(Map.of(
                    "category", "INCENTIVE_APPROVE",
                    "severity", "MEDIUM",
                    "title", pendingClaims + " incentive claims awaiting approval",
                    "actionRoute", "/mbmc/incentives"));
        }
        if (p.can(MbmcPermission.INVENTORY_VIEW) && lowStockCount > 0) {
            actionQueue.add(Map.of(
                    "category", "INVENTORY_LOW_STOCK",
                    "severity", "MEDIUM",
                    "title", lowStockCount + " supply items running low or expired",
                    "actionRoute", "/mbmc/inventory"));
        }

        return ResponseEntity.ok(Map.of(
                "kpis", kpis,
                "facilityComparison", facilityComparison,
                "dailyTrend", dailyTrend,
                "actionQueue", actionQueue,
                "dataFreshnessAt", java.time.Instant.now().toString()
        ));
    }

    // -------------------------------------------------------------------------
    // Assignments & Sync Bridge
    // -------------------------------------------------------------------------

    @GetMapping("/assignments")
    public ResponseEntity<List<Map<String, Object>>> listAssignments(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String priority,
            @RequestParam(required = false) String workerPhone,
            @RequestParam(required = false) String search) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);

        StringBuilder sql = new StringBuilder(
                "SELECT a.id, a.assignment_code AS \"assignmentCode\", a.title, a.task_type AS \"taskType\", " +
                "a.priority, CASE WHEN a.due_at < CURRENT_DATE AND a.status IN ('ASSIGNED','ACCEPTED','IN_PROGRESS') THEN 'OVERDUE' ELSE a.status END AS status, " +
                "a.facility_id AS \"facilityId\", f.name AS \"facilityName\", " +
                "a.building_name AS \"buildingName\", a.wing, a.floor, a.flat_unit_number AS \"flatUnitNumber\", " +
                "a.family_unit_id AS \"familyUnitId\", a.family_member_id AS \"familyMemberId\", " +
                "a.assigned_to_phone AS \"assignedToPhone\", w.name AS \"assignedToName\", " +
                "a.assigned_by_user AS \"assignedByUser\", a.start_date AS \"startDate\", a.due_at AS \"dueAt\", " +
                "a.instructions, a.linked_follow_up_task_id AS \"linkedFollowUpTaskId\", " +
                "ft.status AS \"mobileSyncTaskStatus\", ft.completed_at AS \"mobileCompletedAt\", " +
                "a.cancel_reason AS \"cancelReason\", a.created_at AS \"createdAt\", a.updated_at AS \"updatedAt\" " +
                "FROM clinicqueue.mbmc_assignments a " +
                "LEFT JOIN clinicqueue.mbmc_facilities f ON f.id = a.facility_id " +
                "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("a.assigned_to_phone") + " " +
                "LEFT JOIN clinicqueue.follow_up_tasks ft ON ft.id = a.linked_follow_up_task_id " +
                "WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (scopedFac != null) {
            sql.append(" AND a.facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if (status != null && !status.isBlank()) {
            if ("OVERDUE".equalsIgnoreCase(status)) {
                sql.append(" AND a.due_at < CURRENT_DATE AND a.status IN ('ASSIGNED','ACCEPTED','IN_PROGRESS','OVERDUE')");
            } else {
                sql.append(" AND a.status = :st");
                params.addValue("st", status.trim().toUpperCase());
            }
        }
        if (priority != null && !priority.isBlank()) {
            sql.append(" AND a.priority = :pri");
            params.addValue("pri", priority.trim().toUpperCase());
        }
        if (workerPhone != null && !workerPhone.isBlank()) {
            sql.append(" AND " + d10("a.assigned_to_phone") + " = :w10");
            params.addValue("w10", ChoReferralService.lastTenDigits(workerPhone));
        }
        if (search != null && !search.isBlank()) {
            sql.append(" AND (LOWER(a.title) LIKE LOWER(:q) OR LOWER(a.assignment_code) LIKE LOWER(:q) OR LOWER(COALESCE(a.building_name,'')) LIKE LOWER(:q) OR LOWER(COALESCE(w.name,'')) LIKE LOWER(:q))");
            params.addValue("q", "%" + search.trim() + "%");
        }
        sql.append(" ORDER BY a.created_at DESC LIMIT 250");
        return ResponseEntity.ok(jdbc.queryForList(sql.toString(), params));
    }

    @GetMapping("/assignments/{id}/history")
    public ResponseEntity<List<Map<String, Object>>> assignmentHistory(@PathVariable int id) {
        init();
        accessService.require(MbmcPermission.ASSIGNMENT_VIEW);
        return ResponseEntity.ok(jdbc.queryForList(
                "SELECT id, from_status AS \"fromStatus\", to_status AS \"toStatus\", actor, reason, created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_assignment_history WHERE assignment_id = :id ORDER BY created_at DESC, id DESC",
                new MapSqlParameterSource("id", id)));
    }

    @PostMapping("/assignments")
    @Transactional
    public ResponseEntity<Map<String, Object>> createAssignment(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_CREATE);

        String title = str(body.get("title"));
        String taskType = Optional.ofNullable(str(body.get("taskType"))).map(String::toUpperCase).orElse("GENERAL_VISIT");
        String priority = Optional.ofNullable(str(body.get("priority"))).map(String::toUpperCase).orElse("ROUTINE");
        String rawPhone = str(body.get("assignedToPhone"));
        String startRaw = str(body.get("startDate"));
        String dueRaw = str(body.get("dueAt"));
        boolean publishNow = !Boolean.FALSE.equals(body.get("publish"));

        if (title == null || rawPhone == null || dueRaw == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "title, assignedToPhone, and dueAt are required");
        }
        if (!PRIORITIES.contains(priority)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid priority");
        }
        if (!TASK_TYPES.contains(taskType)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid taskType");
        }
        LocalDate startDate = startRaw != null ? LocalDate.parse(startRaw) : LocalDate.now();
        LocalDate dueDate = LocalDate.parse(dueRaw);
        if (dueDate.isBefore(startDate)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "dueAt cannot be before startDate");
        }

        String p10 = ChoReferralService.lastTenDigits(rawPhone);
        List<Map<String, Object>> workerRows = jdbc.queryForList(
                "SELECT phone, name, facility_id, is_active FROM clinicqueue.asha_workers WHERE " + d10("phone") + " = :p10 LIMIT 1",
                new MapSqlParameterSource("p10", p10));
        if (workerRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Assigned ASHA worker not found");
        }
        if (Boolean.FALSE.equals(workerRows.get(0).get("is_active"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot assign work to an inactive worker");
        }
        String normWorkerPhone = String.valueOf(workerRows.get(0).get("phone"));
        Integer workerFac = workerRows.get(0).get("facility_id") instanceof Number n ? n.intValue() : null;
        Integer reqFac = intOrNull(body.get("facilityId"));
        Integer effectiveFac = accessService.resolveFacilityScope(p, reqFac != null ? reqFac : workerFac);

        String buildingName = str(body.get("buildingName"));
        Integer familyUnitId = intOrNull(body.get("familyUnitId"));
        Integer familyMemberId = intOrNull(body.get("familyMemberId"));
        boolean allowDup = Boolean.TRUE.equals(body.get("allowDuplicate"));

        if (!allowDup) {
            Integer dupCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.mbmc_assignments " +
                    "WHERE " + d10("assigned_to_phone") + " = :p10 AND task_type = :tt " +
                    "AND COALESCE(building_name,'') = COALESCE(:bldg,'') " +
                    "AND COALESCE(family_unit_id, 0) = COALESCE(:fid, 0) " +
                    "AND status IN ('DRAFT','ASSIGNED','ACCEPTED','IN_PROGRESS')",
                    new MapSqlParameterSource("p10", p10).addValue("tt", taskType)
                            .addValue("bldg", buildingName).addValue("fid", familyUnitId),
                    Integer.class);
            if (dupCount != null && dupCount > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Duplicate open assignment already exists for this worker, task type, and target");
            }
        }

        String code = "MBMC-" + LocalDate.now().toString().replace("-", "") + "-" + UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        String initialStatus = publishNow ? "ASSIGNED" : "DRAFT";
        String checklistJson = "[]";
        if (body.get("checklist") instanceof List<?> list) {
            try {
                checklistJson = objectMapper.writeValueAsString(list);
            } catch (Exception ignored) {}
        }

        Integer assignId = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_assignments " +
                "(assignment_code, title, task_type, priority, status, facility_id, building_name, wing, floor, flat_unit_number, " +
                " family_unit_id, family_member_id, assigned_to_phone, assigned_by_user, start_date, due_at, instructions, checklist_json, override_reason) " +
                "VALUES (:code, :title, :tt, :pri, :st, :fac, :bldg, :wing, :fl, :flat, :fu, :fm, :worker, :actor, :sd, :due, :inst, CAST(:chk AS jsonb), :ovr) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("code", code)
                        .addValue("title", title)
                        .addValue("tt", taskType)
                        .addValue("pri", priority)
                        .addValue("st", initialStatus)
                        .addValue("fac", effectiveFac)
                        .addValue("bldg", buildingName)
                        .addValue("wing", str(body.get("wing")))
                        .addValue("fl", str(body.get("floor")))
                        .addValue("flat", str(body.get("flatUnitNumber")))
                        .addValue("fu", familyUnitId)
                        .addValue("fm", familyMemberId)
                        .addValue("worker", normWorkerPhone)
                        .addValue("actor", p.actorId())
                        .addValue("sd", startDate)
                        .addValue("due", dueDate)
                        .addValue("inst", str(body.get("instructions")))
                        .addValue("chk", checklistJson)
                        .addValue("ovr", str(body.get("overrideReason"))),
                Integer.class);

        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                "VALUES (:id, NULL, :st, :actor, :reason)",
                new MapSqlParameterSource("id", assignId).addValue("st", initialStatus)
                        .addValue("actor", p.actorId()).addValue("reason", publishNow ? "Published on creation" : "Saved as draft"));

        Integer linkedTaskId = null;
        if (publishNow) {
            linkedTaskId = syncAssignmentToMobileFollowUp(assignId, code, familyUnitId, familyMemberId, normWorkerPhone, taskType, title,
                    str(body.get("instructions")), dueDate);
        }

        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_" + initialStatus, "ASSIGNMENT",
                String.valueOf(assignId), null, code + " -> " + normWorkerPhone, null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "success", true,
                "id", assignId,
                "assignmentCode", code,
                "status", initialStatus,
                "linkedFollowUpTaskId", linkedTaskId != null ? linkedTaskId : 0
        ));
    }

    @PostMapping("/assignments/{id}/publish")
    @Transactional
    public ResponseEntity<Map<String, Object>> publishAssignment(@PathVariable int id) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_CREATE);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM clinicqueue.mbmc_assignments WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Assignment not found");
        Map<String, Object> a = rows.get(0);
        Integer facId = a.get("facility_id") instanceof Number n ? n.intValue() : null;
        if (facId != null) {
            accessService.resolveFacilityScope(p, facId);
        }
        String prevStatus = String.valueOf(a.get("status"));
        if (!"DRAFT".equals(prevStatus) && !"RETURNED".equals(prevStatus)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Only DRAFT or RETURNED assignments can be published");
        }
        jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'ASSIGNED', updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("id", id));
        jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) VALUES (:id, :prev, 'ASSIGNED', :actor, 'Published to mobile sync')",
                new MapSqlParameterSource("id", id).addValue("prev", prevStatus).addValue("actor", p.actorId()));
        Integer linkedId = syncAssignmentToMobileFollowUp(
                id,
                String.valueOf(a.get("assignment_code")),
                a.get("family_unit_id") instanceof Number n ? n.intValue() : null,
                a.get("family_member_id") instanceof Number n ? n.intValue() : null,
                String.valueOf(a.get("assigned_to_phone")),
                String.valueOf(a.get("task_type")),
                String.valueOf(a.get("title")),
                str(a.get("instructions")),
                toLocalDate(a.get("due_at"), LocalDate.now().plusDays(3)));
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_PUBLISHED", "ASSIGNMENT",
                String.valueOf(id), prevStatus, "ASSIGNED", null, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "status", "ASSIGNED", "linkedFollowUpTaskId", linkedId != null ? linkedId : 0));
    }

    @PostMapping("/assignments/{id}/cancel")
    @Transactional
    public ResponseEntity<Map<String, Object>> cancelAssignment(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_CREATE);
        String reason = str(body != null ? body.get("reason") : null);
        if (reason == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cancellation reason is mandatory");

        List<Map<String, Object>> rows = jdbc.queryForList("SELECT status, facility_id, linked_follow_up_task_id FROM clinicqueue.mbmc_assignments WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Assignment not found");
        Integer facId = rows.get(0).get("facility_id") instanceof Number n ? n.intValue() : null;
        if (facId != null) {
            accessService.resolveFacilityScope(p, facId);
        }
        String prev = String.valueOf(rows.get(0).get("status"));
        if ("CANCELLED".equals(prev) || "VERIFIED".equals(prev)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot cancel assignment in status " + prev);
        }
        jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'CANCELLED', cancel_reason = :r, updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("id", id).addValue("r", reason));
        jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) VALUES (:id, :prev, 'CANCELLED', :actor, :r)",
                new MapSqlParameterSource("id", id).addValue("prev", prev).addValue("actor", p.actorId()).addValue("r", reason));

        Object linked = rows.get(0).get("linked_follow_up_task_id");
        if (linked instanceof Number n) {
            jdbc.update("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED' WHERE id = :tid OR offline_id = :oid",
                    new MapSqlParameterSource("tid", n.intValue()).addValue("oid", "mbmc-assign-" + id));
        } else {
            jdbc.update("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED' WHERE offline_id = :oid",
                    new MapSqlParameterSource("oid", "mbmc-assign-" + id));
        }
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_CANCELLED", "ASSIGNMENT",
                String.valueOf(id), prev, "CANCELLED", reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    @PostMapping("/assignments/{id}/reassign")
    @Transactional
    public ResponseEntity<Map<String, Object>> reassign(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_CREATE);
        String newPhone = str(body.get("assignedToPhone"));
        String reason = str(body.get("reason"));
        if (newPhone == null || reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "assignedToPhone and reason are required");
        }
        String p10 = ChoReferralService.lastTenDigits(newPhone);
        List<Map<String, Object>> w = jdbc.queryForList(
                "SELECT phone, is_active FROM clinicqueue.asha_workers WHERE " + d10("phone") + " = :p10 LIMIT 1",
                new MapSqlParameterSource("p10", p10));
        if (w.isEmpty() || Boolean.FALSE.equals(w.get(0).get("is_active"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Target worker not found or inactive");
        }
        String normWorker = String.valueOf(w.get(0).get("phone"));
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM clinicqueue.mbmc_assignments WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Assignment not found");
        Map<String, Object> a = rows.get(0);
        Integer facId = a.get("facility_id") instanceof Number n ? n.intValue() : null;
        if (facId != null) {
            accessService.resolveFacilityScope(p, facId);
        }

        jdbc.update("UPDATE clinicqueue.mbmc_assignments SET assigned_to_phone = :w, updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("w", normWorker).addValue("id", id));
        jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) VALUES (:id, :st, :st, :actor, :r)",
                new MapSqlParameterSource("id", id).addValue("st", a.get("status")).addValue("actor", p.actorId()).addValue("r", "Reassigned to " + normWorker + ": " + reason));
        String curStatus = String.valueOf(a.get("status"));
        if (a.get("linked_follow_up_task_id") instanceof Number n) {
            jdbc.update("UPDATE clinicqueue.follow_up_tasks SET asha_worker_phone = :w, created_at = NOW() WHERE id = :tid",
                    new MapSqlParameterSource("w", normWorker).addValue("tid", n.intValue()));
        } else if (!"DRAFT".equals(curStatus) && !"CANCELLED".equals(curStatus) && !"VERIFIED".equals(curStatus)) {
            syncAssignmentToMobileFollowUp(
                    id,
                    String.valueOf(a.get("assignment_code")),
                    a.get("family_unit_id") instanceof Number fn ? fn.intValue() : null,
                    a.get("family_member_id") instanceof Number mn ? mn.intValue() : null,
                    normWorker,
                    String.valueOf(a.get("task_type")),
                    String.valueOf(a.get("title")),
                    str(a.get("instructions")),
                    toLocalDate(a.get("due_at"), LocalDate.now().plusDays(3)));
        }
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_REASSIGNED", "ASSIGNMENT",
                String.valueOf(id), String.valueOf(a.get("assigned_to_phone")), normWorker, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    @PostMapping("/assignments/{id}/verify")
    @Transactional
    public ResponseEntity<Map<String, Object>> verifyAssignment(@PathVariable int id,
                                                                @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VERIFY);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM clinicqueue.mbmc_assignments WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Assignment not found");

        Map<String, Object> a = rows.get(0);
        Integer facId = a.get("facility_id") instanceof Number n ? n.intValue() : null;
        if (facId != null) {
            accessService.resolveFacilityScope(p, facId);
        }

        String prev = String.valueOf(a.get("status"));
        if ("CANCELLED".equals(prev) || "DRAFT".equals(prev)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot confirm assignment in status " + prev);
        }
        String decision = Optional.ofNullable(str(body != null ? body.get("decision") : null))
                .map(String::toUpperCase).orElse("VERIFIED");
        if (!Set.of("VERIFIED", "RETURNED").contains(decision)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "decision must be VERIFIED or RETURNED");
        }
        if ("RETURNED".equals(decision)) {
            String reason = Optional.ofNullable(str(body != null ? body.get("reason") : null))
                    .orElse("Sent back to ASHA worker for follow-up");
            jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'RETURNED', updated_at = NOW() WHERE id = :id",
                    new MapSqlParameterSource("id", id));
            jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                    "VALUES (:id, :prev, 'RETURNED', :actor, :reason)",
                    new MapSqlParameterSource("id", id).addValue("prev", prev).addValue("actor", p.actorId()).addValue("reason", reason));
            Integer linkedId = syncAssignmentToMobileFollowUp(
                    id,
                    String.valueOf(a.get("assignment_code")),
                    a.get("family_unit_id") instanceof Number fn ? fn.intValue() : null,
                    a.get("family_member_id") instanceof Number mn ? mn.intValue() : null,
                    String.valueOf(a.get("assigned_to_phone")),
                    String.valueOf(a.get("task_type")),
                    String.valueOf(a.get("title")),
                    str(a.get("instructions")),
                    toLocalDate(a.get("due_at"), LocalDate.now().plusDays(3)));
            auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_RETURNED", "ASSIGNMENT",
                    String.valueOf(id), prev, "RETURNED", reason, "WEB_ADMIN");
            return ResponseEntity.ok(Map.of(
                    "success", true,
                    "id", id,
                    "status", "RETURNED",
                    "linkedFollowUpTaskId", linkedId != null ? linkedId : 0));
        }

        if ("VERIFIED".equals(prev)) {
            return ResponseEntity.ok(Map.of("success", true, "id", id, "status", "VERIFIED"));
        }
        String reason = Optional.ofNullable(str(body != null ? body.get("reason") : null))
                .orElse("Confirmed by supervisor");

        jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'VERIFIED', updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("id", id));
        jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                "VALUES (:id, :prev, 'VERIFIED', :actor, :reason)",
                new MapSqlParameterSource("id", id).addValue("prev", prev).addValue("actor", p.actorId()).addValue("reason", reason));
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_VERIFIED", "ASSIGNMENT",
                String.valueOf(id), prev, "VERIFIED", reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "id", id, "status", "VERIFIED"));
    }

    @PostMapping("/assignments/{id}/reopen")
    @Transactional
    public ResponseEntity<Map<String, Object>> reopenAssignment(@PathVariable int id,
                                                                @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.requirePrincipal();
        if (!p.can(MbmcPermission.ASSIGNMENT_VERIFY) && !p.can(MbmcPermission.ASSIGNMENT_CREATE)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing assignment reopen permission");
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM clinicqueue.mbmc_assignments WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Assignment not found");

        Map<String, Object> a = rows.get(0);
        Integer facId = a.get("facility_id") instanceof Number n ? n.intValue() : null;
        if (facId != null) {
            accessService.resolveFacilityScope(p, facId);
        }
        String prev = String.valueOf(a.get("status"));
        if ("CANCELLED".equals(prev) || "DRAFT".equals(prev)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot reopen assignment in status " + prev);
        }
        String targetStatus = Optional.ofNullable(str(body != null ? body.get("status") : null))
                .map(String::toUpperCase).orElse("RETURNED");
        if (!Set.of("RETURNED", "ASSIGNED").contains(targetStatus)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Reopen target status must be RETURNED or ASSIGNED");
        }
        String reason = Optional.ofNullable(str(body != null ? body.get("reason") : null))
                .orElse("Reopened for ASHA follow-up");
        LocalDate nextDue = body != null && str(body.get("dueAt")) != null
                ? LocalDate.parse(str(body.get("dueAt")))
                : toLocalDate(a.get("due_at"), LocalDate.now().plusDays(3));
        String nextInstructions = body != null && str(body.get("instructions")) != null
                ? str(body.get("instructions"))
                : str(a.get("instructions"));

        jdbc.update(
                "UPDATE clinicqueue.mbmc_assignments SET status = :st, due_at = :due, instructions = :inst, updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("st", targetStatus).addValue("due", nextDue).addValue("inst", nextInstructions).addValue("id", id));
        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                "VALUES (:id, :prev, :st, :actor, :reason)",
                new MapSqlParameterSource("id", id).addValue("prev", prev).addValue("st", targetStatus)
                        .addValue("actor", p.actorId()).addValue("reason", reason));
        Integer linkedId = syncAssignmentToMobileFollowUp(
                id,
                String.valueOf(a.get("assignment_code")),
                a.get("family_unit_id") instanceof Number fn ? fn.intValue() : null,
                a.get("family_member_id") instanceof Number mn ? mn.intValue() : null,
                String.valueOf(a.get("assigned_to_phone")),
                String.valueOf(a.get("task_type")),
                String.valueOf(a.get("title")),
                nextInstructions,
                nextDue);
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_REOPENED", "ASSIGNMENT",
                String.valueOf(id), prev, targetStatus, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of(
                "success", true,
                "id", id,
                "status", targetStatus,
                "linkedFollowUpTaskId", linkedId != null ? linkedId : 0));
    }

    @PostMapping("/assignments/confirm-all")
    @Transactional
    public ResponseEntity<Map<String, Object>> confirmAllAssignments(
            @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VERIFY);
        Integer scopedFac = accessService.resolveFacilityScope(p, intOrNull(body != null ? body.get("facilityId") : null));
        String action = Optional.ofNullable(str(body != null ? body.get("action") : null))
                .map(String::toUpperCase).orElse("CONFIRM_WORK");
        List<Integer> ids = intList(body != null ? body.get("assignmentIds") : null);
        String reason = str(body != null ? body.get("reason") : null);

        if ("PUBLISH_ALL".equals(action)) {
            StringBuilder sql = new StringBuilder(
                    "SELECT id, assignment_code, family_unit_id, family_member_id, assigned_to_phone, task_type, title, instructions, due_at " +
                    "FROM clinicqueue.mbmc_assignments WHERE status = 'DRAFT'");
            MapSqlParameterSource params = new MapSqlParameterSource();
            if (scopedFac != null) {
                sql.append(" AND facility_id = :fid");
                params.addValue("fid", scopedFac);
            }
            if (!ids.isEmpty()) {
                sql.append(" AND id IN (:ids)");
                params.addValue("ids", ids);
            }
            List<Map<String, Object>> drafts = jdbc.queryForList(sql.toString(), params);
            String histReason = reason != null ? reason : "Batch published to ASHA mobile app";
            int count = 0;
            for (Map<String, Object> a : drafts) {
                int aid = ((Number) a.get("id")).intValue();
                jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'ASSIGNED', updated_at = NOW() WHERE id = :id",
                        new MapSqlParameterSource("id", aid));
                jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                        "VALUES (:id, 'DRAFT', 'ASSIGNED', :actor, :reason)",
                        new MapSqlParameterSource("id", aid).addValue("actor", p.actorId()).addValue("reason", histReason));
                LocalDate dueDate = a.get("due_at") instanceof java.sql.Date d ? d.toLocalDate() : LocalDate.now().plusDays(3);
                syncAssignmentToMobileFollowUp(
                        aid,
                        String.valueOf(a.get("assignment_code")),
                        a.get("family_unit_id") instanceof Number n ? n.intValue() : null,
                        a.get("family_member_id") instanceof Number n ? n.intValue() : null,
                        String.valueOf(a.get("assigned_to_phone")),
                        String.valueOf(a.get("task_type")),
                        String.valueOf(a.get("title")),
                        str(a.get("instructions")),
                        dueDate);
                count++;
            }
            auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_BATCH_PUBLISHED", "ASSIGNMENT",
                    "BATCH", null, "publishedCount=" + count, histReason, "WEB_ADMIN");
            return ResponseEntity.ok(Map.of("success", true, "action", "PUBLISH_ALL", "confirmedCount", count, "publishedCount", count));
        }

        StringBuilder sql = new StringBuilder("SELECT id, status FROM clinicqueue.mbmc_assignments WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (scopedFac != null) {
            sql.append(" AND facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if (!ids.isEmpty()) {
            sql.append(" AND id IN (:ids) AND status NOT IN ('DRAFT','CANCELLED','VERIFIED')");
            params.addValue("ids", ids);
        } else {
            sql.append(" AND status IN ('PENDING_VERIFICATION','COMPLETED','IN_PROGRESS')");
        }
        List<Map<String, Object>> targets = jdbc.queryForList(sql.toString(), params);
        String histReason = reason != null ? reason : "Batch confirmed by supervisor";
        int count = 0;
        for (Map<String, Object> a : targets) {
            int aid = ((Number) a.get("id")).intValue();
            String prev = String.valueOf(a.get("status"));
            jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'VERIFIED', updated_at = NOW() WHERE id = :id",
                    new MapSqlParameterSource("id", aid));
            jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                    "VALUES (:id, :prev, 'VERIFIED', :actor, :reason)",
                    new MapSqlParameterSource("id", aid).addValue("prev", prev).addValue("actor", p.actorId()).addValue("reason", histReason));
            count++;
        }
        auditService.record(p.actorId(), p.mbmcRole().name(), "ASSIGNMENT_BATCH_VERIFIED", "ASSIGNMENT",
                "BATCH", null, "confirmedCount=" + count, histReason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "action", "CONFIRM_WORK", "confirmedCount", count));
    }

    private Integer syncAssignmentToMobileFollowUp(int assignId, String code, Integer famId, Integer memId,
                                                   String workerPhone, String taskType, String title,
                                                   String instructions, LocalDate dueDate) {
        String normPhone = PhoneNormalizer.normalize(workerPhone);
        if (famId == null) {
            // Prefer an active family of this ASHA when available so mobile task links directly to a household
            List<Integer> fams = jdbc.queryForList(
                    "SELECT id FROM clinicqueue.family_units WHERE " + d10("asha_worker_phone") + " = :w10 " +
                    "AND (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY id LIMIT 1",
                    new MapSqlParameterSource("w10", ChoReferralService.lastTenDigits(workerPhone)), Integer.class);
            if (!fams.isEmpty()) famId = fams.get(0);
        }

        String oid = "mbmc-assign-" + assignId;
        String safeCode = code != null ? code : ("MBMC-" + assignId);
        String safeTitle = title != null ? title : "MBMC Field Task";
        String fullTitle = "[" + safeCode + "] " + safeTitle;
        if (fullTitle.length() > 200) fullTitle = fullTitle.substring(0, 200);
        String safeTaskType = taskType != null && taskType.length() > 50 ? taskType.substring(0, 50)
                : (taskType != null ? taskType : "GENERAL_VISIT");
        LocalDate safeDue = dueDate != null ? dueDate : LocalDate.now().plusDays(3);

        String upsertSql =
                "INSERT INTO clinicqueue.follow_up_tasks " +
                "(family_unit_id, family_member_id, asha_worker_phone, task_type, title, description, due_date, status, offline_id, created_at) " +
                "VALUES (:fid, :mid, :w, :tt, :title, :desc, :due, 'PENDING', :oid, NOW()) " +
                "ON CONFLICT (offline_id) DO UPDATE SET " +
                "family_unit_id = COALESCE(EXCLUDED.family_unit_id, clinicqueue.follow_up_tasks.family_unit_id), " +
                "family_member_id = COALESCE(EXCLUDED.family_member_id, clinicqueue.follow_up_tasks.family_member_id), " +
                "title = EXCLUDED.title, " +
                "description = EXCLUDED.description, " +
                "due_date = EXCLUDED.due_date, " +
                "status = 'PENDING', " +
                "completed_at = NULL, " +
                "cho_approved_at = NULL, " +
                "asha_worker_phone = EXCLUDED.asha_worker_phone, " +
                "task_type = EXCLUDED.task_type, " +
                "created_at = NOW() " +
                "RETURNING id";
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("fid", famId)
                .addValue("mid", memId)
                .addValue("w", normPhone)
                .addValue("tt", safeTaskType)
                .addValue("title", fullTitle)
                .addValue("desc", instructions)
                .addValue("due", safeDue)
                .addValue("oid", oid);

        List<Integer> ids;
        try {
            ids = jdbc.query(upsertSql, params, (rs, rn) -> rs.getInt(1));
        } catch (Exception ex) {
            if (famId == null) {
                try {
                    jdbc.getJdbcTemplate().execute("ALTER TABLE clinicqueue.follow_up_tasks ALTER COLUMN family_unit_id DROP NOT NULL");
                    ids = jdbc.query(upsertSql, params, (rs, rn) -> rs.getInt(1));
                } catch (Exception retryEx) {
                    return null;
                }
            } else {
                throw ex;
            }
        }
        Integer ftId = ids.isEmpty() ? null : ids.get(0);
        if (ftId != null) {
            jdbc.update("UPDATE clinicqueue.mbmc_assignments SET linked_follow_up_task_id = :ft WHERE id = :id",
                    new MapSqlParameterSource("ft", ftId).addValue("id", assignId));
        }
        return ftId;
    }

    private static LocalDate toLocalDate(Object o, LocalDate fallback) {
        if (o instanceof LocalDate ld) return ld;
        if (o instanceof java.sql.Date d) return d.toLocalDate();
        if (o instanceof java.sql.Timestamp ts) return ts.toLocalDateTime().toLocalDate();
        if (o != null) {
            try {
                return LocalDate.parse(o.toString().trim().substring(0, 10));
            } catch (Exception ignored) {}
        }
        return fallback;
    }

    // -------------------------------------------------------------------------
    // Field Visit Monitoring & Supervisor Verification Queue
    // -------------------------------------------------------------------------

    @GetMapping("/visits")
    public ResponseEntity<List<Map<String, Object>>> listVisits(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(required = false) String reviewStatus,
            @RequestParam(required = false) String workerPhone,
            @RequestParam(required = false) String visitStatus) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.VISIT_MONITOR_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);

        String computedReviewStatus =
                "CASE WHEN re.review_status IS NOT NULL THEN re.review_status " +
                "WHEN (v.offline_id IS NOT NULL OR f.latitude IS NOT NULL OR f.building_latitude IS NOT NULL) AND v.visit_status = 'Completed' " +
                "THEN 'LOCATION_VERIFIED' ELSE 'PENDING_VERIFICATION' END";
        String gpsAutoConfirmedExpr =
                "CASE WHEN (v.offline_id IS NOT NULL OR f.latitude IS NOT NULL OR f.building_latitude IS NOT NULL) " +
                "AND v.visit_status = 'Completed' AND COALESCE(re.review_status, '') NOT IN ('RETURNED','REJECTED','ESCALATED') " +
                "THEN TRUE ELSE FALSE END";

        Map<String, Map<String, Object>> workerByP10 = new HashMap<>();
        List<String> scopedPhones = new ArrayList<>();
        for (Map<String, Object> w : jdbc.queryForList(
                "SELECT w.phone, w.name, w.facility_id AS \"facilityId\", fac.name AS \"facilityName\" " +
                "FROM clinicqueue.asha_workers w LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = w.facility_id",
                Map.of())) {
            String rawP = str(w.get("phone"));
            String p10 = rawP != null ? ChoReferralService.lastTenDigits(rawP) : "";
            if (!p10.isEmpty()) {
                workerByP10.putIfAbsent(p10, w);
                Integer wFac = intOrNull(w.get("facilityId"));
                if (scopedFac != null && scopedFac.equals(wFac)) {
                    scopedPhones.add(rawP);
                    scopedPhones.add(p10);
                    scopedPhones.add("+91" + p10);
                }
            }
        }
        if (scopedFac != null && scopedPhones.isEmpty()) {
            return ResponseEntity.ok(List.of());
        }

        StringBuilder sql = new StringBuilder(
                "SELECT v.id, v.offline_id AS \"offlineId\", v.asha_worker_phone AS \"ashaWorkerPhone\", " +
                "COALESCE(v.building_name, f.building_name) AS \"buildingName\", COALESCE(v.wing, f.wing) AS wing, " +
                "COALESCE(v.floor, f.floor) AS floor, COALESCE(v.flat_unit_number, f.flat_unit_number, f.house_number) AS \"flatUnitNumber\", " +
                "f.head_name AS \"familyHeadName\", fm.name AS \"memberName\", " +
                "v.visit_date AS \"visitDate\", v.start_time AS \"localStartTime\", v.end_time AS \"localEndTime\", " +
                "v.created_at AS \"serverReceivedTime\", v.duration_mins AS \"durationMins\", " +
                "v.visit_status AS \"visitStatus\", v.outcome, v.notes, " +
                "CASE WHEN v.offline_id IS NOT NULL THEN 'SYNCED_FROM_MOBILE' ELSE 'SERVER_RECORDED' END AS \"syncStatus\", " +
                gpsAutoConfirmedExpr + " AS \"gpsAutoConfirmed\", " +
                computedReviewStatus + " AS \"reviewStatus\", " +
                "re.reviewer_id AS \"reviewerId\", re.decision_reason AS \"decisionReason\", re.reviewed_at AS \"reviewedAt\" " +
                "FROM clinicqueue.visit_logs v " +
                "LEFT JOIN clinicqueue.family_units f ON f.id = v.family_unit_id " +
                "LEFT JOIN clinicqueue.family_members fm ON fm.id = v.family_member_id " +
                "LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                "WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (scopedFac != null) {
            sql.append(" AND v.asha_worker_phone IN (:facPhones)");
            params.addValue("facPhones", scopedPhones);
        }
        if (workerPhone != null && !workerPhone.isBlank()) {
            String wp10 = ChoReferralService.lastTenDigits(workerPhone);
            sql.append(" AND v.asha_worker_phone IN (:wPhones)");
            params.addValue("wPhones", List.of(workerPhone.trim(), wp10, "+91" + wp10));
        }
        if (visitStatus != null && !visitStatus.isBlank()) {
            sql.append(" AND v.visit_status = :vs");
            params.addValue("vs", visitStatus.trim());
        }
        if (reviewStatus != null && !reviewStatus.isBlank()) {
            String rs = reviewStatus.trim().toUpperCase();
            if ("VERIFIED".equals(rs)) {
                sql.append(" AND (").append(computedReviewStatus).append(") IN ('VERIFIED', 'LOCATION_VERIFIED')");
            } else {
                sql.append(" AND (").append(computedReviewStatus).append(") = :rs");
                params.addValue("rs", rs);
            }
        }
        sql.append(" ORDER BY v.created_at DESC LIMIT 250");
        List<Map<String, Object>> rows = jdbc.queryForList(sql.toString(), params);
        List<Map<String, Object>> enriched = new ArrayList<>(rows.size());
        for (Map<String, Object> r : rows) {
            Map<String, Object> copy = new LinkedHashMap<>(r);
            String w10 = str(r.get("ashaWorkerPhone")) != null ? ChoReferralService.lastTenDigits(str(r.get("ashaWorkerPhone"))) : "";
            Map<String, Object> w = workerByP10.get(w10);
            copy.put("ashaWorkerName", w != null ? w.get("name") : null);
            copy.put("facilityId", w != null ? w.get("facilityId") : null);
            copy.put("facilityName", w != null ? w.get("facilityName") : null);
            enriched.add(copy);
        }
        return ResponseEntity.ok(enriched);
    }

    @PostMapping("/visits/confirm-all")
    @Transactional
    public ResponseEntity<Map<String, Object>> confirmAllVisits(
            @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VERIFY);
        Integer scopedFac = accessService.resolveFacilityScope(p, intOrNull(body != null ? body.get("facilityId") : null));
        String decision = Optional.ofNullable(str(body != null ? body.get("decision") : null))
                .map(String::toUpperCase).orElse("VERIFIED");
        String reason = str(body != null ? body.get("reason") : null);
        if (!Set.of("VERIFIED", "RETURNED", "REJECTED", "ESCALATED").contains(decision)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "decision must be VERIFIED, RETURNED, REJECTED, or ESCALATED");
        }
        if (!"VERIFIED".equals(decision) && reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Reason is mandatory when returning, rejecting, or escalating");
        }
        if (reason == null) {
            reason = "Batch confirmed by supervisor";
        }
        List<Integer> visitIds = intList(body != null ? body.get("visitIds") : null);

        StringBuilder sql = new StringBuilder(
                "SELECT v.id, v.offline_id, v.asha_worker_phone, v.end_time, v.created_at " +
                "FROM clinicqueue.visit_logs v " +
                "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " " +
                "LEFT JOIN clinicqueue.family_units f ON f.id = v.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                "WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource("dec", decision);
        if (scopedFac != null) {
            sql.append(" AND w.facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if (!visitIds.isEmpty()) {
            sql.append(" AND v.id IN (:ids) AND COALESCE(re.review_status, '') <> :dec");
            params.addValue("ids", visitIds);
        } else {
            sql.append(" AND (re.review_status = 'PENDING_VERIFICATION' " +
                    "OR (re.id IS NULL AND NOT ((v.offline_id IS NOT NULL OR f.latitude IS NOT NULL OR f.building_latitude IS NOT NULL) AND v.visit_status = 'Completed')))");
        }

        List<Map<String, Object>> candidates = jdbc.queryForList(sql.toString(), params);
        String actor10 = ChoReferralService.lastTenDigits(p.actorId());
        int confirmedCount = 0;
        for (Map<String, Object> v : candidates) {
            String workerPhone = str(v.get("asha_worker_phone"));
            if (workerPhone != null && !actor10.isEmpty() && ChoReferralService.lastTenDigits(workerPhone).equals(actor10)) {
                continue; // Separation of duties: skip own submissions
            }
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_review_events " +
                    "(entity_type, entity_id, client_event_id, asha_worker_phone, local_event_time, server_received_time, review_status, reviewer_id, reviewer_role, decision_reason, reviewed_at) " +
                    "VALUES ('VISIT_LOG', :eid, :oid, :asha, :lts, :sts, :dec, :rev, :rrole, :reason, NOW()) " +
                    "ON CONFLICT (entity_type, entity_id) DO UPDATE SET review_status = EXCLUDED.review_status, reviewer_id = EXCLUDED.reviewer_id, " +
                    "reviewer_role = EXCLUDED.reviewer_role, decision_reason = EXCLUDED.decision_reason, reviewed_at = NOW()",
                    new MapSqlParameterSource()
                            .addValue("eid", v.get("id"))
                            .addValue("oid", v.get("offline_id"))
                            .addValue("asha", workerPhone)
                            .addValue("lts", v.get("end_time"))
                            .addValue("sts", v.get("created_at"))
                            .addValue("dec", decision)
                            .addValue("rev", p.actorId())
                            .addValue("rrole", p.mbmcRole().name())
                            .addValue("reason", reason));
            confirmedCount++;
        }

        auditService.record(p.actorId(), p.mbmcRole().name(), "VISIT_BATCH_" + decision, "VISIT_LOG",
                "BATCH", null, "confirmedCount=" + confirmedCount + " decision=" + decision, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "confirmedCount", confirmedCount, "decision", decision));
    }

    @PostMapping("/visits/{id}/review")
    @Transactional
    public ResponseEntity<Map<String, Object>> reviewVisit(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VERIFY);
        String decision = Optional.ofNullable(str(body.get("decision"))).map(String::toUpperCase).orElse("");
        String reason = str(body.get("reason"));
        if (!Set.of("VERIFIED", "RETURNED", "REJECTED", "ESCALATED").contains(decision)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "decision must be VERIFIED, RETURNED, REJECTED, or ESCALATED");
        }
        if ((!"VERIFIED".equals(decision)) && reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Reason is mandatory when returning, rejecting, or escalating");
        }

        List<Map<String, Object>> vRows = jdbc.queryForList(
                "SELECT id, offline_id, asha_worker_phone, end_time, created_at FROM clinicqueue.visit_logs WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (vRows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Visit log not found");
        Map<String, Object> v = vRows.get(0);
        String workerPhone = str(v.get("asha_worker_phone"));
        if (workerPhone != null && ChoReferralService.lastTenDigits(workerPhone).equals(ChoReferralService.lastTenDigits(p.actorId()))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Separation of duties: cannot verify your own submission");
        }

        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_review_events " +
                "(entity_type, entity_id, client_event_id, asha_worker_phone, local_event_time, server_received_time, review_status, reviewer_id, reviewer_role, decision_reason, reviewed_at) " +
                "VALUES ('VISIT_LOG', :eid, :oid, :asha, :lts, :sts, :dec, :rev, :rrole, :reason, NOW()) " +
                "ON CONFLICT (entity_type, entity_id) DO UPDATE SET review_status = EXCLUDED.review_status, reviewer_id = EXCLUDED.reviewer_id, " +
                "reviewer_role = EXCLUDED.reviewer_role, decision_reason = EXCLUDED.decision_reason, reviewed_at = NOW()",
                new MapSqlParameterSource()
                        .addValue("eid", id)
                        .addValue("oid", v.get("offline_id"))
                        .addValue("asha", workerPhone)
                        .addValue("lts", v.get("end_time"))
                        .addValue("sts", v.get("created_at"))
                        .addValue("dec", decision)
                        .addValue("rev", p.actorId())
                        .addValue("rrole", p.mbmcRole().name())
                        .addValue("reason", reason));

        auditService.record(p.actorId(), p.mbmcRole().name(), "VISIT_" + decision, "VISIT_LOG",
                String.valueOf(id), null, decision, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "reviewStatus", decision));
    }

    @GetMapping("/work/pending-by-asha")
    public ResponseEntity<List<Map<String, Object>>> pendingWorkByAsha(
            @RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();
        List<Map<String, Object>> workers = jdbc.queryForList(
                "SELECT w.phone, w.name, UPPER(COALESCE(w.role,'ASHA')) AS role, " +
                "COALESCE(w.village_name,'—') AS \"villageName\", COALESCE(fac.name,'Unassigned') AS \"facilityName\" " +
                "FROM clinicqueue.asha_workers w LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = w.facility_id " +
                "WHERE (w.is_active IS NULL OR w.is_active = TRUE) " +
                (scopedFac != null ? "AND w.facility_id = :fid " : "") +
                "ORDER BY w.name", fp);
        if (workers.isEmpty()) return ResponseEntity.ok(workers);

        Map<String, Long> pendingVisits = new HashMap<>();
        Map<String, Long> confirmedVisits = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT v.asha_worker_phone AS phone, " +
                "COUNT(*) FILTER (WHERE COALESCE(re.review_status,'PENDING_VERIFICATION') = 'PENDING_VERIFICATION') AS pend_v, " +
                "COUNT(*) FILTER (WHERE COALESCE(re.review_status,'') = 'VERIFIED') AS conf_v " +
                "FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                "WHERE v.asha_worker_phone IS NOT NULL GROUP BY v.asha_worker_phone", Map.of())) {
            String k = str(r.get("phone")) != null ? ChoReferralService.lastTenDigits(str(r.get("phone"))) : "";
            if (!k.isEmpty()) {
                pendingVisits.merge(k, ((Number) r.get("pend_v")).longValue(), Long::sum);
                confirmedVisits.merge(k, ((Number) r.get("conf_v")).longValue(), Long::sum);
            }
        }

        Map<String, Long> openTasks = new HashMap<>();
        Map<String, Long> draftTasks = new HashMap<>();
        Map<String, Long> confirmedTasks = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT assigned_to_phone AS phone, " +
                "COUNT(*) FILTER (WHERE status NOT IN ('VERIFIED','CANCELLED','DRAFT')) AS open_t, " +
                "COUNT(*) FILTER (WHERE status = 'DRAFT') AS draft_t, " +
                "COUNT(*) FILTER (WHERE status = 'VERIFIED') AS conf_t " +
                "FROM clinicqueue.mbmc_assignments GROUP BY assigned_to_phone", Map.of())) {
            String k = str(r.get("phone")) != null ? ChoReferralService.lastTenDigits(str(r.get("phone"))) : "";
            if (!k.isEmpty()) {
                openTasks.merge(k, ((Number) r.get("open_t")).longValue(), Long::sum);
                draftTasks.merge(k, ((Number) r.get("draft_t")).longValue(), Long::sum);
                confirmedTasks.merge(k, ((Number) r.get("conf_t")).longValue(), Long::sum);
            }
        }

        List<Map<String, Object>> out = new ArrayList<>(workers.size());
        for (Map<String, Object> w : workers) {
            Map<String, Object> row = new LinkedHashMap<>(w);
            String k = str(w.get("phone")) != null ? ChoReferralService.lastTenDigits(str(w.get("phone"))) : "";
            row.put("pendingVisits", pendingVisits.getOrDefault(k, 0L));
            row.put("confirmedVisits", confirmedVisits.getOrDefault(k, 0L));
            row.put("openTasks", openTasks.getOrDefault(k, 0L));
            row.put("draftTasks", draftTasks.getOrDefault(k, 0L));
            row.put("confirmedTasks", confirmedTasks.getOrDefault(k, 0L));
            out.add(row);
        }
        return ResponseEntity.ok(out);
    }

    @PostMapping("/work/confirm-by-asha")
    @Transactional
    public ResponseEntity<Map<String, Object>> confirmWorkByAsha(
            @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.ASSIGNMENT_VERIFY);
        Integer scopedFac = accessService.resolveFacilityScope(p, intOrNull(body != null ? body.get("facilityId") : null));
        List<String> w10List = phone10List(body != null ? body.get("workerPhones") : null);
        String reason = Optional.ofNullable(str(body != null ? body.get("reason") : null)).orElse("Confirmed for selected ASHA worker(s)");

        MapSqlParameterSource vParams = new MapSqlParameterSource("dec", "VERIFIED");
        StringBuilder vSql = new StringBuilder(
                "SELECT v.id, v.offline_id, v.asha_worker_phone, v.end_time, v.created_at " +
                "FROM clinicqueue.visit_logs v " +
                "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " " +
                "LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                "WHERE COALESCE(re.review_status, 'PENDING_VERIFICATION') = 'PENDING_VERIFICATION'");
        if (scopedFac != null) {
            vSql.append(" AND w.facility_id = :fid");
            vParams.addValue("fid", scopedFac);
        }
        if (!w10List.isEmpty()) {
            vSql.append(" AND " + d10("v.asha_worker_phone") + " IN (:w10s)");
            vParams.addValue("w10s", w10List);
        }

        String actor10 = ChoReferralService.lastTenDigits(p.actorId());
        int confirmedVisits = 0;
        for (Map<String, Object> v : jdbc.queryForList(vSql.toString(), vParams)) {
            String workerPhone = str(v.get("asha_worker_phone"));
            if (workerPhone != null && !actor10.isEmpty() && ChoReferralService.lastTenDigits(workerPhone).equals(actor10)) {
                continue;
            }
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_review_events " +
                    "(entity_type, entity_id, client_event_id, asha_worker_phone, local_event_time, server_received_time, review_status, reviewer_id, reviewer_role, decision_reason, reviewed_at) " +
                    "VALUES ('VISIT_LOG', :eid, :oid, :asha, :lts, :sts, 'VERIFIED', :rev, :rrole, :reason, NOW()) " +
                    "ON CONFLICT (entity_type, entity_id) DO UPDATE SET review_status = 'VERIFIED', reviewer_id = EXCLUDED.reviewer_id, " +
                    "reviewer_role = EXCLUDED.reviewer_role, decision_reason = EXCLUDED.decision_reason, reviewed_at = NOW()",
                    new MapSqlParameterSource()
                            .addValue("eid", v.get("id"))
                            .addValue("oid", v.get("offline_id"))
                            .addValue("asha", workerPhone)
                            .addValue("lts", v.get("end_time"))
                            .addValue("sts", v.get("created_at"))
                            .addValue("rev", p.actorId())
                            .addValue("rrole", p.mbmcRole().name())
                            .addValue("reason", reason));
            confirmedVisits++;
        }

        MapSqlParameterSource aParams = new MapSqlParameterSource();
        StringBuilder aSql = new StringBuilder(
                "SELECT id, status FROM clinicqueue.mbmc_assignments WHERE status NOT IN ('VERIFIED','CANCELLED','DRAFT')");
        if (scopedFac != null) {
            aSql.append(" AND facility_id = :fid");
            aParams.addValue("fid", scopedFac);
        }
        if (!w10List.isEmpty()) {
            aSql.append(" AND " + d10("assigned_to_phone") + " IN (:w10s)");
            aParams.addValue("w10s", w10List);
        }
        int confirmedActivities = 0;
        for (Map<String, Object> a : jdbc.queryForList(aSql.toString(), aParams)) {
            int aid = ((Number) a.get("id")).intValue();
            String prev = String.valueOf(a.get("status"));
            jdbc.update("UPDATE clinicqueue.mbmc_assignments SET status = 'VERIFIED', updated_at = NOW() WHERE id = :id",
                    new MapSqlParameterSource("id", aid));
            jdbc.update("INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) VALUES (:id, :prev, 'VERIFIED', :actor, :reason)",
                    new MapSqlParameterSource("id", aid).addValue("prev", prev).addValue("actor", p.actorId()).addValue("reason", reason));
            confirmedActivities++;
        }

        auditService.record(p.actorId(), p.mbmcRole().name(), "WORK_CONFIRMED_BY_ASHA", "WORK_BATCH",
                "BATCH", null, "visits=" + confirmedVisits + " activities=" + confirmedActivities + " workers=" + w10List.size(),
                reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of(
                "success", true,
                "confirmedVisits", confirmedVisits,
                "confirmedActivities", confirmedActivities,
                "confirmedCount", confirmedVisits + confirmedActivities,
                "workerCount", w10List.size()
        ));
    }

    private static List<String> phone10List(Object o) {
        if (!(o instanceof List<?> raw)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : raw) {
            if (item == null) continue;
            String d = ChoReferralService.lastTenDigits(item.toString());
            if (!d.isEmpty()) out.add(d);
        }
        return out;
    }

    private int queryInt(String sql, MapSqlParameterSource params) {
        Integer n = jdbc.queryForObject(sql, params, Integer.class);
        return n != null ? n : 0;
    }

    private static int intOrZero(Object o) {
        Integer v = intOrNull(o);
        return v != null ? v : 0;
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

    private static List<Integer> intList(Object o) {
        if (!(o instanceof List<?> raw)) return List.of();
        List<Integer> out = new ArrayList<>();
        for (Object item : raw) {
            Integer v = intOrNull(item);
            if (v != null) out.add(v);
        }
        return out;
    }
}
