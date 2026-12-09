package com.qdischarge.clinicqueue.mbmc.controller;

import com.qdischarge.clinicqueue.mbmc.security.MbmcAccessService;
import com.qdischarge.clinicqueue.mbmc.security.MbmcPermission;
import com.qdischarge.clinicqueue.mbmc.service.MbmcAuditService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSchemaService;
import com.qdischarge.clinicqueue.mbmc.service.MbmcSeedService;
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
 * Health Programme Workflows: Maternal & Child Health, Immunisation, NCD,
 * TB & Referrals (restricted), Vector-Borne Surveillance, and Outreach Camps.
 */
@RestController
@RequestMapping("/api/mbmc/programmes")
@RequiredArgsConstructor
public class MbmcProgrammesController {

    private final NamedParameterJdbcTemplate jdbc;
    private final MbmcAccessService accessService;
    private final MbmcAuditService auditService;
    private final MbmcSchemaService schemaService;
    private final MbmcSeedService seedService;

    private static final String D10 = "RIGHT(regexp_replace(COALESCE(%s, ''), '[^0-9]', '', 'g'), 10)";
    private static String d10(String col) { return String.format(D10, col); }

    private void init() {
        schemaService.ensureSchema();
        seedService.ensureBaselineData();
    }

    // -------------------------------------------------------------------------
    // Maternal & Child Health (MCH)
    // -------------------------------------------------------------------------

    @GetMapping("/mch")
    public ResponseEntity<Map<String, Object>> mchWorkspace(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_MCH_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();
        String facFilter = scopedFac != null ? " AND f.facility_id = :fid" : "";

        List<Map<String, Object>> pregnantQueue = jdbc.queryForList(
                "SELECT m.id, m.name, m.age, m.is_hrp AS \"isHrp\", m.lmp_date AS \"lmpDate\", " +
                "m.expected_delivery_date AS \"expectedDeliveryDate\", m.follow_up_due_date AS \"followUpDueDate\", " +
                "m.follow_up_reason AS \"followUpReason\", f.head_name AS \"familyHeadName\", " +
                "f.building_name AS \"buildingName\", f.village_name AS \"villageName\", " +
                "f.facility_id AS \"facilityId\", fac.name AS \"facilityName\", f.asha_worker_phone AS \"ashaWorkerPhone\", " +
                "e.risk_level AS \"enrolmentRiskLevel\", e.risk_source AS \"riskSource\", e.risk_reason AS \"riskReason\", e.status AS \"enrolmentStatus\" " +
                "FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "LEFT JOIN clinicqueue.mbmc_programme_enrolments e ON e.family_member_id = m.id AND e.programme = 'MATERNAL' " +
                "WHERE m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) " +
                facFilter + " ORDER BY m.is_hrp DESC, m.expected_delivery_date ASC NULLS LAST LIMIT 200", fp);

        return ResponseEntity.ok(Map.of(
                "pregnantQueue", pregnantQueue,
                "totalPregnant", pregnantQueue.size(),
                "hrpCount", pregnantQueue.stream().filter(r -> Boolean.TRUE.equals(r.get("isHrp"))).count(),
                "clinicalNote", "High-risk status reflects clinician-entered or approved programme flags only; no automated diagnosis is performed."
        ));
    }

    @PostMapping("/mch/risk-flag")
    public ResponseEntity<Map<String, Object>> updateMchRiskFlag(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_MCH_MANAGE);
        Integer memberId = intOrNull(body.get("memberId"));
        boolean isHrp = Boolean.TRUE.equals(body.get("isHrp"));
        String reason = str(body.get("riskReason"));
        if (memberId == null || reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "memberId and riskReason are required");
        }
        jdbc.update("UPDATE clinicqueue.family_members SET is_hrp = :hrp, follow_up_reason = :r, updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("hrp", isHrp).addValue("r", reason).addValue("id", memberId));
        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_programme_enrolments (family_member_id, programme, risk_level, risk_source, risk_reason, status, created_by, updated_by) " +
                "VALUES (:mid, 'MATERNAL', :rl, 'CLINICIAN_ENTERED', :r, 'ACTIVE', :actor, :actor)",
                new MapSqlParameterSource("mid", memberId)
                        .addValue("rl", isHrp ? "HIGH_RISK" : "ROUTINE")
                        .addValue("r", reason)
                        .addValue("actor", p.actorId()));
        auditService.record(p.actorId(), p.mbmcRole().name(), "MCH_RISK_UPDATED", "BENEFICIARY",
                String.valueOf(memberId), null, "isHrp=" + isHrp, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    // -------------------------------------------------------------------------
    // Immunisation
    // -------------------------------------------------------------------------

    @GetMapping("/immunisation")
    public ResponseEntity<Map<String, Object>> immunisationQueue(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_IMMUNIZATION_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        List<Map<String, Object>> children = jdbc.queryForList(
                "SELECT m.id, m.name, m.age, m.dob, m.gender, m.follow_up_due_date AS \"dueDate\", " +
                "f.head_name AS \"familyHeadName\", f.building_name AS \"buildingName\", f.village_name AS \"villageName\", " +
                "fac.name AS \"facilityName\", f.asha_worker_phone AS \"ashaWorkerPhone\", " +
                "COALESCE(e.status, 'DUE') AS \"immunisationStatus\", e.risk_reason AS \"statusNote\" " +
                "FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "LEFT JOIN clinicqueue.mbmc_programme_enrolments e ON e.family_member_id = m.id AND e.programme = 'CHILD_IMMUNIZATION' " +
                "WHERE m.age IS NOT NULL AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) " +
                (scopedFac != null ? "AND f.facility_id = :fid " : "") +
                "ORDER BY m.age ASC, m.name LIMIT 200", fp);

        return ResponseEntity.ok(Map.of("children", children, "count", children.size()));
    }

    @PostMapping("/immunisation/{memberId}/status")
    public ResponseEntity<Map<String, Object>> updateImmunisationStatus(@PathVariable int memberId, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_MCH_MANAGE);
        String status = Optional.ofNullable(str(body.get("status"))).map(String::toUpperCase).orElse("");
        String reason = str(body.get("reason"));
        if (!Set.of("DUE", "COMPLETED", "MISSED", "DEFERRED", "TRANSFERRED_OUT", "NOT_TRACEABLE").contains(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid immunisation status");
        }
        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_programme_enrolments (family_member_id, programme, status, risk_reason, next_due_date, created_by, updated_by) " +
                "VALUES (:mid, 'CHILD_IMMUNIZATION', :st, :r, :nd, :actor, :actor)",
                new MapSqlParameterSource("mid", memberId).addValue("st", status).addValue("r", reason)
                        .addValue("nd", str(body.get("nextDueDate")) != null ? LocalDate.parse(str(body.get("nextDueDate"))) : null)
                        .addValue("actor", p.actorId()));
        auditService.record(p.actorId(), p.mbmcRole().name(), "IMMUNISATION_STATUS_UPDATED", "BENEFICIARY",
                String.valueOf(memberId), null, status, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true));
    }

    // -------------------------------------------------------------------------
    // NCD Programme
    // -------------------------------------------------------------------------

    @GetMapping("/ncd")
    public ResponseEntity<Map<String, Object>> ncdQueue(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_NCD_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        List<Map<String, Object>> cases = jdbc.queryForList(
                "SELECT m.id, m.name, m.age, m.gender, m.chronic_condition_type AS \"conditionType\", " +
                "m.follow_up_due_date AS \"followUpDueDate\", f.village_name AS \"villageName\", " +
                "f.building_name AS \"buildingName\", fac.name AS \"facilityName\", f.asha_worker_phone AS \"ashaWorkerPhone\" " +
                "FROM clinicqueue.family_members m " +
                "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "WHERE m.has_chronic_condition = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) " +
                (scopedFac != null ? "AND f.facility_id = :fid " : "") +
                "ORDER BY m.follow_up_due_date ASC NULLS LAST LIMIT 200", fp);

        return ResponseEntity.ok(Map.of("cases", cases, "count", cases.size()));
    }

    // -------------------------------------------------------------------------
    // TB & Referrals (Strictly Scoped)
    // -------------------------------------------------------------------------

    @GetMapping("/tb")
    public ResponseEntity<Map<String, Object>> tbReferrals(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_TB_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        List<Map<String, Object>> referrals = jdbc.queryForList(
                "SELECT t.id, t.task_type AS \"taskType\", t.title, t.status, t.due_date AS \"dueDate\", " +
                "t.cho_approved_at AS \"choApprovedAt\", t.cho_note AS \"choNote\", " +
                "f.village_name AS \"villageName\", fac.name AS \"facilityName\", " +
                "a.name AS \"ashaWorkerName\", t.asha_worker_phone AS \"ashaWorkerPhone\" " +
                "FROM clinicqueue.follow_up_tasks t " +
                "LEFT JOIN clinicqueue.family_units f ON f.id = t.family_unit_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                "LEFT JOIN clinicqueue.asha_workers a ON " + d10("a.phone") + " = " + d10("t.asha_worker_phone") + " " +
                "WHERE t.task_type IN ('ASHA_TO_CHO_REFERRAL','REFERRAL_CONFIRMATION','REFERRAL_MISSED','TB_REFERRAL_FOLLOWUP') " +
                (scopedFac != null ? "AND f.facility_id = :fid " : "") +
                "ORDER BY t.created_at DESC LIMIT 200", fp);

        return ResponseEntity.ok(Map.of(
                "referrals", referrals,
                "integrationNotice", "Controlled referral tracking only. Direct Nikshay/NTEP API exchange requires formal authority approval and credentials."
        ));
    }

    // -------------------------------------------------------------------------
    // Vector-Borne Disease & Monsoon Surveillance
    // -------------------------------------------------------------------------

    @GetMapping("/vector")
    public ResponseEntity<Map<String, Object>> vectorSurveillance(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_VECTOR_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        List<Map<String, Object>> inspections = jdbc.queryForList(
                "SELECT v.id, v.facility_id AS \"facilityId\", fac.name AS \"facilityName\", v.building_name AS \"buildingName\", " +
                "v.households_inspected AS \"householdsInspected\", v.containers_checked AS \"containersChecked\", " +
                "v.larval_finding AS \"larvalFinding\", v.fever_cases_found AS \"feverCasesFound\", " +
                "v.referral_count AS \"referralCount\", v.action_taken AS \"actionTaken\", v.inspection_date AS \"inspectionDate\", v.notes " +
                "FROM clinicqueue.mbmc_vector_inspections v " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = v.facility_id " +
                (scopedFac != null ? "WHERE v.facility_id = :fid " : "") +
                "ORDER BY v.inspection_date DESC, v.id DESC LIMIT 200", fp);

        // Configurable threshold alert (default 3 positive larval/fever findings in 7 days)
        int clusterThreshold = 3;
        int windowDays = 7;
        List<Map<String, Object>> clusterSignals = jdbc.queryForList(
                "SELECT COALESCE(fac.name, 'Unassigned') AS \"facilityName\", COALESCE(v.building_name, 'General Area') AS \"buildingName\", " +
                "COUNT(*) FILTER (WHERE v.larval_finding = 'BREEDING_DETECTED' OR v.fever_cases_found > 0) AS \"signalCount\", " +
                "SUM(v.households_inspected) AS \"householdsInspected\" " +
                "FROM clinicqueue.mbmc_vector_inspections v " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = v.facility_id " +
                "WHERE v.inspection_date >= CURRENT_DATE - :win " +
                (scopedFac != null ? "AND v.facility_id = :fid " : "") +
                "GROUP BY fac.name, v.building_name " +
                "HAVING COUNT(*) FILTER (WHERE v.larval_finding = 'BREEDING_DETECTED' OR v.fever_cases_found > 0) >= :thresh",
                new MapSqlParameterSource("win", windowDays).addValue("thresh", clusterThreshold)
                        .addValue("fid", scopedFac));

        return ResponseEntity.ok(Map.of(
                "inspections", inspections,
                "clusterSignals", clusterSignals,
                "thresholdConfig", Map.of(
                        "thresholdCount", clusterThreshold,
                        "windowDays", windowDays,
                        "note", "Signals require public-health officer verification before declaring an outbreak."
                )
        ));
    }

    @PostMapping("/vector")
    public ResponseEntity<Map<String, Object>> recordVectorInspection(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_OUTREACH_MANAGE);
        Integer facId = accessService.resolveFacilityScope(p, intOrNull(body.get("facilityId")));
        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_vector_inspections " +
                "(facility_id, building_name, households_inspected, containers_checked, larval_finding, fever_cases_found, referral_count, action_taken, inspector_phone, inspection_date, notes) " +
                "VALUES (:fid, :bldg, :hh, :cnt, :lf, :fev, :ref, :act, :insp, :dt, :notes) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("fid", facId)
                        .addValue("bldg", str(body.get("buildingName")))
                        .addValue("hh", intOrZero(body.get("householdsInspected")))
                        .addValue("cnt", intOrZero(body.get("containersChecked")))
                        .addValue("lf", Optional.ofNullable(str(body.get("larvalFinding"))).orElse("NEGATIVE").toUpperCase())
                        .addValue("fev", intOrZero(body.get("feverCasesFound")))
                        .addValue("ref", intOrZero(body.get("referralCount")))
                        .addValue("act", str(body.get("actionTaken")))
                        .addValue("insp", p.actorId())
                        .addValue("dt", str(body.get("inspectionDate")) != null ? LocalDate.parse(str(body.get("inspectionDate"))) : LocalDate.now())
                        .addValue("notes", str(body.get("notes"))),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "VECTOR_INSPECTION_RECORDED", "VECTOR_INSPECTION",
                String.valueOf(id), null, str(body.get("buildingName")), null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    // -------------------------------------------------------------------------
    // Outreach & Health Camps
    // -------------------------------------------------------------------------

    @GetMapping("/outreach")
    public ResponseEntity<List<Map<String, Object>>> listCamps(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.OVERVIEW_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        return ResponseEntity.ok(jdbc.queryForList(
                "SELECT c.id, c.title, c.programme, c.facility_id AS \"facilityId\", fac.name AS \"facilityName\", " +
                "c.venue, c.camp_date AS \"campDate\", c.start_time AS \"startTime\", c.end_time AS \"endTime\", " +
                "c.target_population AS \"targetPopulation\", c.staffing_notes AS \"staffingNotes\", " +
                "c.supplies_notes AS \"suppliesNotes\", c.mobilized_count AS \"mobilizedCount\", " +
                "c.attended_count AS \"attendedCount\", c.services_delivered AS \"servicesDelivered\", " +
                "c.referrals_count AS \"referralsCount\", c.status, c.created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_outreach_camps c " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = c.facility_id " +
                (scopedFac != null ? "WHERE c.facility_id = :fid " : "") +
                "ORDER BY c.camp_date DESC, c.id DESC",
                scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource()));
    }

    @PostMapping("/outreach")
    public ResponseEntity<Map<String, Object>> createCamp(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_OUTREACH_MANAGE);
        String title = str(body.get("title"));
        String venue = str(body.get("venue"));
        String campDate = str(body.get("campDate"));
        if (title == null || venue == null || campDate == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "title, venue, and campDate are required");
        }
        Integer facId = accessService.resolveFacilityScope(p, intOrNull(body.get("facilityId")));
        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_outreach_camps " +
                "(title, programme, facility_id, venue, camp_date, start_time, end_time, target_population, staffing_notes, supplies_notes, mobilized_count, status, created_by) " +
                "VALUES (:title, :prog, :fid, :venue, :dt, :st, :et, :tp, :staff, :sup, :mob, 'PLANNED', :actor) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("title", title)
                        .addValue("prog", Optional.ofNullable(str(body.get("programme"))).orElse("GENERAL_HEALTH"))
                        .addValue("fid", facId)
                        .addValue("venue", venue)
                        .addValue("dt", LocalDate.parse(campDate))
                        .addValue("st", str(body.get("startTime")))
                        .addValue("et", str(body.get("endTime")))
                        .addValue("tp", str(body.get("targetPopulation")))
                        .addValue("staff", str(body.get("staffingNotes")))
                        .addValue("sup", str(body.get("suppliesNotes")))
                        .addValue("mob", intOrZero(body.get("mobilizedCount")))
                        .addValue("actor", p.actorId()),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "OUTREACH_CAMP_CREATED", "OUTREACH_CAMP",
                String.valueOf(id), null, title, null, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    @PatchMapping("/outreach/{id}")
    public ResponseEntity<Map<String, Object>> updateCamp(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.PROGRAMME_OUTREACH_MANAGE);
        jdbc.update(
                "UPDATE clinicqueue.mbmc_outreach_camps SET " +
                "mobilized_count = COALESCE(:mob, mobilized_count), attended_count = COALESCE(:att, attended_count), " +
                "services_delivered = COALESCE(:srv, services_delivered), referrals_count = COALESCE(:ref, referrals_count), " +
                "status = COALESCE(:st, status), updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("id", id)
                        .addValue("mob", intOrNull(body.get("mobilizedCount")))
                        .addValue("att", intOrNull(body.get("attendedCount")))
                        .addValue("srv", intOrNull(body.get("servicesDelivered")))
                        .addValue("ref", intOrNull(body.get("referralsCount")))
                        .addValue("st", str(body.get("status"))));
        auditService.record(p.actorId(), p.mbmcRole().name(), "OUTREACH_CAMP_UPDATED", "OUTREACH_CAMP",
                String.valueOf(id), null, body.toString(), null, "WEB_ADMIN");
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

    private static int intOrZero(Object o) {
        Integer n = intOrNull(o);
        return n != null ? Math.max(0, n) : 0;
    }
}
