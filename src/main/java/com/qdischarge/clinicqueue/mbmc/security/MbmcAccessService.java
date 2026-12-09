package com.qdischarge.clinicqueue.mbmc.security;

import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Centralised RBAC + organisational scope enforcement for MBMC Admin Panel endpoints.
 * Never trusts client-supplied scope or role headers.
 */
@Service
@RequiredArgsConstructor
public class MbmcAccessService {

    private final CurrentUser currentUser;

    public record MbmcPrincipal(
            String actorId,
            MbmcRole mbmcRole,
            String rawJwtRole,
            Integer facilityId,
            Integer orgUnitId,
            String sectorPhone,
            boolean departmentWide
    ) {
        public boolean can(MbmcPermission p) {
            return mbmcRole != null && mbmcRole.has(p);
        }
    }

    public MbmcPrincipal requirePrincipal() {
        JwtService.DecodedToken token = currentUser.get();
        if (token == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        String role = token.role();
        if (JwtService.ADMIN_ROLE.equals(role)) {
            return new MbmcPrincipal(token.subject(), MbmcRole.DEPT_ADMIN, role, null, null, null, true);
        }
        if (JwtService.CHO_ROLE.equals(role)) {
            return new MbmcPrincipal(token.subject(), MbmcRole.CHO_SUPERVISOR, role,
                    token.facilityId(), token.orgUnitId(), currentUser.getChoPhone(), false);
        }
        if (JwtService.ANM_ROLE.equals(role)) {
            return new MbmcPrincipal(token.subject(), MbmcRole.ANM, role,
                    token.facilityId(), token.orgUnitId(), currentUser.getAshaPhone(), false);
        }
        if (JwtService.MBMC_STAFF_ROLE.equals(role)) {
            MbmcRole mbmcRole = MbmcRole.parseOrNull(token.mbmcRole());
            if (mbmcRole == null) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Unrecognized MBMC role");
            }
            boolean deptWide = mbmcRole.isDepartmentWideByDefault() && token.facilityId() == null;
            return new MbmcPrincipal(token.subject(), mbmcRole, role,
                    token.facilityId(), token.orgUnitId(), null, deptWide);
        }
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Role not permitted in MBMC Admin Panel");
    }

    public MbmcPrincipal require(MbmcPermission permission) {
        MbmcPrincipal p = requirePrincipal();
        if (!p.can(permission)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission: " + permission.name());
        }
        return p;
    }

    /**
     * Resolves the effective facility filter: if the caller is facility-scoped, any attempt
     * to request a different facility returns 403 Forbidden.
     */
    public Integer resolveFacilityScope(MbmcPrincipal p, Integer requestedFacilityId) {
        if (p.departmentWide()) {
            return requestedFacilityId;
        }
        if (p.facilityId() != null) {
            if (requestedFacilityId != null && !requestedFacilityId.equals(p.facilityId())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Facility outside authorised scope");
            }
            return p.facilityId();
        }
        return requestedFacilityId;
    }

    public static String maskPhone(String phone) {
        if (phone == null || phone.isBlank()) return "—";
        String digits = phone.replaceAll("[^0-9]", "");
        if (digits.length() < 4) return "****";
        return "******" + digits.substring(digits.length() - 4);
    }
}
