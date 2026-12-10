package com.qdischarge.clinicqueue.asha.service;

import com.qdischarge.clinicqueue.asha.dto.AshaWorkerDto;
import com.qdischarge.clinicqueue.config.AppProperties;
import com.qdischarge.clinicqueue.security.JwtService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * ASHA / ANM / CHO Worker ID + Password authentication, BCrypt password hashing,
 * brute-force lockout, rotating refresh tokens, and supervisor-assisted password reset.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WorkerAuthService {

    private static final int MAX_FAILED_ATTEMPTS = 5;
    private static final int LOCKOUT_MINUTES = 15;
    private static final int DEFAULT_REFRESH_TOKEN_DAYS = 36500;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final NamedParameterJdbcTemplate jdbcTemplate;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final AppProperties appProperties;
    private final AshaWorkerService ashaWorkerService;
    private final ChoReferralService choReferralService;

    private final AtomicBoolean authSchemaReady = new AtomicBoolean(false);

    public void ensureAuthSchema() {
        if (authSchemaReady.get()) return;
        String[] ddl = {
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS employee_code VARCHAR(60)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS role VARCHAR(10)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(10) DEFAULT 'mr'",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS worker_id VARCHAR(40)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS password_hash VARCHAR(200)",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMP",
            "ALTER TABLE clinicqueue.asha_workers ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_asha_worker_id ON clinicqueue.asha_workers (UPPER(worker_id)) WHERE worker_id IS NOT NULL",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS worker_id VARCHAR(40)",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS password_hash VARCHAR(200)",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMP",
            "ALTER TABLE clinicqueue.cho_officers ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_cho_worker_id ON clinicqueue.cho_officers (UPPER(worker_id)) WHERE worker_id IS NOT NULL",
            "CREATE TABLE IF NOT EXISTS clinicqueue.worker_refresh_tokens (" +
                "id SERIAL PRIMARY KEY, token_hash VARCHAR(128) NOT NULL UNIQUE, worker_id VARCHAR(40) NOT NULL, " +
                "worker_phone VARCHAR(50) NOT NULL, role VARCHAR(20) NOT NULL, device_id VARCHAR(120), " +
                "expires_at TIMESTAMP NOT NULL, revoked_at TIMESTAMP, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            "CREATE INDEX IF NOT EXISTS idx_wrt_worker ON clinicqueue.worker_refresh_tokens (worker_id, revoked_at)",
            "CREATE TABLE IF NOT EXISTS clinicqueue.worker_password_resets (" +
                "id SERIAL PRIMARY KEY, worker_id VARCHAR(40) NOT NULL, worker_phone VARCHAR(50), role VARCHAR(20), " +
                "reason TEXT, status VARCHAR(30) NOT NULL DEFAULT 'PENDING', reset_by VARCHAR(60), " +
                "requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, resolved_at TIMESTAMP)"
        };
        boolean ok = true;
        for (String sql : ddl) {
            try {
                jdbcTemplate.getJdbcTemplate().execute(sql);
            } catch (Exception e) {
                ok = false;
                log.warn("Worker auth DDL notice: {}", e.getMessage());
            }
        }
        backfillMissingWorkerIds();
        if (appProperties.isDemoMode()) {
            seedDemoWorkerCredentials();
        }
        if (ok) authSchemaReady.set(true);
    }

    private void backfillMissingWorkerIds() {
        try {
            List<Map<String, Object>> missingAsha = jdbcTemplate.queryForList(
                    "SELECT id, phone, COALESCE(NULLIF(role, ''), 'ASHA') AS role, employee_code " +
                            "FROM clinicqueue.asha_workers WHERE worker_id IS NULL ORDER BY id",
                    new MapSqlParameterSource());
            for (Map<String, Object> row : missingAsha) {
                int id = ((Number) row.get("id")).intValue();
                String emp = row.get("employee_code") != null ? String.valueOf(row.get("employee_code")).trim() : "";
                String role = String.valueOf(row.get("role")).trim().toUpperCase(Locale.ROOT);
                String p10 = ChoReferralService.lastTenDigits(row.get("phone") != null ? String.valueOf(row.get("phone")) : "");
                String suffix = p10.length() >= 4 ? p10.substring(p10.length() - 4) : String.valueOf(id);
                String base = !emp.isEmpty() ? emp.toUpperCase(Locale.ROOT) : (role + "-" + suffix);
                Integer dup = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM clinicqueue.asha_workers WHERE UPPER(worker_id) = :wid",
                        new MapSqlParameterSource("wid", base), Integer.class);
                String wid = (dup != null && dup > 0) ? (base + "-" + id) : base;
                jdbcTemplate.update(
                        "UPDATE clinicqueue.asha_workers SET worker_id = :wid WHERE id = :id AND worker_id IS NULL",
                        new MapSqlParameterSource("wid", wid).addValue("id", id));
            }
            List<Map<String, Object>> missingCho = jdbcTemplate.queryForList(
                    "SELECT id, phone FROM clinicqueue.cho_officers WHERE worker_id IS NULL ORDER BY id",
                    new MapSqlParameterSource());
            for (Map<String, Object> row : missingCho) {
                int id = ((Number) row.get("id")).intValue();
                String p10 = ChoReferralService.lastTenDigits(row.get("phone") != null ? String.valueOf(row.get("phone")) : "");
                String suffix = p10.length() >= 4 ? p10.substring(p10.length() - 4) : String.valueOf(id);
                String base = "CHO-" + suffix;
                Integer dup = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM clinicqueue.cho_officers WHERE UPPER(worker_id) = :wid",
                        new MapSqlParameterSource("wid", base), Integer.class);
                String wid = (dup != null && dup > 0) ? (base + "-" + id) : base;
                jdbcTemplate.update(
                        "UPDATE clinicqueue.cho_officers SET worker_id = :wid WHERE id = :id AND worker_id IS NULL",
                        new MapSqlParameterSource("wid", wid).addValue("id", id));
            }
        } catch (Exception e) {
            log.warn("Worker ID backfill notice: {}", e.getMessage());
        }
    }

    private void seedDemoWorkerCredentials() {
        String demoSecret = System.getenv("DEMO_WORKER_PASSWORD");
        if (demoSecret == null || demoSecret.isBlank()) {
            demoSecret = "Asha@2026";
        }
        String[][] demoAccounts = {
            // workerId, phone, name, role, village, block, district, anmPhone
            {"CHO-2222", "+919876522222", "Dr. Ananya Verma", "CHO", "Bhayandar East UPHC", "Mira-Bhayandar Ward A", "Thane", ""},
            {"CHO-0001", "+919820100001", "Dr. Snehal Patil", "CHO", "Mira Road East UPHC", "Mira-Bhayandar Ward B", "Thane", ""},
            {"ANM-3211", "+919876543211", "Rekha Sharma", "ANM", "Kanakia Park Sub-Centre", "Mira-Bhayandar Ward A", "Thane", "+919876522222"},
            {"ANM-0011", "+919820100011", "Sushma Pawar", "ANM", "Golden Nest Sub-Centre", "Mira-Bhayandar Ward B", "Thane", "+919820100001"},
            {"ASHA-3210", "+919876543210", "Sunita Devi", "ASHA", "Mira Road East", "Mira-Bhayandar Ward A", "Thane", "+919876543211"},
            {"ASHA-3209", "+919876543209", "Kavita Shinde", "ASHA", "Bhayandar East", "Mira-Bhayandar Ward A", "Thane", "+919876543211"},
            {"ASHA-4101", "+919876544101", "Geeta Yadav", "ASHA", "Bhayandar West", "Mira-Bhayandar Ward A", "Thane", "+919876543211"}
        };
        String encoded = passwordEncoder.encode(demoSecret);
        for (String[] row : demoAccounts) {
            try {
                String p10 = ChoReferralService.lastTenDigits(row[1]);
                if ("CHO".equals(row[3])) {
                    List<Integer> existing = jdbcTemplate.queryForList(
                            "SELECT id FROM clinicqueue.cho_officers WHERE phone = :phone OR RIGHT(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = :p10 OR UPPER(worker_id) = :wid LIMIT 1",
                            new MapSqlParameterSource("phone", row[1]).addValue("p10", p10).addValue("wid", row[0]),
                            Integer.class);
                    if (!existing.isEmpty()) {
                        jdbcTemplate.update(
                                "UPDATE clinicqueue.cho_officers SET worker_id = COALESCE(worker_id, :wid), password_hash = COALESCE(password_hash, :hash) WHERE id = :id",
                                new MapSqlParameterSource("wid", row[0]).addValue("hash", encoded).addValue("id", existing.get(0)));
                    } else {
                        jdbcTemplate.update(
                                "INSERT INTO clinicqueue.cho_officers (phone, name, block_name, district_name, is_active, worker_id, password_hash, must_change_password) " +
                                        "VALUES (:phone, :name, :block, :district, TRUE, :wid, :hash, FALSE)",
                                new MapSqlParameterSource("phone", row[1]).addValue("name", row[2])
                                        .addValue("block", row[5]).addValue("district", row[6])
                                        .addValue("wid", row[0]).addValue("hash", encoded));
                    }
                } else {
                    List<Integer> existing = jdbcTemplate.queryForList(
                            "SELECT id FROM clinicqueue.asha_workers WHERE phone = :phone OR RIGHT(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = :p10 OR UPPER(worker_id) = :wid LIMIT 1",
                            new MapSqlParameterSource("phone", row[1]).addValue("p10", p10).addValue("wid", row[0]),
                            Integer.class);
                    if (!existing.isEmpty()) {
                        jdbcTemplate.update(
                                "UPDATE clinicqueue.asha_workers SET worker_id = COALESCE(worker_id, :wid), password_hash = COALESCE(password_hash, :hash) WHERE id = :id",
                                new MapSqlParameterSource("wid", row[0]).addValue("hash", encoded).addValue("id", existing.get(0)));
                    } else {
                        jdbcTemplate.update(
                                "INSERT INTO clinicqueue.asha_workers (phone, name, village_name, block_name, district_name, anm_phone, preferred_language, role, is_active, worker_id, password_hash, must_change_password) " +
                                        "VALUES (:phone, :name, :village, :block, :district, :anm, 'mr', :role, TRUE, :wid, :hash, FALSE)",
                                new MapSqlParameterSource("phone", row[1]).addValue("name", row[2])
                                        .addValue("village", row[4]).addValue("block", row[5]).addValue("district", row[6])
                                        .addValue("anm", row[7]).addValue("role", row[3])
                                        .addValue("wid", row[0]).addValue("hash", encoded));
                    }
                }
            } catch (Exception e) {
                log.warn("Demo worker credential seed notice for {}: {}", row[0], e.getMessage());
            }
        }
    }

    public static String normalizeWorkerId(String raw) {
        return raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
    }

    public String generateUniqueWorkerId(String role, String phone) {
        ensureAuthSchema();
        String prefix = "ANM".equalsIgnoreCase(role) ? "ANM" : "ASHA";
        String p10 = ChoReferralService.lastTenDigits(phone);
        String suffix = p10.length() >= 4 ? p10.substring(p10.length() - 4) : String.format("%04d", RANDOM.nextInt(10000));
        String candidate = prefix + "-" + suffix;
        Integer exists = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM clinicqueue.asha_workers WHERE UPPER(worker_id) = :wid",
                new MapSqlParameterSource("wid", candidate), Integer.class);
        if (exists != null && exists > 0) {
            candidate = prefix + "-" + suffix + "-" + String.format("%02d", RANDOM.nextInt(100));
        }
        return candidate;
    }

    public String generateTemporaryPassword() {
        String chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#";
        StringBuilder sb = new StringBuilder(10);
        for (int i = 0; i < 10; i++) {
            sb.append(chars.charAt(RANDOM.nextInt(chars.length())));
        }
        return sb.toString();
    }

    public record SessionValidationResult(boolean valid, boolean mustChangePassword, String reason) {
        public static SessionValidationResult ok(boolean mustChangePassword) {
            return new SessionValidationResult(true, mustChangePassword, null);
        }

        public static SessionValidationResult invalid(String reason) {
            return new SessionValidationResult(false, false, reason);
        }
    }

    private record WorkerAuthRow(
            String tableName,
            int id,
            String workerId,
            String phone,
            String role,
            String passwordHash,
            boolean isActive,
            boolean mustChangePassword,
            int failedAttempts,
            Timestamp lockedUntil,
            Timestamp passwordUpdatedAt,
            int tokenVersion
    ) {}

    private static int readTokenVersion(java.sql.ResultSet rs) throws java.sql.SQLException {
        Object raw = rs.getObject("token_version");
        if (raw instanceof Number n && n.intValue() > 0) {
            return n.intValue();
        }
        int v = rs.getInt("token_version");
        return v > 0 ? v : 1;
    }

    private Optional<WorkerAuthRow> findByWorkerId(String workerId) {
        String wid = normalizeWorkerId(workerId);
        if (wid.isEmpty()) return Optional.empty();
        List<WorkerAuthRow> choRows = jdbcTemplate.query(
                "SELECT id, worker_id, phone, password_hash, COALESCE(is_active, TRUE) AS is_active, " +
                        "COALESCE(must_change_password, FALSE) AS must_change_password, " +
                        "COALESCE(failed_login_attempts, 0) AS failed_login_attempts, locked_until, password_updated_at, " +
                        "COALESCE(token_version, 1) AS token_version " +
                        "FROM clinicqueue.cho_officers WHERE UPPER(worker_id) = :wid LIMIT 1",
                new MapSqlParameterSource("wid", wid),
                (rs, rn) -> new WorkerAuthRow(
                        "cho_officers",
                        rs.getInt("id"),
                        rs.getString("worker_id"),
                        rs.getString("phone"),
                        JwtService.CHO_ROLE,
                        rs.getString("password_hash"),
                        rs.getBoolean("is_active"),
                        rs.getBoolean("must_change_password"),
                        rs.getInt("failed_login_attempts"),
                        rs.getTimestamp("locked_until"),
                        rs.getTimestamp("password_updated_at"),
                        readTokenVersion(rs)));
        if (!choRows.isEmpty()) return Optional.of(choRows.get(0));

        List<WorkerAuthRow> workerRows = jdbcTemplate.query(
                "SELECT id, worker_id, phone, UPPER(COALESCE(role, 'ASHA')) AS role, password_hash, " +
                        "COALESCE(is_active, TRUE) AS is_active, " +
                        "COALESCE(must_change_password, FALSE) AS must_change_password, " +
                        "COALESCE(failed_login_attempts, 0) AS failed_login_attempts, locked_until, password_updated_at, " +
                        "COALESCE(token_version, 1) AS token_version " +
                        "FROM clinicqueue.asha_workers WHERE UPPER(worker_id) = :wid OR UPPER(COALESCE(employee_code, '')) = :wid LIMIT 1",
                new MapSqlParameterSource("wid", wid),
                (rs, rn) -> {
                    String r = rs.getString("role");
                    String normRole = JwtService.ANM_ROLE.equals(r) ? JwtService.ANM_ROLE : JwtService.ASHA_ROLE;
                    return new WorkerAuthRow(
                            "asha_workers",
                            rs.getInt("id"),
                            rs.getString("worker_id"),
                            rs.getString("phone"),
                            normRole,
                            rs.getString("password_hash"),
                            rs.getBoolean("is_active"),
                            rs.getBoolean("must_change_password"),
                            rs.getInt("failed_login_attempts"),
                            rs.getTimestamp("locked_until"),
                            rs.getTimestamp("password_updated_at"),
                            readTokenVersion(rs));
                });
        return workerRows.isEmpty() ? Optional.empty() : Optional.of(workerRows.get(0));
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Map<String, Object> login(String rawWorkerId, String rawPassword, String deviceId) {
        ensureAuthSchema();
        String wid = normalizeWorkerId(rawWorkerId);
        if (wid.isEmpty() || rawPassword == null || rawPassword.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Worker ID and password are required.");
        }

        Optional<WorkerAuthRow> rowOpt = findByWorkerId(wid);
        if (rowOpt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid Worker ID or password.");
        }

        WorkerAuthRow row = rowOpt.get();
        if (!row.isActive()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This account is inactive. Please contact your supervisor.");
        }

        if (row.lockedUntil() != null && row.lockedUntil().toInstant().isAfter(Instant.now())) {
            long minsLeft = Math.max(1, ChronoUnit.MINUTES.between(Instant.now(), row.lockedUntil().toInstant()) + 1);
            throw new ResponseStatusException(HttpStatus.LOCKED,
                    "Too many failed login attempts. Try again in " + minsLeft + " minute(s).");
        }

        if (row.passwordHash() == null || !passwordEncoder.matches(rawPassword, row.passwordHash())) {
            int nextAttempts = row.failedAttempts() + 1;
            Timestamp nextLock = nextAttempts >= MAX_FAILED_ATTEMPTS
                    ? Timestamp.from(Instant.now().plus(LOCKOUT_MINUTES, ChronoUnit.MINUTES))
                    : null;
            jdbcTemplate.update(
                    "UPDATE clinicqueue." + row.tableName() + " SET failed_login_attempts = :att, locked_until = :lock WHERE id = :id",
                    new MapSqlParameterSource("att", nextAttempts).addValue("lock", nextLock).addValue("id", row.id()));
            if (nextLock != null) {
                throw new ResponseStatusException(HttpStatus.LOCKED,
                        "Too many failed login attempts. Account temporarily locked for " + LOCKOUT_MINUTES + " minutes.");
            }
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid Worker ID or password.");
        }

        // Successful login: reset counters and issue JWT + rotating refresh token
        jdbcTemplate.update(
                "UPDATE clinicqueue." + row.tableName() + " SET failed_login_attempts = 0, locked_until = NULL WHERE id = :id",
                new MapSqlParameterSource("id", row.id()));

        return buildAuthSuccessResponse(row, deviceId);
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Map<String, Object> refresh(String rawRefreshToken, String deviceId) {
        ensureAuthSchema();
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Refresh token is required.");
        }
        String hash = sha256(rawRefreshToken.trim());
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT id, worker_id, worker_phone, role, device_id, expires_at, revoked_at, created_at " +
                        "FROM clinicqueue.worker_refresh_tokens WHERE token_hash = :h LIMIT 1",
                new MapSqlParameterSource("h", hash));
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Session expired. Please log in again.");
        }
        Map<String, Object> tok = rows.get(0);
        if (tok.get("revoked_at") != null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Session revoked. Please log in again.");
        }
        Timestamp expiresAt = (Timestamp) tok.get("expires_at");
        if (expiresAt == null || expiresAt.toInstant().isBefore(Instant.now())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Session expired. Please log in again.");
        }

        String boundDevice = tok.get("device_id") != null ? String.valueOf(tok.get("device_id")).trim() : null;
        if (boundDevice != null && !boundDevice.isEmpty()) {
            String presentedDevice = deviceId != null ? deviceId.trim() : "";
            if (!boundDevice.equals(presentedDevice)) {
                log.warn("Refresh token device mismatch for workerId={}; revoking token.", tok.get("worker_id"));
                jdbcTemplate.update(
                        "UPDATE clinicqueue.worker_refresh_tokens SET revoked_at = NOW() WHERE id = :id",
                        new MapSqlParameterSource("id", tok.get("id")));
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,
                        "Session is bound to another device. Please sign in again.");
            }
        }

        String wid = String.valueOf(tok.get("worker_id"));
        Optional<WorkerAuthRow> workerOpt = findByWorkerId(wid);
        if (workerOpt.isEmpty() || !workerOpt.get().isActive()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This account is inactive. Please contact your supervisor.");
        }
        WorkerAuthRow worker = workerOpt.get();
        Timestamp tokCreatedAt = (Timestamp) tok.get("created_at");
        if (worker.passwordUpdatedAt() != null && tokCreatedAt != null
                && worker.passwordUpdatedAt().toInstant().isAfter(tokCreatedAt.toInstant())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Password was updated. Please log in again.");
        }

        // Rotate: revoke old token immediately
        jdbcTemplate.update(
                "UPDATE clinicqueue.worker_refresh_tokens SET revoked_at = NOW() WHERE id = :id",
                new MapSqlParameterSource("id", tok.get("id")));

        String effectiveDevice = (deviceId != null && !deviceId.isBlank())
                ? deviceId.trim()
                : boundDevice;
        return buildAuthSuccessResponse(worker, effectiveDevice);
    }

    @Transactional
    public Map<String, Object> changePassword(String phoneOrSubject, String currentPassword, String newPassword, String deviceId) {
        ensureAuthSchema();
        if (newPassword == null || newPassword.length() < 8) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "New password must be at least 8 characters long.");
        }
        if (newPassword.equals(currentPassword)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "New password must differ from current password.");
        }

        String p10 = ChoReferralService.lastTenDigits(phoneOrSubject);
        Optional<WorkerAuthRow> rowOpt = findByPhone10(p10);
        if (rowOpt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Worker account not found.");
        }
        WorkerAuthRow row = rowOpt.get();
        if (currentPassword == null || row.passwordHash() == null || !passwordEncoder.matches(currentPassword, row.passwordHash())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Current password is incorrect.");
        }

        String newHash = passwordEncoder.encode(newPassword);
        jdbcTemplate.update(
                "UPDATE clinicqueue." + row.tableName() + " SET password_hash = :hash, must_change_password = FALSE, " +
                        "failed_login_attempts = 0, locked_until = NULL, password_updated_at = NOW(), " +
                        "token_version = COALESCE(token_version, 1) + 1 WHERE id = :id",
                new MapSqlParameterSource("hash", newHash).addValue("id", row.id()));

        revokeAllRefreshTokens(row.workerId());
        int nextVersion = (row.tokenVersion() > 0 ? row.tokenVersion() : 1) + 1;
        WorkerAuthRow updated = new WorkerAuthRow(
                row.tableName(), row.id(), row.workerId(), row.phone(), row.role(), newHash,
                row.isActive(), false, 0, null, Timestamp.from(Instant.now()), nextVersion);
        return buildAuthSuccessResponse(updated, deviceId);
    }

    @Transactional
    public void requestPasswordReset(String rawWorkerId, String reason) {
        ensureAuthSchema();
        String wid = normalizeWorkerId(rawWorkerId);
        if (wid.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Worker ID is required.");
        }
        Optional<WorkerAuthRow> rowOpt = findByWorkerId(wid);
        String phone = rowOpt.map(WorkerAuthRow::phone).orElse(null);
        String role = rowOpt.map(WorkerAuthRow::role).orElse(null);
        jdbcTemplate.update(
                "INSERT INTO clinicqueue.worker_password_resets (worker_id, worker_phone, role, reason, status) " +
                        "VALUES (:wid, :phone, :role, :reason, 'PENDING')",
                new MapSqlParameterSource("wid", wid).addValue("phone", phone)
                        .addValue("role", role).addValue("reason", reason != null ? reason.trim() : null));
    }

    @Transactional
    public Map<String, Object> adminResetPassword(String targetWorkerId, String optionalTempPassword, String callerRole, String callerPhone) {
        return supervisorResetPassword(targetWorkerId, optionalTempPassword, callerRole, callerPhone);
    }

    @Transactional
    public Map<String, Object> supervisorResetPassword(String targetWorkerId, String optionalTempPassword, String callerRole, String callerPhone) {
        ensureAuthSchema();
        Optional<WorkerAuthRow> rowOpt = findByWorkerId(targetWorkerId);
        if (rowOpt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Worker ID not found.");
        }
        WorkerAuthRow row = rowOpt.get();
        if (JwtService.CHO_ROLE.equals(callerRole) && "asha_workers".equals(row.tableName())) {
            if (!choReferralService.isAshaInSector(callerPhone, row.phone())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Worker outside CHO sector.");
            }
        }
        String temp = (optionalTempPassword != null && optionalTempPassword.trim().length() >= 8)
                ? optionalTempPassword.trim()
                : generateTemporaryPassword();
        String hash = passwordEncoder.encode(temp);

        jdbcTemplate.update(
                "UPDATE clinicqueue." + row.tableName() + " SET password_hash = :hash, must_change_password = TRUE, " +
                        "failed_login_attempts = 0, locked_until = NULL, password_updated_at = NOW(), " +
                        "token_version = COALESCE(token_version, 1) + 1 WHERE id = :id",
                new MapSqlParameterSource("hash", hash).addValue("id", row.id()));
        jdbcTemplate.update(
                "UPDATE clinicqueue.worker_password_resets SET status = 'RESOLVED', reset_by = :by, resolved_at = NOW() " +
                        "WHERE UPPER(worker_id) = :wid AND status = 'PENDING'",
                new MapSqlParameterSource("by", callerPhone != null ? callerPhone : callerRole).addValue("wid", normalizeWorkerId(targetWorkerId)));
        revokeAllRefreshTokens(row.workerId());

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("success", true);
        res.put("workerId", row.workerId());
        res.put("temporaryPassword", temp);
        res.put("mustChangePassword", true);
        return res;
    }

    @Transactional
    public void deactivateWorker(String workerIdOrPhone) {
        ensureAuthSchema();
        Optional<WorkerAuthRow> rowOpt = findByWorkerId(workerIdOrPhone);
        if (rowOpt.isEmpty()) {
            rowOpt = findByPhone10(ChoReferralService.lastTenDigits(workerIdOrPhone));
        }
        if (rowOpt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Worker account not found.");
        }
        WorkerAuthRow row = rowOpt.get();
        jdbcTemplate.update(
                "UPDATE clinicqueue." + row.tableName() + " SET is_active = FALSE, " +
                        "token_version = COALESCE(token_version, 1) + 1 WHERE id = :id",
                new MapSqlParameterSource("id", row.id()));
        revokeAllRefreshTokens(row.workerId());
    }

    public void logout(String rawRefreshToken) {
        logout(rawRefreshToken, null);
    }

    @Transactional
    public void logout(String rawRefreshToken, String authenticatedSubject) {
        boolean hasRefresh = rawRefreshToken != null && !rawRefreshToken.isBlank();
        boolean hasSubject = authenticatedSubject != null && !authenticatedSubject.isBlank();
        if (!hasRefresh && !hasSubject) return;
        ensureAuthSchema();

        boolean bumpedFromToken = false;
        if (hasRefresh) {
            String tokenHash = sha256(rawRefreshToken.trim());
            List<Map<String, Object>> tokRows = jdbcTemplate.queryForList(
                    "SELECT worker_id, worker_phone, role FROM clinicqueue.worker_refresh_tokens WHERE token_hash = :h LIMIT 1",
                    new MapSqlParameterSource("h", tokenHash));
            jdbcTemplate.update(
                    "UPDATE clinicqueue.worker_refresh_tokens SET revoked_at = NOW() WHERE token_hash = :h",
                    new MapSqlParameterSource("h", tokenHash));
            if (!tokRows.isEmpty()) {
                Object widObj = tokRows.get(0).get("worker_id");
                Optional<WorkerAuthRow> workerOpt = widObj != null
                        ? findByWorkerId(String.valueOf(widObj))
                        : Optional.empty();
                if (workerOpt.isEmpty() && tokRows.get(0).get("worker_phone") != null) {
                    String p10 = ChoReferralService.lastTenDigits(String.valueOf(tokRows.get(0).get("worker_phone")));
                    String tokRole = tokRows.get(0).get("role") != null ? String.valueOf(tokRows.get(0).get("role")) : null;
                    workerOpt = findByPhoneAndRole(p10, tokRole);
                }
                if (workerOpt.isPresent()) {
                    bumpTokenVersion(workerOpt.get());
                    bumpedFromToken = true;
                }
            }
        }

        if (!bumpedFromToken && hasSubject) {
            String p10 = ChoReferralService.lastTenDigits(authenticatedSubject);
            findByPhone10(p10).ifPresent(row -> {
                revokeAllRefreshTokens(row.workerId());
                bumpTokenVersion(row);
            });
        }
    }

    public SessionValidationResult validateSession(JwtService.DecodedToken decoded) {
        if (decoded == null || decoded.subject() == null || !JwtService.isWorkerRole(decoded.role())) {
            return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
        }
        try {
            String p10 = ChoReferralService.lastTenDigits(decoded.subject());
            Optional<WorkerAuthRow> workerOpt = findByPhoneAndRole(p10, decoded.role());
            if (workerOpt.isEmpty()) {
                return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
            }
            WorkerAuthRow worker = workerOpt.get();
            if (!worker.isActive()) {
                return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
            }
            int currentVersion = worker.tokenVersion() > 0 ? worker.tokenVersion() : 1;
            if (decoded.tokenVersion() == null || decoded.tokenVersion().intValue() != currentVersion) {
                return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
            }
            if (decoded.sessionId() != null) {
                List<Map<String, Object>> sessions = jdbcTemplate.queryForList(
                        "SELECT revoked_at, expires_at FROM clinicqueue.worker_refresh_tokens WHERE id = :sid LIMIT 1",
                        new MapSqlParameterSource("sid", decoded.sessionId()));
                if (sessions.isEmpty()) {
                    return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
                }
                Map<String, Object> session = sessions.get(0);
                if (session.get("revoked_at") != null) {
                    return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
                }
                Object expObj = session.get("expires_at");
                if (expObj instanceof Timestamp expTs && expTs.toInstant().isBefore(Instant.now())) {
                    return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
                }
            }
            boolean mcp = worker.mustChangePassword() || Boolean.TRUE.equals(decoded.mustChangePassword());
            return SessionValidationResult.ok(mcp);
        } catch (Exception e) {
            log.warn("Worker session validation error (failing closed): {}", e.getMessage());
            return SessionValidationResult.invalid("Session has expired or been revoked. Please sign in again.");
        }
    }

    private void bumpTokenVersion(WorkerAuthRow row) {
        jdbcTemplate.update(
                "UPDATE clinicqueue." + row.tableName() + " SET token_version = COALESCE(token_version, 1) + 1 WHERE id = :id",
                new MapSqlParameterSource("id", row.id()));
    }

    private Optional<WorkerAuthRow> findByPhoneAndRole(String p10, String role) {
        if (p10 == null || p10.length() != 10) return Optional.empty();
        if (JwtService.ASHA_ROLE.equals(role) || JwtService.ANM_ROLE.equals(role)) {
            Optional<WorkerAuthRow> worker = findAshaByPhone10(p10);
            if (worker.isPresent()) return worker;
            return findChoByPhone10(p10);
        }
        return findByPhone10(p10);
    }

    private Optional<WorkerAuthRow> findChoByPhone10(String p10) {
        String d10 = "RIGHT(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10)";
        List<WorkerAuthRow> choRows = jdbcTemplate.query(
                "SELECT id, worker_id, phone, password_hash, COALESCE(is_active, TRUE) AS is_active, " +
                        "COALESCE(must_change_password, FALSE) AS must_change_password, " +
                        "COALESCE(failed_login_attempts, 0) AS failed_login_attempts, locked_until, password_updated_at, " +
                        "COALESCE(token_version, 1) AS token_version " +
                        "FROM clinicqueue.cho_officers WHERE " + d10 + " = :p LIMIT 1",
                new MapSqlParameterSource("p", p10),
                (rs, rn) -> new WorkerAuthRow(
                        "cho_officers", rs.getInt("id"), rs.getString("worker_id"), rs.getString("phone"),
                        JwtService.CHO_ROLE, rs.getString("password_hash"), rs.getBoolean("is_active"),
                        rs.getBoolean("must_change_password"), rs.getInt("failed_login_attempts"),
                        rs.getTimestamp("locked_until"), rs.getTimestamp("password_updated_at"),
                        readTokenVersion(rs)));
        return choRows.isEmpty() ? Optional.empty() : Optional.of(choRows.get(0));
    }

    private Optional<WorkerAuthRow> findAshaByPhone10(String p10) {
        String d10 = "RIGHT(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10)";
        List<WorkerAuthRow> workerRows = jdbcTemplate.query(
                "SELECT id, worker_id, phone, UPPER(COALESCE(role, 'ASHA')) AS role, password_hash, " +
                        "COALESCE(is_active, TRUE) AS is_active, " +
                        "COALESCE(must_change_password, FALSE) AS must_change_password, " +
                        "COALESCE(failed_login_attempts, 0) AS failed_login_attempts, locked_until, password_updated_at, " +
                        "COALESCE(token_version, 1) AS token_version " +
                        "FROM clinicqueue.asha_workers WHERE " + d10 + " = :p LIMIT 1",
                new MapSqlParameterSource("p", p10),
                (rs, rn) -> new WorkerAuthRow(
                        "asha_workers", rs.getInt("id"), rs.getString("worker_id"), rs.getString("phone"),
                        JwtService.ANM_ROLE.equals(rs.getString("role")) ? JwtService.ANM_ROLE : JwtService.ASHA_ROLE,
                        rs.getString("password_hash"), rs.getBoolean("is_active"),
                        rs.getBoolean("must_change_password"), rs.getInt("failed_login_attempts"),
                        rs.getTimestamp("locked_until"), rs.getTimestamp("password_updated_at"),
                        readTokenVersion(rs)));
        return workerRows.isEmpty() ? Optional.empty() : Optional.of(workerRows.get(0));
    }

    private Optional<WorkerAuthRow> findByPhone10(String p10) {
        if (p10 == null || p10.length() != 10) return Optional.empty();
        Optional<WorkerAuthRow> cho = findChoByPhone10(p10);
        if (cho.isPresent()) return cho;
        return findAshaByPhone10(p10);
    }

    private void revokeAllRefreshTokens(String workerId) {
        if (workerId == null) return;
        jdbcTemplate.update(
                "UPDATE clinicqueue.worker_refresh_tokens SET revoked_at = NOW() WHERE UPPER(worker_id) = :wid AND revoked_at IS NULL",
                new MapSqlParameterSource("wid", normalizeWorkerId(workerId)));
    }

    private Map<String, Object> buildAuthSuccessResponse(WorkerAuthRow row, String deviceId) {
        String normPhone = com.qdischarge.clinicqueue.util.PhoneNormalizer.normalize(row.phone());
        if (normPhone.isEmpty()) normPhone = row.phone();

        byte[] rawBytes = new byte[48];
        RANDOM.nextBytes(rawBytes);
        String refreshToken = Base64.getUrlEncoder().withoutPadding().encodeToString(rawBytes);
        String tokenHash = sha256(refreshToken);
        int refreshDays = appProperties.getWorkerRefreshTokenDays() > 0
                ? appProperties.getWorkerRefreshTokenDays()
                : DEFAULT_REFRESH_TOKEN_DAYS;
        Instant refreshExpiry = Instant.now().plus(refreshDays, ChronoUnit.DAYS);

        String normalizedDeviceId = (deviceId != null && !deviceId.isBlank()) ? deviceId.trim() : null;

        jdbcTemplate.update(
                "INSERT INTO clinicqueue.worker_refresh_tokens (token_hash, worker_id, worker_phone, role, device_id, expires_at) " +
                        "VALUES (:th, :wid, :phone, :role, :did, :exp)",
                new MapSqlParameterSource("th", tokenHash)
                        .addValue("wid", row.workerId())
                        .addValue("phone", normPhone)
                        .addValue("role", row.role())
                        .addValue("did", normalizedDeviceId)
                        .addValue("exp", Timestamp.from(refreshExpiry)));

        Long sessionId = null;
        try {
            List<Long> ids = jdbcTemplate.queryForList(
                    "SELECT id FROM clinicqueue.worker_refresh_tokens WHERE token_hash = :th LIMIT 1",
                    new MapSqlParameterSource("th", tokenHash),
                    Long.class);
            if (!ids.isEmpty()) {
                sessionId = ids.get(0);
            }
        } catch (Exception ignored) {
            // Mocked JdbcTemplate in unit tests without session ID lookup stubbing
        }

        int tokenVersion = row.tokenVersion() > 0 ? row.tokenVersion() : 1;
        String accessToken = jwtService.generateWorkerToken(
                normPhone, row.role(), tokenVersion, sessionId, row.mustChangePassword());

        Optional<AshaWorkerDto> profileOpt = ashaWorkerService.getProfileForMe(normPhone, row.role());
        profileOpt.ifPresent(p -> {
            p.setWorkerId(row.workerId());
            p.setMustChangePassword(row.mustChangePassword());
        });

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("workerId", row.workerId());
        body.put("role", row.role());
        body.put("token", accessToken);
        body.put("refreshToken", refreshToken);
        body.put("refreshExpiresAt", refreshExpiry.toString());
        body.put("mustChangePassword", row.mustChangePassword());
        body.put("tokenVersion", tokenVersion);
        if (sessionId != null) {
            body.put("sessionId", sessionId);
        }
        profileOpt.ifPresent(p -> body.put("profile", p));
        return body;
    }

    private static String sha256(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
