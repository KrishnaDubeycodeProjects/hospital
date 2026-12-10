package com.qdischarge.clinicqueue.security;

import com.qdischarge.clinicqueue.config.AppProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.Map;
import java.util.UUID;

/**
 * Issues and validates signed, short-lived session tokens for all three
 * kinds of caller this API has: ROLE_ADMIN (reception/staff, unchanged from
 * the original single static ADMIN_TOKEN), ROLE_PATIENT (issued to a phone
 * number the moment its OTP is verified -- see OtpController), and
 * ROLE_DOCTOR (issued on doctor registration/login, carries a doctorId claim
 * so doctor-scoped endpoints know which doctor is calling without a second
 * DB lookup). The token itself is opaque to callers, which just store
 * whatever string comes back and replay it as a Bearer header.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class JwtService {

    private static final String ROLE_CLAIM = "role";
    private static final String DOCTOR_ID_CLAIM = "doctorId";

    public static final String ADMIN_ROLE = "ADMIN";
    public static final String PATIENT_ROLE = "PATIENT";
    public static final String DOCTOR_ROLE = "DOCTOR";
    public static final String ASHA_ROLE = "ASHA";
    public static final String ANM_ROLE = "ANM";
    public static final String CHO_ROLE = "CHO";
    public static final String MBMC_STAFF_ROLE = "MBMC_STAFF";

    private static final String MBMC_ROLE_CLAIM = "mbmcRole";
    private static final String STAFF_ID_CLAIM = "staffId";
    private static final String FACILITY_ID_CLAIM = "facilityId";
    private static final String ORG_UNIT_ID_CLAIM = "orgUnitId";
    private static final String TOKEN_VERSION_CLAIM = "tv";
    private static final String SESSION_ID_CLAIM = "sid";
    private static final String MUST_CHANGE_PASSWORD_CLAIM = "mcp";

    /** True for the three NHM field-worker cadres. */
    public static boolean isWorkerRole(String role) {
        return ASHA_ROLE.equals(role) || ANM_ROLE.equals(role) || CHO_ROLE.equals(role);
    }

    private final AppProperties appProperties;
    private SecretKey signingKey;

    @PostConstruct
    void init() {
        String secret = appProperties.getJwtSecret();
        if (secret == null || secret.isBlank()) {
            log.warn("⚠️ JWT_SECRET is not set. Generating a random signing key for this process only -- "
                    + "all sessions (admin/patient/doctor) will be invalidated on restart, and this is NOT safe "
                    + "for a multi-instance deployment. Set JWT_SECRET explicitly in production.");
            byte[] random = new byte[64];
            new SecureRandom().nextBytes(random);
            signingKey = Keys.hmacShaKeyFor(random);
        } else {
            byte[] keyBytes = decodeSecret(secret);
            signingKey = Keys.hmacShaKeyFor(keyBytes);
        }
    }

    private byte[] decodeSecret(String secret) {
        try {
            byte[] decoded = Base64.getDecoder().decode(secret);
            if (decoded.length >= 32) {
                return decoded;
            }
        } catch (IllegalArgumentException ignored) {
            // not base64 -- fall through and use raw UTF-8 bytes
        }
        return secret.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    public String generateAdminToken(String username) {
        return generateToken(username, ADMIN_ROLE, Map.of());
    }

    /** Issued for MBMC Public Health Admin Panel staff accounts with role + facility/org scope claims. */
    public String generateMbmcStaffToken(String username, String mbmcRole, Integer staffId,
                                         Integer facilityId, Integer orgUnitId) {
        Map<String, Object> claims = new java.util.LinkedHashMap<>();
        if (mbmcRole != null) claims.put(MBMC_ROLE_CLAIM, mbmcRole);
        if (staffId != null) claims.put(STAFF_ID_CLAIM, staffId);
        if (facilityId != null) claims.put(FACILITY_ID_CLAIM, facilityId);
        if (orgUnitId != null) claims.put(ORG_UNIT_ID_CLAIM, orgUnitId);
        return generateToken(username, MBMC_STAFF_ROLE, claims);
    }

    /** Issued the moment a phone number's OTP is verified (see OtpController#verify). */
    public String generatePatientToken(String phone) {
        return generateToken(phone, PATIENT_ROLE, Map.of());
    }

    /** Carries doctorId so doctor-scoped endpoints (e.g. GET /api/doctors/patients) don't need a phone->id lookup on every call. */
    public String generateDoctorToken(String phone, int doctorId) {
        return generateToken(phone, DOCTOR_ROLE, Map.of(DOCTOR_ID_CLAIM, doctorId));
    }

    @Deprecated
    public String generateAshaToken(String phone) {
        return generateWorkerToken(phone, ASHA_ROLE);
    }

    /**
     * Field-worker access token: subject = normalized phone (+91XXXXXXXXXX), role = ASHA /
     * ANM / CHO, embedding tokenVersion (`tv`), refresh session id (`sid`), and `mustChangePassword` (`mcp`).
     * When `workerAccessJwtExpiryMinutes <= 0` (mobile default), omits JWT `exp` so workers log in once;
     * every request still validates `tv`, `sid`, and `is_active` against the database via `JwtAuthFilter`.
     */
    public String generateWorkerToken(String phone, String role, Integer tokenVersion, Long sessionId, Boolean mustChangePassword) {
        if (!isWorkerRole(role)) throw new IllegalArgumentException("Not a worker role: " + role);
        int minutes = appProperties.getWorkerAccessJwtExpiryMinutes();
        Map<String, Object> claims = new java.util.LinkedHashMap<>();
        if (tokenVersion != null) claims.put(TOKEN_VERSION_CLAIM, tokenVersion);
        if (sessionId != null) claims.put(SESSION_ID_CLAIM, sessionId);
        if (mustChangePassword != null) claims.put(MUST_CHANGE_PASSWORD_CLAIM, mustChangePassword);
        Duration lifetime = minutes > 0 ? Duration.ofMinutes(minutes) : null;
        return generateToken(phone, role, claims, lifetime);
    }

    /**
     * @deprecated Use {@link #generateWorkerToken(String, String, Integer, Long, Boolean)} so tokens carry
     * DB-backed revocation claims (`tv`, `sid`, `mcp`). Retained for legacy unit tests without DB mocks.
     */
    @Deprecated
    public String generateWorkerToken(String phone, String role) {
        return generateWorkerToken(phone, role, null, null, null);
    }

    private String generateToken(String subject, String role, Map<String, Object> extraClaims) {
        return generateToken(subject, role, extraClaims, Duration.ofMinutes(appProperties.getJwtExpiryMinutes()));
    }

    private String generateToken(String subject, String role, Map<String, Object> extraClaims, Duration lifetime) {
        Instant now = Instant.now();
        var builder = Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(subject)
                .claim(ROLE_CLAIM, role)
                .issuedAt(Date.from(now));
        if (lifetime != null) {
            builder.expiration(Date.from(now.plus(lifetime)));
        }
        extraClaims.forEach(builder::claim);
        return builder.signWith(signingKey).compact();
    }

    /** Decoded token identity: subject (username for admin/mbmc, phone for patient/doctor/worker), role, doctorId, optional MBMC scope, and worker session claims. */
    public record DecodedToken(
            String subject,
            String role,
            Integer doctorId,
            String mbmcRole,
            Integer staffId,
            Integer facilityId,
            Integer orgUnitId,
            Integer tokenVersion,
            Long sessionId,
            Boolean mustChangePassword
    ) {
        public DecodedToken(String subject, String role, Integer doctorId) {
            this(subject, role, doctorId, null, null, null, null, null, null, null);
        }

        public DecodedToken(String subject, String role, Integer doctorId,
                            String mbmcRole, Integer staffId, Integer facilityId, Integer orgUnitId) {
            this(subject, role, doctorId, mbmcRole, staffId, facilityId, orgUnitId, null, null, null);
        }
    }

    /** Null if the token is missing, malformed, expired, or has an unrecognized role. */
    public DecodedToken decode(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(signingKey)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            String role = String.valueOf(claims.get(ROLE_CLAIM));
            if (!ADMIN_ROLE.equals(role) && !PATIENT_ROLE.equals(role) && !DOCTOR_ROLE.equals(role)
                    && !MBMC_STAFF_ROLE.equals(role) && !isWorkerRole(role)) {
                return null;
            }
            Integer doctorId = claims.get(DOCTOR_ID_CLAIM, Integer.class);
            String mbmcRole = claims.get(MBMC_ROLE_CLAIM, String.class);
            Integer staffId = claims.get(STAFF_ID_CLAIM, Integer.class);
            Integer facilityId = claims.get(FACILITY_ID_CLAIM, Integer.class);
            Integer orgUnitId = claims.get(ORG_UNIT_ID_CLAIM, Integer.class);
            Number tvNum = claims.get(TOKEN_VERSION_CLAIM, Number.class);
            Integer tokenVersion = tvNum != null ? tvNum.intValue() : null;
            Number sidNum = claims.get(SESSION_ID_CLAIM, Number.class);
            Long sessionId = sidNum != null ? sidNum.longValue() : null;
            Boolean mustChangePassword = claims.get(MUST_CHANGE_PASSWORD_CLAIM, Boolean.class);
            return new DecodedToken(
                    claims.getSubject(), role, doctorId, mbmcRole, staffId, facilityId, orgUnitId,
                    tokenVersion, sessionId, mustChangePassword);
        } catch (JwtException | IllegalArgumentException e) {
            return null;
        }
    }

    /** Back-compat convenience for existing admin-only call sites: subject if valid and ROLE_ADMIN, else null. */
    public String validateAndGetSubject(String token) {
        DecodedToken decoded = decode(token);
        return (decoded != null && ADMIN_ROLE.equals(decoded.role())) ? decoded.subject() : null;
    }
}
