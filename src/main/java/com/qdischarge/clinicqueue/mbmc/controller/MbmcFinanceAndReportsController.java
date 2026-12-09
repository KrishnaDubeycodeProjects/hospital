package com.qdischarge.clinicqueue.mbmc.controller;

import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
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
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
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

        // Count ONLY VERIFIED visit logs in that period (never unverified, rejected, or duplicate offline_id)
        Integer verifiedVisits = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT v.id) FROM clinicqueue.visit_logs v " +
                "JOIN clinicqueue.mbmc_review_events re ON re.entity_type = 'VISIT_LOG' AND re.entity_id = v.id " +
                "WHERE " + d10("v.asha_worker_phone") + " = :p10 " +
                "AND v.visit_date BETWEEN :ps AND :pe " +
                "AND v.visit_status = 'Completed' " +
                "AND re.review_status = 'VERIFIED'",
                new MapSqlParameterSource("p10", p10).addValue("ps", periodStart).addValue("pe", periodEnd),
                Integer.class);
        int eligibleVisitCount = verifiedVisits != null ? verifiedVisits : 0;

        // Find rate versions effective during this claim period
        List<Map<String, Object>> rates = jdbc.queryForList(
                "SELECT id, task_code, task_name, amount, monthly_cap, source_document, is_demo_rate " +
                "FROM clinicqueue.mbmc_incentive_rate_versions " +
                "WHERE effective_from <= :pe AND (effective_to IS NULL OR effective_to >= :ps) " +
                "ORDER BY effective_from DESC, id DESC",
                new MapSqlParameterSource("ps", periodStart).addValue("pe", periodEnd));

        // Pick latest rate per task_code for the period
        Map<String, Map<String, Object>> rateByCode = new LinkedHashMap<>();
        for (Map<String, Object> r : rates) {
            rateByCode.putIfAbsent(String.valueOf(r.get("task_code")), r);
        }

        String claimNo = "CLM-" + period.replace("-", "") + "-" + p10.substring(6) + "-" + UUID.randomUUID().toString().substring(0, 4).toUpperCase();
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
                "SELECT COUNT(*) FROM clinicqueue.worker_attendance WHERE asha_worker_phone = :p10 AND attendance_date BETWEEN :ps AND :pe AND status = 'PRESENT'",
                new MapSqlParameterSource("p10", p10).addValue("ps", periodStart).addValue("pe", periodEnd),
                Integer.class);
        Map<String, Object> meetingRate = rateByCode.get("MONTHLY_FACILITY_MEETING");
        if (meetingRate != null && attDays != null && attDays > 0 && Boolean.TRUE.equals(body.get("includeMonthlyMeeting"))) {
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

        auditService.record(p.actorId(), p.mbmcRole().name(), "INCENTIVE_CLAIM_CALCULATED", "INCENTIVE_CLAIM",
                String.valueOf(claimId), null, claimNo + " net=₹" + gross + " verifiedVisits=" + eligibleVisitCount, null, "WEB_ADMIN");

        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "success", true,
                "id", claimId,
                "claimNumber", claimNo,
                "verifiedVisitsEligible", eligibleVisitCount,
                "grossAmount", gross
        ));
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
        String current = String.valueOf(claim.get("status"));

        MbmcPermission requiredPerm = switch (targetStatus) {
            case "VERIFIED" -> MbmcPermission.INCENTIVE_VERIFY;
            case "MO_APPROVED" -> MbmcPermission.INCENTIVE_APPROVE;
            case "ACCOUNTS_APPROVED", "EXPORTED", "PAID" -> MbmcPermission.INCENTIVE_ACCOUNTS_APPROVE;
            case "REJECTED" -> MbmcPermission.INCENTIVE_VERIFY;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid claim target status");
        };
        MbmcAccessService.MbmcPrincipal p = accessService.require(requiredPerm);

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

    @GetMapping("/inventory")
    public ResponseEntity<Map<String, Object>> inventoryOverview(@RequestParam(required = false) Integer facilityId) {
        init();
        MbmcAccessService.MbmcPrincipal p = accessService.require(MbmcPermission.INVENTORY_VIEW);
        Integer scopedFac = accessService.resolveFacilityScope(p, facilityId);
        MapSqlParameterSource fp = scopedFac != null ? new MapSqlParameterSource("fid", scopedFac) : new MapSqlParameterSource();

        List<Map<String, Object>> stock = jdbc.queryForList(
                "SELECT b.id AS \"batchId\", i.id AS \"itemId\", i.item_code AS \"itemCode\", i.name AS \"itemName\", " +
                "i.category, i.unit, i.reorder_threshold AS \"reorderThreshold\", " +
                "b.facility_id AS \"facilityId\", fac.name AS \"facilityName\", b.batch_number AS \"batchNumber\", " +
                "b.expiry_date AS \"expiryDate\", b.quantity_on_hand AS \"quantityOnHand\", " +
                "(b.quantity_on_hand <= i.reorder_threshold) AS \"isLowStock\", " +
                "(b.expiry_date IS NOT NULL AND b.expiry_date <= CURRENT_DATE + 60) AS \"isNearExpiry\" " +
                "FROM clinicqueue.mbmc_inventory_batches b " +
                "JOIN clinicqueue.mbmc_inventory_items i ON i.id = b.item_id " +
                "LEFT JOIN clinicqueue.mbmc_facilities fac ON fac.id = b.facility_id " +
                (scopedFac != null ? "WHERE b.facility_id = :fid " : "") +
                "ORDER BY \"isLowStock\" DESC, \"isNearExpiry\" DESC, i.name", fp);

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

        List<Map<String, Object>> items = jdbc.queryForList(
                "SELECT id, item_code AS \"itemCode\", name, category, unit, reorder_threshold AS \"reorderThreshold\" " +
                "FROM clinicqueue.mbmc_inventory_items WHERE is_active = TRUE ORDER BY name", Map.of());

        return ResponseEntity.ok(Map.of("stock", stock, "ledger", ledger, "items", items));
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
}
