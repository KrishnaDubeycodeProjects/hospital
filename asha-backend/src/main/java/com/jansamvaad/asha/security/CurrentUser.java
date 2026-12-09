package com.jansamvaad.asha.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

/**
 * Helper to extract the current authenticated field-worker's identity from SecurityContext.
 * Only verified worker tokens (ASHA / ANM / CHO) or an authenticated ADMIN selecting a worker
 * are trusted. Never falls back to a default phone or PATIENT/DOCTOR roles.
 */
@Component
public class CurrentUser {

    public JwtService.DecodedToken get() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getDetails() instanceof JwtService.DecodedToken decoded)) {
            return null;
        }
        return decoded;
    }

    public boolean isAdmin() {
        JwtService.DecodedToken decoded = get();
        return decoded != null && JwtService.ADMIN_ROLE.equals(decoded.role());
    }

    public static boolean isWorkerRole(String role) {
        return JwtService.ASHA_ROLE.equals(role)
                || JwtService.ANM_ROLE.equals(role)
                || JwtService.CHO_ROLE.equals(role);
    }

    /**
     * Returns the verified phone/subject for ASHA, ANM, or CHO workers (or ADMIN-selected worker).
     * Returns null when unauthenticated or when caller holds a non-worker role (e.g. PATIENT/DOCTOR).
     */
    public String getAshaPhone() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        JwtService.DecodedToken decoded = get();
        if (auth == null || decoded == null) {
            return null;
        }
        String role = decoded.role();
        if (isWorkerRole(role)) {
            String sub = decoded.subject();
            return (sub == null || sub.isBlank()) ? null : sub.trim();
        }
        if (JwtService.ADMIN_ROLE.equals(role)) {
            return adminSelectedWorkerPhone();
        }
        return null;
    }

    public String requireAshaPhone() {
        String phone = getAshaPhone();
        if (phone == null || phone.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Verified field-worker identity required");
        }
        return phone;
    }

    private String adminSelectedWorkerPhone() {
        ServletRequestAttributes attrs = (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
        if (attrs == null) return null;
        HttpServletRequest req = attrs.getRequest();
        String h = req.getHeader("X-ASHA-Phone");
        if (h == null || h.isBlank()) h = req.getHeader("X-ANM-Phone");
        return (h == null || h.isBlank()) ? null : h.trim();
    }
}
