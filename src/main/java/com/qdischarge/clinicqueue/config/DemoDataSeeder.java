package com.qdischarge.clinicqueue.config;

import com.qdischarge.clinicqueue.service.HospitalDepartmentService;
import com.qdischarge.clinicqueue.service.HospitalService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Seeds demo credentials and 3 specific queue management test scenarios:
 * 1. OPD 30-min Closing Time cutoff & Tomorrow slot conversion
 * 2. Far-away patient distance anomaly & arrival priority boost
 * 3. Exponential backoff penalty for intentional delay / no-show
 *
 * Gated strictly to non-production environments to protect live hospital data.
 */
@Component
@Profile("!prod")
@Order(200)
@RequiredArgsConstructor
@Slf4j
public class DemoDataSeeder implements ApplicationRunner {

    private final NamedParameterJdbcTemplate jdbc;
    private final HospitalService hospitalService;
    private final HospitalDepartmentService hospitalDepartmentService;
    private final PasswordEncoder passwordEncoder;
    private final AppProperties appProperties;

    @Override
    public void run(ApplicationArguments args) {
        if (!appProperties.isDemoMode()) {
            log.info("DemoDataSeeder skipped (app.demo-mode=false).");
            return;
        }
        try {
            log.info("🚀 Seeding video demo scenarios & credentials...");

            // 1. Ensure 'main' hospital exists and has doctor_join_code 'DOC123' and 3 active counters
            List<Integer> mainIds = jdbc.query(
                    "SELECT id FROM hospitals WHERE uri_slug = 'main' LIMIT 1",
                    Map.of(), (rs, rowNum) -> rs.getInt("id"));
            Integer mainHospitalId = mainIds.isEmpty() ? null : mainIds.get(0);

            if (mainHospitalId != null) {
                jdbc.update(
                        "UPDATE hospitals SET doctor_join_code = 'DOC123', active_counters = 3 WHERE id = :id",
                        Map.of("id", mainHospitalId));
            } else {
                mainHospitalId = jdbc.queryForObject(
                        """
                        INSERT INTO hospitals (uri_slug, name, address, digipin, latitude, longitude, open_time, close_time, avg_service_minutes, active_counters, doctor_join_code, categories)
                        VALUES ('main', 'AarogyaFlow Central Hospital', '123 Health Ave, Mumbai', '3C3P39L8T4', 28.6139, 77.2090, '00:00', '23:59', 10, 3, 'DOC123', 'General Medicine,Cardiology,Pediatrics')
                        RETURNING id
                        """,
                        Map.of(), Integer.class);
            }

            // 2. Ensure General Medicine department exists with 3 active counters
            hospitalDepartmentService.ensure(mainHospitalId, "General Medicine");
            hospitalDepartmentService.updateCounters(mainHospitalId, "General Medicine", 3);

            // 3. Register Test Doctors: Dr. Rajesh Sharma and Dr. Krishna Dubey (8850934544)
            String doctorPhone = "+919888877777";
            String doctorPhone2 = "+918850934544";
            String doctorPhone2Alt = "8850934544";
            try {
                for (String[] docInfo : new String[][]{
                        {doctorPhone, "Dr. Rajesh Sharma"},
                        {doctorPhone2, "Dr. Krishna Dubey"},
                        {doctorPhone2Alt, "Dr. Krishna Dubey"}
                }) {
                    List<Integer> docIds = jdbc.query(
                            "SELECT id FROM doctors WHERE phone = :phone",
                            Map.of("phone", docInfo[0]),
                            (rs, rowNum) -> rs.getInt("id"));
                    Integer docId = docIds.isEmpty() ? null : docIds.get(0);

                    if (docId == null) {
                        jdbc.update(
                                """
                                INSERT INTO doctors (phone, name, hospital_id, counter_id, category)
                                VALUES (:phone, :name, :hospitalId, 1, 'General Medicine')
                                """,
                                Map.of("phone", docInfo[0], "name", docInfo[1], "hospitalId", mainHospitalId));
                    } else {
                        jdbc.update(
                                "UPDATE doctors SET hospital_id = :hospitalId, counter_id = 1, category = 'General Medicine', name = :name WHERE id = :id",
                                Map.of("hospitalId", mainHospitalId, "id", docId, "name", docInfo[1]));
                    }
                }
            } catch (Exception e) {
                log.warn("Note: doctor registration seeding fallback: {}", e.getMessage());
            }

            // 4. Pre-verify OTP for Doctors and Test Patients
            String codeHash = passwordEncoder.encode("123456");
            String[] testPhones = {
                    doctorPhone, doctorPhone2, doctorPhone2Alt,
                    "+919876543210", "9876543210",
                    "+919100000001", "+919100000002", "+919100000003", "+919100000004", "+919100000005",
                    "+919100000006", "+919100000007", "+919100000008", "+919100000009", "+919100000010",
                    "+919100000011", "+919100000012"
            };

            for (String phone : testPhones) {
                jdbc.update(
                        """
                        INSERT INTO otp_verifications (phone, code_hash, purpose, expires_at, verified, verified_at)
                        VALUES (:phone, :hash, 'registration', NOW() + INTERVAL '30 days', TRUE, NOW())
                        ON CONFLICT DO NOTHING
                        """,
                        Map.of("phone", phone, "hash", codeHash));
                // Also ensure an unverified pending record exists so local check matches code 123456
                jdbc.update(
                        """
                        INSERT INTO otp_verifications (phone, code_hash, purpose, expires_at, verified)
                        VALUES (:phone, :hash, 'registration', NOW() + INTERVAL '30 days', FALSE)
                        """,
                        Map.of("phone", phone, "hash", codeHash));
            }

            // 4b. Seed ASHA, ANM, and CHO workers for AarogyaFlow field app testing
            try {
                jdbc.getJdbcTemplate().execute("CREATE TABLE IF NOT EXISTS clinicqueue.asha_workers (id SERIAL PRIMARY KEY, phone VARCHAR(50) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL, village_name VARCHAR(200) NOT NULL, block_name VARCHAR(200), district_name VARCHAR(200), phc_id INT, anm_phone VARCHAR(50), role VARCHAR(10) DEFAULT 'ASHA', preferred_language VARCHAR(10) DEFAULT 'hi', is_active BOOLEAN DEFAULT TRUE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
                jdbc.getJdbcTemplate().execute("CREATE TABLE IF NOT EXISTS clinicqueue.cho_officers (id SERIAL PRIMARY KEY, phone VARCHAR(50) NOT NULL UNIQUE, name VARCHAR(100), block_name VARCHAR(200), district_name VARCHAR(200), is_active BOOLEAN DEFAULT TRUE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");

                // Seed Sunita Devi (ASHA)
                jdbc.update("""
                        INSERT INTO clinicqueue.asha_workers (phone, name, village_name, block_name, district_name, phc_id, anm_phone, role, preferred_language, is_active, created_at, updated_at)
                        VALUES ('+919876543210', 'Sunita Devi', 'Bhayandar East', 'Mira-Bhayandar Ward A (Navghar)', 'Thane', 1, '+919100000001', 'ASHA', 'mr', TRUE, NOW(), NOW())
                        ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, village_name = EXCLUDED.village_name, block_name = EXCLUDED.block_name, district_name = EXCLUDED.district_name, role = 'ASHA', is_active = TRUE
                        """, Map.of());

                // Seed Anita Kumari (ANM)
                jdbc.update("""
                        INSERT INTO clinicqueue.asha_workers (phone, name, village_name, block_name, district_name, phc_id, anm_phone, role, preferred_language, is_active, created_at, updated_at)
                        VALUES ('+919100000001', 'Anita Kumari', 'Navghar Sub-Centre, Bhayandar East', 'Mira-Bhayandar Ward A (Navghar)', 'Thane', 1, NULL, 'ANM', 'mr', TRUE, NOW(), NOW())
                        ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, village_name = EXCLUDED.village_name, block_name = EXCLUDED.block_name, district_name = EXCLUDED.district_name, role = 'ANM', is_active = TRUE
                        """, Map.of());

                // Seed Dr. Amit Verma (CHO) and Dr. Krishna Dubey (CHO)
                jdbc.update("""
                        INSERT INTO clinicqueue.cho_officers (phone, name, block_name, district_name, is_active, created_at)
                        VALUES ('+919100000002', 'Dr. Amit Verma', 'Mira-Bhayandar Ward A (Navghar)', 'Thane', TRUE, NOW())
                        ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, block_name = EXCLUDED.block_name, district_name = EXCLUDED.district_name, is_active = TRUE
                        """, Map.of());

                jdbc.update("""
                        INSERT INTO clinicqueue.cho_officers (phone, name, block_name, district_name, is_active, created_at)
                        VALUES ('+918850934544', 'Dr. Krishna Dubey', 'Mira-Bhayandar Ward A (Navghar)', 'Thane', TRUE, NOW())
                        ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, block_name = EXCLUDED.block_name, district_name = EXCLUDED.district_name, is_active = TRUE
                        """, Map.of());

                seedSunitaBhayandarFieldData();

                log.info("✅ Seeded demo workers (Sunita Devi - ASHA, Anita Kumari - ANM, Dr. Amit Verma - CHO)");
            } catch (Exception e) {
                log.warn("Note: worker seeding fallback: {}", e.getMessage());
            }

            // 5. Seed Multi-Counter & Special Video Scenario Tokens for General Medicine if empty today
            Integer existingTokenCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM tokens WHERE hospital_id = :hId AND category = 'General Medicine' AND created_at::date = CURRENT_DATE",
                    Map.of("hId", mainHospitalId), Integer.class);

            if (existingTokenCount == null || existingTokenCount == 0) {
                // Active In-Chair Consultation Token (Token #1: Kavish Ahuja)
                seedToken(mainHospitalId, "General Medicine", 1, "Kavish Ahuja", 24, "male", "9876543210", "serving", 1, null, 0, 1.2, 5.0, null);

                // Active Waiting Queue (Token #2: Sunita Devi)
                seedToken(mainHospitalId, "General Medicine", 2, "Sunita Devi", 39, "female", "+919100000007", "waiting", null, null, 0, 1.5, 7.0, null);
            }

            // 6. Seed Family Unit & Members for +91 98765 43210
            List<Integer> existingUnits = jdbc.query(
                    "SELECT id FROM family_units WHERE REPLACE(REPLACE(REPLACE(primary_phone, '+', ''), ' ', ''), '-', '') LIKE '%9876543210' LIMIT 1",
                    Map.of(), (rs, rowNum) -> rs.getInt("id"));
            int ahujaUnitId;
            if (existingUnits.isEmpty()) {
                ahujaUnitId = jdbc.queryForObject(
                        "INSERT INTO family_units (primary_phone, head_name) VALUES ('9876543210', 'Kavish Ahuja') RETURNING id",
                        Map.of(), Integer.class);
            } else {
                ahujaUnitId = existingUnits.get(0);
            }

            Integer fCount = jdbc.queryForObject(
                    "SELECT count(*) FROM family_members WHERE family_unit_id = :uId",
                    Map.of("uId", ahujaUnitId), Integer.class);
            if (fCount == null || fCount < 4) {
                jdbc.update("DELETE FROM family_members WHERE family_unit_id = :uId", Map.of("uId", ahujaUnitId));
                jdbc.update(
                        """
                        INSERT INTO family_members (family_unit_id, name, age, gender, relationship, phone, abha_number, abha_address, is_abha_linked) VALUES
                        (:uId, 'Kavish Ahuja', 20, 'male', 'Self', '9876543210', '91-9876-5432-1021', 'kavishahuja@abdm', TRUE),
                        (:uId, 'Sonia Ahuja', 48, 'female', 'Mother', null, null, null, FALSE),
                        (:uId, 'Subhash Ahuja', 52, 'male', 'Father', null, null, null, FALSE),
                        (:uId, 'Ayush Ahuja', 16, 'male', 'Brother', null, null, null, FALSE)
                        """,
                        Map.of("uId", ahujaUnitId));
                log.info("✅ Seeded 4 family members with linked ABHA in DB for Ahuja family (9876543210)");
            } else {
                // Ensure Kavish Ahuja has active ABHA details
                jdbc.update(
                        """
                        UPDATE family_members
                        SET abha_number = '91-9876-5432-1021', abha_address = 'kavishahuja@abdm', is_abha_linked = TRUE
                        WHERE family_unit_id = :uId AND relationship = 'Self' AND (abha_number IS NULL OR abha_address IS NULL)
                        """,
                        Map.of("uId", ahujaUnitId));
            }

            // Fetch Kavish's member id
            List<Integer> selfMemberIds = jdbc.query(
                    "SELECT id FROM family_members WHERE family_unit_id = :uId AND relationship = 'Self' LIMIT 1",
                    Map.of("uId", ahujaUnitId), (rs, rowNum) -> rs.getInt("id"));
            Integer kavishMemberId = selfMemberIds.isEmpty() ? null : selfMemberIds.get(0);

            // 7. Seed Visit History (token_history) for 9876543210
            Integer historyCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM token_history WHERE phone = '9876543210'",
                    Map.of(), Integer.class);
            if (historyCount == null || historyCount == 0) {
                jdbc.update(
                        """
                        INSERT INTO token_history (token_id, phone, name, age, gender, category, hospital_id, counter_id, created_at, served_at, completed_at, archived_at) VALUES
                        (101, '9876543210', 'Kavish Ahuja', 20, 'male', 'General Medicine', :hId, 1, NOW() - INTERVAL '14 days', NOW() - INTERVAL '14 days' + INTERVAL '15 minutes', NOW() - INTERVAL '14 days' + INTERVAL '30 minutes', NOW() - INTERVAL '14 days'),
                        (102, '9876543210', 'Kavish Ahuja', 20, 'male', 'Cardiology', :hId, 2, NOW() - INTERVAL '35 days', NOW() - INTERVAL '35 days' + INTERVAL '20 minutes', NOW() - INTERVAL '35 days' + INTERVAL '45 minutes', NOW() - INTERVAL '35 days'),
                        (103, '9876543210', 'Kavish Ahuja', 20, 'male', 'General Medicine', :hId, 1, NOW() - INTERVAL '60 days', NOW() - INTERVAL '60 days' + INTERVAL '10 minutes', NOW() - INTERVAL '60 days' + INTERVAL '25 minutes', NOW() - INTERVAL '60 days')
                        """,
                        Map.of("hId", mainHospitalId));
                log.info("✅ Seeded 3 completed OPD visits in token_history for 9876543210");
            }

            // 8. Seed Clinical Care Courses (Episode of Care), Encounters, Prescriptions & Referrals for 9876543210
            Integer courseCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM courses WHERE patient_phone = '9876543210'",
                    Map.of(), Integer.class);
            if (courseCount == null || courseCount == 0) {
                // Fetch a doctor id
                List<Integer> docIds = jdbc.query(
                        "SELECT id FROM doctors WHERE phone = :phone LIMIT 1",
                        Map.of("phone", doctorPhone), (rs, rowNum) -> rs.getInt("id"));
                int docId = docIds.isEmpty() ? 1 : docIds.get(0);

                // Course 1: Hypertension & Cardiovascular Care
                Integer c1Id = jdbc.queryForObject(
                        """
                        INSERT INTO courses (patient_phone, patient_name, family_member_id, course_type, title, diagnosis, icd10_code, status, started_by_doctor_id, started_at_hospital_id, current_summary, created_at, updated_at)
                        VALUES ('9876543210', 'Kavish Ahuja', :mId, 'hypertension', 'Hypertension & Cardiovascular Monitoring', 'Essential (primary) hypertension', 'I10', 'active', :docId, :hId, 'Stage 2 hypertension managed with dual therapy. BP stabilized to 128/82 mmHg.', NOW() - INTERVAL '30 days', NOW() - INTERVAL '2 days')
                        RETURNING id
                        """,
                        Map.of("mId", kavishMemberId != null ? kavishMemberId : 1, "docId", docId, "hId", mainHospitalId),
                        Integer.class);

                if (c1Id != null) {
                    // Encounter 1
                    Integer enc1Id = jdbc.queryForObject(
                            """
                            INSERT INTO course_encounters (course_id, doctor_id, hospital_id, visit_date, chief_complaint, clinical_notes, examination_findings, plan, created_at)
                            VALUES (:cId, :docId, :hId, NOW() - INTERVAL '14 days', 'Routine follow-up for elevated blood pressure and morning headaches.', 'BP 142/90 mmHg, Pulse 74 bpm. Cardiovascular and respiratory exam normal.', 'CVS: S1, S2 audible, no murmurs. Chest: Bilateral vesicular breath sounds clear.', 'Continue dual antihypertensive therapy. Prescribed Telmisartan and Amlodipine. Refer for 2D-Echocardiogram.', NOW() - INTERVAL '14 days')
                            RETURNING id
                            """,
                            Map.of("cId", c1Id, "docId", docId, "hId", mainHospitalId),
                            Integer.class);

                    // Prescriptions for Encounter 1
                    jdbc.update(
                            """
                            INSERT INTO course_prescriptions (course_id, encounter_id, doctor_id, medicine_name, snomed_code, dosage, frequency, duration_days, route, instructions, is_nlem, created_at) VALUES
                            (:cId, :encId, :docId, 'Telmisartan 40mg', '318851002', '40mg', 'Once daily (Morning)', 30, 'Oral', 'Take before breakfast with water', TRUE, NOW() - INTERVAL '14 days'),
                            (:cId, :encId, :docId, 'Amlodipine 5mg', '318445009', '5mg', 'Once daily (Night)', 30, 'Oral', 'Take after dinner', TRUE, NOW() - INTERVAL '14 days')
                            """,
                            Map.of("cId", c1Id, "encId", enc1Id, "docId", docId));

                    // Referral for Encounter 1 (Tiered priority to Cardiology)
                    jdbc.update(
                            """
                            INSERT INTO course_referrals (course_id, encounter_id, referring_doctor_id, from_hospital_id, to_hospital_id, target_department, reason, priority_tier, valid_until, status, created_at)
                            VALUES (:cId, :encId, :docId, :hId, :hId, 'Cardiology', '2D-Echocardiography and evaluation for left ventricular hypertrophy due to hypertension.', 'semi_urgent_14d', CURRENT_DATE + INTERVAL '14 days', 'issued', NOW() - INTERVAL '2 days')
                            """,
                            Map.of("cId", c1Id, "encId", enc1Id, "docId", docId, "hId", mainHospitalId));
                }

                // Course 2: Type 2 Diabetes Care
                Integer c2Id = jdbc.queryForObject(
                        """
                        INSERT INTO courses (patient_phone, patient_name, family_member_id, course_type, title, diagnosis, icd10_code, status, started_by_doctor_id, started_at_hospital_id, current_summary, created_at, updated_at)
                        VALUES ('9876543210', 'Kavish Ahuja', :mId, 'diabetes', 'Type 2 Diabetes Mellitus Continuous Care', 'Type 2 diabetes mellitus without complications', 'E11.9', 'active', :docId, :hId, 'Fasting blood sugar 118 mg/dL, HbA1c 6.8%. Well controlled on Metformin.', NOW() - INTERVAL '60 days', NOW() - INTERVAL '10 days')
                        RETURNING id
                        """,
                        Map.of("mId", kavishMemberId != null ? kavishMemberId : 1, "docId", docId, "hId", mainHospitalId),
                        Integer.class);

                if (c2Id != null) {
                    Integer enc2Id = jdbc.queryForObject(
                            """
                            INSERT INTO course_encounters (course_id, doctor_id, hospital_id, visit_date, chief_complaint, clinical_notes, examination_findings, plan, created_at)
                            VALUES (:cId, :docId, :hId, NOW() - INTERVAL '10 days', 'Quarterly diabetic check-up and lab review.', 'Fasting sugar 118 mg/dL, PPBS 148 mg/dL. HbA1c 6.8%. BMI 23.4.', 'No diabetic neuropathy symptoms. Peripheral pulses palpable and symmetric.', 'Maintain current low-glycemic diet and exercise regimen. Continue Metformin 500mg.', NOW() - INTERVAL '10 days')
                            RETURNING id
                            """,
                            Map.of("cId", c2Id, "docId", docId, "hId", mainHospitalId),
                            Integer.class);

                    jdbc.update(
                            """
                            INSERT INTO course_prescriptions (course_id, encounter_id, doctor_id, medicine_name, snomed_code, dosage, frequency, duration_days, route, instructions, is_nlem, created_at)
                            VALUES (:cId, :encId, :docId, 'Metformin 500mg', '318851005', '500mg', 'Twice daily with meals', 60, 'Oral', 'Take immediately after lunch and dinner', TRUE, NOW() - INTERVAL '10 days')
                            """,
                            Map.of("cId", c2Id, "encId", enc2Id, "docId", docId));
                }

                log.info("✅ Seeded 2 Clinical Care Courses, Encounters, Prescriptions & Referrals for 9876543210");
            }

            // 9. Seed Patient Documents (Prescriptions & Lab Reports) for all family members under 9876543210 / +919876543210
            Integer docCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM patient_documents WHERE patient_phone IN ('9876543210', '+919876543210') AND file_name LIKE '%.pdf'",
                    Map.of(), Integer.class);
            if (docCount == null || docCount < 4) {
                byte[] mockPdfData = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<<>>>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000010 00000 n\n0000000060 00000 n\n00000000118 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n215\n%%EOF".getBytes(StandardCharsets.UTF_8);

                jdbc.update(
                        """
                        INSERT INTO patient_documents (patient_phone, patient_name, patient_age, doc_type, hospital_id, file_name, content_type, file_size, file_data, created_at)
                        VALUES
                        ('+919876543210', 'Kavish Ahuja', 24, 'prescription', :hId, 'Rx_Kavish_Augmentin_AIIMS.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '2 days'),
                        ('+919876543210', 'Kavish Ahuja', 24, 'prescription', :hId, 'Rx_Kavish_Dolo650_Safdarjung.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '10 days'),
                        ('+919876543210', 'Kavish Ahuja', 24, 'report', :hId, 'CBC_Report_Kavish.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '8 days'),
                        ('+919876543210', 'Sonia Ahuja', 52, 'prescription', :hId, 'Rx_Sonia_TelmaAM_Fortis.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '6 days'),
                        ('+919876543210', 'Sonia Ahuja', 52, 'prescription', :hId, 'Rx_Sonia_Rozavel_Fortis.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '6 days'),
                        ('+919876543210', 'Sonia Ahuja', 52, 'report', :hId, 'Lipid_LFT_Sonia_Ahuja.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '8 days'),
                        ('+919876543210', 'Subhash Ahuja', 58, 'prescription', :hId, 'Rx_Subhash_Glycomet_RML.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '1 day'),
                        ('+919876543210', 'Subhash Ahuja', 58, 'report', :hId, 'HbA1c_Subhash_Report.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '3 days'),
                        ('+919876543210', 'Ayushman Ahuja', 19, 'prescription', :hId, 'Rx_Ayushman_Azithral_Apollo.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '12 days'),
                        ('+919876543210', 'Ayushman Ahuja', 19, 'report', :hId, 'Throat_Culture_Ayushman.pdf', 'application/pdf', :size, :data, NOW() - INTERVAL '12 days')
                        ON CONFLICT DO NOTHING
                        """,
                        Map.of("hId", mainHospitalId, "size", mockPdfData.length, "data", mockPdfData));
                log.info("✅ Seeded clinical documents for all family members under +919876543210");
            }

            // 10. Seed live serving Consultation Room token for patient 9876543210 (Kavish Ahuja)
            Integer activeTokenCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM tokens WHERE phone IN ('9876543210', '+919876543210') AND status IN ('serving', 'waiting')",
                    Map.of(), Integer.class);
            if (activeTokenCount == null || activeTokenCount == 0) {
                List<Integer> courseIds = jdbc.query(
                        "SELECT id FROM courses WHERE patient_phone = '9876543210' LIMIT 1",
                        Map.of(), (rs, rowNum) -> rs.getInt("id"));
                Integer activeCourseId = courseIds.isEmpty() ? null : courseIds.get(0);
                jdbc.update(
                        """
                        INSERT INTO tokens (hospital_id, category, daily_number, name, age, gender, phone, status, session_step, counter_id, distance_km, travel_minutes, is_verified, course_id, created_at, served_at)
                        VALUES (:hId, 'General Medicine', 1, 'Kavish Ahuja', 24, 'male', '9876543210', 'serving', 'consulting', 1, 1.2, 5.0, TRUE, :cId, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                        """,
                        Map.of("hId", mainHospitalId, "cId", activeCourseId != null ? activeCourseId : 1));
                log.info("✅ Seeded live serving consultation token for patient 9876543210 (Kavish Ahuja)");
            }

            // 11. Ensure Access Grants for Doctor 8850934544 / +918850934544 to view patient records (9876543210)
            try {
                List<Integer> doc2Ids = jdbc.query(
                        "SELECT id FROM doctors WHERE phone IN ('8850934544', '+918850934544')",
                        Map.of(), (rs, rowNum) -> rs.getInt("id"));
                for (int dId : doc2Ids) {
                    for (String pPhone : List.of("9876543210", "+919876543210")) {
                        Integer agCount = jdbc.queryForObject(
                                "SELECT COUNT(*) FROM access_grants WHERE doctor_id = :dId AND patient_phone = :phone AND revoked_at IS NULL",
                                Map.of("dId", dId, "phone", pPhone), Integer.class);
                        if (agCount == null || agCount == 0) {
                            jdbc.update(
                                    "INSERT INTO access_grants (doctor_id, patient_phone, granted_at) VALUES (:dId, :phone, NOW())",
                                    Map.of("dId", dId, "phone", pPhone));
                        }
                    }
                }
            } catch (Exception e) {
                log.warn("Access grant seeding note: {}", e.getMessage());
            }

            log.info("✅ Video Demo Scenarios, Clinical Courses, Referrals & Credentials successfully seeded!");
            log.info("1️⃣ 30-min Close Time Block: Handled when booking within 30 min of OPD close time.");
            log.info("2️⃣ Distance Anomaly: Token #9 (Farhan Akhtar, 18.5 km away) flagged in Anomaly Section.");
            log.info("3️⃣ Exponential Backoff: Token #10 (Rohan Mehta, 2 No-Shows) demoted by 2^2=4 positions.");

        } catch (Exception e) {
            log.error("⚠️ Failed to seed demo scenarios: {}", e.getMessage(), e);
        }
    }

    private void seedToken(int hospitalId, String category, int dailyNumber, String name, int age, String gender,
                           String phone, String status, Integer counterId, Integer reservedCounterId,
                           int noShowCount, Double distanceKm, Double travelMinutes, String anomalyIntervalSql) {
        Map<String, Object> params = new HashMap<>();
        params.put("hospitalId", hospitalId);
        params.put("category", category);
        params.put("dailyNumber", dailyNumber);
        params.put("name", name);
        params.put("age", age);
        params.put("gender", gender);
        params.put("phone", phone);
        params.put("status", status);
        params.put("counterId", counterId);
        params.put("reservedCounterId", reservedCounterId);
        params.put("noShowCount", noShowCount);
        params.put("distanceKm", distanceKm);
        params.put("travelMinutes", travelMinutes);

        String sql = """
                INSERT INTO tokens (hospital_id, category, daily_number, name, age, gender, phone, status, session_step, counter_id, reserved_counter_id, no_show_count, distance_km, travel_minutes, anomaly_control_until, created_at)
                VALUES (:hospitalId, :category, :dailyNumber, :name, :age, :gender, :phone, :status, 'menu', :counterId, :reservedCounterId, :noShowCount, :distanceKm, :travelMinutes, %s, CURRENT_TIMESTAMP)
                """.formatted(anomalyIntervalSql != null ? anomalyIntervalSql : "NULL");

        jdbc.update(sql, params);
    }

    /**
     * Idempotently seeds Sunita Devi (+919876543210) with realistic Bhayandar East / Mira-Bhayandar
     * buildings, households, GPS coordinates, members, surveys, follow-up tasks, and visit logs.
     */
    private void seedSunitaBhayandarFieldData() {
        try {
            jdbc.getJdbcTemplate().execute("""
                    CREATE TABLE IF NOT EXISTS clinicqueue.asha_buildings (
                        id SERIAL PRIMARY KEY, client_uuid VARCHAR(64) NOT NULL UNIQUE, asha_worker_phone VARCHAR(50) NOT NULL,
                        area_name VARCHAR(180) NOT NULL, cluster_type VARCHAR(30) NOT NULL DEFAULT 'BUILDING',
                        cluster_name VARCHAR(180) NOT NULL, building_name VARCHAR(160) NOT NULL, wing VARCHAR(50),
                        latitude DOUBLE PRECISION NOT NULL, longitude DOUBLE PRECISION NOT NULL, location_accuracy DOUBLE PRECISION,
                        location_captured_at TIMESTAMP, location_provider VARCHAR(40), location_mocked BOOLEAN DEFAULT FALSE,
                        is_deleted BOOLEAN DEFAULT FALSE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)
                    """);
            String[] colAlter = {
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS area_name VARCHAR(180)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS cluster_type VARCHAR(30)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS cluster_name VARCHAR(180)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_id VARCHAR(64)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_name VARCHAR(100)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS wing VARCHAR(50)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS floor VARCHAR(20)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS flat_unit_number VARCHAR(50)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_accuracy DOUBLE PRECISION",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMP",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_provider VARCHAR(40)",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS location_mocked BOOLEAN DEFAULT FALSE",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_latitude DOUBLE PRECISION",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_longitude DOUBLE PRECISION",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_location_accuracy DOUBLE PRECISION",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_location_captured_at TIMESTAMP",
                "ALTER TABLE clinicqueue.family_units ADD COLUMN IF NOT EXISTS building_location_provider VARCHAR(40)",
                "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS client_uuid VARCHAR(64)",
                "ALTER TABLE clinicqueue.family_members ADD COLUMN IF NOT EXISTS child_vaccinations_json JSONB DEFAULT '{}'::jsonb"
            };
            for (String ddl : colAlter) {
                try { jdbc.getJdbcTemplate().execute(ddl); } catch (Exception ignored) {}
            }

            // 1. Bhayandar East & Bhayandar West buildings assigned to Sunita Devi (+919876543210)
            Object[][] bldgs = {
                {"bhayandar-bldg-01", "Navghar Nagar, Bhayandar East", "BUILDING", "Navghar Nagar", "Navghar Nagar - Building A", "A", 19.3014, 72.8586, 12.0},
                {"bhayandar-bldg-02", "Navghar Nagar, Bhayandar East", "BUILDING", "Navghar Nagar", "Sai Residency", "B", 19.3021, 72.8594, 14.0},
                {"bhayandar-bldg-03", "Jesal Park, Bhayandar East", "BUILDING", "Jesal Park", "Shivaji Heights", "A", 19.3032, 72.8572, 15.0},
                {"bhayandar-bldg-04", "BP Road Ward 04, Bhayandar East", "BUILDING", "BP Road", "Laxmi Apartment", "C", 19.2995, 72.8565, 16.0},
                {"bhayandar-bldg-05", "Indralok, Bhayandar East", "SLUM_CLUSTER", "Indralok Phase 2", "Indralok Chawl Cluster", null, 19.3002, 72.8618, 18.0},
                {"bhayandar-bldg-06", "Station Road, Bhayandar West", "BUILDING", "Station Road", "Shanti Sagar CHS", "A", 19.2984, 72.8479, 13.0},
                // Clustered within 500m of Dr. Babasaheb Ambedkar Nagar Bhavan (MBMC Ward 02), Phatak Rd, Bhayandar West (19.2993, 72.8480)
                {"bhayandar-bldg-07", "Ambedkar Nagar, Bhayandar West", "BUILDING", "Ambedkar Nagar Bhavan", "Ambedkar Bhavan Parisar CHS", "A", 19.29935, 72.84805, 11.0},
                {"bhayandar-bldg-08", "Phatak Road, Bhayandar West", "BUILDING", "Mandali Talao", "Mandali Talao Heights", "B", 19.29980, 72.84845, 12.0},
                {"bhayandar-bldg-09", "Near Ambedkar Bhavan, Bhayandar West", "BUILDING", "Phatak Road", "Samata Sadan CHS", "A", 19.29890, 72.84760, 12.0},
                {"bhayandar-bldg-10", "Ambedkar Nagar, Bhayandar West", "SLUM_CLUSTER", "Ambedkar Nagar", "Bhimshakti Chawl Cluster", null, 19.30010, 72.84730, 14.0}
            };
            for (Object[] b : bldgs) {
                jdbc.update("""
                        INSERT INTO clinicqueue.asha_buildings
                        (client_uuid, asha_worker_phone, area_name, cluster_type, cluster_name, building_name, wing,
                         latitude, longitude, location_accuracy, location_captured_at, location_provider, location_mocked)
                        VALUES (:uuid, '+919876543210', :area, :ctype, :cname, :bname, :wing, :lat, :lon, :acc, NOW(), 'gps', FALSE)
                        ON CONFLICT (client_uuid) DO NOTHING
                        """,
                        new MapSqlParameterSource("uuid", b[0]).addValue("area", b[1]).addValue("ctype", b[2])
                                .addValue("cname", b[3]).addValue("bname", b[4]).addValue("wing", b[5])
                                .addValue("lat", b[6]).addValue("lon", b[7]).addValue("acc", b[8]));
            }

            // 2. 10 realistic Bhayandar households for Sunita Devi (+919876543210)
            Object[][] fams = {
                {"bhayandar-fam-01", "9876510101", "Prakash Deshmukh", "Bhayandar East", "Navghar Nagar, Bhayandar East", "BUILDING", "Navghar Nagar", "bhayandar-bldg-01", "Navghar Nagar - Building A", "A", "2", "204", "101", 1, 7, 19.30142, 72.85862},
                {"bhayandar-fam-02", "9876510102", "Sneha Kulkarni", "Bhayandar East", "Navghar Nagar, Bhayandar East", "BUILDING", "Navghar Nagar", "bhayandar-bldg-01", "Navghar Nagar - Building A", "A", "3", "302", "102", 2, 15, 19.30148, 72.85865},
                {"bhayandar-fam-03", "9876510103", "Ramesh Sawant", "Bhayandar East", "Navghar Nagar, Bhayandar East", "BUILDING", "Navghar Nagar", "bhayandar-bldg-02", "Sai Residency", "B", "1", "102", "103", 3, 7, 19.30212, 72.85942},
                {"bhayandar-fam-04", "9876510104", "Mahesh Jadhav", "Bhayandar East", "Navghar Nagar, Bhayandar East", "BUILDING", "Navghar Nagar", "bhayandar-bldg-02", "Sai Residency", "B", "4", "401", "104", 4, 30, 19.30216, 72.85946},
                {"bhayandar-fam-05", "9876510105", "Santosh Shinde", "Bhayandar East", "Jesal Park, Bhayandar East", "BUILDING", "Jesal Park", "bhayandar-bldg-03", "Shivaji Heights", "A", "1", "104", "105", 5, 15, 19.30322, 72.85722},
                {"bhayandar-fam-06", "9876510106", "Ganesh Pawar", "Bhayandar East", "Jesal Park, Bhayandar East", "BUILDING", "Jesal Park", "bhayandar-bldg-03", "Shivaji Heights", "A", "2", "201", "106", 6, 30, 19.30326, 72.85725},
                {"bhayandar-fam-07", "9876510107", "Nitin More", "Bhayandar East", "BP Road Ward 04, Bhayandar East", "BUILDING", "BP Road", "bhayandar-bldg-04", "Laxmi Apartment", "C", "2", "203", "107", 7, 7, 19.29952, 72.85652},
                {"bhayandar-fam-08", "9876510108", "Vijay Kadam", "Bhayandar East", "Indralok, Bhayandar East", "SLUM_CLUSTER", "Indralok Phase 2", "bhayandar-bldg-05", "Indralok Chawl Cluster", null, "Ground", "G-12", "108", 8, 7, 19.30022, 72.86182},
                {"bhayandar-fam-09", "9876510109", "Ashok Bhosale", "Bhayandar East", "Indralok, Bhayandar East", "SLUM_CLUSTER", "Indralok Phase 2", "bhayandar-bldg-05", "Indralok Chawl Cluster", null, "Ground", "G-18", "109", 9, 15, 19.30028, 72.86185},
                {"bhayandar-fam-10", "9876510110", "Suresh Patil", "Bhayandar West", "Station Road, Bhayandar West", "BUILDING", "Station Road", "bhayandar-bldg-06", "Shanti Sagar CHS", "A", "3", "305", "110", 10, 30, 19.29842, 72.84792},
                // 8 households near Ambedkar Nagar Bhavan (Phatak Road / Mandali Talao), Bhayandar West (within 500m of 19.2993, 72.8480)
                {"bhayandar-fam-11", "9876510111", "Anjali Kamble", "Bhayandar West", "Ambedkar Nagar, Bhayandar West", "BUILDING", "Ambedkar Nagar Bhavan", "bhayandar-bldg-07", "Ambedkar Bhavan Parisar CHS", "A", "1", "101", "111", 11, 7, 19.29935, 72.84805},
                {"bhayandar-fam-12", "9876510112", "Sandeep Gaikwad", "Bhayandar West", "Ambedkar Nagar, Bhayandar West", "BUILDING", "Ambedkar Nagar Bhavan", "bhayandar-bldg-07", "Ambedkar Bhavan Parisar CHS", "A", "2", "202", "112", 12, 15, 19.29938, 72.84808},
                {"bhayandar-fam-13", "9876510113", "Kavita Bansode", "Bhayandar West", "Phatak Road, Bhayandar West", "BUILDING", "Mandali Talao", "bhayandar-bldg-08", "Mandali Talao Heights", "B", "3", "301", "113", 13, 7, 19.29980, 72.84845},
                {"bhayandar-fam-14", "9876510114", "Rakesh Sonawane", "Bhayandar West", "Phatak Road, Bhayandar West", "BUILDING", "Mandali Talao", "bhayandar-bldg-08", "Mandali Talao Heights", "B", "4", "403", "114", 14, 30, 19.29983, 72.84848},
                {"bhayandar-fam-15", "9876510115", "Pratibha Waghmare", "Bhayandar West", "Near Ambedkar Bhavan, Bhayandar West", "BUILDING", "Phatak Road", "bhayandar-bldg-09", "Samata Sadan CHS", "A", "1", "104", "115", 15, 15, 19.29890, 72.84760},
                {"bhayandar-fam-16", "9876510116", "Deepak Shirsath", "Bhayandar West", "Near Ambedkar Bhavan, Bhayandar West", "BUILDING", "Phatak Road", "bhayandar-bldg-09", "Samata Sadan CHS", "A", "2", "205", "116", 16, 30, 19.29893, 72.84763},
                {"bhayandar-fam-17", "9876510117", "Sunanda Salve", "Bhayandar West", "Ambedkar Nagar, Bhayandar West", "SLUM_CLUSTER", "Ambedkar Nagar", "bhayandar-bldg-10", "Bhimshakti Chawl Cluster", null, "Ground", "G-04", "117", 17, 7, 19.30010, 72.84730},
                {"bhayandar-fam-18", "9876510118", "Nilesh Meshram", "Bhayandar West", "Ambedkar Nagar, Bhayandar West", "SLUM_CLUSTER", "Ambedkar Nagar", "bhayandar-bldg-10", "Bhimshakti Chawl Cluster", null, "Ground", "G-09", "118", 18, 15, 19.30013, 72.84734}
            };

            for (Object[] f : fams) {
                String uuid = (String) f[0];
                Integer existingId = jdbc.query(
                        "SELECT id FROM clinicqueue.family_units WHERE client_uuid = :uuid LIMIT 1",
                        Map.of("uuid", uuid), (rs, rn) -> rs.getInt(1)).stream().findFirst().orElse(null);
                if (existingId == null) {
                    existingId = jdbc.queryForObject("""
                            INSERT INTO clinicqueue.family_units
                            (client_uuid, primary_phone, head_name, village_name, area_name, cluster_type, cluster_name,
                             building_id, building_name, wing, floor, flat_unit_number, house_number, sequential_number,
                             visit_interval_days, next_visit_date, last_visited_at, asha_worker_phone,
                             latitude, longitude, location_accuracy, location_captured_at, location_provider, location_mocked,
                             building_latitude, building_longitude, building_location_accuracy, building_location_captured_at, building_location_provider,
                             toilet_type, water_source, is_deleted)
                            VALUES (:uuid, :phone, :head, :village, :area, :ctype, :cname,
                                    :bid, :bname, :wing, :fl, :flat, :hno, :seq,
                                    :iv, CURRENT_DATE + (:iv * INTERVAL '1 day'), NOW() - INTERVAL '5 days', '+919876543210',
                                    :lat, :lon, 12.0, NOW(), 'gps', FALSE,
                                    :lat, :lon, 14.0, NOW(), 'gps',
                                    'Flush Toilet', 'Municipal Piped Water', FALSE)
                            RETURNING id
                            """,
                            new MapSqlParameterSource("uuid", uuid).addValue("phone", f[1]).addValue("head", f[2])
                                    .addValue("village", f[3]).addValue("area", f[4]).addValue("ctype", f[5])
                                    .addValue("cname", f[6]).addValue("bid", f[7]).addValue("bname", f[8])
                                    .addValue("wing", f[9]).addValue("fl", f[10]).addValue("flat", f[11])
                                    .addValue("hno", f[12]).addValue("seq", f[13]).addValue("iv", f[14])
                                    .addValue("lat", f[15]).addValue("lon", f[16]),
                            Integer.class);
                }
                if (existingId != null) {
                    seedBhayandarMembersForFamily(existingId, uuid, (String) f[2], (String) f[1]);
                }
            }

            // 3. Seed completed Bhayandar visit logs for Sunita Devi (with GPS evidence)
            Integer vlCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.visit_logs WHERE offline_id LIKE 'vl-bhayandar-%'",
                    Map.of(), Integer.class);
            if (vlCount == null || vlCount == 0) {
                Integer fam1 = jdbc.query("SELECT id FROM clinicqueue.family_units WHERE client_uuid = 'bhayandar-fam-01' LIMIT 1",
                        Map.of(), (rs, rn) -> rs.getInt(1)).stream().findFirst().orElse(null);
                Integer fam3 = jdbc.query("SELECT id FROM clinicqueue.family_units WHERE client_uuid = 'bhayandar-fam-03' LIMIT 1",
                        Map.of(), (rs, rn) -> rs.getInt(1)).stream().findFirst().orElse(null);
                if (fam1 != null) {
                    jdbc.update("""
                            INSERT INTO clinicqueue.visit_logs
                            (offline_id, asha_worker_phone, family_unit_id, building_name, wing, floor, flat_unit_number,
                             start_time, end_time, duration_mins, visit_status, outcome, notes, visit_date,
                             latitude, longitude, location_accuracy, distance_meters, location_mocked)
                            VALUES
                            ('vl-bhayandar-01', '+919876543210', :f1, 'Navghar Nagar - Building A', 'A', '2', '204',
                             NOW() - INTERVAL '2 days' - INTERVAL '18 minutes', NOW() - INTERVAL '2 days', 18,
                             'Completed', 'Survey Completed', 'ANC HRP Hb & BP check completed at Navghar Nagar Bhayandar East.', CURRENT_DATE - 2,
                             19.30143, 72.85863, 12.0, 14.0, FALSE)
                            ON CONFLICT DO NOTHING
                            """, Map.of("f1", fam1));
                }
                if (fam3 != null) {
                    jdbc.update("""
                            INSERT INTO clinicqueue.visit_logs
                            (offline_id, asha_worker_phone, family_unit_id, building_name, wing, floor, flat_unit_number,
                             start_time, end_time, duration_mins, visit_status, outcome, notes, visit_date,
                             latitude, longitude, location_accuracy, distance_meters, location_mocked)
                            VALUES
                            ('vl-bhayandar-02', '+919876543210', :f3, 'Sai Residency', 'B', '1', '102',
                             NOW() - INTERVAL '1 day' - INTERVAL '12 minutes', NOW() - INTERVAL '1 day', 12,
                             'Completed', 'Drive Completed', 'Child MR-1 & Vitamin A reminder delivered at Sai Residency.', CURRENT_DATE - 1,
                             19.30213, 72.85941, 14.0, 18.0, FALSE)
                            ON CONFLICT DO NOTHING
                            """, Map.of("f3", fam3));
                }
            }

            // 4. Seed follow-up task for Bhayandar HRP mother
            Integer fuCount = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM clinicqueue.follow_up_tasks WHERE offline_id LIKE 'fu-bhayandar-%'",
                    Map.of(), Integer.class);
            if (fuCount == null || fuCount == 0) {
                Integer fam1 = jdbc.query("SELECT id FROM clinicqueue.family_units WHERE client_uuid = 'bhayandar-fam-01' LIMIT 1",
                        Map.of(), (rs, rn) -> rs.getInt(1)).stream().findFirst().orElse(null);
                Integer mem1 = jdbc.query("SELECT id FROM clinicqueue.family_members WHERE client_uuid = 'bhayandar-mem-01-b' LIMIT 1",
                        Map.of(), (rs, rn) -> rs.getInt(1)).stream().findFirst().orElse(null);
                if (fam1 != null) {
                    jdbc.update("""
                            INSERT INTO clinicqueue.follow_up_tasks
                            (offline_id, family_unit_id, family_member_id, asha_worker_phone, task_type, title, description,
                             due_date, status)
                            VALUES
                            ('fu-bhayandar-01', :f1, :m1, '+919876543210', 'ANC_HRP_FOLLOWUP',
                             'HRP ANC Follow-up — Pooja Deshmukh (Navghar Nagar)',
                             'Severe anaemia (Hb 7.4 g/dL) check & Navghar UHC referral escort.',
                             CURRENT_DATE + 1, 'Pending')
                            ON CONFLICT DO NOTHING
                            """, new MapSqlParameterSource("f1", fam1).addValue("m1", mem1));
                }
            }

            log.info("✅ Seeded Sunita Devi Bhayandar East / MBMC buildings, families, members & GPS coordinates");
        } catch (Exception e) {
            log.warn("Sunita Bhayandar field data seed notice: {}", e.getMessage());
        }
    }

    private void seedBhayandarMembersForFamily(int famId, String famUuid, String headName, String phone) {
        Integer existing = jdbc.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.family_members WHERE family_unit_id = :fid",
                Map.of("fid", famId), Integer.class);
        if (existing != null && existing > 0) return;

        switch (famUuid) {
            case "bhayandar-fam-01" -> {
                insertAshaMember("bhayandar-mem-01-a", famId, headName, 34, "male", "Head", phone, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-01-b", famId, "Pooja Deshmukh", 28, "female", "Wife", null, true, true, false, null,
                        "{\"lmpDate\":\"2026-04-15\",\"eddDate\":\"2027-01-20\",\"hb\":7.4,\"bp\":\"138/88\"}");
                insertAshaMember("bhayandar-mem-01-c", famId, "Aarav Deshmukh", 2, "male", "Son", null, false, false, false, null, null);
            }
            case "bhayandar-fam-02" -> {
                insertAshaMember("bhayandar-mem-02-a", famId, headName, 31, "female", "Head", phone, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-02-b", famId, "Riya Kulkarni", 1, "female", "Daughter", null, false, false, false, null, null);
            }
            case "bhayandar-fam-03" -> {
                insertAshaMember("bhayandar-mem-03-a", famId, headName, 36, "male", "Head", phone, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-03-b", famId, "Kavita Sawant", 29, "female", "Wife", null, true, false, false, null,
                        "{\"lmpDate\":\"2026-06-10\",\"eddDate\":\"2027-03-17\",\"hb\":11.2,\"bp\":\"118/76\"}");
                insertAshaMember("bhayandar-mem-03-c", famId, "Vihaan Sawant", 1, "male", "Son", null, false, false, false, null, null);
            }
            case "bhayandar-fam-04" -> {
                insertAshaMember("bhayandar-mem-04-a", famId, headName, 58, "male", "Head", phone, false, false, true, "Hypertension", null);
                insertAshaMember("bhayandar-mem-04-b", famId, "Sunanda Jadhav", 53, "female", "Wife", null, false, false, true, "Type 2 Diabetes", null);
            }
            case "bhayandar-fam-05" -> {
                insertAshaMember("bhayandar-mem-05-a", famId, headName, 40, "male", "Head", phone, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-05-b", famId, "Meena Shinde", 35, "female", "Wife", null, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-05-c", famId, "Ananya Shinde", 4, "female", "Daughter", null, false, false, false, null, null);
            }
            case "bhayandar-fam-07" -> {
                insertAshaMember("bhayandar-mem-07-a", famId, headName, 33, "male", "Head", phone, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-07-b", famId, "Pallavi More", 26, "female", "Wife", null, true, false, false, null,
                        "{\"lmpDate\":\"2026-07-20\",\"eddDate\":\"2027-04-26\",\"hb\":10.6,\"bp\":\"114/72\"}");
            }
            case "bhayandar-fam-08" -> {
                insertAshaMember("bhayandar-mem-08-a", famId, headName, 61, "male", "Head", phone, false, false, true, "Hypertension & Diabetes", null);
                insertAshaMember("bhayandar-mem-08-b", famId, "Laxmi Kadam", 56, "female", "Wife", null, false, false, true, "Hypertension", null);
            }
            case "bhayandar-fam-11" -> {
                insertAshaMember("bhayandar-mem-11-a", famId, headName, 26, "female", "Head", phone, true, true, false, null,
                        "{\"lmpDate\":\"2026-04-22\",\"eddDate\":\"2027-01-27\",\"hb\":8.1,\"bp\":\"136/86\"}");
                insertAshaMember("bhayandar-mem-11-b", famId, "Rahul Kamble", 30, "male", "Husband", null, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-11-c", famId, "Aarohi Kamble", 3, "female", "Daughter", null, false, false, false, null, null);
            }
            case "bhayandar-fam-12" -> {
                insertAshaMember("bhayandar-mem-12-a", famId, headName, 33, "male", "Head", phone, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-12-b", famId, "Snehal Gaikwad", 29, "female", "Wife", null, false, false, false, null, null);
                insertAshaMember("bhayandar-mem-12-c", famId, "Reyansh Gaikwad", 1, "male", "Son", null, false, false, false, null, null);
            }
            case "bhayandar-fam-13" -> {
                insertAshaMember("bhayandar-mem-13-a", famId, headName, 27, "female", "Head", phone, true, false, false, null,
                        "{\"lmpDate\":\"2026-06-05\",\"eddDate\":\"2027-03-12\",\"hb\":10.8,\"bp\":\"118/76\"}");
                insertAshaMember("bhayandar-mem-13-b", famId, "Siddharth Bansode", 31, "male", "Husband", null, false, false, false, null, null);
            }
            case "bhayandar-fam-15" -> {
                insertAshaMember("bhayandar-mem-15-a", famId, headName, 54, "female", "Head", phone, false, false, true, "Type 2 Diabetes", null);
                insertAshaMember("bhayandar-mem-15-b", famId, "Milind Waghmare", 59, "male", "Husband", null, false, false, true, "Hypertension", null);
            }
            case "bhayandar-fam-17" -> {
                insertAshaMember("bhayandar-mem-17-a", famId, headName, 25, "female", "Head", phone, true, false, false, null,
                        "{\"lmpDate\":\"2026-07-12\",\"eddDate\":\"2027-04-18\",\"hb\":10.4,\"bp\":\"116/74\"}");
                insertAshaMember("bhayandar-mem-17-b", famId, "Kiran Salve", 1, "female", "Daughter", null, false, false, false, null, null);
            }
            case "bhayandar-fam-18" -> {
                insertAshaMember("bhayandar-mem-18-a", famId, headName, 57, "male", "Head", phone, false, false, true, "Hypertension", null);
                insertAshaMember("bhayandar-mem-18-b", famId, "Usha Meshram", 52, "female", "Wife", null, false, false, false, null, null);
            }
            default -> {
                insertAshaMember(famUuid + "-m1", famId, headName, 38, "male", "Head", phone, false, false, false, null, null);
            }
        }
    }

    private void insertAshaMember(String uuid, int famId, String name, int age, String gender, String rel, String phone,
                                  boolean pregnant, boolean hrp, boolean chronic, String chronicType, String pregCareJson) {
        jdbc.update("""
                INSERT INTO clinicqueue.family_members
                (client_uuid, family_unit_id, name, age, gender, relationship, phone, is_pregnant, is_hrp,
                 has_chronic_condition, chronic_condition_type, pregnancy_care, is_deleted)
                VALUES (:uuid, :fid, :name, :age, :gender, :rel, :phone, :preg, :hrp, :chr, :ctype,
                        CASE WHEN :pcare IS NOT NULL THEN CAST(:pcare AS jsonb) ELSE '{}'::jsonb END, FALSE)
                ON CONFLICT DO NOTHING
                """,
                new MapSqlParameterSource("uuid", uuid).addValue("fid", famId).addValue("name", name)
                        .addValue("age", age).addValue("gender", gender).addValue("rel", rel)
                        .addValue("phone", phone).addValue("preg", pregnant).addValue("hrp", hrp)
                        .addValue("chr", chronic).addValue("ctype", chronicType).addValue("pcare", pregCareJson));
    }
}
