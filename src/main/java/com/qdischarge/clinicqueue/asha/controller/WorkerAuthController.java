package com.qdischarge.clinicqueue.asha.controller;

import com.qdischarge.clinicqueue.asha.service.WorkerAuthService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * ASHA / ANM / CHO Worker ID + Password authentication endpoints.
 * Mobile OTP is no longer used for routine field-worker login.
 */
@RestController
@RequestMapping("/api/auth/worker")
@RequiredArgsConstructor
public class WorkerAuthController {

    private final WorkerAuthService workerAuthService;
    private final CurrentUser currentUser;

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody Map<String, String> body) {
        workerAuthService.ensureAuthSchema();
        String workerId = body != null ? body.get("workerId") : null;
        String password = body != null ? body.get("password") : null;
        String deviceId = body != null ? body.get("deviceId") : null;
        return ResponseEntity.ok(workerAuthService.login(workerId, password, deviceId));
    }

    @PostMapping("/refresh")
    public ResponseEntity<Map<String, Object>> refresh(@RequestBody Map<String, String> body) {
        workerAuthService.ensureAuthSchema();
        String refreshToken = body != null ? body.get("refreshToken") : null;
        String deviceId = body != null ? body.get("deviceId") : null;
        return ResponseEntity.ok(workerAuthService.refresh(refreshToken, deviceId));
    }

    @PostMapping("/change-password")
    public ResponseEntity<Map<String, Object>> changePassword(@RequestBody Map<String, String> body) {
        workerAuthService.ensureAuthSchema();
        String phone = currentUser.requireAshaPhone();
        String currentPassword = body != null ? body.get("currentPassword") : null;
        String newPassword = body != null ? body.get("newPassword") : null;
        String deviceId = body != null ? body.get("deviceId") : null;
        return ResponseEntity.ok(workerAuthService.changePassword(phone, currentPassword, newPassword, deviceId));
    }

    @PostMapping("/forgot-password")
    public ResponseEntity<Map<String, Object>> forgotPassword(@RequestBody Map<String, String> body) {
        workerAuthService.ensureAuthSchema();
        String workerId = body != null ? body.get("workerId") : null;
        String reason = body != null ? body.get("reason") : null;
        workerAuthService.requestPasswordReset(workerId, reason);
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("success", true);
        res.put("message", "Password reset request recorded. Please contact your CHO or supervisor to issue a temporary password.");
        return ResponseEntity.ok(res);
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String, Object>> logout(@RequestBody(required = false) Map<String, String> body) {
        workerAuthService.ensureAuthSchema();
        String refreshToken = body != null ? body.get("refreshToken") : null;
        JwtService.DecodedToken caller = currentUser.get();
        String callerSubject = (caller != null && JwtService.isWorkerRole(caller.role())) ? caller.subject() : null;
        workerAuthService.logout(refreshToken, callerSubject);
        return ResponseEntity.ok(Map.of("success", true));
    }
}
