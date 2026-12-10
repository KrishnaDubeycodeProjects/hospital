package com.qdischarge.clinicqueue.controller;

import com.qdischarge.clinicqueue.dto.OtpSendRequest;
import com.qdischarge.clinicqueue.dto.OtpVerifyRequest;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.service.OtpService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Public, rate-limited (see RateLimitFilter) phone-number OTP endpoints.
 * A verified phone stays "recently verified" for app.otp-ttl-minutes, which
 * QueueManagerService checks when app.otp-required-for-registration=true.
 *
 * A successful /verify issues a ROLE_PATIENT JWT (subject = the phone
 * number) strictly for patient self-service endpoints (GET/POST /api/patients/**).
 * Routine field-worker (ASHA/ANM/CHO) login via mobile OTP is disabled;
 * workers authenticate with Worker ID + password via /api/auth/worker/login.
 */
@RestController
@RequestMapping("/api/auth/otp")
@RequiredArgsConstructor
public class OtpController {

    private final OtpService otpService;
    private final JwtService jwtService;

    @PostMapping("/send")
    public ResponseEntity<Map<String, Object>> send(@Valid @RequestBody OtpSendRequest request) {
        OtpService.OtpResult result = otpService.sendOtp(request.phone());
        Map<String, Object> body = body(result.success(), result.message());
        // Designated test numbers only: tell the client the fixed test code so it can display it.
        // Real numbers never get their code in the response.
        if (result.success() && otpService.isTestPhone(request.phone())) {
            body.put("testAccount", true);
            body.put("testOtp", OtpService.TEST_OTP);
        }
        return ResponseEntity.status(result.success() ? 200 : 502).body(body);
    }


    @PostMapping("/verify")
    public ResponseEntity<Map<String, Object>> verify(@Valid @RequestBody OtpVerifyRequest request) {
        String purpose = request.purpose() != null ? request.purpose().trim() : "";
        if ("WORKER".equalsIgnoreCase(purpose)) {
            return ResponseEntity.status(403).body(body(false,
                    "Worker login via mobile OTP is disabled. Please sign in with your Worker ID and password."));
        }
        if (!purpose.isEmpty() && !JwtService.PATIENT_ROLE.equalsIgnoreCase(purpose)) {
            return ResponseEntity.badRequest().body(body(false, "Unsupported OTP verification purpose."));
        }

        OtpService.OtpResult result = otpService.verifyOtp(request.phone(), request.code());
        Map<String, Object> body = body(result.success(), result.message());
        if (result.success()) {
            body.put("token", jwtService.generatePatientToken(request.phone()));
            body.put("role", JwtService.PATIENT_ROLE);
        }
        return ResponseEntity.status(result.success() ? 200 : 400).body(body);
    }

    private Map<String, Object> body(boolean success, String message) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("success", success);
        m.put("message", message);
        return m;
    }
}
