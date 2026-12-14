package com.qdischarge.clinicqueue.mbmc.service;

import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.service.DocumentStorageService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Seeds configurable MBMC baseline master data and synthetic demo fixtures idempotently.
 * All directory entries, rates, and thresholds are marked as baseline/demo pending official MBMC sign-off.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MbmcSeedService {

    private final NamedParameterJdbcTemplate jdbc;
    private final MbmcSchemaService schemaService;
    private final PasswordEncoder passwordEncoder;
    private final AppProperties appProperties;
    private final AtomicBoolean seeded = new AtomicBoolean(false);

    @Autowired(required = false)
    private DocumentStorageService documentStorageService;

    public void ensureBaselineData() {
        schemaService.ensureSchema();
        if (seeded.get()) return;
        try {
            Integer orgCount = jdbc.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.mbmc_org_units", Integer.class);
            if (orgCount != null && orgCount > 0) {
                if (appProperties.isDemoMode()) {
                    ensureDemoDocuments();
                    ensureDemoOperationalData();
                }
                seeded.set(true);
                return;
            }
        } catch (Exception ignored) {
            return;
        }

        try {
            // 1. Organisational hierarchy (configurable baseline)
            Integer corpId = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_org_units (unit_type, name, official_code, notes, created_by) " +
                    "VALUES ('CORPORATION', 'Mira-Bhayandar Municipal Corporation (MBMC)', 'MBMC-CORP', 'Configurable municipal root', 'SEED') RETURNING id",
                    new MapSqlParameterSource(), Integer.class);
            Integer deptId = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_org_units (unit_type, name, official_code, parent_id, notes, created_by) " +
                    "VALUES ('DEPARTMENT', 'Public Health Department', 'MBMC-PHD', :pid, 'Medical Health & RCH Division', 'SEED') RETURNING id",
                    new MapSqlParameterSource("pid", corpId), Integer.class);

            Integer prabhag1 = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_org_units (unit_type, name, official_code, parent_id, notes, created_by) " +
                    "VALUES ('PRABHAG', 'Prabhag Samiti 1 — Uttan & Bhayandar West (Baseline)', 'PS-01', :pid, 'Confirm official boundary with MBMC', 'SEED') RETURNING id",
                    new MapSqlParameterSource("pid", deptId), Integer.class);
            Integer prabhag2 = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_org_units (unit_type, name, official_code, parent_id, notes, created_by) " +
                    "VALUES ('PRABHAG', 'Prabhag Samiti 2 — Bhayandar East & Navghar (Baseline)', 'PS-02', :pid, 'Confirm official boundary with MBMC', 'SEED') RETURNING id",
                    new MapSqlParameterSource("pid", deptId), Integer.class);
            Integer prabhag3 = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_org_units (unit_type, name, official_code, parent_id, notes, created_by) " +
                    "VALUES ('PRABHAG', 'Prabhag Samiti 3 — Mira Road East & Kashigaon (Baseline)', 'PS-03', :pid, 'Confirm official boundary with MBMC', 'SEED') RETURNING id",
                    new MapSqlParameterSource("pid", deptId), Integer.class);

            // 2. Facilities from MBMC directory (clearly marked as directory transcription requiring MBMC confirmation)
            Integer navgharId = insertFacility("UHC", "Navghar Urban Health Centre", "MBMC-UHC-NAV", prabhag2,
                    "Near Hanuman Temple, Navghar Municipal School, Bhayandar (East)", "Dr. Rajesh Patil",
                    19.3012, 72.8589, "Directory transcription — confirm with MBMC");
            Integer bhayandarWId = insertFacility("UHC", "Bhayandar (West) Urban Health Centre", "MBMC-UHC-BHYW", prabhag1,
                    "Near Police Station, Bhayandar (West)", "Dr. Ananya Verma",
                    19.2981, 72.8473, "Directory transcription — confirm with MBMC");
            insertFacility("UHC", "Uttan Urban Health Centre", "MBMC-UHC-UTT", prabhag1,
                    "Uttan Naka, Motha Gaon, Chikhal Khadi, Uttan", "Medical Officer (Vacant/TBD)",
                    19.2775, 72.7931, "Directory transcription — confirm with MBMC");
            insertFacility("UHC", "Mira Road Urban Health Centre", "MBMC-UHC-MIRA", prabhag3,
                    "Bharti Park, Mira Road (East)", "Dr. Snehal Patil",
                    19.2869, 72.8685, "Directory transcription — confirm with MBMC");
            insertFacility("UHC", "Ideal Park Urban Health Centre", "MBMC-UHC-IDP", prabhag3,
                    "Opposite Seven Square School, P.K. Road, Mira Road (East)", "Medical Officer (TBD)",
                    19.2914, 72.8641, "Directory transcription — confirm with MBMC");
            insertFacility("UHWC", "Penkarpada Urban Health & Wellness Centre", "MBMC-UHWC-PENK", prabhag3,
                    "Penkarpada Municipal School No. 14", "CHO / Facility Supervisor (TBD)",
                    19.2712, 72.8742, "Directory transcription — confirm with MBMC");
            insertFacility("HOSPITAL", "Bharat Ratna Indira Gandhi Hospital", "MBMC-HOSP-BRIG", prabhag3,
                    "Poonam Sagar, Mira Road (East)", "Medical Superintendent",
                    19.2823, 72.8662, "Municipal Hospital — confirm referral desk mapping");

            // 3. Service Areas & Buildings (synthetic pilot sample)
            Integer areaNavghar = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_service_areas (facility_id, org_unit_id, area_type, name, assigned_asha_phone) " +
                    "VALUES (:fid, :oid, 'LOCALITY', 'Navghar Nagar (Pilot Sample)', '+919876543210') RETURNING id",
                    new MapSqlParameterSource("fid", navgharId).addValue("oid", prabhag2), Integer.class);
            Integer areaBhayandar = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_service_areas (facility_id, org_unit_id, area_type, name, assigned_asha_phone) " +
                    "VALUES (:fid, :oid, 'SOCIETY', 'Bhayandar West Cluster (Pilot Sample)', '+919876543209') RETURNING id",
                    new MapSqlParameterSource("fid", bhayandarWId).addValue("oid", prabhag1), Integer.class);

            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_buildings (service_area_id, facility_id, building_name, wing, floor_count, address, latitude, longitude, gps_status) VALUES " +
                    "(:a1, :f1, 'Navghar Nagar - Building A', 'A', 4, 'Navghar Road, Bhayandar East (Demo)', 19.3014, 72.8586, 'CAPTURED'), " +
                    "(:a1, :f1, 'Sai Residency', 'B', 6, 'Near Hanuman Mandir, Navghar, Bhayandar East (Demo)', 19.3021, 72.8594, 'CAPTURED'), " +
                    "(:a2, :f2, 'Shanti Sagar CHS', 'A', 5, 'Station Road, Bhayandar West (Demo)', 19.2984, 72.8479, 'CAPTURED')",
                    new MapSqlParameterSource("a1", areaNavghar).addValue("f1", navgharId)
                            .addValue("a2", areaBhayandar).addValue("f2", bhayandarWId));

            // 4. Link existing demo ASHA workers to baseline facilities if unset
            jdbc.update(
                    "UPDATE clinicqueue.asha_workers SET facility_id = COALESCE(facility_id, :f1), " +
                    "employee_code = COALESCE(employee_code, 'ASHA-DEMO-' || id), " +
                    "availability_status = COALESCE(availability_status, 'ACTIVE') WHERE is_active = TRUE",
                    new MapSqlParameterSource("f1", navgharId));
            jdbc.update(
                    "UPDATE clinicqueue.family_units SET facility_id = COALESCE(facility_id, :f1), " +
                    "service_area_id = COALESCE(service_area_id, :a1) WHERE asha_worker_phone IS NOT NULL",
                    new MapSqlParameterSource("f1", navgharId).addValue("a1", areaNavghar));

            // 5. Synthetic Demo Staff Accounts (demo-mode only)
            if (appProperties.isDemoMode()) {
                String demoHash = passwordEncoder.encode("mbmcDemo123");
                insertStaffUser("mho_admin", "Dr. Meenakshi Deshmukh (Demo MHO)", "MBMC-EMP-001", "DEPT_ADMIN", null, deptId, demoHash);
                insertStaffUser("mo_navghar", "Dr. Rajesh Patil (Demo UHC MO)", "MBMC-EMP-002", "UHC_MEDICAL_OFFICER", navgharId, prabhag2, demoHash);
                insertStaffUser("prog_mch", "Dr. Kavita Kulkarni (Demo Programme Officer)", "MBMC-EMP-003", "PROGRAMME_OFFICER", null, deptId, demoHash);
                insertStaffUser("accounts_mbmc", "Suresh Sawant (Demo Accounts)", "MBMC-EMP-004", "ACCOUNTS_OFFICER", null, deptId, demoHash);
                insertStaffUser("auditor_mbmc", "Priya Joshi (Demo Auditor)", "MBMC-EMP-005", "AUDITOR", null, deptId, demoHash);
                insertStaffUser("sys_admin", "Nikhil Rane (Demo System Admin)", "MBMC-EMP-006", "SYSTEM_ADMIN", null, corpId, demoHash);
            }

            // 6. Configurable Demo Incentive Rate Versions (explicitly marked is_demo_rate = TRUE)
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_incentive_rate_versions " +
                    "(task_code, task_name, scheme, worker_category, geography, amount, unit, eligibility_condition, evidence_requirement, monthly_cap, funding_source, effective_from, source_document, approving_authority, is_demo_rate, created_by) VALUES " +
                    "('ANC_FOLLOWUP_VERIFIED', 'Verified ANC Home Follow-up (DEMO)', 'RCH / Maternal Health (Demo)', 'ASHA', 'URBAN', 100.00, 'PER_VERIFIED_VISIT', 'Visit verified by supervisor with ANC checklist', 'Visit log + supervisor verification', 30, 'NHM / MBMC (Pending Confirmation)', '2026-04-01', 'DEMO RATE — NOT AN OFFICIAL MBMC/NHM RATE', 'Pending MBMC Finance Sign-off', TRUE, 'SEED'), " +
                    "('IMMUNIZATION_MOBILIZATION', 'Immunisation Due-List Mobilisation (DEMO)', 'Routine Immunisation (Demo)', 'ASHA', 'URBAN', 75.00, 'PER_VERIFIED_CHILD', 'Due vaccine dose confirmed by ANM/supervisor', 'Immunisation card + supervisor verification', 40, 'NHM (Pending Confirmation)', '2026-04-01', 'DEMO RATE — NOT AN OFFICIAL MBMC/NHM RATE', 'Pending MBMC Finance Sign-off', TRUE, 'SEED'), " +
                    "('VECTOR_SURVEILLANCE_DRIVE', 'Vector Container Inspection Drive (DEMO)', 'NVBDCP / Monsoon Control (Demo)', 'ASHA', 'URBAN', 150.00, 'PER_VERIFIED_DRIVE', 'Completed assigned building container drive', 'Visit log + inspection summary verified', 20, 'MBMC Municipal Health (Pending Confirmation)', '2026-04-01', 'DEMO RATE — NOT AN OFFICIAL MBMC/NHM RATE', 'Pending MBMC Finance Sign-off', TRUE, 'SEED'), " +
                    "('MONTHLY_FACILITY_MEETING', 'Monthly UHC Review Meeting (DEMO)', 'NHM Urban ASHA Routine (Demo)', 'ASHA', 'URBAN', 150.00, 'PER_MONTH', 'Attended monthly UHC review meeting', 'Attendance sheet verified', 1, 'NHM State PIP (Verify Current Order)', '2026-04-01', 'DEMO RATE — Verify against latest Maharashtra PIP/GO', 'Pending MBMC Finance Sign-off', TRUE, 'SEED')",
                    new MapSqlParameterSource());

            // 7. Sample Inventory Master & Batches
            Integer bpItem = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_items (item_code, name, category, unit, reorder_threshold, storage_requirement) " +
                    "VALUES ('KIT-BP-01', 'Digital BP Monitor (ASHA Kit)', 'ASHA_KIT', 'Units', 5, 'Dry room temperature') RETURNING id",
                    new MapSqlParameterSource(), Integer.class);
            Integer orsItem = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_items (item_code, name, category, unit, reorder_threshold, storage_requirement) " +
                    "VALUES ('CON-ORS-01', 'ORS Packets (WHO Formula)', 'CONSUMABLE', 'Packets', 100, 'Cool dry storage') RETURNING id",
                    new MapSqlParameterSource(), Integer.class);
            Integer rdtItem = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_items (item_code, name, category, unit, reorder_threshold, storage_requirement) " +
                    "VALUES ('DIAG-MAL-RDT', 'Malaria/Dengue Rapid Test Kit (Demo)', 'DIAGNOSTIC', 'Kits', 20, '2–30°C protected from light') RETURNING id",
                    new MapSqlParameterSource(), Integer.class);

            Integer b1 = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_batches (item_id, facility_id, batch_number, expiry_date, quantity_on_hand) " +
                    "VALUES (:item, :fac, 'BP-2026-A', '2028-06-30', 14) RETURNING id",
                    new MapSqlParameterSource("item", bpItem).addValue("fac", navgharId), Integer.class);
            Integer b2 = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_batches (item_id, facility_id, batch_number, expiry_date, quantity_on_hand) " +
                    "VALUES (:item, :fac, 'ORS-26-09', '2027-02-15', 85) RETURNING id",
                    new MapSqlParameterSource("item", orsItem).addValue("fac", navgharId), Integer.class);
            Integer b3 = jdbc.queryForObject(
                    "INSERT INTO clinicqueue.mbmc_inventory_batches (item_id, facility_id, batch_number, expiry_date, quantity_on_hand) " +
                    "VALUES (:item, :fac, 'RDT-26-04', '2027-01-10', 12) RETURNING id",
                    new MapSqlParameterSource("item", rdtItem).addValue("fac", navgharId), Integer.class);

            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_inventory_ledger (item_id, batch_id, facility_id, tx_type, quantity_delta, reference_no, reason, performed_by, approved_by) VALUES " +
                    "(:i1, :b1, :fac, 'RECEIPT', 14, 'GRN-DEMO-001', 'Initial baseline stock receipt', 'SEED', 'SEED'), " +
                    "(:i2, :b2, :fac, 'RECEIPT', 85, 'GRN-DEMO-002', 'Initial baseline stock receipt (below threshold demo)', 'SEED', 'SEED'), " +
                    "(:i3, :b3, :fac, 'RECEIPT', 12, 'GRN-DEMO-003', 'Initial baseline stock receipt (near-expiry & low-stock demo)', 'SEED', 'SEED')",
                    new MapSqlParameterSource("i1", bpItem).addValue("b1", b1)
                            .addValue("i2", orsItem).addValue("b2", b2)
                            .addValue("i3", rdtItem).addValue("b3", b3)
                            .addValue("fac", navgharId));

            // 8. Sample Outreach Camp & Vector Surveillance Inspection
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_outreach_camps (title, programme, facility_id, venue, camp_date, start_time, end_time, target_population, staffing_notes, supplies_notes, mobilized_count, attended_count, services_delivered, referrals_count, status, created_by) VALUES " +
                    "('Navghar Urban Health & Nutrition Day (UHND Sample)', 'MATERNAL_CHILD', :fac, 'Navghar Municipal School Hall', CURRENT_DATE + 3, '09:30', '13:30', 'Pregnant women & children < 5 yrs', '1 MO, 2 ANMs, 4 ASHAs', 'IFA, Calcium, Pentavalent vaccines, ORS', 42, 0, 0, 0, 'PLANNED', 'SEED')",
                    new MapSqlParameterSource("fac", navgharId));

            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_vector_inspections (facility_id, service_area_id, building_name, households_inspected, containers_checked, larval_finding, fever_cases_found, referral_count, action_taken, inspector_phone, inspection_date, notes) VALUES " +
                    "(:fac, :area, 'Navghar Nagar - Building A', 24, 62, 'BREEDING_DETECTED', 1, 1, 'Overhead tank & cooler emptied; temephos applied; 1 fever case referred to Navghar UHC', '+919876543210', CURRENT_DATE - 1, 'Synthetic baseline inspection')",
                    new MapSqlParameterSource("fac", navgharId).addValue("area", areaNavghar));

            // 9. System Settings
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_system_settings (setting_key, value_json, updated_by) VALUES " +
                    "('alerts_and_thresholds', '{\"vectorClusterThreshold\": 3, \"vectorWindowDays\": 7, \"overdueEscalationDays\": 3, \"nearExpiryDays\": 60, \"requireGpsForVisitVerification\": false}'::jsonb, 'SEED'), " +
                    "('programme_governance', '{\"adminLanguage\": \"en\", \"ashaAppLanguages\": [\"en\", \"mr\"], \"dataRetentionDays\": 180, \"externalPortalsMode\": \"CONTROLLED_EXPORTS_ONLY\", \"officialMasterConfirmed\": false}'::jsonb, 'SEED') " +
                    "ON CONFLICT (setting_key) DO NOTHING",
                    new MapSqlParameterSource());

            // 10. Sample Demo Documents & Operational Data (demo-mode only)
            if (appProperties.isDemoMode()) {
                ensureDemoDocuments();
                ensureDemoOperationalData();
            }

            seeded.set(true);
            log.info("MBMC baseline master data & synthetic demo fixtures initialized.");
        } catch (Exception e) {
            log.warn("MBMC seed skipped/partial: {}", e.getMessage());
        }
    }

    /**
     * Seeds authentic sample PDF & PNG files into local document storage in demo mode so the
     * admin document previewer works out-of-the-box without placeholder viewers.
     */
    private void ensureDemoDocuments() {
        if (documentStorageService == null) return;
        try {
            List<Map<String, Object>> existing = jdbc.queryForList(
                    "SELECT id, file_name, content_type, storage_path, is_demo FROM clinicqueue.mbmc_documents WHERE is_deleted = FALSE",
                    Map.of());
            if (!existing.isEmpty()) {
                // In ephemeral environments (/tmp on Lambda), re-hydrate missing demo files if needed
                for (Map<String, Object> row : existing) {
                    if (!Boolean.TRUE.equals(row.get("is_demo"))) continue;
                    String path = (String) row.get("storage_path");
                    boolean missing = false;
                    try {
                        byte[] loaded = documentStorageService.loadFile(path);
                        missing = (loaded == null || loaded.length == 0);
                    } catch (Exception ex) {
                        missing = true;
                    }
                    if (missing) {
                        String fileName = String.valueOf(row.get("file_name"));
                        String contentType = String.valueOf(row.get("content_type"));
                        byte[] freshBytes = "image/png".equalsIgnoreCase(contentType)
                                ? MbmcSampleDocumentHelper.buildSamplePngBytes(480, 280)
                                : MbmcSampleDocumentHelper.buildSamplePdfBytes(
                                        fileName.replace(".pdf", "").replace('_', ' '),
                                        samplePdfPages(fileName));
                        DocumentStorageService.StoredFile stored = documentStorageService.storeFile(
                                MbmcSampleDocumentHelper.toMultipartFile("file", fileName, contentType, freshBytes),
                                "mbmc-docs");
                        jdbc.update(
                                "UPDATE clinicqueue.mbmc_documents SET storage_path = :sp, file_size = :fs, file_hash = :fh, updated_at = NOW() WHERE id = :id",
                                new MapSqlParameterSource("sp", stored.storagePath())
                                        .addValue("fs", stored.fileSize())
                                        .addValue("fh", stored.fileHash())
                                        .addValue("id", row.get("id")));
                    }
                }
                return;
            }

            List<Integer> facs = jdbc.queryForList(
                    "SELECT id FROM clinicqueue.mbmc_facilities ORDER BY id LIMIT 1", Map.of(), Integer.class);
            Integer navgharId = facs.isEmpty() ? null : facs.get(0);
            List<Integer> fams = jdbc.queryForList(
                    "SELECT id FROM clinicqueue.family_units WHERE (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY id LIMIT 1",
                    Map.of(), Integer.class);
            Integer sampleFamId = fams.isEmpty() ? null : fams.get(0);
            List<Integer> mems = jdbc.queryForList(
                    "SELECT id FROM clinicqueue.family_members WHERE (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY id LIMIT 1",
                    Map.of(), Integer.class);
            Integer sampleMemId = mems.isEmpty() ? null : mems.get(0);

            insertDemoDoc(
                    "MBMC ANC High-Risk Care Protocol (Demo)",
                    "PROGRAMME_GUIDELINE",
                    "PROGRAMME",
                    null,
                    navgharId,
                    sampleFamId,
                    sampleMemId,
                    "MATERNAL",
                    "mbmc_anc_hrp_protocol.pdf",
                    "application/pdf",
                    MbmcSampleDocumentHelper.buildSamplePdfBytes(
                            "MBMC ANC High-Risk Care Protocol",
                            samplePdfPages("mbmc_anc_hrp_protocol.pdf")),
                    "Reference protocol for ASHA and UHC Medical Officer ANC high-risk review."
            );

            insertDemoDoc(
                    "Routine Immunisation Micro-Plan & Schedule (Demo)",
                    "IMMUNISATION_CARD",
                    "PROGRAMME",
                    null,
                    navgharId,
                    sampleFamId,
                    sampleMemId,
                    "CHILD_IMMUNIZATION",
                    "mbmc_uip_immunisation_schedule.pdf",
                    "application/pdf",
                    MbmcSampleDocumentHelper.buildSamplePdfBytes(
                            "MBMC UIP Immunisation Due-List Guide",
                            samplePdfPages("mbmc_uip_immunisation_schedule.pdf")),
                    "National UIP / Maharashtra schedule guide for child mobilisation."
            );

            insertDemoDoc(
                    "Navghar Ward Vector Inspection Summary Card (Demo)",
                    "OUTREACH_NOTICE",
                    "FACILITY",
                    navgharId,
                    navgharId,
                    null,
                    null,
                    "VECTOR",
                    "navghar_ward_field_card.png",
                    "image/png",
                    MbmcSampleDocumentHelper.buildSamplePngBytes(480, 280),
                    "Sample visual field card for container inspection and monsoon source reduction."
            );
        } catch (Exception e) {
            log.warn("MBMC demo document seed skipped/partial: {}", e.getMessage());
        }
    }

    /**
     * Idempotently populates demo field activities and incentive claims when tables are empty
     * so officers can immediately test workflows even on an already-seeded baseline database.
     */
    private void ensureDemoOperationalData() {
        try {
            List<Map<String, Object>> facilities = jdbc.queryForList(
                    "SELECT id, code FROM clinicqueue.mbmc_facilities ORDER BY id", Map.of());
            if (facilities.isEmpty()) return;

            Map<String, Integer> facByCode = new HashMap<>();
            for (Map<String, Object> f : facilities) {
                if (f.get("code") != null && f.get("id") instanceof Number n) {
                    facByCode.put(String.valueOf(f.get("code")), n.intValue());
                }
            }
            Integer defaultFacId = ((Number) facilities.get(0).get("id")).intValue();
            Integer navgharId = facByCode.getOrDefault("MBMC-UHC-NAV", defaultFacId);
            Integer bhayandarWId = facByCode.getOrDefault("MBMC-UHC-BHYW", defaultFacId);
            Integer miraId = facByCode.getOrDefault("MBMC-UHC-MIRA", defaultFacId);

            List<Map<String, Object>> workers = jdbc.queryForList(
                    "SELECT phone, facility_id FROM clinicqueue.asha_workers " +
                    "WHERE (is_active IS NULL OR is_active = TRUE) AND UPPER(COALESCE(role, 'ASHA')) = 'ASHA' " +
                    "ORDER BY CASE WHEN phone LIKE '%9876543210' THEN 0 ELSE 1 END, id",
                    Map.of());
            String primaryAsha = workers.isEmpty() ? "+919876543210" : String.valueOf(workers.get(0).get("phone"));
            String secondaryAsha = workers.size() > 1 ? String.valueOf(workers.get(1).get("phone")) : primaryAsha;

            seedDemoBhayandarLocations(navgharId, bhayandarWId, primaryAsha);
            seedDemoAssignments(navgharId, bhayandarWId, miraId, primaryAsha, secondaryAsha);
            seedDemoProgrammeEnrolments(navgharId, primaryAsha, secondaryAsha);
            seedDemoOutreachAndVector(navgharId, bhayandarWId, primaryAsha, secondaryAsha);
            seedDemoIncentiveClaims(navgharId, bhayandarWId, primaryAsha, secondaryAsha);
        } catch (Exception e) {
            log.warn("MBMC demo operational seed skipped/partial: {}", e.getMessage());
        }
    }

    private void seedDemoBhayandarLocations(Integer navgharId, Integer bhayandarWId, String primaryAsha) {
        try {
            jdbc.update("UPDATE clinicqueue.mbmc_buildings SET latitude = 19.3014, longitude = 72.8586, gps_status = 'CAPTURED' " +
                    "WHERE building_name = 'Navghar Nagar - Building A' AND latitude IS NULL", Map.of());
            jdbc.update("UPDATE clinicqueue.mbmc_buildings SET latitude = 19.3021, longitude = 72.8594, gps_status = 'CAPTURED' " +
                    "WHERE building_name = 'Sai Residency' AND latitude IS NULL", Map.of());
            jdbc.update("UPDATE clinicqueue.mbmc_buildings SET latitude = 19.2984, longitude = 72.8479, gps_status = 'CAPTURED' " +
                    "WHERE building_name = 'Shanti Sagar CHS' AND latitude IS NULL", Map.of());

            List<Integer> jesalAreas = jdbc.queryForList(
                    "SELECT id FROM clinicqueue.mbmc_service_areas WHERE name = 'Jesal Park & BP Road (Bhayandar East)' LIMIT 1",
                    Map.of(), Integer.class);
            Integer jesalAreaId = jesalAreas.isEmpty() ? null : jesalAreas.get(0);
            if (jesalAreaId == null) {
                Integer prabhag2 = jdbc.queryForList(
                        "SELECT id FROM clinicqueue.mbmc_org_units WHERE official_code = 'PS-02' LIMIT 1",
                        Map.of(), Integer.class).stream().findFirst().orElse(null);
                jesalAreaId = jdbc.queryForObject(
                        "INSERT INTO clinicqueue.mbmc_service_areas (facility_id, org_unit_id, area_type, name, assigned_asha_phone) " +
                        "VALUES (:fid, :oid, 'LOCALITY', 'Jesal Park & BP Road (Bhayandar East)', :asha) RETURNING id",
                        new MapSqlParameterSource("fid", navgharId).addValue("oid", prabhag2).addValue("asha", primaryAsha),
                        Integer.class);
            }

            List<Integer> existingBldgs = jdbc.queryForList(
                    "SELECT COUNT(*) FROM clinicqueue.mbmc_buildings WHERE building_name = 'Shivaji Heights'",
                    Map.of(), Integer.class);
            if (existingBldgs.isEmpty() || existingBldgs.get(0) == 0) {
                jdbc.update(
                        "INSERT INTO clinicqueue.mbmc_buildings (service_area_id, facility_id, building_name, wing, floor_count, address, latitude, longitude, gps_status) VALUES " +
                        "(:area, :fac, 'Shivaji Heights', 'A', 7, 'Jesal Park, Bhayandar East (Demo)', 19.3032, 72.8572, 'CAPTURED'), " +
                        "(:area, :fac, 'Laxmi Apartment', 'C', 4, 'BP Road Ward 04, Bhayandar East (Demo)', 19.2995, 72.8565, 'CAPTURED'), " +
                        "(:area, :fac, 'Indralok Chawl Cluster', NULL, 1, 'Indralok Phase 2, Bhayandar East (Demo)', 19.3002, 72.8618, 'CAPTURED')",
                        new MapSqlParameterSource("area", jesalAreaId).addValue("fac", navgharId));
            }
        } catch (Exception e) {
            log.warn("MBMC Bhayandar location seed notice: {}", e.getMessage());
        }
    }

    private void seedDemoProgrammeEnrolments(Integer navgharId, String primaryAsha, String secondaryAsha) {
        try {
            Integer existing = jdbc.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.mbmc_programme_enrolments", Integer.class);
            if (existing != null && existing > 0) return;

            List<Map<String, Object>> fams = jdbc.queryForList(
                    "SELECT id, head_name FROM clinicqueue.family_units WHERE (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY id LIMIT 4",
                    Map.of());
            Integer f1 = fams.size() > 0 ? ((Number) fams.get(0).get("id")).intValue() : null;
            Integer f2 = fams.size() > 1 ? ((Number) fams.get(1).get("id")).intValue() : f1;

            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_programme_enrolments " +
                    "(family_unit_id, facility_id, programme, risk_level, risk_source, risk_reason, status, next_due_date, assigned_asha_phone, created_by) VALUES " +
                    "(:f1, :fac, 'MATERNAL', 'HIGH', 'MO_VERIFIED', 'Severe Anaemia (Hb 7.4 g/dL) in 3rd Trimester — Navghar Nagar, Bhayandar East', 'ACTIVE', CURRENT_DATE + 2, :p1, 'mo_navghar'), " +
                    "(:f2, :fac, 'CHILD_IMMUNIZATION', 'MEDIUM', 'ANM_DUE_LIST', 'MR-1 & Vitamin A Dose 1 due — Sai Residency, Bhayandar East', 'ACTIVE', CURRENT_DATE + 4, :p1, 'mo_navghar'), " +
                    "(:f1, :fac, 'NCD', 'HIGH', 'CLINICIAN_ENTERED', 'Stage 2 Hypertension & Type 2 Diabetes follow-up — Bhayandar East', 'ACTIVE', CURRENT_DATE + 5, :p1, 'prog_mch'), " +
                    "(:f2, :fac, 'MATERNAL', 'ROUTINE', 'ANM_DUE_LIST', 'ANC 2nd Trimester IFA & Calcium compliance — Bhayandar West', 'ACTIVE', CURRENT_DATE + 7, :p2, 'mo_navghar')",
                    new MapSqlParameterSource("f1", f1).addValue("f2", f2).addValue("fac", navgharId)
                            .addValue("p1", primaryAsha).addValue("p2", secondaryAsha));
        } catch (Exception e) {
            log.warn("MBMC programme enrolments seed notice: {}", e.getMessage());
        }
    }

    private void seedDemoOutreachAndVector(Integer navgharId, Integer bhayandarWId, String primaryAsha, String secondaryAsha) {
        try {
            Integer campCount = jdbc.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.mbmc_outreach_camps", Integer.class);
            if (campCount != null && campCount < 2) {
                jdbc.update(
                        "INSERT INTO clinicqueue.mbmc_outreach_camps (title, programme, facility_id, venue, camp_date, start_time, end_time, target_population, staffing_notes, supplies_notes, mobilized_count, attended_count, services_delivered, referrals_count, status, created_by) VALUES " +
                        "('Bhayandar East Monsoon Vector & Fever Camp', 'VECTOR', :fac1, 'Navghar Nagar Community Hall, Bhayandar East', CURRENT_DATE + 5, '09:00', '13:00', 'All households in Navghar & Jesal Park', '1 MO, 2 ASHAs (Sunita Devi)', 'NS1 Rapid Kits, ORS, Paracetamol, Temephos', 64, 0, 0, 0, 'PLANNED', 'mo_navghar'), " +
                        "('Bhayandar West NCD & ANC Screening Camp', 'NCD', :fac2, 'Shanti Sagar CHS Ground, Bhayandar West', CURRENT_DATE - 4, '10:00', '14:00', 'Adults 30+ & pregnant women', '1 MO, 1 ANM, 3 ASHAs', 'BP monitors, Glucometers, IFA tablets', 78, 71, 69, 6, 'COMPLETED', 'mo_navghar')",
                        new MapSqlParameterSource("fac1", navgharId).addValue("fac2", bhayandarWId));
            }
            Integer vecCount = jdbc.getJdbcTemplate().queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.mbmc_vector_inspections", Integer.class);
            if (vecCount != null && vecCount < 2) {
                jdbc.update(
                        "INSERT INTO clinicqueue.mbmc_vector_inspections (facility_id, building_name, households_inspected, containers_checked, larval_finding, fever_cases_found, referral_count, action_taken, inspector_phone, inspection_date, notes) VALUES " +
                        "(:fac1, 'Sai Residency, Bhayandar East', 32, 84, 'NEGATIVE', 0, 0, 'Routine overhead tank and terrace check completed', :p1, CURRENT_DATE - 2, 'Zero Aedes breeding found'), " +
                        "(:fac2, 'Shanti Sagar CHS, Bhayandar West', 28, 70, 'BREEDING_DETECTED', 2, 2, 'Water drums emptied; 2 fever patients referred to Bhayandar West UHC', :p2, CURRENT_DATE - 3, 'Follow-up scheduled in 7 days')",
                        new MapSqlParameterSource("fac1", navgharId).addValue("fac2", bhayandarWId)
                                .addValue("p1", primaryAsha).addValue("p2", secondaryAsha));
            }
        } catch (Exception e) {
            log.warn("MBMC outreach/vector seed notice: {}", e.getMessage());
        }
    }

    private void seedDemoAssignments(Integer navgharId, Integer bhayandarWId, Integer miraId,
                                     String primaryAsha, String secondaryAsha) {
        Integer existing = jdbc.getJdbcTemplate().queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.mbmc_assignments", Integer.class);
        if (existing != null && existing > 0) return;

        List<Integer> fams = jdbc.queryForList(
                "SELECT id FROM clinicqueue.family_units WHERE (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY id LIMIT 1",
                Map.of(), Integer.class);
        Integer sampleFamId = fams.isEmpty() ? null : fams.get(0);

        Object[][] rows = {
                {"MBMC-DEMO-001", "ANC High-Risk Home Follow-up — Navghar Nagar", "ANC_FOLLOWUP", "HIGH", "ASSIGNED",
                        navgharId, "Navghar Nagar - Building A", "A", "2", "204", primaryAsha, -1, 2,
                        "Check BP, haemoglobin report, and IFA tablet compliance."},
                {"MBMC-DEMO-002", "Child Immunisation Due-List Mobilisation — Sai Residency", "IMMUNIZATION_DUE", "URGENT", "IN_PROGRESS",
                        navgharId, "Sai Residency", "B", "1", "102", primaryAsha, -2, 1,
                        "Remind families of 9-month Measles-Rubella and Vitamin A session."},
                {"MBMC-DEMO-003", "New Household Registration Survey — Navghar East", "HOUSEHOLD_SURVEY", "ROUTINE", "PENDING_VERIFICATION",
                        navgharId, "Sai Residency", "B", "4", "401", primaryAsha, -3, 0,
                        "Verify new tenant family members and maternal/child eligibility."},
                {"MBMC-DEMO-004", "BP & Blood Sugar Screening Drive — Station Road", "NCD_SCREENING", "ROUTINE", "DRAFT",
                        bhayandarWId, "Shanti Sagar CHS", "A", null, null, secondaryAsha, 0, 5,
                        "Screen adults aged 30+ for hypertension and diabetes."},
                {"MBMC-DEMO-005", "TB Referral & Treatment Adherence Check — Navghar", "TB_REFERRAL_FOLLOWUP", "HIGH", "COMPLETED",
                        navgharId, "Navghar Nagar - Building A", "A", "3", "301", primaryAsha, -5, -1,
                        "Confirm sputum follow-up visit and DOTS continuation."},
                {"MBMC-DEMO-006", "Monsoon Mosquito & Fever Check — Navghar Ward", "VECTOR_CONTROL", "URGENT", "ASSIGNED",
                        navgharId, "Navghar Nagar - Building A", null, null, null, primaryAsha, -7, -3,
                        "Inspect water storage spots and refer any fever cases to Navghar UHC."},
                {"MBMC-DEMO-007", "UHND Camp Mobilisation — Mira Road East", "OUTREACH_MOBILIZATION", "ROUTINE", "VERIFIED",
                        miraId, "Bharti Park Cluster", null, null, null, secondaryAsha, -6, -2,
                        "Mobilise pregnant mothers and children under 5 for Saturday camp."}
        };

        for (Object[] r : rows) {
            Integer insertedId = jdbc.query(
                    "INSERT INTO clinicqueue.mbmc_assignments " +
                    "(assignment_code, title, task_type, priority, status, facility_id, building_name, wing, floor, flat_unit_number, " +
                    " family_unit_id, assigned_to_phone, assigned_by_user, start_date, due_at, instructions) " +
                    "VALUES (:code, :title, :tt, :pri, :st, :fid, :bldg, :wing, :fl, :flat, :fuid, :worker, 'mo_navghar', " +
                    " CURRENT_DATE + (:sd * INTERVAL '1 day'), CURRENT_DATE + (:dd * INTERVAL '1 day'), :inst) " +
                    "ON CONFLICT (assignment_code) DO NOTHING RETURNING id",
                    new MapSqlParameterSource()
                            .addValue("code", r[0])
                            .addValue("title", r[1])
                            .addValue("tt", r[2])
                            .addValue("pri", r[3])
                            .addValue("st", r[4])
                            .addValue("fid", r[5])
                            .addValue("bldg", r[6])
                            .addValue("wing", r[7])
                            .addValue("fl", r[8])
                            .addValue("flat", r[9])
                            .addValue("fuid", sampleFamId)
                            .addValue("worker", r[10])
                            .addValue("sd", r[11])
                            .addValue("dd", r[12])
                            .addValue("inst", r[13]),
                    (rs, rn) -> rs.getInt(1)
            ).stream().findFirst().orElse(null);

            if (insertedId != null) {
                jdbc.update(
                        "INSERT INTO clinicqueue.mbmc_assignment_history (assignment_id, from_status, to_status, actor, reason) " +
                        "VALUES (:aid, NULL, :st, 'mo_navghar', 'Baseline Mira-Bhayandar field activity')",
                        new MapSqlParameterSource("aid", insertedId).addValue("st", r[4]));
            }
        }
    }

    private void seedDemoIncentiveClaims(Integer navgharId, Integer bhayandarWId,
                                         String primaryAsha, String secondaryAsha) {
        Integer existing = jdbc.getJdbcTemplate().queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.mbmc_incentive_claims", Integer.class);
        if (existing != null && existing > 0) return;

        List<Map<String, Object>> rates = jdbc.queryForList(
                "SELECT id, task_code, amount, source_document FROM clinicqueue.mbmc_incentive_rate_versions ORDER BY id",
                Map.of());
        if (rates.isEmpty()) return;

        Map<String, Map<String, Object>> rateMap = new HashMap<>();
        for (Map<String, Object> r : rates) {
            rateMap.putIfAbsent(String.valueOf(r.get("task_code")), r);
        }
        Map<String, Object> fallbackRate = rates.get(0);
        Map<String, Object> ancRate = rateMap.getOrDefault("ANC_FOLLOWUP_VERIFIED", fallbackRate);
        Map<String, Object> immRate = rateMap.getOrDefault("IMMUNIZATION_MOBILIZATION", fallbackRate);
        Map<String, Object> vecRate = rateMap.getOrDefault("VECTOR_SURVEILLANCE_DRIVE", fallbackRate);
        Map<String, Object> mtgRate = rateMap.getOrDefault("MONTHLY_FACILITY_MEETING", fallbackRate);

        String currPeriod = YearMonth.now().toString();
        String prevPeriod = YearMonth.now().minusMonths(1).toString();

        insertDemoClaim("CLM-DEMO-001", primaryAsha, navgharId, prevPeriod, "DRAFT",
                null, null, List.of(
                        claimLineSpec(ancRate, "ANC_FOLLOWUP_VERIFIED", 8, "Verified ANC home visits (" + prevPeriod + ")"),
                        claimLineSpec(immRate, "IMMUNIZATION_MOBILIZATION", 6, "Child vaccination mobilisation (" + prevPeriod + ")")
                ));

        insertDemoClaim("CLM-DEMO-002", secondaryAsha, bhayandarWId, currPeriod, "VERIFIED",
                "mo_navghar", null, List.of(
                        claimLineSpec(ancRate, "ANC_FOLLOWUP_VERIFIED", 10, "Verified ANC home visits (" + currPeriod + ")"),
                        claimLineSpec(vecRate, "VECTOR_SURVEILLANCE_DRIVE", 4, "Mosquito & fever check drives (" + currPeriod + ")")
                ));

        insertDemoClaim("CLM-DEMO-003", primaryAsha, navgharId, prevPeriod, "MO_APPROVED",
                "mo_navghar", "prog_mch", List.of(
                        claimLineSpec(immRate, "IMMUNIZATION_MOBILIZATION", 12, "Immunisation session mobilisation (" + prevPeriod + ")"),
                        claimLineSpec(mtgRate, "MONTHLY_FACILITY_MEETING", 1, "Monthly UHC review meeting (" + prevPeriod + ")")
                ));
    }

    private record DemoClaimLine(Integer rateVersionId, String taskCode, int qty, BigDecimal rate, String desc, String srcDoc) {}

    private static DemoClaimLine claimLineSpec(Map<String, Object> rateRow, String code, int qty, String desc) {
        Integer rid = ((Number) rateRow.get("id")).intValue();
        BigDecimal amt = rateRow.get("amount") instanceof BigDecimal b ? b : new BigDecimal(String.valueOf(rateRow.get("amount")));
        String srcDoc = String.valueOf(rateRow.getOrDefault("source_document", "Demo rate"));
        return new DemoClaimLine(rid, code, qty, amt, desc, srcDoc);
    }

    private void insertDemoClaim(String claimNumber, String ashaPhone, Integer facilityId, String period, String status,
                                 String verifiedBy, String approvedBy, List<DemoClaimLine> lines) {
        BigDecimal gross = BigDecimal.ZERO;
        for (DemoClaimLine l : lines) {
            gross = gross.add(l.rate().multiply(BigDecimal.valueOf(l.qty())));
        }
        Integer claimId = jdbc.query(
                "INSERT INTO clinicqueue.mbmc_incentive_claims " +
                "(claim_number, asha_worker_phone, facility_id, claim_period, status, gross_amount, deductions, net_amount, " +
                " verified_by, verified_at, approved_by, approved_at, created_by) " +
                "VALUES (:cno, :phone, :fid, :per, :st, :gross, 0, :gross, :vby, " +
                " CASE WHEN :vby IS NOT NULL THEN NOW() - INTERVAL '1 day' ELSE NULL END, " +
                " :aby, CASE WHEN :aby IS NOT NULL THEN NOW() ELSE NULL END, 'SEED') " +
                "ON CONFLICT (claim_number) DO NOTHING RETURNING id",
                new MapSqlParameterSource()
                        .addValue("cno", claimNumber)
                        .addValue("phone", ashaPhone)
                        .addValue("fid", facilityId)
                        .addValue("per", period)
                        .addValue("st", status)
                        .addValue("gross", gross)
                        .addValue("vby", verifiedBy)
                        .addValue("aby", approvedBy),
                (rs, rn) -> rs.getInt(1)
        ).stream().findFirst().orElse(null);

        if (claimId == null) return;

        for (DemoClaimLine l : lines) {
            BigDecimal lineAmt = l.rate().multiply(BigDecimal.valueOf(l.qty()));
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_incentive_claim_lines " +
                    "(claim_id, rate_version_id, task_code, source_entity_type, source_entity_id, quantity, unit_rate, line_amount, formula_explanation, evidence_ref) " +
                    "VALUES (:cid, :rid, :tc, 'VERIFIED_SUMMARY', :cid, :qty, :rate, :amt, :formula, :ev)",
                    new MapSqlParameterSource()
                            .addValue("cid", claimId)
                            .addValue("rid", l.rateVersionId())
                            .addValue("tc", l.taskCode())
                            .addValue("qty", l.qty())
                            .addValue("rate", l.rate())
                            .addValue("amt", lineAmt)
                            .addValue("formula", l.qty() + " × ₹" + l.rate() + " — " + l.desc() + " [" + l.srcDoc() + "]")
                            .addValue("ev", "DEMO:" + period));
        }
    }

    private void insertDemoDoc(String title, String docType, String entityType, Integer entityId,
                               Integer facilityId, Integer familyUnitId, Integer familyMemberId,
                               String programme, String fileName, String contentType, byte[] bytes, String notes) throws Exception {
        DocumentStorageService.StoredFile stored = documentStorageService.storeFile(
                MbmcSampleDocumentHelper.toMultipartFile("file", fileName, contentType, bytes),
                "mbmc-docs");
        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_documents " +
                "(title, doc_type, linked_entity_type, linked_entity_id, facility_id, family_unit_id, family_member_id, programme, " +
                " file_name, content_type, file_size, storage_path, file_hash, uploaded_by, uploaded_by_role, notes, is_demo) " +
                "VALUES (:title, :dtype, :etype, :eid, :fid, :fuid, :fmid, :prog, :fname, :ctype, :fsize, :spath, :fhash, 'SEED', 'DEPT_ADMIN', :notes, TRUE)",
                new MapSqlParameterSource()
                        .addValue("title", title)
                        .addValue("dtype", docType)
                        .addValue("etype", entityType)
                        .addValue("eid", entityId)
                        .addValue("fid", facilityId)
                        .addValue("fuid", familyUnitId)
                        .addValue("fmid", familyMemberId)
                        .addValue("prog", programme)
                        .addValue("fname", stored.fileName())
                        .addValue("ctype", stored.contentType())
                        .addValue("fsize", stored.fileSize())
                        .addValue("spath", stored.storagePath())
                        .addValue("fhash", stored.fileHash())
                        .addValue("notes", notes));
    }

    private static List<List<String>> samplePdfPages(String fileName) {
        if (fileName.contains("immunisation")) {
            return List.of(
                    List.of(
                            "Facility: Navghar Urban Health Centre (MBMC-UHC-NAV)",
                            "1. Birth Doses: BCG, OPV-0, Hepatitis-B Birth Dose",
                            "2. 6 Weeks / 10 Weeks / 14 Weeks: OPV-1/2/3, Penta-1/2/3, RVV-1/2/3",
                            "3. 6 Weeks & 14 Weeks: fIPV-1/2, PCV-1/2 (Booster at 9 months)",
                            "4. 9 Months: MR-1, Vitamin A Dose 1 (1 lakh IU)"
                    ),
                    List.of(
                            "Follow-up & Booster Schedule (16-24 Months to 16 Years)",
                            "1. 16-24 Months: MR-2, DPT-Booster-1, OPV-Booster, Vitamin A Dose 2",
                            "2. 2-5 Years: Six-monthly Vitamin A supplementation (Doses 3 to 9)",
                            "3. 5-6 Years: DPT-Booster-2",
                            "4. 10 Years & 16 Years: Td-10 and Td-16"
                    )
            );
        }
        return List.of(
                List.of(
                        "Facility: Navghar Urban Health Centre (MBMC-UHC-NAV)",
                        "1. Confirm maternal registration and LMP / Expected Delivery Date.",
                        "2. Record blood pressure, haemoglobin, and danger signs in visit log.",
                        "3. High-Risk Pregnancy (HRP) flags are set by Medical Officer / ANM only."
                ),
                List.of(
                        "Escalation & Referral Checklist",
                        "1. Schedule timely follow-up assignment in MBMC Admin Portal.",
                        "2. Verify completed visit logs before incentive claim calculation.",
                        "3. Retain supporting referral slips in authenticated document store."
                )
        );
    }

    private Integer insertFacility(String type, String name, String code, Integer orgUnitId,
                                   String address, String oic, double lat, double lon, String note) {
        return jdbc.queryForObject(
                "INSERT INTO clinicqueue.mbmc_facilities (facility_type, name, code, org_unit_id, address, officer_in_charge, latitude, longitude, source_note, created_by) " +
                "VALUES (:type, :name, :code, :oid, :addr, :oic, :lat, :lon, :note, 'SEED') RETURNING id",
                new MapSqlParameterSource()
                        .addValue("type", type)
                        .addValue("name", name)
                        .addValue("code", code)
                        .addValue("oid", orgUnitId)
                        .addValue("addr", address)
                        .addValue("oic", oic)
                        .addValue("lat", lat)
                        .addValue("lon", lon)
                        .addValue("note", note),
                Integer.class);
    }

    private void insertStaffUser(String username, String fullName, String empCode, String role,
                                 Integer facilityId, Integer orgUnitId, String passwordHash) {
        jdbc.update(
                "INSERT INTO clinicqueue.mbmc_staff_users (username, full_name, employee_code, password_hash, role, facility_id, org_unit_id, is_active, created_by) " +
                "VALUES (:u, :name, :emp, :hash, :role, :fid, :oid, TRUE, 'SEED') ON CONFLICT (username) DO NOTHING",
                new MapSqlParameterSource()
                        .addValue("u", username)
                        .addValue("name", fullName)
                        .addValue("emp", empCode)
                        .addValue("hash", passwordHash)
                        .addValue("role", role)
                        .addValue("fid", facilityId)
                        .addValue("oid", orgUnitId));
    }
}
