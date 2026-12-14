package com.qdischarge.clinicqueue.mbmc.controller;

import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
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
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.*;

/**
 * Configurable Incentive Engine (versioned rates, verified-only claim calculation, multi-stage approvals),
 * Immutable Inventory Ledger, and Permission-Scoped Reports & Audited Exports.
 */
@RestController
@RequestMapping("/api/mbmc")
@RequiredArgsConstructor
public class MbmcFinanceAndReportsController {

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
    // Incentive Rate Versions & Claims Workbench
    // -------------------------------------------------------------------------

    @GetMapping("/incentives/rates")
    public ResponseEntity<List<Map<String, Object>>> listRates(@RequestParam(required = false) Boolean activeOnly) {
        init();
        accessService.require(MbmcPermission.INCENTIVE_VIEW);
        String sql =
                "SELECT id, task_code AS \"taskCode\", task_name AS \"taskName\", scheme, worker_category AS \"workerCategory\", " +
                "geography, amount, unit, eligibility_condition AS \"eligibilityCondition\", " +
                "evidence_requirement AS \"evidenceRequirement\", monthly_cap AS \"monthlyCap\", funding_source AS \"fundingSource\", " +
                "effective_from AS \"effectiveFrom\", effective_to AS \"effectiveTo\", source_document AS \"sourceDocument\", " +
                "approving_authority AS \"approvingAuthority\", is_demo_rate AS \"isDemoRate\", is_active AS \"isActive\", created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_incentive_rate_versions " +
                (Boolean.TRUE.equals(activeOnly) ? "WHERE is_active = TRUE " : "") +
                "ORDER BY task_code, effective_from DESC, id DESC";
        return ResponseEntity.ok(jdbc.queryForList(sql, Map.of()));
    }

    @PostMapping("/incentives/rates")
    @Transactional
    public ResponseEntity<Map<String, Object>> createRateVersion(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INCENTIVE_RATE_MANAGE);
        String taskCode = str(body.get("taskCode"));
        String taskName = str(body.get("taskName"));
        String scheme = str(body.get("scheme"));
        String sourceDoc = str(body.get("sourceDocument"));
        String authority = str(body.get("approvingAuthority"));
        String effFromRaw = str(body.get("effectiveFrom"));
        BigDecimal amount = decimalOrNull(body.get("amount"));
        if (taskCode == null || taskName == null || scheme == null || amount == null || effFromRaw == null || sourceDoc == null || authority == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "taskCode, taskName, scheme, amount, effectiveFrom, sourceDocument, and approvingAuthority are required");
        }
        LocalDate effFrom = LocalDate.parse(effFromRaw);

        // Close out any prior open active version for this task_code without altering historical claims
        jdbc.update(
                "UPDATE clinicqueue.mbmc_incentive_rate_versions SET effective_to = :prevEnd, is_active = FALSE " +
                "WHERE UPPER(task_code) = UPPER(:tc) AND is_active = TRUE AND effective_from < :eff",
                new MapSqlParameterSource("prevEnd", effFrom.minusDays(1)).addValue("tc", taskCode).addValue("eff", effFrom));

        Integer id = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_incentive_rate_versions " +
                "(task_code, task_name, scheme, worker_category, geography, amount, unit, eligibility_condition, evidence_requirement, " +
                " monthly_cap, funding_source, effective_from, effective_to, source_document, approving_authority, is_demo_rate, is_active, created_by) " +
                "VALUES (:tc, :tn, :sch, :wc, :geo, :amt, :unit, :elig, :evid, :cap, :fund, :ef, :et, :sdoc, :auth, :demo, TRUE, :actor) RETURNING id",
                new MapSqlParameterSource()
                        .addValue("tc", taskCode.toUpperCase())
                        .addValue("tn", taskName)
                        .addValue("sch", scheme)
                        .addValue("wc", Optional.ofNullable(str(body.get("workerCategory"))).orElse("ASHA"))
                        .addValue("geo", Optional.ofNullable(str(body.get("geography"))).orElse("URBAN"))
                        .addValue("amt", amount)
                        .addValue("unit", Optional.ofNullable(str(body.get("unit"))).orElse("PER_VERIFIED_EVENT"))
                        .addValue("elig", Optional.ofNullable(str(body.get("eligibilityCondition"))).orElse("Supervisor verified event"))
                        .addValue("evid", Optional.ofNullable(str(body.get("evidenceRequirement"))).orElse("Visit log + verification"))
                        .addValue("cap", intOrNull(body.get("monthlyCap")))
                        .addValue("fund", Optional.ofNullable(str(body.get("fundingSource"))).orElse("NHM / MBMC"))
                        .addValue("ef", effFrom)
                        .addValue("et", str(body.get("effectiveTo")) != null ? LocalDate.parse(str(body.get("effectiveTo"))) : null)
                        .addValue("sdoc", sourceDoc)
                        .addValue("auth", authority)
                        .addValue("demo", !Boolean.FALSE.equals(body.get("isDemoRate")))
                        .addValue("actor", p.actorId()),
                Integer.class);
        auditService.record(p.actorId(), p.mbmcRole().name(), "INCENTIVE_RATE_VERSION_CREATED", "INCENTIVE_RATE",
                String.valueOf(id), null, taskCode + " amount=" + amount + " from " + effFrom, sourceDoc, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "id", id));
    }

    @GetMapping("/incentives/claims")
    public ResponseEntity<List<Map<String, Object>>> listClaims(
            @RequestParam(required = false) Integer facilityId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String period) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INCENTIVE_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        StringBuilder sql = new StringBuilder(
                "SELECT c.id, c.claim_number AS \"claimNumber\", c.asha_worker_phone AS \"ashaWorkerPhone\", " +
                "w.name AS \"ashaWorkerName\", w.employee_code AS \"employeeCode\", c.facility_id AS \"facilityId\", " +
                "fac.name AS \"facilityName\", c.claim_period AS \"claimPeriod\", c.status, " +
                "c.gross_amount AS \"grossAmount\", c.deductions, c.net_amount AS \"netAmount\", " +
                "c.verified_by AS \"verifiedBy\", c.approved_by AS \"approvedBy\", c.accounts_approved_by AS \"accountsApprovedBy\", " +
                "c.paid_reference AS \"paidReference\", c.rejection_reason AS \"rejectionReason\", c.created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_incentive_claims c " +
                "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("c.asha_worker_phone") + " " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = c.facility_id WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (scopedFac != null) {
            sql.append(" AND c.facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if (status != null && !status.isBlank()) {
            sql.append(" AND c.status = :st");
            params.addValue("st", status.trim().toUpperCase());
        }
        if (period != null && !period.isBlank()) {
            sql.append(" AND c.claim_period = :per");
            params.addValue("per", period.trim());
        }
        sql.append(" ORDER BY c.created_at DESC LIMIT 200");
        return ResponseEntity.ok(jdbc.queryForList(sql.toString(), params));
    }

    @GetMapping("/incentives/claims/{id}")
    public ResponseEntity<Map<String, Object>> claimDetail(@PathVariable int id) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INCENTIVE_VIEW);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT c.*, w.name AS asha_worker_name, w.employee_code, fac.name AS facility_name " +
                "FROM clinicqueue.mbmc_incentive_claims c " +
                "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("c.asha_worker_phone") + " " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = c.facility_id WHERE c.id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Claim not found");
        Integer facId = rows.get(0).get("facility_id") instanceof Number n ? n.intValue() : null;
        accessService.resolveFacilityScope(p, facId);

        List<Map<String, Object>> lines = jdbc.queryForList(
                "SELECT l.id, l.task_code AS \"taskCode\", l.source_entity_type AS \"sourceEntityType\", " +
                "l.source_entity_id AS \"sourceEntityId\", l.quantity, l.unit_rate AS \"unitRate\", " +
                "l.line_amount AS \"lineAmount\", l.formula_explanation AS \"formulaExplanation\", " +
                "l.evidence_ref AS \"evidenceRef\", r.source_document AS \"sourceDocument\", r.is_demo_rate AS \"isDemoRate\" " +
                "FROM clinicqueue.mbmc_incentive_claim_lines l " +
                "JOIN clinicqueue.mbmc_incentive_rate_versions r ON r.id = l.rate_version_id " +
                "WHERE l.claim_id = :cid ORDER BY l.id",
                new MapSqlParameterSource("cid", id));
        return ResponseEntity.ok(Map.of("claim", rows.get(0), "lines", lines));
    }

    @PostMapping("/incentives/claims/calculate")
    @Transactional
    public ResponseEntity<Map<String, Object>> calculateClaim(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INCENTIVE_VERIFY);
        String workerPhone = str(body.get("ashaWorkerPhone"));
        String period = str(body.get("claimPeriod")); // YYYY-MM
        if (workerPhone == null || period == null || !period.matches("\\d{4}-\\d{2}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ashaWorkerPhone and claimPeriod (YYYY-MM) are required");
        }
        String p10 = ChoReferralService.lastTenDigits(workerPhone);
        List<Map<String, Object>> workers = jdbc.queryForList(
                "SELECT phone, name, facility_id FROM clinicqueue.asha_workers WHERE " + d10("phone") + " = :p10 LIMIT 1",
                new MapSqlParameterSource("p10", p10));
        if (workers.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "ASHA worker not found");
        Integer facId = accessService.resolveFacilityScope(p,
                workers.get(0).get("facility_id") instanceof Number n ? n.intValue() : null);
        String normPhone = String.valueOf(workers.get(0).get("phone"));

        LocalDate periodStart = LocalDate.parse(period + "-01");
        LocalDate periodEnd = periodStart.withDayOfMonth(periodStart.lengthOfMonth());
        Map<String, Map<String, Object>> rateByCode = loadRateMapForPeriod(periodStart, periodEnd);

        Map<String, Object> result = calculateSingleDraftClaim(
                p, normPhone, p10, facId, period, periodStart, periodEnd,
                rateByCode, Boolean.TRUE.equals(body.get("includeMonthlyMeeting")));

        auditService.record(p.actorId(), p.mbmcRole().name(), "INCENTIVE_CLAIM_CALCULATED", "INCENTIVE_CLAIM",
                String.valueOf(result.get("id")), null,
                result.get("claimNumber") + " net=₹" + result.get("grossAmount") + " verifiedVisits=" + result.get("verifiedVisitsEligible"),
                null, "WEB_ADMIN");

        return ResponseEntity.status(HttpStatus.CREATED).body(result);
    }

    @PostMapping("/incentives/claims/calculate-all")
    @Transactional
    public ResponseEntity<Map<String, Object>> calculateAllClaims(
            @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INCENTIVE_VERIFY);
        Integer scopedFac = accessService.resolveFacilityScope(p, intOrNull(body != null ? body.get("facilityId") : null));
        String period = Optional.ofNullable(str(body != null ? body.get("claimPeriod") : null))
                .orElse(YearMonth.now().toString());
        if (!period.matches("\\d{4}-\\d{2}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "claimPeriod must be YYYY-MM");
        }
        LocalDate periodStart = LocalDate.parse(period + "-01");
        LocalDate periodEnd = periodStart.withDayOfMonth(periodStart.lengthOfMonth());
        boolean includeMeeting = body == null || !Boolean.FALSE.equals(body.get("includeMonthlyMeeting"));

        StringBuilder wSql = new StringBuilder(
                "SELECT phone, name, facility_id FROM clinicqueue.asha_workers " +
                "WHERE (is_active IS NULL OR is_active = TRUE) AND UPPER(COALESCE(role, 'ASHA')) = 'ASHA'");
        MapSqlParameterSource wParams = new MapSqlParameterSource("per", period);
        if (scopedFac != null) {
            wSql.append(" AND facility_id = :fid");
            wParams.addValue("fid", scopedFac);
        }
        wSql.append(" ORDER BY name");
        List<Map<String, Object>> workers = jdbc.queryForList(wSql.toString(), wParams);

        List<String> existingPhones = jdbc.queryForList(
                "SELECT DISTINCT " + d10("asha_worker_phone") + " FROM clinicqueue.mbmc_incentive_claims " +
                "WHERE claim_period = :per AND status <> 'REJECTED'",
                new MapSqlParameterSource("per", period), String.class);
        Set<String> alreadyClaimed = new HashSet<>(existingPhones);
        Map<String, Map<String, Object>> rateByCode = loadRateMapForPeriod(periodStart, periodEnd);

        List<Map<String, Object>> created = new ArrayList<>();
        int skippedCount = 0;
        for (Map<String, Object> w : workers) {
            String rawPhone = String.valueOf(w.get("phone"));
            String p10 = ChoReferralService.lastTenDigits(rawPhone);
            if (p10.isEmpty() || alreadyClaimed.contains(p10)) {
                skippedCount++;
                continue;
            }
            Integer workerFac = w.get("facility_id") instanceof Number n ? n.intValue() : scopedFac;
            Map<String, Object> res = calculateSingleDraftClaim(
                    p, rawPhone, p10, workerFac, period, periodStart, periodEnd, rateByCode, includeMeeting);
            created.add(res);
            alreadyClaimed.add(p10);
        }

        auditService.record(p.actorId(), p.mbmcRole().name(), "INCENTIVE_CLAIMS_BATCH_CALCULATED", "INCENTIVE_CLAIM",
                "BATCH", null, "period=" + period + " generated=" + created.size() + " skipped=" + skippedCount,
                null, "WEB_ADMIN");

        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "success", true,
                "claimPeriod", period,
                "generatedCount", created.size(),
                "skippedCount", skippedCount,
                "claims", created
        ));
    }

    @PostMapping("/incentives/claims/approve-all")
    @Transactional
    public ResponseEntity<Map<String, Object>> approveAllClaims(
            @RequestBody(required = false) Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.requirePrincipal();
        boolean canVerify = p.can(MbmcPermission.INCENTIVE_VERIFY);
        boolean canMoApprove = p.can(MbmcPermission.INCENTIVE_APPROVE);
        boolean canAccountsApprove = p.can(MbmcPermission.INCENTIVE_ACCOUNTS_APPROVE);
        if (!canVerify && !canMoApprove && !canAccountsApprove) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing incentive approval permission");
        }
        Integer scopedFac = accessService.resolveFacilityScope(p, intOrNull(body != null ? body.get("facilityId") : null));
        List<Integer> claimIds = intList(body != null ? body.get("claimIds") : null);

        StringBuilder sql = new StringBuilder(
                "SELECT id, status, facility_id, created_by FROM clinicqueue.mbmc_incentive_claims " +
                "WHERE status IN ('DRAFT', 'VERIFIED', 'MO_APPROVED')");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (scopedFac != null) {
            sql.append(" AND facility_id = :fid");
            params.addValue("fid", scopedFac);
        }
        if (!claimIds.isEmpty()) {
            sql.append(" AND id IN (:ids)");
            params.addValue("ids", claimIds);
        }
        List<Map<String, Object>> claims = jdbc.queryForList(sql.toString(), params);

        int approvedCount = 0;
        for (Map<String, Object> c : claims) {
            int cid = ((Number) c.get("id")).intValue();
            String status = String.valueOf(c.get("status"));
            String nextStatus = status;
            boolean markVerified = false;
            boolean markMoApproved = false;
            boolean markAccountsApproved = false;

            if ("DRAFT".equals(nextStatus) && canVerify) {
                boolean selfCreated = p.actorId().equals(c.get("created_by"));
                if (!selfCreated || p.mbmcRole() == MbmcRole.DEPT_ADMIN) {
                    nextStatus = "VERIFIED";
                    markVerified = true;
                }
            }
            if ("VERIFIED".equals(nextStatus) && canMoApprove) {
                nextStatus = "MO_APPROVED";
                markMoApproved = true;
            }
            if ("MO_APPROVED".equals(nextStatus) && canAccountsApprove) {
                nextStatus = "ACCOUNTS_APPROVED";
                markAccountsApproved = true;
            }
            if (nextStatus.equals(status)) continue;

            StringBuilder upd = new StringBuilder("UPDATE clinicqueue.mbmc_incentive_claims SET status = :st, updated_at = NOW()");
            if (markVerified) upd.append(", verified_by = :actor, verified_at = NOW()");
            if (markMoApproved) upd.append(", approved_by = :actor, approved_at = NOW()");
            if (markAccountsApproved) upd.append(", accounts_approved_by = :actor, accounts_approved_at = NOW()");
            upd.append(" WHERE id = :id");
            jdbc.update(upd.toString(), new MapSqlParameterSource("st", nextStatus).addValue("actor", p.actorId()).addValue("id", cid));
            approvedCount++;
        }

        auditService.record(p.actorId(), p.mbmcRole().name(), "INCENTIVE_CLAIM_BATCH_APPROVED", "INCENTIVE_CLAIM",
                "BATCH", null, "approvedCount=" + approvedCount, null, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "approvedCount", approvedCount));
    }

    private Map<String, Map<String, Object>> loadRateMapForPeriod(LocalDate periodStart, LocalDate periodEnd) {
        List<Map<String, Object>> rates = jdbc.queryForList(
                "SELECT id, task_code, task_name, amount, monthly_cap, source_document, is_demo_rate " +
                "FROM clinicqueue.mbmc_incentive_rate_versions " +
                "WHERE effective_from <= :pe AND (effective_to IS NULL OR effective_to >= :ps) " +
                "ORDER BY effective_from DESC, id DESC",
                new MapSqlParameterSource("ps", periodStart).addValue("pe", periodEnd));
        Map<String, Map<String, Object>> rateByCode = new LinkedHashMap<>();
        for (Map<String, Object> r : rates) {
            rateByCode.putIfAbsent(String.valueOf(r.get("task_code")), r);
        }
        return rateByCode;
    }

    private Map<String, Object> calculateSingleDraftClaim(
            MbmcAccessService.MbmcPrincipal p, String normPhone, String p10, Integer facId,
            String period, LocalDate periodStart, LocalDate periodEnd,
            Map<String, Map<String, Object>> rateByCode, boolean includeMonthlyMeeting) {
        // Count VERIFIED or 500m GPS location-confirmed completed visit logs in that period
        Integer verifiedVisits = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT v.id) FROM clinicqueue.visit_logs v " +
                "LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                "LEFT JOIN clinicqueue.family_units f ON f.id = v.family_unit_id " +
                "WHERE " + d10("v.asha_worker_phone") + " = :p10 " +
                "AND v.visit_date BETWEEN :ps AND :pe " +
                "AND v.visit_status = 'Completed' " +
                "AND (re.review_status IN ('VERIFIED', 'LOCATION_VERIFIED') " +
                "     OR (re.review_status IS NULL AND (v.offline_id IS NOT NULL OR f.latitude IS NOT NULL OR f.building_latitude IS NOT NULL)))",
                new MapSqlParameterSource("p10", p10).addValue("ps", periodStart).addValue("pe", periodEnd),
                Integer.class);
        int eligibleVisitCount = verifiedVisits != null ? verifiedVisits : 0;

        String suffix = p10.length() >= 4 ? p10.substring(p10.length() - 4) : p10;
        String claimNo = "CLM-" + period.replace("-", "") + "-" + suffix + "-" + UUID.randomUUID().toString().substring(0, 4).toUpperCase();
        Integer claimId = jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_incentive_claims " +
                "(claim_number, asha_worker_phone, facility_id, claim_period, status, gross_amount, deductions, net_amount, created_by) " +
                "VALUES (:cno, :phone, :fid, :per, 'DRAFT', 0, 0, 0, :actor) RETURNING id",
                new MapSqlParameterSource("cno", claimNo).addValue("phone", normPhone)
                        .addValue("fid", facId).addValue("per", period).addValue("actor", p.actorId()),
                Integer.class);

        BigDecimal gross = BigDecimal.ZERO;
        Map<String, Object> visitRate = rateByCode.get("ANC_FOLLOWUP_VERIFIED");
        if (visitRate != null && eligibleVisitCount > 0) {
            Integer cap = visitRate.get("monthly_cap") instanceof Number n ? n.intValue() : null;
            int qty = cap != null ? Math.min(eligibleVisitCount, cap) : eligibleVisitCount;
            BigDecimal unitRate = (BigDecimal) visitRate.get("amount");
            BigDecimal lineAmt = unitRate.multiply(BigDecimal.valueOf(qty));
            gross = gross.add(lineAmt);
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_incentive_claim_lines " +
                    "(claim_id, rate_version_id, task_code, source_entity_type, source_entity_id, quantity, unit_rate, line_amount, formula_explanation, evidence_ref) " +
                    "VALUES (:cid, :rid, 'ANC_FOLLOWUP_VERIFIED', 'VISIT_LOG_BATCH', :cid, :qty, :rate, :amt, :formula, :ev)",
                    new MapSqlParameterSource("cid", claimId)
                            .addValue("rid", visitRate.get("id"))
                            .addValue("qty", qty)
                            .addValue("rate", unitRate)
                            .addValue("amt", lineAmt)
                            .addValue("formula", qty + " verified visits × ₹" + unitRate + " (cap: " + (cap != null ? cap : "none") + ") [" + visitRate.get("source_document") + "]")
                            .addValue("ev", "VERIFIED_VISITS:" + period));
        }

        // Also check attendance meeting eligibility if routine meeting rate exists and worker has >= 1 attendance day
        Integer attDays = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.worker_attendance WHERE " + d10("asha_worker_phone") + " = :p10 AND attendance_date BETWEEN :ps AND :pe AND status = 'PRESENT'",
                new MapSqlParameterSource("p10", p10).addValue("ps", periodStart).addValue("pe", periodEnd),
                Integer.class);
        Map<String, Object> meetingRate = rateByCode.get("MONTHLY_FACILITY_MEETING");
        if (meetingRate != null && attDays != null && attDays > 0 && includeMonthlyMeeting) {
            BigDecimal unitRate = (BigDecimal) meetingRate.get("amount");
            gross = gross.add(unitRate);
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_incentive_claim_lines " +
                    "(claim_id, rate_version_id, task_code, source_entity_type, source_entity_id, quantity, unit_rate, line_amount, formula_explanation, evidence_ref) " +
                    "VALUES (:cid, :rid, 'MONTHLY_FACILITY_MEETING', 'ATTENDANCE', :cid, 1, :rate, :amt, :formula, :ev)",
                    new MapSqlParameterSource("cid", claimId)
                            .addValue("rid", meetingRate.get("id"))
                            .addValue("rate", unitRate)
                            .addValue("amt", unitRate)
                            .addValue("formula", "1 monthly meeting × ₹" + unitRate + " [" + meetingRate.get("source_document") + "]")
                            .addValue("ev", "ATTENDANCE:" + period));
        }

        jdbc.update("UPDATE clinicqueue.mbmc_incentive_claims SET gross_amount = :g, net_amount = :g, updated_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("g", gross).addValue("id", claimId));

        return Map.of(
                "success", true,
                "id", claimId != null ? claimId : 0,
                "claimNumber", claimNo,
                "verifiedVisitsEligible", eligibleVisitCount,
                "grossAmount", gross
        );
    }

    @PostMapping("/incentives/claims/{id}/transition")
    @Transactional
    public ResponseEntity<Map<String, Object>> transitionClaim(@PathVariable int id, @RequestBody Map<String, Object> body) {
        init();
        String targetStatus = Optional.ofNullable(str(body.get("status"))).map(String::toUpperCase).orElse("");
        String reason = str(body.get("reason"));
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM clinicqueue.mbmc_incentive_claims WHERE id = :id",
                new MapSqlParameterSource("id", id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Claim not found");
        Map<String, Object> claim = rows.get(0);
        Integer claimFacId = claim.get("facility_id") instanceof Number n ? n.intValue() : null;
        if (claimFacId != null) {
            accessService.resolveFacilityScope(accessService.requirePrincipal(), claimFacId);
        }
        String current = String.valueOf(claim.get("status"));

        MbmcAccessService.MbmcPrincipal p;
        if ("REJECTED".equals(targetStatus)) {
            p = accessService.requirePrincipal();
            if (!p.can(MbmcPermission.INCENTIVE_VERIFY)
                    && !p.can(MbmcPermission.INCENTIVE_APPROVE)
                    && !p.can(MbmcPermission.INCENTIVE_ACCOUNTS_APPROVE)) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission to return claim");
            }
        } else {
            MbmcPermission requiredPerm = switch (targetStatus) {
                case "VERIFIED" -> MbmcPermission.INCENTIVE_VERIFY;
                case "MO_APPROVED" -> MbmcPermission.INCENTIVE_APPROVE;
                case "ACCOUNTS_APPROVED", "EXPORTED", "PAID" -> MbmcPermission.INCENTIVE_ACCOUNTS_APPROVE;
                default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid claim target status");
            };
            p = accessService.require(requiredPerm);
        }

        if ("REJECTED".equals(targetStatus) && reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Rejection reason is mandatory");
        }
        if ("PAID".equals(targetStatus) && !"EXPORTED".equals(current) && !"ACCOUNTS_APPROVED".equals(current)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Claim must be approved by Accounts before marking Paid");
        }
        if ("VERIFIED".equals(targetStatus) && p.actorId().equals(claim.get("created_by"))) {
            // Allow DEPT_ADMIN override, otherwise enforce separation of duties when distinct verifier exists
            if (p.mbmcRole() != com.qdischarge.clinicqueue.mbmc.security.MbmcRole.DEPT_ADMIN) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Separation of duties: calculator cannot self-verify");
            }
        }

        StringBuilder upd = new StringBuilder("UPDATE clinicqueue.mbmc_incentive_claims SET status = :st, updated_at = NOW()");
        MapSqlParameterSource params = new MapSqlParameterSource("id", id).addValue("st", targetStatus).addValue("actor", p.actorId());
        switch (targetStatus) {
            case "VERIFIED" -> upd.append(", verified_by = :actor, verified_at = NOW()");
            case "MO_APPROVED" -> upd.append(", approved_by = :actor, approved_at = NOW()");
            case "ACCOUNTS_APPROVED" -> upd.append(", accounts_approved_by = :actor, accounts_approved_at = NOW()");
            case "EXPORTED" -> {
                String batch = "EXP-" + LocalDate.now().toString().replace("-", "") + "-" + id;
                upd.append(", export_batch_id = :batch");
                params.addValue("batch", batch);
            }
            case "PAID" -> {
                upd.append(", paid_reference = :pref, paid_at = NOW()");
                params.addValue("pref", Optional.ofNullable(str(body.get("paidReference"))).orElse("TREASURY-REF-" + id));
            }
            case "REJECTED" -> {
                upd.append(", rejection_reason = :rej");
                params.addValue("rej", reason);
            }
        }
        upd.append(" WHERE id = :id");
        jdbc.update(upd.toString(), params);

        auditService.record(p.actorId(), p.mbmcRole().name(), "INCENTIVE_CLAIM_" + targetStatus, "INCENTIVE_CLAIM",
                String.valueOf(id), current, targetStatus, reason, "WEB_ADMIN");
        return ResponseEntity.ok(Map.of("success", true, "status", targetStatus));
    }

    // -------------------------------------------------------------------------
    // Inventory & ASHA Kit Ledger
    // -------------------------------------------------------------------------

    @GetMapping({"/inventory", "/inventory/overview"})
    public ResponseEntity<Map<String, Object>> inventoryOverview(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INVENTORY_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        List<Map<String, Object>> rawStock = jdbc.queryForList(
                "SELECT b.id AS \"batchId\", i.id AS \"itemId\", i.item_code AS \"itemCode\", i.name AS \"itemName\", " +
                "i.category, i.unit, i.reorder_threshold AS \"reorderThreshold\", " +
                "b.facility_id AS \"facilityId\", fac.name AS \"facilityName\", b.batch_number AS \"batchNumber\", " +
                "b.expiry_date AS \"expiryDate\", b.quantity_on_hand AS \"quantityOnHand\", " +
                "(b.quantity_on_hand <= 0) AS \"isOutOfStock\", " +
                "(b.expiry_date IS NOT NULL AND b.expiry_date < CURRENT_DATE) AS \"isExpired\", " +
                "(b.quantity_on_hand > 0 AND b.quantity_on_hand <= i.reorder_threshold) AS \"isLowStock\", " +
                "(b.expiry_date IS NOT NULL AND b.expiry_date >= CURRENT_DATE AND b.expiry_date <= CURRENT_DATE + 60) AS \"isNearExpiry\" " +
                "FROM clinicqueue.mbmc_inventory_batches b " +
                "JOIN clinicqueue.mbmc_inventory_items i ON i.id = b.item_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = b.facility_id " +
                (scopedFac != null ? "WHERE b.facility_id = :fid " : "") +
                "ORDER BY \"isOutOfStock\" DESC, \"isExpired\" DESC, \"isLowStock\" DESC, \"isNearExpiry\" DESC, i.name", fp);

        LocalDate today = LocalDate.now();
        LocalDate nearExpiryCutoff = today.plusDays(60);
        List<Map<String, Object>> stock = new ArrayList<>(rawStock.size());
        Map<Integer, Integer> itemOnHandFromBatches = new HashMap<>();
        Map<Integer, Integer> itemBatchCountFromBatches = new HashMap<>();

        int inStockCount = 0;
        int lowStockCount = 0;
        int outOfStockCount = 0;
        int nearExpiryCount = 0;
        int expiredCount = 0;

        for (Map<String, Object> row : rawStock) {
            Map<String, Object> copy = new LinkedHashMap<>(row);
            int qty = intOrZero(copy.get("quantityOnHand"));
            Object rawThresh = copy.get("reorderThreshold") != null ? copy.get("reorderThreshold") : copy.get("reorderLevel");
            int threshold = intOrZero(rawThresh);
            LocalDate expiry = toLocalDateOrNull(copy.get("expiryDate"));

            boolean isOutOfStock = qty <= 0;
            boolean isExpired = expiry != null && expiry.isBefore(today);
            boolean isLowStock = !isOutOfStock && qty <= threshold;
            boolean isNearExpiry = !isExpired && expiry != null && !expiry.isAfter(nearExpiryCutoff);

            String stockStatus;
            if (isOutOfStock) {
                stockStatus = "OUT_OF_STOCK";
            } else if (isExpired) {
                stockStatus = "EXPIRED";
            } else if (isLowStock) {
                stockStatus = "LOW_STOCK";
            } else if (isNearExpiry) {
                stockStatus = "NEAR_EXPIRY";
            } else {
                stockStatus = "IN_STOCK";
            }

            copy.put("isOutOfStock", isOutOfStock);
            copy.put("isExpired", isExpired);
            copy.put("isLowStock", isLowStock);
            copy.put("isNearExpiry", isNearExpiry);
            copy.put("stockStatus", stockStatus);
            stock.add(copy);

            if (isOutOfStock) outOfStockCount++;
            if (isExpired) expiredCount++;
            if (isLowStock) lowStockCount++;
            if (isNearExpiry) nearExpiryCount++;
            if ("IN_STOCK".equals(stockStatus)) inStockCount++;

            Integer itemId = intOrNull(copy.get("itemId"));
            if (itemId != null) {
                itemOnHandFromBatches.merge(itemId, Math.max(0, qty), Integer::sum);
                itemBatchCountFromBatches.merge(itemId, 1, Integer::sum);
            }
        }

        List<Map<String, Object>> ledger = jdbc.queryForList(
                "SELECT l.id, i.name AS \"itemName\", b.batch_number AS \"batchNumber\", fac.name AS \"facilityName\", " +
                "l.tx_type AS \"txType\", l.quantity_delta AS \"quantityDelta\", l.recipient_worker_phone AS \"recipientWorkerPhone\", " +
                "l.reference_no AS \"referenceNo\", l.reason, l.performed_by AS \"performedBy\", l.created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_inventory_ledger l " +
                "JOIN clinicqueue.mbmc_inventory_items i ON i.id = l.item_id " +
                "LEFT JOIN clinicqueue.mbmc_inventory_batches b ON b.id = l.batch_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = l.facility_id " +
                (scopedFac != null ? "WHERE l.facility_id = :fid " : "") +
                "ORDER BY l.created_at DESC, l.id DESC LIMIT 100", fp);

        List<Map<String, Object>> rawItems = jdbc.queryForList(
                "SELECT i.id, i.item_code AS \"itemCode\", i.name, i.category, i.unit, i.reorder_threshold AS \"reorderThreshold\", " +
                "COALESCE(SUM(b.quantity_on_hand), 0) AS \"totalOnHand\", COUNT(b.id) AS \"batchCount\" " +
                "FROM clinicqueue.mbmc_inventory_items i " +
                "LEFT JOIN clinicqueue.mbmc_inventory_batches b ON b.item_id = i.id " +
                (scopedFac != null ? "AND b.facility_id = :fid " : "") +
                "WHERE i.is_active = TRUE " +
                "GROUP BY i.id, i.item_code, i.name, i.category, i.unit, i.reorder_threshold " +
                "ORDER BY i.name", fp);

        List<Map<String, Object>> items = new ArrayList<>(rawItems.size());
        for (Map<String, Object> item : rawItems) {
            Map<String, Object> copy = new LinkedHashMap<>(item);
            Integer itemId = intOrNull(copy.get("id"));
            int totalOnHand = copy.containsKey("totalOnHand")
                    ? intOrZero(copy.get("totalOnHand"))
                    : itemOnHandFromBatches.getOrDefault(itemId, 0);
            int batchCount = copy.containsKey("batchCount")
                    ? intOrZero(copy.get("batchCount"))
                    : itemBatchCountFromBatches.getOrDefault(itemId, 0);
            int threshold = intOrZero(copy.get("reorderThreshold") != null ? copy.get("reorderThreshold") : copy.get("reorderLevel"));
            String itemStatus = totalOnHand <= 0 ? "OUT_OF_STOCK" : (totalOnHand <= threshold ? "LOW_STOCK" : "IN_STOCK");
            copy.put("totalOnHand", totalOnHand);
            copy.put("batchCount", batchCount);
            copy.put("stockStatus", itemStatus);
            if (scopedFac != null) {
                copy.put("facilityId", scopedFac);
            }
            items.add(copy);
        }

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("totalBatches", stock.size());
        summary.put("inStockCount", inStockCount);
        summary.put("lowStockCount", lowStockCount);
        summary.put("outOfStockCount", outOfStockCount);
        summary.put("nearExpiryCount", nearExpiryCount);
        summary.put("expiredCount", expiredCount);

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("facilityId", scopedFac);
        response.put("summary", summary);
        response.put("stock", stock);
        response.put("ledger", ledger);
        response.put("items", items);
        return ResponseEntity.ok(response);
    }

    @PostMapping("/inventory/transactions")
    @Transactional
    public ResponseEntity<Map<String, Object>> postInventoryTransaction(@RequestBody Map<String, Object> body) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INVENTORY_MANAGE);
        Integer itemId = intOrNull(body.get("itemId"));
        Integer facilityId = accessService.resolveFacilityScope(p, intOrNull(body.get("facilityId")));
        String txType = Optional.ofNullable(str(body.get("txType"))).map(String::toUpperCase).orElse("");
        Integer qty = intOrNull(body.get("quantity"));
        String reason = str(body.get("reason"));

        if (itemId == null || facilityId == null || qty == null || qty <= 0 || reason == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "itemId, facilityId, positive quantity, and reason are required");
        }
        if (!Set.of("RECEIPT", "ISSUE_TO_ASHA", "RETURN", "TRANSFER", "ADJUSTMENT", "WRITE_OFF").contains(txType)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid inventory txType");
        }

        Integer batchId = intOrNull(body.get("batchId"));
        int delta = switch (txType) {
            case "RECEIPT", "RETURN" -> qty;
            case "ISSUE_TO_ASHA", "TRANSFER", "WRITE_OFF" -> -qty;
            case "ADJUSTMENT" -> Boolean.TRUE.equals(body.get("isNegativeAdjustment")) ? -qty : qty;
            default -> 0;
        };

        if (batchId == null) {
            String batchNo = Optional.ofNullable(str(body.get("batchNumber"))).orElse("BATCH-" + LocalDate.now());
            LocalDate exp = str(body.get("expiryDate")) != null ? LocalDate.parse(str(body.get("expiryDate"))) : null;
            if (delta < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "batchId is required when deducting stock");
            }
            batchId = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_batches (item_id, facility_id, batch_number, expiry_date, quantity_on_hand) " +
                    "VALUES (:item, :fac, :bno, :exp, :qty) RETURNING id",
                    new MapSqlParameterSource("item", itemId).addValue("fac", facilityId)
                            .addValue("bno", batchNo).addValue("exp", exp).addValue("qty", delta),
                    Integer.class);
        } else {
            List<Map<String, Object>> bRows = jdbc.queryForList(
                    "SELECT quantity_on_hand, facility_id FROM clinicqueue.mbmc_inventory_batches WHERE id = :bid",
                    new MapSqlParameterSource("bid", batchId));
            if (bRows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Batch not found");
            Integer batchFac = intOrNull(bRows.get(0).get("facility_id"));
            if (batchFac != null && !batchFac.equals(facilityId)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Selected batch belongs to another health centre");
            }
            int onHand = ((Number) bRows.get(0).get("quantity_on_hand")).intValue();
            if (onHand + delta < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Insufficient stock in batch (" + onHand + " available)");
            }
            jdbc.update("UPDATE clinicqueue.mbmc_inventory_batches SET quantity_on_hand = quantity_on_hand + :d, updated_at = NOW() WHERE id = :bid",
                    new MapSqlParameterSource("d", delta).addValue("bid", batchId));
        }

        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_inventory_ledger (item_id, batch_id, facility_id, tx_type, quantity_delta, recipient_worker_phone, reference_no, reason, performed_by, approved_by) " +
                "VALUES (:item, :bid, :fac, :tx, :d, :rec, :ref, :reason, :actor, :actor)",
                new MapSqlParameterSource("item", itemId).addValue("bid", batchId).addValue("fac", facilityId)
                        .addValue("tx", txType).addValue("d", delta)
                        .addValue("rec", str(body.get("recipientWorkerPhone")))
                        .addValue("ref", str(body.get("referenceNo")))
                        .addValue("reason", reason)
                        .addValue("actor", p.actorId()));

        auditService.record(p.actorId(), p.mbmcRole().name(), "INVENTORY_" + txType, "INVENTORY_BATCH",
                String.valueOf(batchId), null, "delta=" + delta, reason, "WEB_ADMIN");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "batchId", batchId));
    }

    // -------------------------------------------------------------------------
    // Reports, Master Summary & Interactive PDF Drill-Down
    // -------------------------------------------------------------------------

    @GetMapping("/reports/master-summary")
    public ResponseEntity<Map<String, Object>> masterSummaryReport(
            @RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.REPORT_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        String famDueCond = "((f.next_visit_date IS NOT NULL AND f.next_visit_date <= CURRENT_DATE) OR (f.next_visit_date IS NULL AND f.last_visited_at IS NULL))";

        List<Map<String, Object>> byFacility = jdbc.queryForList(
                "SELECT fac.id, fac.name, COALESCE(NULLIF(fac.officer_in_charge,''), fac.facility_type) AS \"secondaryLabel\", " +
                "(SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE w.facility_id = fac.id AND (w.is_active IS NULL OR w.is_active = TRUE)) AS \"ashaCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_service_areas sa WHERE sa.facility_id = fac.id AND sa.status = 'ACTIVE') AS \"areaCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE f.facility_id = fac.id AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"familyCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE f.facility_id = fac.id AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + famDueCond + ") AS \"housesDue\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"pregnantCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"highRiskPregCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"childUnder5Count\", " +
                "(SELECT COUNT(*) FROM clinicqueue.visit_logs v JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " WHERE w.facility_id = fac.id AND v.visit_status = 'Completed') AS \"visitsCompleted\", " +
                "(SELECT COUNT(*) FROM clinicqueue.visit_logs v JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id WHERE w.facility_id = fac.id AND COALESCE(re.review_status,'PENDING_VERIFICATION') = 'PENDING_VERIFICATION') AS \"visitsPendingConfirm\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.facility_id = fac.id AND a.status IN ('COMPLETED','VERIFIED')) AS \"activitiesCompleted\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE a.facility_id = fac.id AND a.status NOT IN ('COMPLETED','VERIFIED','CANCELLED','DRAFT')) AS \"activitiesPending\", " +
                "(SELECT COALESCE(SUM(c.net_amount), 0) FROM clinicqueue.mbmc_incentive_claims c WHERE c.facility_id = fac.id AND c.status <> 'REJECTED') AS \"incentiveTotalInr\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims c WHERE c.facility_id = fac.id AND c.status IN ('DRAFT','VERIFIED','MO_APPROVED')) AS \"incentivePendingCount\" " +
                "FROM clinicqueue.mbmc_facilities fac " +
                (scopedFac != null ? "WHERE fac.id = :fid " : "WHERE fac.status = 'ACTIVE' ") +
                "ORDER BY fac.facility_type, fac.name", fp);

        String w10 = d10("w.phone");
        List<Map<String, Object>> byAsha = new ArrayList<>(jdbc.queryForList(
                "SELECT w.phone AS id, w.name, COALESCE(NULLIF(w.village_name,''), fac.name, 'Mira-Bhayandar') || ' · ' || UPPER(COALESCE(w.role,'ASHA')) AS \"secondaryLabel\", " +
                "1 AS \"ashaCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_service_areas sa WHERE " + d10("sa.assigned_asha_phone") + " = " + w10 + " AND sa.status = 'ACTIVE') AS \"areaCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"familyCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + famDueCond + ") AS \"housesDue\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"pregnantCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"highRiskPregCount\", " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"childUnder5Count\", " +
                "(SELECT COUNT(*) FROM clinicqueue.visit_logs v WHERE " + d10("v.asha_worker_phone") + " = " + w10 + " AND v.visit_status = 'Completed') AS \"visitsCompleted\", " +
                "(SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id WHERE " + d10("v.asha_worker_phone") + " = " + w10 + " AND COALESCE(re.review_status,'PENDING_VERIFICATION') = 'PENDING_VERIFICATION') AS \"visitsPendingConfirm\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + d10("a.assigned_to_phone") + " = " + w10 + " AND a.status IN ('COMPLETED','VERIFIED')) AS \"activitiesCompleted\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + d10("a.assigned_to_phone") + " = " + w10 + " AND a.status NOT IN ('COMPLETED','VERIFIED','CANCELLED','DRAFT')) AS \"activitiesPending\", " +
                "(SELECT COALESCE(SUM(c.net_amount), 0) FROM clinicqueue.mbmc_incentive_claims c WHERE " + d10("c.asha_worker_phone") + " = " + w10 + " AND c.status <> 'REJECTED') AS \"incentiveTotalInr\", " +
                "(SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims c WHERE " + d10("c.asha_worker_phone") + " = " + w10 + " AND c.status IN ('DRAFT','VERIFIED','MO_APPROVED')) AS \"incentivePendingCount\" " +
                "FROM clinicqueue.asha_workers w " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = w.facility_id " +
                "WHERE (w.is_active IS NULL OR w.is_active = TRUE) " +
                (scopedFac != null ? "AND w.facility_id = :fid " : "") +
                "ORDER BY w.name", fp));

        List<Map<String, Object>> mutableByFacility = new ArrayList<>(byFacility);
        if (scopedFac == null) {
            String facUnassigned = "(facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = facility_id AND fx.status = 'ACTIVE'))";
            String fFacUnassigned = "(f.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = f.facility_id AND fx.status = 'ACTIVE'))";
            Map<String, Object> extraFac = jdbc.queryForMap(
                    "SELECT 0 AS id, 'Other / Unassigned Area' AS name, 'UNASSIGNED' AS \"secondaryLabel\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.asha_workers w WHERE (w.is_active IS NULL OR w.is_active = TRUE) AND (w.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = w.facility_id AND fx.status = 'ACTIVE'))) AS \"ashaCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_service_areas sa WHERE sa.status = 'ACTIVE' AND (sa.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = sa.facility_id AND fx.status = 'ACTIVE'))) AS \"areaCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + fFacUnassigned + ") AS \"familyCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + fFacUnassigned + " AND " + famDueCond + ") AS \"housesDue\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + fFacUnassigned + " AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"pregnantCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + fFacUnassigned + " AND m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"highRiskPregCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + fFacUnassigned + " AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"childUnder5Count\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " WHERE v.visit_status = 'Completed' AND (w.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = w.facility_id AND fx.status = 'ACTIVE'))) AS \"visitsCompleted\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id WHERE COALESCE(re.review_status,'PENDING_VERIFICATION') = 'PENDING_VERIFICATION' AND (w.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = w.facility_id AND fx.status = 'ACTIVE'))) AS \"visitsPendingConfirm\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + facUnassigned.replace("facility_id", "a.facility_id") + " AND a.status IN ('COMPLETED','VERIFIED')) AS \"activitiesCompleted\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + facUnassigned.replace("facility_id", "a.facility_id") + " AND a.status NOT IN ('COMPLETED','VERIFIED','CANCELLED','DRAFT')) AS \"activitiesPending\", " +
                    "(SELECT COALESCE(SUM(c.net_amount), 0) FROM clinicqueue.mbmc_incentive_claims c WHERE " + facUnassigned.replace("facility_id", "c.facility_id") + " AND c.status <> 'REJECTED') AS \"incentiveTotalInr\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims c WHERE " + facUnassigned.replace("facility_id", "c.facility_id") + " AND c.status IN ('DRAFT','VERIFIED','MO_APPROVED')) AS \"incentivePendingCount\"",
                    fp);
            long facFamCount = extraFac.get("familyCount") instanceof Number n ? n.longValue() : 0L;
            long facActPend = extraFac.get("activitiesPending") instanceof Number n ? n.longValue() : 0L;
            if (facFamCount > 0 || facActPend > 0) {
                mutableByFacility.add(extraFac);
            }

            String unlinkedFam = "NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("f.asha_worker_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            String unlinkedVisit = "NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("v.asha_worker_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            String unlinkedAssign = "NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("a.assigned_to_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            String unlinkedClaim = "NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("c.asha_worker_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            Map<String, Object> extraAsha = jdbc.queryForMap(
                    "SELECT 'UNASSIGNED' AS id, 'Other / Direct Registration' AS name, 'Unlinked Phone · Mira-Bhayandar' AS \"secondaryLabel\", " +
                    "0 AS \"ashaCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_service_areas sa WHERE sa.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("sa.assigned_asha_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))) AS \"areaCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + unlinkedFam + ") AS \"familyCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND " + unlinkedFam + " AND " + famDueCond + ") AS \"housesDue\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + unlinkedFam + " AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"pregnantCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + unlinkedFam + " AND m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"highRiskPregCount\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + unlinkedFam + " AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS \"childUnder5Count\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.visit_logs v WHERE v.visit_status = 'Completed' AND " + unlinkedVisit + ") AS \"visitsCompleted\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.visit_logs v LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id WHERE COALESCE(re.review_status,'PENDING_VERIFICATION') = 'PENDING_VERIFICATION' AND " + unlinkedVisit + ") AS \"visitsPendingConfirm\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + unlinkedAssign + " AND a.status IN ('COMPLETED','VERIFIED')) AS \"activitiesCompleted\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + unlinkedAssign + " AND a.status NOT IN ('COMPLETED','VERIFIED','CANCELLED','DRAFT')) AS \"activitiesPending\", " +
                    "(SELECT COALESCE(SUM(c.net_amount), 0) FROM clinicqueue.mbmc_incentive_claims c WHERE " + unlinkedClaim + " AND c.status <> 'REJECTED') AS \"incentiveTotalInr\", " +
                    "(SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims c WHERE " + unlinkedClaim + " AND c.status IN ('DRAFT','VERIFIED','MO_APPROVED')) AS \"incentivePendingCount\"",
                    fp);
            long ashaFamCount = extraAsha.get("familyCount") instanceof Number n ? n.longValue() : 0L;
            long ashaActPend = extraAsha.get("activitiesPending") instanceof Number n ? n.longValue() : 0L;
            if (ashaFamCount > 0 || ashaActPend > 0) {
                byAsha.add(extraAsha);
            }
        }

        return ResponseEntity.ok(Map.of(
                "generatedAt", Instant.now().toString(),
                "scope", scopedFac != null ? "Health Centre #" + scopedFac : "All MBMC Health Centres",
                "byFacility", mutableByFacility,
                "byAsha", byAsha
        ));
    }

    @GetMapping("/reports/drilldown")
    public ResponseEntity<Map<String, Object>> reportDrilldown(
            @RequestParam(defaultValue = "facility") String dimension,
            @RequestParam String entityId,
            @RequestParam(defaultValue = "all") String metric,
            @RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.REPORT_VIEW);
        String dim = dimension.trim().toLowerCase();
        String met = metric.trim().toLowerCase();
        if (!Set.of("facility", "asha").contains(dim)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "dimension must be facility or asha");
        }

        String entityLabel;
        String filterFam;
        String filterAssign;
        String filterVisit;
        String filterClaim;
        MapSqlParameterSource params = new MapSqlParameterSource();

        boolean isUnassignedFac = false;
        if ("facility".equals(dim)) {
            Integer targetFac = intOrNull(entityId);
            if (targetFac == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "entityId must be a valid facility ID");
            }
            if (targetFac == 0) {
                if (accessService.resolveFacilityScope(p, null) != null) {
                    throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied for unassigned scope");
                }
                isUnassignedFac = true;
                entityLabel = "Other / Unassigned Area";
                filterFam = " AND (f.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = f.facility_id AND fx.status = 'ACTIVE'))";
                filterAssign = " AND (a.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = a.facility_id AND fx.status = 'ACTIVE'))";
                filterVisit = " AND (w.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = w.facility_id AND fx.status = 'ACTIVE'))";
                filterClaim = " AND (c.facility_id IS NULL OR NOT EXISTS (SELECT 1 FROM clinicqueue.mbmc_facilities fx WHERE fx.id = c.facility_id AND fx.status = 'ACTIVE'))";
            } else {
                Integer scopedFac = accessService.resolveFacilityScope(p, targetFac);
                List<Map<String, Object>> facRows = jdbc.queryForList(
                        "SELECT id, name FROM clinicqueue.mbmc_facilities WHERE id = :fid",
                        new MapSqlParameterSource("fid", scopedFac));
                if (facRows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Health centre not found");
                entityLabel = String.valueOf(facRows.get(0).get("name"));
                params.addValue("fid", scopedFac);
                filterFam = " AND f.facility_id = :fid";
                filterAssign = " AND a.facility_id = :fid";
                filterVisit = " AND w.facility_id = :fid";
                filterClaim = " AND c.facility_id = :fid";
            }
        } else if ("UNASSIGNED".equalsIgnoreCase(entityId.trim())) {
            if (accessService.resolveFacilityScope(p, facilityId) != null) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied for unassigned scope");
            }
            entityLabel = "Other / Direct Registration";
            filterFam = " AND NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("f.asha_worker_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            filterAssign = " AND NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("a.assigned_to_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            filterVisit = " AND NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("v.asha_worker_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
            filterClaim = " AND NOT EXISTS (SELECT 1 FROM clinicqueue.asha_workers wx WHERE " + d10("wx.phone") + " = " + d10("c.asha_worker_phone") + " AND (wx.is_active IS NULL OR wx.is_active = TRUE))";
        } else {
            String p10 = ChoReferralService.lastTenDigits(entityId);
            if (p10.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "entityId must be a valid worker phone");
            }
            List<Map<String, Object>> wRows = jdbc.queryForList(
                    "SELECT w.phone, w.name, w.facility_id, fac.name AS fac_name FROM clinicqueue.asha_workers w " +
                    "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = w.facility_id " +
                    "WHERE " + d10("w.phone") + " = :p10 LIMIT 1",
                    new MapSqlParameterSource("p10", p10));
            if (wRows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "ASHA worker not found");
            Integer workerFac = wRows.get(0).get("facility_id") instanceof Number n ? n.intValue() : null;
            accessService.resolveFacilityScope(p, workerFac);
            if (facilityId != null) {
                accessService.resolveFacilityScope(p, facilityId);
            }
            entityLabel = String.valueOf(wRows.get(0).get("name")) +
                    (wRows.get(0).get("fac_name") != null ? " (" + wRows.get(0).get("fac_name") + ")" : "");
            params.addValue("p10", p10);
            filterFam = " AND " + d10("f.asha_worker_phone") + " = :p10";
            filterAssign = " AND " + d10("a.assigned_to_phone") + " = :p10";
            filterVisit = " AND " + d10("v.asha_worker_phone") + " = :p10";
            filterClaim = " AND " + d10("c.asha_worker_phone") + " = :p10";
        }

        List<Map<String, String>> columns;
        List<Map<String, Object>> rows;
        String metricTitle;
        Map<String, Object> summary = new LinkedHashMap<>();

        switch (met) {
            case "families" -> {
                metricTitle = "Registered Families & Houses";
                columns = List.of(
                        col("headName", "Family Head"),
                        col("buildingArea", "Building / Area"),
                        col("houseFlat", "House / Flat"),
                        col("ashaWorker", "ASHA Worker"),
                        col("membersCount", "Members"),
                        col("lastVisited", "Last Visited"),
                        col("nextVisit", "Next Visit Due")
                );
                rows = jdbc.queryForList(
                        "SELECT f.head_name AS \"headName\", " +
                        "COALESCE(NULLIF(f.building_name,''), NULLIF(f.village_name,''), '—') AS \"buildingArea\", " +
                        "COALESCE(NULLIF(f.flat_unit_number,''), NULLIF(f.house_number,''), '—') AS \"houseFlat\", " +
                        "COALESCE(w.name, f.asha_worker_phone, '—') AS \"ashaWorker\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"membersCount\", " +
                        "COALESCE(TO_CHAR(f.last_visited_at, 'DD Mon YYYY'), 'Not yet') AS \"lastVisited\", " +
                        "COALESCE(TO_CHAR(f.next_visit_date, 'DD Mon YYYY'), '—') AS \"nextVisit\" " +
                        "FROM clinicqueue.family_units f " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("f.asha_worker_phone") + " " +
                        "WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE)" + filterFam +
                        " ORDER BY f.head_name LIMIT 500", params);
                summary.put("Total Families", rows.size());
            }
            case "pregnant" -> {
                metricTitle = "Pregnant Mothers & High-Risk Care";
                columns = List.of(
                        col("motherName", "Mother Name"),
                        col("age", "Age"),
                        col("familyHead", "Family Head"),
                        col("buildingArea", "Building / Area"),
                        col("edd", "Expected Delivery"),
                        col("riskStatus", "Care Priority"),
                        col("ashaWorker", "ASHA Worker")
                );
                rows = jdbc.queryForList(
                        "SELECT m.name AS \"motherName\", m.age, f.head_name AS \"familyHead\", " +
                        "COALESCE(NULLIF(f.building_name,''), NULLIF(f.village_name,''), '—') AS \"buildingArea\", " +
                        "COALESCE(TO_CHAR(m.expected_delivery_date, 'DD Mon YYYY'), '—') AS edd, " +
                        "CASE WHEN m.is_hrp = TRUE THEN 'High Risk' ELSE 'Regular Care' END AS \"riskStatus\", " +
                        "COALESCE(w.name, f.asha_worker_phone, '—') AS \"ashaWorker\" " +
                        "FROM clinicqueue.family_members m " +
                        "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("f.asha_worker_phone") + " " +
                        "WHERE m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)" + filterFam +
                        " ORDER BY m.is_hrp DESC, m.expected_delivery_date NULLS LAST, m.name LIMIT 250", params);
                long hrpCount = rows.stream().filter(r -> "High Risk".equals(r.get("riskStatus"))).count();
                summary.put("Pregnant Mothers", rows.size());
                summary.put("High-Risk Cases", hrpCount);
            }
            case "children" -> {
                metricTitle = "Children Under 5 Years";
                columns = List.of(
                        col("childName", "Child Name"),
                        col("age", "Age (Yrs)"),
                        col("gender", "Gender"),
                        col("familyHead", "Parent / Head"),
                        col("buildingArea", "Building / Area"),
                        col("ashaWorker", "ASHA Worker")
                );
                rows = jdbc.queryForList(
                        "SELECT m.name AS \"childName\", m.age, COALESCE(INITCAP(m.gender), '—') AS gender, " +
                        "f.head_name AS \"familyHead\", " +
                        "COALESCE(NULLIF(f.building_name,''), NULLIF(f.village_name,''), '—') AS \"buildingArea\", " +
                        "COALESCE(w.name, f.asha_worker_phone, '—') AS \"ashaWorker\" " +
                        "FROM clinicqueue.family_members m " +
                        "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("f.asha_worker_phone") + " " +
                        "WHERE m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE) AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)" + filterFam +
                        " ORDER BY m.age, m.name LIMIT 250", params);
                summary.put("Children Under 5", rows.size());
            }
            case "visits" -> {
                metricTitle = "Field Home Visits";
                columns = List.of(
                        col("visitDate", "Visit Date"),
                        col("ashaWorker", "ASHA Worker"),
                        col("familyHead", "Family Head"),
                        col("buildingArea", "Building / Area"),
                        col("visitStatus", "Outcome"),
                        col("confirmationStatus", "Confirmation"),
                        col("notes", "Notes")
                );
                rows = jdbc.queryForList(
                        "SELECT TO_CHAR(v.visit_date, 'DD Mon YYYY') AS \"visitDate\", " +
                        "COALESCE(w.name, v.asha_worker_phone) AS \"ashaWorker\", " +
                        "COALESCE(f.head_name, '—') AS \"familyHead\", " +
                        "COALESCE(NULLIF(v.building_name,''), NULLIF(f.building_name,''), NULLIF(f.village_name,''), '—') AS \"buildingArea\", " +
                        "v.visit_status AS \"visitStatus\", " +
                        "CASE " +
                        "  WHEN re.review_status = 'VERIFIED' THEN 'Confirmed' " +
                        "  WHEN re.review_status = 'RETURNED' THEN 'Sent Back' " +
                        "  WHEN re.review_status = 'REJECTED' THEN 'Declined' " +
                        "  WHEN v.visit_status = 'Completed' THEN 'Completed' " +
                        "  ELSE 'Pending' " +
                        "END AS \"confirmationStatus\", " +
                        "COALESCE(NULLIF(v.notes,''), NULLIF(v.outcome,''), '—') AS notes " +
                        "FROM clinicqueue.visit_logs v " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("v.asha_worker_phone") + " " +
                        "LEFT JOIN clinicqueue.family_units f ON f.id = v.family_unit_id " +
                        "LEFT JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                        "WHERE 1=1" + filterVisit +
                        " ORDER BY v.visit_date DESC, v.id DESC LIMIT 250", params);
                summary.put("Total Visits", rows.size());
            }
            case "activities" -> {
                metricTitle = "ASHA Healthcare Activities";
                columns = List.of(
                        col("title", "Activity"),
                        col("taskType", "Category"),
                        col("ashaWorker", "ASHA Worker"),
                        col("buildingArea", "Building / Area"),
                        col("dueDate", "Due Date"),
                        col("priority", "Priority"),
                        col("status", "Status")
                );
                rows = jdbc.queryForList(
                        "SELECT a.title, INITCAP(REPLACE(a.task_type, '_', ' ')) AS \"taskType\", " +
                        "COALESCE(w.name, a.assigned_to_phone) AS \"ashaWorker\", " +
                        "COALESCE(NULLIF(a.building_name,''), '—') AS \"buildingArea\", " +
                        "TO_CHAR(a.due_at, 'DD Mon YYYY') AS \"dueDate\", " +
                        "INITCAP(REPLACE(a.priority, '_', ' ')) AS priority, " +
                        "CASE " +
                        "  WHEN a.due_at < CURRENT_DATE AND a.status IN ('ASSIGNED','ACCEPTED','IN_PROGRESS') THEN 'Overdue' " +
                        "  WHEN a.status = 'PENDING_VERIFICATION' THEN 'Waiting Review' " +
                        "  WHEN a.status = 'VERIFIED' THEN 'Confirmed' " +
                        "  ELSE INITCAP(REPLACE(a.status, '_', ' ')) " +
                        "END AS status " +
                        "FROM clinicqueue.mbmc_assignments a " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("a.assigned_to_phone") + " " +
                        "WHERE 1=1" + filterAssign +
                        " ORDER BY a.due_at DESC, a.id DESC LIMIT 250", params);
                summary.put("Total Activities", rows.size());
            }
            case "incentives" -> {
                metricTitle = "ASHA Incentive Claims";
                columns = List.of(
                        col("claimNumber", "Claim No"),
                        col("period", "Month"),
                        col("ashaWorker", "ASHA Worker"),
                        col("grossAmount", "Gross (₹)"),
                        col("netAmount", "Net Payable (₹)"),
                        col("status", "Approval Stage")
                );
                rows = jdbc.queryForList(
                        "SELECT c.claim_number AS \"claimNumber\", c.claim_period AS period, " +
                        "COALESCE(w.name, c.asha_worker_phone) AS \"ashaWorker\", " +
                        "c.gross_amount AS \"grossAmount\", c.net_amount AS \"netAmount\", " +
                        "CASE c.status " +
                        "  WHEN 'DRAFT' THEN 'Pending Verification' " +
                        "  WHEN 'VERIFIED' THEN 'MO Approval Pending' " +
                        "  WHEN 'MO_APPROVED' THEN 'Accounts Approval Pending' " +
                        "  WHEN 'ACCOUNTS_APPROVED' THEN 'Approved for Payment' " +
                        "  ELSE INITCAP(REPLACE(c.status, '_', ' ')) " +
                        "END AS status " +
                        "FROM clinicqueue.mbmc_incentive_claims c " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("c.asha_worker_phone") + " " +
                        "WHERE 1=1" + filterClaim +
                        " ORDER BY c.claim_period DESC, c.id DESC LIMIT 250", params);
                BigDecimal totalNet = BigDecimal.ZERO;
                for (Map<String, Object> r : rows) {
                    if (r.get("netAmount") instanceof BigDecimal b) totalNet = totalNet.add(b);
                }
                summary.put("Total Claims", rows.size());
                summary.put("Total Payable (₹)", totalNet);
            }
            default -> {
                if ("facility".equals(dim) && !isUnassignedFac) {
                    metricTitle = "Health Centre Complete Summary";
                    columns = List.of(
                            col("ashaName", "ASHA Worker"),
                            col("area", "Area / Locality"),
                            col("families", "Families"),
                            col("pregnant", "Pregnant Mothers"),
                            col("children", "Children (<5)"),
                            col("visitsCompleted", "Visits Done"),
                            col("activitiesOpen", "Open Activities"),
                            col("incentivesInr", "Incentives (₹)")
                    );
                    String w10 = d10("w.phone");
                    rows = jdbc.queryForList(
                            "SELECT w.name AS \"ashaName\", COALESCE(NULLIF(w.village_name,''), '—') AS area, " +
                            "(SELECT COUNT(*) FROM clinicqueue.family_units f WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND (f.is_deleted IS NULL OR f.is_deleted = FALSE)) AS families, " +
                            "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS pregnant, " +
                            "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE " + d10("f.asha_worker_phone") + " = " + w10 + " AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS children, " +
                            "(SELECT COUNT(*) FROM clinicqueue.visit_logs v WHERE " + d10("v.asha_worker_phone") + " = " + w10 + " AND v.visit_status = 'Completed') AS \"visitsCompleted\", " +
                            "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + d10("a.assigned_to_phone") + " = " + w10 + " AND a.status NOT IN ('COMPLETED','VERIFIED','CANCELLED')) AS \"activitiesOpen\", " +
                            "(SELECT COALESCE(SUM(c.net_amount), 0) FROM clinicqueue.mbmc_incentive_claims c WHERE " + d10("c.asha_worker_phone") + " = " + w10 + " AND c.status <> 'REJECTED') AS \"incentivesInr\" " +
                            "FROM clinicqueue.asha_workers w " +
                            "WHERE w.facility_id = :fid AND (w.is_active IS NULL OR w.is_active = TRUE) AND UPPER(COALESCE(w.role,'ASHA')) = 'ASHA' " +
                            "ORDER BY w.name", params);
                    summary.put("Active ASHAs", rows.size());
                } else {
                    metricTitle = "ASHA Worker Complete Summary";
                    columns = List.of(
                            col("familyHead", "Family Head"),
                            col("buildingArea", "Building / Area"),
                            col("membersCount", "Members"),
                            col("pregnantCount", "Pregnant"),
                            col("childCount", "Children (<5)"),
                            col("lastVisited", "Last Visited")
                    );
                    rows = jdbc.queryForList(
                            "SELECT f.head_name AS \"familyHead\", " +
                            "COALESCE(NULLIF(f.building_name,''), NULLIF(f.village_name,''), '—') AS \"buildingArea\", " +
                            "(SELECT COUNT(*) FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"membersCount\", " +
                            "(SELECT COUNT(*) FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"pregnantCount\", " +
                            "(SELECT COUNT(*) FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"childCount\", " +
                            "COALESCE(TO_CHAR(f.last_visited_at, 'DD Mon YYYY'), 'Not yet') AS \"lastVisited\" " +
                            "FROM clinicqueue.family_units f " +
                            "WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE)" + filterFam +
                            " ORDER BY f.head_name LIMIT 250", params);
                    summary.put("Families Assigned", rows.size());
                }
            }
        }

        return ResponseEntity.ok(Map.of(
                "title", entityLabel + " — " + metricTitle,
                "subtitle", "Mira-Bhayandar Municipal Corporation · Public Health Department · " + LocalDate.now(),
                "summary", summary,
                "columns", columns,
                "rows", rows
        ));
    }

    private static Map<String, String> col(String key, String label) {
        return Map.of("key", key, "label", label);
    }

    // -------------------------------------------------------------------------
    // Reports & Audited Exports
    // -------------------------------------------------------------------------

    @GetMapping("/reports/{reportKey}")
    public ResponseEntity<Map<String, Object>> generateReport(
            @PathVariable String reportKey,
            @RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.REPORT_VIEW);
        return ResponseEntity.ok(buildReportPayload(reportKey, p, facilityId));
    }

    @PostMapping("/reports/{reportKey}/export")
    public ResponseEntity<Map<String, Object>> exportReport(
            @PathVariable String reportKey,
            @RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.REPORT_EXPORT);
        Map<String, Object> payload = buildReportPayload(reportKey, p, facilityId);
        String hash = sha256Hex(payload.toString());
        auditService.record(p.actorId(), p.mbmcRole().name(), "REPORT_EXPORTED", "REPORT",
                reportKey, null, "rows=" + ((List<?>) payload.get("rows")).size() + " sha256=" + hash.substring(0, 16),
                "Scope facility=" + (facilityId != null ? facilityId : "ALL"), "WEB_ADMIN");
        Map<String, Object> out = new LinkedHashMap<>(payload);
        out.put("exportReceipt", Map.of(
                "exportedBy", p.actorId(),
                "exportedAt", Instant.now().toString(),
                "sha256", hash
        ));
        return ResponseEntity.ok(out);
    }

    private Map<String, Object> buildReportPayload(String reportKey, MbmcAccessService.MbmcPrincipal p, Integer facilityId) {
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();
        String facW = scopedFac != null ? " AND w.facility_id = :fid" : "";
        String facF = scopedFac != null ? " AND f.facility_id = :fid" : "";

        String title;
        List<Map<String, Object>> rows;
        switch (reportKey.toLowerCase()) {
            case "daily_activity" -> {
                title = "Daily ASHA Field Activity Report";
                rows = jdbc.queryForList(
                        "SELECT w.name AS \"ASHA Worker\", w.employee_code AS \"Worker Code\", fac.name AS \"Facility\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + d10("a.assigned_to_phone") + " = " + d10("w.phone") + ") AS \"Assigned\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.visit_logs v WHERE " + d10("v.asha_worker_phone") + " = " + d10("w.phone") + " AND v.visit_status = 'Completed') AS \"Completed Visits\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.mbmc_assignments a WHERE " + d10("a.assigned_to_phone") + " = " + d10("w.phone") + " AND a.due_at < CURRENT_DATE AND a.status NOT IN ('VERIFIED','COMPLETED','CANCELLED')) AS \"Overdue\" " +
                        "FROM clinicqueue.asha_workers w LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = w.facility_id " +
                        "WHERE (w.is_active IS NULL OR w.is_active = TRUE)" + facW + " ORDER BY w.name", fp);
            }
            case "household_coverage" -> {
                title = "Building & Household Coverage Report";
                rows = jdbc.queryForList(
                        "SELECT COALESCE(fac.name, 'Unassigned') AS \"Facility\", COALESCE(f.village_name,'—') AS \"Locality\", " +
                        "COALESCE(NULLIF(f.building_name,''), 'Independent Houses') AS \"Building\", " +
                        "COUNT(*) AS \"Households\", " +
                        "COUNT(*) FILTER (WHERE f.last_visited_at >= NOW() - INTERVAL '30 days') AS \"Visited (30d)\", " +
                        "COUNT(*) FILTER (WHERE f.next_visit_date < CURRENT_DATE) AS \"Overdue\" " +
                        "FROM clinicqueue.family_units f LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = f.facility_id " +
                        "WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND f.asha_worker_phone IS NOT NULL" + facF +
                        " GROUP BY fac.name, f.village_name, f.building_name ORDER BY \"Facility\", \"Building\"", fp);
            }
            case "incentive_register" -> {
                title = "Incentive Claim Register";
                rows = jdbc.queryForList(
                        "SELECT c.claim_number AS \"Claim No\", c.claim_period AS \"Period\", w.employee_code AS \"Worker Code\", " +
                        "fac.name AS \"Facility\", c.gross_amount AS \"Gross (INR)\", c.net_amount AS \"Net (INR)\", " +
                        "c.status AS \"Status\", c.approved_by AS \"MO Approver\", c.accounts_approved_by AS \"Accounts\" " +
                        "FROM clinicqueue.mbmc_incentive_claims c " +
                        "LEFT JOIN clinicqueue.asha_workers w ON " + d10("w.phone") + " = " + d10("c.asha_worker_phone") + " " +
                        "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = c.facility_id " +
                        (scopedFac != null ? "WHERE c.facility_id = :fid " : "") +
                        "ORDER BY c.claim_period DESC, c.id DESC", fp);
            }
            case "inventory_ledger" -> {
                title = "Inventory & ASHA Kit Stock Summary";
                rows = jdbc.queryForList(
                        "SELECT i.item_code AS \"Item Code\", i.name AS \"Item\", fac.name AS \"Facility\", " +
                        "b.batch_number AS \"Batch\", b.expiry_date AS \"Expiry\", b.quantity_on_hand AS \"On Hand\", i.reorder_threshold AS \"Threshold\" " +
                        "FROM clinicqueue.mbmc_inventory_batches b JOIN clinicqueue.mbmc_inventory_items i ON i.id = b.item_id " +
                        "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = b.facility_id " +
                        (scopedFac != null ? "WHERE b.facility_id = :fid " : "") + "ORDER BY i.name", fp);
            }
            case "data_quality" -> {
                title = "Data Quality & Incomplete Records Report";
                rows = jdbc.queryForList(
                        "SELECT f.id AS \"Household ID\", f.head_name AS \"Head Name\", f.village_name AS \"Locality\", " +
                        "f.house_number AS \"House No\", f.building_name AS \"Building\", " +
                        "CASE WHEN COALESCE(f.house_number,'') = '' THEN 'Missing houseNumber' " +
                        "WHEN COALESCE(f.village_name,'') = '' THEN 'Missing villageName' " +
                        "WHEN COALESCE(f.building_name,'') <> '' AND COALESCE(f.flat_unit_number,'') = '' THEN 'Missing flatUnitNumber' " +
                        "ELSE 'Verified Complete' END AS \"Quality Status\" " +
                        "FROM clinicqueue.family_units f WHERE (f.is_deleted IS NULL OR f.is_deleted = FALSE) AND f.asha_worker_phone IS NOT NULL" + facF +
                        " LIMIT 200", fp);
            }
            default -> {
                title = "Programme & Sync Health Summary";
                rows = jdbc.queryForList(
                        "SELECT fac.name AS \"Facility\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.is_pregnant = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"Pregnant\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.is_hrp = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"High Risk Preg\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.age <= 5 AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"Children <=5\", " +
                        "(SELECT COUNT(*) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON f.id = m.family_unit_id WHERE f.facility_id = fac.id AND m.has_chronic_condition = TRUE AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)) AS \"NCD Cases\" " +
                        "FROM clinicqueue.mbmc_facilities fac " + (scopedFac != null ? "WHERE fac.id = :fid " : "") + "ORDER BY fac.name", fp);
            }
        }

        return Map.of(
                "metadata", Map.of(
                        "reportKey", reportKey,
                        "title", title,
                        "generatedAt", Instant.now().toString(),
                        "generatedBy", p.actorId(),
                        "scope", scopedFac != null ? "Facility #" + scopedFac : "Department-wide (MBMC)",
                        "exclusions", "Soft-deleted households/members and cancelled assignments excluded.",
                        "disclaimer", "Baseline operational report — verify official MBMC register formats before statutory submission."
                ),
                "rows", rows
        );
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : dig) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "unavailable";
        }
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
        return n != null ? n : 0;
    }

    private static LocalDate toLocalDateOrNull(Object o) {
        if (o instanceof LocalDate ld) return ld;
        if (o instanceof java.sql.Date d) return d.toLocalDate();
        if (o instanceof java.sql.Timestamp ts) return ts.toLocalDateTime().toLocalDate();
        if (o != null) {
            String s = o.toString().trim();
            if (s.length() >= 10) {
                try {
                    return LocalDate.parse(s.substring(0, 10));
                } catch (Exception ignored) {}
            }
        }
        return null;
    }

    private static BigDecimal decimalOrNull(Object o) {
        if (o instanceof BigDecimal b) return b;
        if (o instanceof Number n) return BigDecimal.valueOf(n.doubleValue());
        if (o == null) return null;
        try {
            return new BigDecimal(o.toString().trim());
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
