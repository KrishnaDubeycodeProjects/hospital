package com.qdischarge.clinicqueue.asha.service;

import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.asha.dto.DashboardDto;
import com.qdischarge.clinicqueue.asha.dto.FamilyDetailDto;
import com.qdischarge.clinicqueue.asha.dto.FamilyGridDto;
import com.qdischarge.clinicqueue.asha.dto.MemberDto;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Slf4j
@Service
public class AshaWorkerService {

    private final NamedParameterJdbcTemplate jdbcTemplate;
    private final PasswordEncoder passwordEncoder;
    private CurrentUser currentUser;

    public AshaWorkerService(NamedParameterJdbcTemplate jdbcTemplate) {
        this(jdbcTemplate, new BCryptPasswordEncoder(), null);
    }

    @Autowired
    public AshaWorkerService(NamedParameterJdbcTemplate jdbcTemplate, PasswordEncoder passwordEncoder) {
        this(jdbcTemplate, passwordEncoder, null);
    }

    public AshaWorkerService(NamedParameterJdbcTemplate jdbcTemplate, PasswordEncoder passwordEncoder, CurrentUser currentUser) {
        this.jdbcTemplate = jdbcTemplate;
        this.passwordEncoder = passwordEncoder;
        this.currentUser = currentUser;
    }

    @Autowired(required = false)
    void setCurrentUser(CurrentUser currentUser) {
        this.currentUser = currentUser;
    }

    @Transactional
    public AshaWorkerDto register(AshaWorkerDto body) {
        String lang = body.getPreferredLanguage() != null && !body.getPreferredLanguage().isBlank()
                && "mr".equalsIgnoreCase(body.getPreferredLanguage().trim())
                ? "mr" : "en";
        // Only ASHA / ANM can be registered here; CHOs are provisioned (app.cho-phones / cho_officers).
        String role = "ANM".equalsIgnoreCase(body.getRole() != null ? body.getRole().trim() : "") ? "ANM" : "ASHA";
        String wid = body.getWorkerId() != null && !body.getWorkerId().isBlank()
                ? body.getWorkerId().trim().toUpperCase(java.util.Locale.ROOT)
                : null;
        String rawInitial = body.getInitialPassword();
        String passwordHash = (rawInitial != null && !rawInitial.isBlank()) ? passwordEncoder.encode(rawInitial.trim()) : null;
        boolean mustChange = passwordHash != null && (body.getMustChangePassword() == null || body.getMustChangePassword());

        String sql = "INSERT INTO clinicqueue.asha_workers " +
                "(phone, name, village_name, block_name, district_name, phc_id, anm_phone, preferred_language, role, worker_id, password_hash, must_change_password, is_active, created_at, updated_at) " +
                "VALUES (:phone, :name, :villageName, :blockName, :districtName, :phcId, :anmPhone, :prefLang, :role, :workerId, :passwordHash, :mustChange, true, NOW(), NOW())";
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("phone", body.getPhone())
                .addValue("name", body.getName())
                .addValue("villageName", body.getVillageName())
                .addValue("blockName", body.getBlockName())
                .addValue("districtName", body.getDistrictName())
                .addValue("phcId", body.getPhcId())
                .addValue("anmPhone", body.getAnmPhone())
                .addValue("prefLang", lang)
                .addValue("role", role)
                .addValue("workerId", wid)
                .addValue("passwordHash", passwordHash)
                .addValue("mustChange", mustChange);

        jdbcTemplate.update(sql, params);
        log.info("Registered ASHA worker: {} ({})", wid != null ? wid : "no-id", body.getPhone());
        AshaWorkerDto created = getByPhone(body.getPhone()).orElseThrow();
        if (rawInitial != null && !rawInitial.isBlank()) {
            created.setInitialPassword(rawInitial.trim());
        }
        return created;
    }

    /**
     * Profile for the logged-in worker (GET /api/asha/me): the CHO-registered asha_workers row
     * plus assigned household count; for CHOs (not in asha_workers) the cho_officers row.
     */
    public Optional<AshaWorkerDto> getProfileForMe(String phone, String role) {
        String p10 = phone == null ? "" : phone.replaceAll("[^0-9]", "");
        if (p10.length() > 10) p10 = p10.substring(p10.length() - 10);
        MapSqlParameterSource params = new MapSqlParameterSource("p", p10);
        String d10 = "RIGHT(regexp_replace(COALESCE(%s, ''), '[^0-9]', '', 'g'), 10)";

        Optional<AshaWorkerDto> worker = getByPhone(phone);
        if (worker.isEmpty() && "CHO".equals(role)) {
            List<AshaWorkerDto> cho = jdbcTemplate.query(
                    "SELECT id, phone, name, block_name, district_name FROM clinicqueue.cho_officers WHERE " +
                            String.format(d10, "phone") + " = :p LIMIT 1", params,
                    (rs, rn) -> AshaWorkerDto.builder()
                            .id(rs.getInt("id"))
                            .phone(rs.getString("phone"))
                            .name(rs.getString("name"))
                            .blockName(rs.getString("block_name"))
                            .districtName(rs.getString("district_name"))
                            .role("CHO")
                            .isActive(true)
                            .build());
            worker = cho.isEmpty()
                    ? Optional.of(buildFallbackWorker(p10, "CHO"))
                    : Optional.of(cho.get(0));
        } else if (worker.isEmpty()) {
            worker = Optional.of(buildFallbackWorker(p10, role != null ? role : "ASHA"));
        }
        worker.ifPresent(w -> {
            if (w.getRole() == null) w.setRole(role);
            try {
                Integer households = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM clinicqueue.family_units WHERE " + String.format(d10, "asha_worker_phone") +
                                " = :p AND (is_deleted IS NULL OR is_deleted = FALSE)", params, Integer.class);
                if (households != null) {
                    w.setHouseholdCount(households);
                }
            } catch (Exception ignored) {}
        });
        return worker;
    }

    private AshaWorkerDto buildFallbackWorker(String p10, String role) {
        String name = switch (p10) {
            case "9876522222" -> "Dr. Ananya Verma";
            case "9876522223" -> "Dr. Rajesh Patil";
            case "9876543211" -> "Rekha Sharma";
            case "9876543212" -> "Priya Jadhav";
            case "9876543210" -> "Sunita Devi";
            case "9876543209" -> "Kavita Shinde";
            case "9876543208" -> "Pooja Gaikwad";
            case "9876543207" -> "Meena Kumari";
            default -> ("CHO".equals(role) ? "Dr. Health Officer" : "ANM".equals(role) ? "ANM Officer" : "ASHA Worker");
        };
        String village = switch (p10) {
            case "9876522222" -> "Bhayandar East UPHC";
            case "9876522223" -> "Mira Road East UPHC";
            case "9876543211" -> "Kanakia Park Sub-Centre";
            case "9876543212" -> "Kashimira Sub-Centre";
            case "9876543210" -> "Mira Road East";
            case "9876543209" -> "Bhayandar East";
            case "9876543208" -> "Bhayandar West";
            case "9876543207" -> "Uttan Ward";
            default -> "Mira Bhayandar Sector";
        };
        String block = ("9876522223".equals(p10) || "9876543212".equals(p10) || "9876543208".equals(p10) || "9876543207".equals(p10)) ? "Mira-Bhayandar Ward B" : "Mira-Bhayandar Ward A";
        String district = "Thane";
        String anmPhone = ("9876543208".equals(p10) || "9876543207".equals(p10)) ? "9876543212" : "9876543211";

        return AshaWorkerDto.builder()
                .phone(p10)
                .name(name)
                .villageName(village)
                .blockName(block)
                .districtName(district)
                .anmPhone(anmPhone)
                .role(role)
                .preferredLanguage("en")
                .isActive(true)
                .householdCount(6)
                .build();
    }

    public Optional<AshaWorkerDto> getByPhone(String phone) {
        String rawPhone = phone != null ? phone.replace("+91", "").trim() : "";
        String normPhone = com.qdischarge.clinicqueue.util.PhoneNormalizer.normalize(phone);
        String p10 = (phone != null ? phone : "").replaceAll("[^0-9]", "");
        if (p10.length() > 10) p10 = p10.substring(p10.length() - 10);
        String sql = "SELECT * FROM clinicqueue.asha_workers WHERE (phone = :phone OR phone = :rawPhone OR phone = :normPhone OR RIGHT(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = :p10) LIMIT 1";
        MapSqlParameterSource params = new MapSqlParameterSource("phone", phone)
                .addValue("rawPhone", rawPhone)
                .addValue("normPhone", normPhone)
                .addValue("p10", p10);
        List<AshaWorkerDto> list = jdbcTemplate.query(sql, params, (rs, rowNum) -> mapAshaWorker(rs));
        return list.isEmpty() ? Optional.empty() : Optional.of(list.get(0));
    }

    public DashboardDto getDashboard(String ashaPhone) {
        String rawPhone = ashaPhone != null ? ashaPhone.replace("+91", "").trim() : "";
        String normPhone = com.qdischarge.clinicqueue.util.PhoneNormalizer.normalize(ashaPhone);
        String ashaSql = "SELECT * FROM clinicqueue.asha_workers WHERE (phone = :phone OR phone = :rawPhone OR phone = :normPhone) LIMIT 1";
        MapSqlParameterSource params = new MapSqlParameterSource("phone", ashaPhone)
                .addValue("rawPhone", rawPhone)
                .addValue("normPhone", normPhone);
        List<AshaWorkerDto> workers = jdbcTemplate.query(ashaSql, params, (rs, rowNum) -> {
            AshaWorkerDto dto = new AshaWorkerDto();
            dto.setName(rs.getString("name"));
            dto.setVillageName(rs.getString("village_name"));
            return dto;
        });
        final AshaWorkerDto worker = workers.isEmpty() ? new AshaWorkerDto() : workers.get(0);

        String statsSql = "SELECT " +
                "(SELECT COUNT(*) FROM clinicqueue.family_units WHERE (asha_worker_phone = :phone OR asha_worker_phone = :rawPhone OR asha_worker_phone = :normPhone) AND (is_deleted = false OR is_deleted IS NULL)) as total_families, " +
                "(SELECT COUNT(m.id) FROM clinicqueue.family_members m JOIN clinicqueue.family_units f ON m.family_unit_id = f.id WHERE (f.asha_worker_phone = :phone OR f.asha_worker_phone = :rawPhone OR f.asha_worker_phone = :normPhone) AND (m.is_deleted = false OR m.is_deleted IS NULL) AND (f.is_deleted = false OR f.is_deleted IS NULL)) as total_members, " +
                "(SELECT COUNT(*) FROM clinicqueue.survey_responses WHERE (asha_worker_phone = :phone OR asha_worker_phone = :rawPhone OR asha_worker_phone = :normPhone) AND EXTRACT(MONTH FROM created_at) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM CURRENT_DATE)) as surveys_this_month, " +
                "(SELECT COUNT(*) FROM clinicqueue.follow_up_tasks WHERE (asha_worker_phone = :phone OR asha_worker_phone = :rawPhone OR asha_worker_phone = :normPhone) AND due_date < CURRENT_DATE AND status = 'PENDING') as overdue_follow_ups, " +
                "(SELECT COUNT(*) FROM clinicqueue.follow_up_tasks WHERE (asha_worker_phone = :phone OR asha_worker_phone = :rawPhone OR asha_worker_phone = :normPhone) AND due_date >= CURRENT_DATE AND status = 'PENDING') as upcoming_follow_ups, " +
                "(SELECT COUNT(*) FROM clinicqueue.survey_responses WHERE (asha_worker_phone = :phone OR asha_worker_phone = :rawPhone OR asha_worker_phone = :normPhone) AND synced_to_anm = FALSE) as pending_sync_count";

        return jdbcTemplate.queryForObject(statsSql, params, (rs, rowNum) -> {
            DashboardDto dto = new DashboardDto();
            dto.setTotalFamilies(rs.getInt("total_families"));
            dto.setTotalMembers(rs.getInt("total_members"));
            dto.setSurveysThisMonth(rs.getInt("surveys_this_month"));
            dto.setOverdueFollowUps(rs.getInt("overdue_follow_ups"));
            dto.setUpcomingFollowUps(rs.getInt("upcoming_follow_ups"));
            dto.setPendingSyncCount(rs.getInt("pending_sync_count"));
            dto.setAshaName(worker != null ? worker.getName() : null);
            dto.setVillageName(worker != null ? worker.getVillageName() : null);
            return dto;
        });
    }

    public List<FamilyDetailDto> listFamilies(String ashaPhone, String search, String sort) {
        String rawPhone = ashaPhone != null ? ashaPhone.replace("+91", "").trim() : "";
        String normPhone = com.qdischarge.clinicqueue.util.PhoneNormalizer.normalize(ashaPhone);
        StringBuilder sql = new StringBuilder("SELECT * FROM clinicqueue.family_units WHERE (asha_worker_phone = :phone OR asha_worker_phone = :rawPhone OR asha_worker_phone = :normPhone) AND (is_deleted = false OR is_deleted IS NULL) ");
        MapSqlParameterSource params = new MapSqlParameterSource("phone", ashaPhone)
                .addValue("rawPhone", rawPhone)
                .addValue("normPhone", normPhone);
        if (search != null && !search.trim().isEmpty()) {
            sql.append("AND (head_name ILIKE :search OR house_number ILIKE :search) ");
            params.addValue("search", "%" + search + "%");
        }
        if ("headName".equals(sort)) {
            sql.append("ORDER BY head_name ASC");
        } else {
            sql.append("ORDER BY created_at DESC");
        }

        return jdbcTemplate.query(sql.toString(), params, (rs, rowNum) -> mapFamilyDetail(rs));
    }

    public FamilyDetailDto getFamilyDetail(Integer familyId) {
        String sql = "SELECT * FROM clinicqueue.family_units WHERE id = :id";
        FamilyDetailDto family = jdbcTemplate.queryForObject(sql, new MapSqlParameterSource("id", familyId), (rs, rowNum) -> mapFamilyDetail(rs));
        
        if (family != null) {
            String membersSql = "SELECT * FROM clinicqueue.family_members WHERE family_unit_id = :id AND (is_deleted = false OR is_deleted IS NULL) ORDER BY created_at ASC";
            List<MemberDto> members = jdbcTemplate.query(membersSql, new MapSqlParameterSource("id", familyId), (rs, rowNum) -> mapMember(rs));
            family.setMembers(members);
        }
        return family;
    }

    public List<FamilyGridDto> getGridData(String ashaPhone, String sectionFilter) {
        String rawPhone = ashaPhone != null ? ashaPhone.replace("+91", "").trim() : "";
        String normPhone = com.qdischarge.clinicqueue.util.PhoneNormalizer.normalize(ashaPhone);
        StringBuilder sql = new StringBuilder("SELECT f.*, " +
                "(SELECT COUNT(*) FROM clinicqueue.family_members WHERE family_unit_id = f.id AND (is_deleted = false OR is_deleted IS NULL)) as member_count, " +
                "EXISTS(SELECT 1 FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.is_pregnant = true AND (m.is_deleted = false OR m.is_deleted IS NULL)) as has_pregnancy_data, " +
                "EXISTS(SELECT 1 FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.has_chronic_condition = true AND (m.is_deleted = false OR m.is_deleted IS NULL)) as has_disease_data, " +
                "EXISTS(SELECT 1 FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.age <= 5 AND (m.is_deleted = false OR m.is_deleted IS NULL)) as has_child_data " +
                "FROM clinicqueue.family_units f WHERE (f.asha_worker_phone = :phone OR f.asha_worker_phone = :rawPhone OR f.asha_worker_phone = :normPhone) AND (f.is_deleted = false OR f.is_deleted IS NULL) ");
        
        if (sectionFilter != null && !sectionFilter.trim().isEmpty() && !sectionFilter.equalsIgnoreCase("ALL")) {
            if ("PREGNANCY".equalsIgnoreCase(sectionFilter)) {
                sql.append("AND EXISTS(SELECT 1 FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.is_pregnant = true AND (m.is_deleted = false OR m.is_deleted IS NULL)) ");
            } else if ("DISEASE".equalsIgnoreCase(sectionFilter) || "NCD".equalsIgnoreCase(sectionFilter)) {
                sql.append("AND EXISTS(SELECT 1 FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.has_chronic_condition = true AND (m.is_deleted = false OR m.is_deleted IS NULL)) ");
            } else if ("CHILD".equalsIgnoreCase(sectionFilter)) {
                sql.append("AND EXISTS(SELECT 1 FROM clinicqueue.family_members m WHERE m.family_unit_id = f.id AND m.age <= 5 AND (m.is_deleted = false OR m.is_deleted IS NULL)) ");
            }
        }
        sql.append("ORDER BY COALESCE(NULLIF(regexp_replace(COALESCE(f.house_number, ''), '\\D', '', 'g'), ''), '0')::integer ASC, f.sequential_number ASC");

        MapSqlParameterSource params = new MapSqlParameterSource("phone", ashaPhone)
                .addValue("rawPhone", rawPhone)
                .addValue("normPhone", normPhone);

        return jdbcTemplate.query(sql.toString(), params, (rs, rowNum) -> {
            FamilyGridDto dto = new FamilyGridDto();
            dto.setId(rs.getInt("id"));
            dto.setSequentialNumber(rs.getObject("sequential_number", Integer.class));
            dto.setHeadName(rs.getString("head_name"));
            dto.setHouseNumber(rs.getString("house_number"));
            dto.setBuildingName(rs.getString("building_name"));
            dto.setWing(rs.getString("wing"));
            dto.setFloor(rs.getString("floor"));
            dto.setFlatUnitNumber(rs.getString("flat_unit_number"));
            Integer interval = rs.getObject("visit_interval_days", Integer.class);
            dto.setVisitIntervalDays(interval);
            java.sql.Date nextVisitDate = rs.getDate("next_visit_date");
            if (nextVisitDate != null) dto.setNextVisitDate(nextVisitDate.toString());
            
            java.sql.Timestamp lastVisited = rs.getTimestamp("last_visited_at");
            if (lastVisited != null) dto.setLastVisitedAt(lastVisited.toString());

            // BMC Suchi Standard Color Coding
            String gridColor = "#9CA3AF"; // Gray default (No Data / Survey Pending)
            if (lastVisited != null && (interval != null && interval == 30)) {
                gridColor = "#10B981"; // GREEN = Visited / Routine
            } else if (interval != null) {
                if (interval == 7) gridColor = "#EF4444"; // RED = 7 Days High Risk ANC / SAM
                else if (interval == 15) gridColor = "#F59E0B"; // YELLOW/AMBER = 15 Days Immunization
                else if (interval == 30) gridColor = "#3B82F6"; // BLUE = 30 Days Chronic NCD
            }
            dto.setGridColor(gridColor);
            
            dto.setMemberCount(rs.getInt("member_count"));
            dto.setHasPregnancyData(rs.getBoolean("has_pregnancy_data"));
            dto.setHasDiseaseData(rs.getBoolean("has_disease_data"));
            dto.setHasChildData(rs.getBoolean("has_child_data"));
            return dto;
        });
    }

    @Transactional
    public FamilyDetailDto createFamily(String ashaPhone, FamilyGridDto body) {
        String sql = "INSERT INTO clinicqueue.family_units (head_name, house_number, building_name, wing, floor, flat_unit_number, sequential_number, asha_worker_phone, is_deleted, created_at, updated_at) " +
                "VALUES (:headName, :houseNumber, :buildingName, :wing, :floor, :flatUnitNumber, :sequentialNumber, :ashaPhone, false, NOW(), NOW()) RETURNING id";
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("headName", body.getHeadName())
                .addValue("houseNumber", body.getHouseNumber())
                .addValue("buildingName", body.getBuildingName())
                .addValue("wing", body.getWing())
                .addValue("floor", body.getFloor())
                .addValue("flatUnitNumber", body.getFlatUnitNumber())
                .addValue("sequentialNumber", body.getSequentialNumber())
                .addValue("ashaPhone", ashaPhone);
        Integer id = jdbcTemplate.queryForObject(sql, params, Integer.class);
        return getFamilyDetail(id);
    }

    /** Returns the 10-digit ASHA owner phone of a family unit, or empty if not found. */
    public Optional<String> getFamilyOwnerPhone(Integer familyId) {
        if (familyId == null) return Optional.empty();
        List<String> rows = jdbcTemplate.query(
                "SELECT asha_worker_phone FROM clinicqueue.family_units WHERE id = :id AND (is_deleted = FALSE OR is_deleted IS NULL) LIMIT 1",
                new MapSqlParameterSource("id", familyId), (rs, rn) -> rs.getString(1));
        return rows.isEmpty() ? Optional.empty() : Optional.ofNullable(rows.get(0));
    }

    /** Returns the familyUnitId and owner phone of a member, or empty if not found. */
    public Optional<String> getMemberOwnerPhone(Integer memberId) {
        if (memberId == null) return Optional.empty();
        List<String> rows = jdbcTemplate.query(
                "SELECT f.asha_worker_phone FROM clinicqueue.family_members m " +
                        "JOIN clinicqueue.family_units f ON f.id = m.family_unit_id " +
                        "WHERE m.id = :id AND (m.is_deleted = FALSE OR m.is_deleted IS NULL) AND (f.is_deleted = FALSE OR f.is_deleted IS NULL) LIMIT 1",
                new MapSqlParameterSource("id", memberId), (rs, rn) -> rs.getString(1));
        return rows.isEmpty() ? Optional.empty() : Optional.ofNullable(rows.get(0));
    }

    /** True when the given member belongs to the specified family unit. */
    public boolean isMemberInFamily(Integer familyId, Integer memberId) {
        if (familyId == null || memberId == null) return false;
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.family_members WHERE id = :mid AND family_unit_id = :fid AND (is_deleted = FALSE OR is_deleted IS NULL)",
                new MapSqlParameterSource("mid", memberId).addValue("fid", familyId), Integer.class);
        return count != null && count > 0;
    }

    private boolean isAuthorizedClinicalHrpCaller() {
        JwtService.DecodedToken caller = currentUser != null ? currentUser.get() : null;
        return caller != null && SyncService.isAuthorizedClinicalHrpRole(caller.role());
    }

    private String resolveVerifiedHrpRecorder(Boolean effectiveIsHrp, String requestedRecordedBy) {
        if (!Boolean.TRUE.equals(effectiveIsHrp)) return null;
        if (requestedRecordedBy != null && !requestedRecordedBy.isBlank()) {
            String trimmed = requestedRecordedBy.trim();
            return trimmed.length() > 100 ? trimmed.substring(0, 100) : trimmed;
        }
        JwtService.DecodedToken caller = currentUser != null ? currentUser.get() : null;
        if (caller == null) return null;
        String identity = caller.subject() != null && !caller.subject().isBlank() ? caller.subject().trim() : "VERIFIED";
        String combined = caller.role() + ":" + identity;
        return combined.length() > 100 ? combined.substring(0, 100) : combined;
    }

    public String validateRestFamilyLocationEvidence(
            Integer familyId,
            String ashaPhone,
            Map<String, Object> rec,
            boolean allowBaselineCapture) {
        return SyncService.validateFamilyLocationEvidence(
                jdbcTemplate,
                familyId,
                rec != null ? rec : Collections.emptyMap(),
                ashaPhone,
                allowBaselineCapture,
                "REST_DELETE_" + familyId);
    }

    @Transactional
    public MemberDto addMember(Integer familyId, MemberDto body) {
        boolean canRecordHrp = isAuthorizedClinicalHrpCaller();
        Boolean effectiveIsHrp = canRecordHrp ? body.getIsHrp() : Boolean.FALSE;
        if (!canRecordHrp && Boolean.TRUE.equals(body.getIsHrp())) {
            JwtService.DecodedToken caller = currentUser != null ? currentUser.get() : null;
            log.warn("Blocked unauthorized is_hrp=true on addMember by role={}", caller != null ? caller.role() : "ASHA");
        }
        String verifiedHrpBy = canRecordHrp ? resolveVerifiedHrpRecorder(effectiveIsHrp, body.getHrpRecordedBy()) : null;

        String sql = "INSERT INTO clinicqueue.family_members " +
                "(family_unit_id, name, dob, age, gender, relationship, phone, " +
                "is_pregnant, expected_delivery_date, lmp_date, pregnancy_registration_date, delivery_date, delivery_outcome, " +
                "is_hrp, hrp_recorded_by, has_chronic_condition, chronic_condition_type, is_deleted, created_at, updated_at) " +
                "VALUES (:familyId, :name, :dob, :age, :gender, :relationship, :phone, " +
                ":isPregnant, :edd, :lmpDate, :pregRegDate, :deliveryDate, :deliveryOutcome, " +
                "COALESCE(:isHrp, FALSE), :hrpRecordedBy, :hasChronic, :chronicType, false, NOW(), NOW()) RETURNING id";
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("familyId", familyId)
                .addValue("name", body.getName())
                .addValue("dob", body.getDob())
                .addValue("age", body.getAge())
                .addValue("gender", body.getGender())
                .addValue("relationship", body.getRelationship())
                .addValue("phone", body.getPhone())
                .addValue("isPregnant", body.getIsPregnant())
                .addValue("edd", body.getExpectedDeliveryDate())
                .addValue("lmpDate", body.getLmpDate())
                .addValue("pregRegDate", body.getPregnancyRegistrationDate())
                .addValue("deliveryDate", body.getDeliveryDate())
                .addValue("deliveryOutcome", body.getDeliveryOutcome())
                .addValue("isHrp", effectiveIsHrp)
                .addValue("hrpRecordedBy", verifiedHrpBy)
                .addValue("hasChronic", body.getHasChronicCondition())
                .addValue("chronicType", body.getChronicConditionType());
        Integer id = jdbcTemplate.queryForObject(sql, params, Integer.class);
        return getMember(id);
    }

    @Transactional
    public MemberDto updateMember(Integer memberId, MemberDto body) {
        boolean canRecordHrp = isAuthorizedClinicalHrpCaller();
        Boolean effectiveIsHrp = canRecordHrp ? body.getIsHrp() : null;
        if (!canRecordHrp && Boolean.TRUE.equals(body.getIsHrp())) {
            JwtService.DecodedToken caller = currentUser != null ? currentUser.get() : null;
            log.warn("Blocked unauthorized is_hrp=true on updateMember by role={}", caller != null ? caller.role() : "ASHA");
        }
        String verifiedHrpBy = canRecordHrp ? resolveVerifiedHrpRecorder(effectiveIsHrp, body.getHrpRecordedBy()) : null;

        String sql = "UPDATE clinicqueue.family_members SET name = :name, dob = :dob, age = :age, gender = :gender, " +
                "relationship = :relationship, phone = :phone, " +
                "is_pregnant = COALESCE(:isPregnant, is_pregnant), " +
                "expected_delivery_date = COALESCE(:edd, expected_delivery_date), " +
                "lmp_date = COALESCE(:lmpDate, lmp_date), " +
                "pregnancy_registration_date = COALESCE(:pregRegDate, pregnancy_registration_date), " +
                "delivery_date = COALESCE(:deliveryDate, delivery_date), " +
                "delivery_outcome = COALESCE(:deliveryOutcome, delivery_outcome), " +
                "is_hrp = COALESCE(:isHrp, is_hrp), " +
                "hrp_recorded_by = COALESCE(:hrpRecordedBy, hrp_recorded_by), " +
                "has_chronic_condition = COALESCE(:hasChronic, has_chronic_condition), " +
                "chronic_condition_type = COALESCE(:chronicType, chronic_condition_type), " +
                "updated_at = NOW() WHERE id = :id";
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", memberId)
                .addValue("name", body.getName())
                .addValue("dob", body.getDob())
                .addValue("age", body.getAge())
                .addValue("gender", body.getGender())
                .addValue("relationship", body.getRelationship())
                .addValue("phone", body.getPhone())
                .addValue("isPregnant", body.getIsPregnant())
                .addValue("edd", body.getExpectedDeliveryDate())
                .addValue("lmpDate", body.getLmpDate())
                .addValue("pregRegDate", body.getPregnancyRegistrationDate())
                .addValue("deliveryDate", body.getDeliveryDate())
                .addValue("deliveryOutcome", body.getDeliveryOutcome())
                .addValue("isHrp", effectiveIsHrp)
                .addValue("hrpRecordedBy", verifiedHrpBy)
                .addValue("hasChronic", body.getHasChronicCondition())
                .addValue("chronicType", body.getChronicConditionType());
        jdbcTemplate.update(sql, params);
        return getMember(memberId);
    }

    @Transactional
    public void deleteMember(Integer memberId) {
        MapSqlParameterSource params = new MapSqlParameterSource("id", memberId);
        jdbcTemplate.update("UPDATE clinicqueue.family_members SET is_deleted = true, updated_at = NOW() WHERE id = :id", params);
        jdbcTemplate.update("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED', completed_at = COALESCE(completed_at, NOW()) " +
                "WHERE family_member_id = :id AND COALESCE(status, 'PENDING') NOT IN ('COMPLETED', 'CANCELLED')", params);
    }

    @Transactional
    public void deleteFamily(Integer familyId) {
        MapSqlParameterSource params = new MapSqlParameterSource("id", familyId);
        jdbcTemplate.update("UPDATE clinicqueue.family_units SET is_deleted = true, updated_at = NOW() WHERE id = :id", params);
        jdbcTemplate.update("UPDATE clinicqueue.family_members SET is_deleted = true, updated_at = NOW() WHERE family_unit_id = :id", params);
        jdbcTemplate.update("UPDATE clinicqueue.follow_up_tasks SET status = 'CANCELLED', completed_at = COALESCE(completed_at, NOW()) " +
                "WHERE family_unit_id = :id AND COALESCE(status, 'PENDING') NOT IN ('COMPLETED', 'CANCELLED')", params);
    }

    @Transactional
    public void setVisitInterval(Integer familyId, Integer intervalDays) {
        String sql = "UPDATE clinicqueue.family_units SET visit_interval_days = :interval, " +
                "next_visit_date = CURRENT_DATE + CAST(:interval || ' days' as interval), updated_at = NOW() WHERE id = :id";
        jdbcTemplate.update(sql, new MapSqlParameterSource("id", familyId).addValue("interval", intervalDays));
    }

    private MemberDto getMember(Integer memberId) {
        String sql = "SELECT * FROM clinicqueue.family_members WHERE id = :id";
        return jdbcTemplate.queryForObject(sql, new MapSqlParameterSource("id", memberId), (rs, rowNum) -> mapMember(rs));
    }

    private AshaWorkerDto mapAshaWorker(ResultSet rs) throws SQLException {
        AshaWorkerDto dto = new AshaWorkerDto();
        dto.setId(rs.getInt("id"));
        try {
            dto.setWorkerId(rs.getString("worker_id"));
        } catch (Exception ignored) {}
        dto.setPhone(rs.getString("phone"));
        dto.setName(rs.getString("name"));
        dto.setVillageName(rs.getString("village_name"));
        dto.setBlockName(rs.getString("block_name"));
        dto.setDistrictName(rs.getString("district_name"));
        dto.setPhcId(rs.getObject("phc_id", Integer.class));
        dto.setAnmPhone(rs.getString("anm_phone"));
        try {
            String pl = rs.getString("preferred_language");
            dto.setPreferredLanguage("mr".equalsIgnoreCase(pl) ? "mr" : "en");
        } catch (Exception ignored) {}
        try {
            String role = rs.getString("role");
            dto.setRole(role != null ? role.toUpperCase() : "ASHA");
        } catch (Exception ignored) {}
        try {
            dto.setMustChangePassword(rs.getBoolean("must_change_password"));
        } catch (Exception ignored) {}
        dto.setIsActive(rs.getBoolean("is_active"));
        java.sql.Timestamp created = rs.getTimestamp("created_at");
        if (created != null) dto.setCreatedAt(created.toLocalDateTime());
        return dto;
    }

    private FamilyDetailDto mapFamilyDetail(ResultSet rs) throws SQLException {
        FamilyDetailDto dto = new FamilyDetailDto();
        dto.setId(rs.getInt("id"));
        dto.setPrimaryPhone(rs.getString("primary_phone"));
        dto.setHeadName(rs.getString("head_name"));
        dto.setVillageName(rs.getString("village_name"));
        dto.setHouseNumber(rs.getString("house_number"));
        dto.setBuildingName(rs.getString("building_name"));
        dto.setWing(rs.getString("wing"));
        dto.setFloor(rs.getString("floor"));
        dto.setFlatUnitNumber(rs.getString("flat_unit_number"));
        dto.setSequentialNumber(rs.getObject("sequential_number", Integer.class));
        dto.setVisitIntervalDays(rs.getObject("visit_interval_days", Integer.class));
        java.sql.Date nextVisit = rs.getDate("next_visit_date");
        if (nextVisit != null) dto.setNextVisitDate(nextVisit.toLocalDate());
        java.sql.Timestamp lastVisited = rs.getTimestamp("last_visited_at");
        if (lastVisited != null) dto.setLastVisitedAt(lastVisited.toLocalDateTime());
        java.sql.Timestamp created = rs.getTimestamp("created_at");
        if (created != null) dto.setCreatedAt(created.toLocalDateTime());
        return dto;
    }

    private MemberDto mapMember(ResultSet rs) throws SQLException {
        MemberDto dto = new MemberDto();
        dto.setId(rs.getInt("id"));
        dto.setFamilyUnitId(rs.getInt("family_unit_id"));
        dto.setName(rs.getString("name"));
        java.sql.Date dob = rs.getDate("dob");
        if (dob != null) dto.setDob(dob.toLocalDate());
        dto.setAge(rs.getObject("age", Integer.class));
        dto.setGender(rs.getString("gender"));
        dto.setRelationship(rs.getString("relationship"));
        dto.setPhone(rs.getString("phone"));
        dto.setAbhaNumber(rs.getString("abha_number"));
        dto.setIsAbhaLinked(rs.getBoolean("is_abha_linked"));
        dto.setIsPregnant(rs.getBoolean("is_pregnant"));
        java.sql.Date edd = rs.getDate("expected_delivery_date");
        if (edd != null) dto.setExpectedDeliveryDate(edd.toLocalDate());
        try {
            java.sql.Date lmp = rs.getDate("lmp_date");
            if (lmp != null) dto.setLmpDate(lmp.toLocalDate());
            java.sql.Date pregReg = rs.getDate("pregnancy_registration_date");
            if (pregReg != null) dto.setPregnancyRegistrationDate(pregReg.toLocalDate());
            java.sql.Date delivDate = rs.getDate("delivery_date");
            if (delivDate != null) dto.setDeliveryDate(delivDate.toLocalDate());
            dto.setDeliveryOutcome(rs.getString("delivery_outcome"));
            dto.setIsHrp(rs.getObject("is_hrp", Boolean.class));
            dto.setHrpRecordedBy(rs.getString("hrp_recorded_by"));
        } catch (SQLException ignored) {}
        dto.setHasChronicCondition(rs.getBoolean("has_chronic_condition"));
        dto.setChronicConditionType(rs.getString("chronic_condition_type"));
        java.sql.Timestamp lsd = rs.getTimestamp("last_survey_date");
        if (lsd != null) dto.setLastSurveyDate(lsd.toLocalDateTime());
        java.sql.Date fud = rs.getDate("follow_up_due_date");
        if (fud != null) dto.setFollowUpDueDate(fud.toLocalDate());
        dto.setFollowUpReason(rs.getString("follow_up_reason"));
        return dto;
    }
}
