package com.qdischarge.clinicqueue.mbmc.security;

import java.util.EnumSet;
import java.util.Set;

import static com.qdischarge.clinicqueue.mbmc.security.MbmcPermission.*;

/**
 * MBMC municipal administrative roles and their server-side capability sets.
 * Role assignments are subject to MBMC approval; permissions are strictly enforced server-side.
 */
public enum MbmcRole {
    SYSTEM_ADMIN("Technical System Administrator", true, EnumSet.of(
            OVERVIEW_VIEW, ORG_VIEW, ORG_MANAGE, USER_VIEW, USER_MANAGE,
            ASHA_VIEW, AUDIT_VIEW, SETTINGS_VIEW, SETTINGS_MANAGE,
            REPORT_VIEW, VISIT_MONITOR_VIEW
    )),
    DEPT_ADMIN("Department Administrator (MHO Office)", true, EnumSet.allOf(MbmcPermission.class)),
    PROGRAMME_OFFICER("Programme Officer (MCH / Public Health)", true, EnumSet.of(
            OVERVIEW_VIEW, ORG_VIEW, ASHA_VIEW, HOUSEHOLD_VIEW, BENEFICIARY_VIEW,
            BENEFICIARY_SENSITIVE_UNMASK, ASSIGNMENT_VIEW, ASSIGNMENT_CREATE, ASSIGNMENT_VERIFY,
            VISIT_MONITOR_VIEW, PROGRAMME_MCH_VIEW, PROGRAMME_MCH_MANAGE,
            PROGRAMME_IMMUNIZATION_VIEW, PROGRAMME_NCD_VIEW, PROGRAMME_TB_VIEW,
            PROGRAMME_VECTOR_VIEW, PROGRAMME_OUTREACH_MANAGE,
            INCENTIVE_VIEW, INCENTIVE_VERIFY, INCENTIVE_APPROVE,
            INVENTORY_VIEW, REPORT_VIEW, REPORT_EXPORT,
            DOCUMENT_VIEW, DOCUMENT_MANAGE
    )),
    UHC_MEDICAL_OFFICER("UHC Medical Officer", false, EnumSet.of(
            OVERVIEW_VIEW, ORG_VIEW, ASHA_VIEW, ASHA_MANAGE, HOUSEHOLD_VIEW, HOUSEHOLD_MANAGE,
            BENEFICIARY_VIEW, BENEFICIARY_SENSITIVE_UNMASK,
            ASSIGNMENT_VIEW, ASSIGNMENT_CREATE, ASSIGNMENT_VERIFY, VISIT_MONITOR_VIEW,
            PROGRAMME_MCH_VIEW, PROGRAMME_MCH_MANAGE, PROGRAMME_IMMUNIZATION_VIEW,
            PROGRAMME_NCD_VIEW, PROGRAMME_TB_VIEW, PROGRAMME_VECTOR_VIEW, PROGRAMME_OUTREACH_MANAGE,
            INCENTIVE_VIEW, INCENTIVE_VERIFY, INCENTIVE_APPROVE,
            INVENTORY_VIEW, INVENTORY_MANAGE, REPORT_VIEW, REPORT_EXPORT,
            DOCUMENT_VIEW, DOCUMENT_MANAGE
    )),
    CHO_SUPERVISOR("CHO / Facility Supervisor", false, EnumSet.of(
            OVERVIEW_VIEW, ORG_VIEW, ASHA_VIEW, ASHA_MANAGE, HOUSEHOLD_VIEW, HOUSEHOLD_MANAGE,
            BENEFICIARY_VIEW, BENEFICIARY_SENSITIVE_UNMASK,
            ASSIGNMENT_VIEW, ASSIGNMENT_CREATE, ASSIGNMENT_VERIFY, VISIT_MONITOR_VIEW,
            PROGRAMME_MCH_VIEW, PROGRAMME_MCH_MANAGE, PROGRAMME_IMMUNIZATION_VIEW,
            PROGRAMME_NCD_VIEW, PROGRAMME_VECTOR_VIEW, PROGRAMME_OUTREACH_MANAGE,
            INCENTIVE_VIEW, INCENTIVE_VERIFY,
            INVENTORY_VIEW, INVENTORY_MANAGE, REPORT_VIEW, REPORT_EXPORT,
            DOCUMENT_VIEW, DOCUMENT_MANAGE
    )),
    ASHA_SUPERVISOR("ASHA Supervisor / Facilitator", false, EnumSet.of(
            OVERVIEW_VIEW, ORG_VIEW, ASHA_VIEW, HOUSEHOLD_VIEW, BENEFICIARY_VIEW,
            ASSIGNMENT_VIEW, ASSIGNMENT_CREATE, ASSIGNMENT_VERIFY, VISIT_MONITOR_VIEW,
            PROGRAMME_MCH_VIEW, PROGRAMME_IMMUNIZATION_VIEW, PROGRAMME_NCD_VIEW,
            PROGRAMME_VECTOR_VIEW, INCENTIVE_VIEW, INVENTORY_VIEW, REPORT_VIEW,
            DOCUMENT_VIEW
    )),
    ANM("Auxiliary Nurse Midwife (ANM)", false, EnumSet.of(
            OVERVIEW_VIEW, ASHA_VIEW, HOUSEHOLD_VIEW, BENEFICIARY_VIEW,
            BENEFICIARY_SENSITIVE_UNMASK, ASSIGNMENT_VIEW, VISIT_MONITOR_VIEW,
            PROGRAMME_MCH_VIEW, PROGRAMME_MCH_MANAGE, PROGRAMME_IMMUNIZATION_VIEW,
            PROGRAMME_NCD_VIEW, INVENTORY_VIEW, REPORT_VIEW,
            DOCUMENT_VIEW, DOCUMENT_MANAGE
    )),
    ACCOUNTS_OFFICER("Accounts / Incentive Reviewer", true, EnumSet.of(
            OVERVIEW_VIEW, INCENTIVE_VIEW, INCENTIVE_RATE_MANAGE,
            INCENTIVE_ACCOUNTS_APPROVE, REPORT_VIEW, REPORT_EXPORT
    )),
    AUDITOR("Auditor (Read-Only)", true, EnumSet.of(
            OVERVIEW_VIEW, ORG_VIEW, ASHA_VIEW, INCENTIVE_VIEW,
            INVENTORY_VIEW, REPORT_VIEW, AUDIT_VIEW, DOCUMENT_VIEW
    ));

    private final String displayName;
    private final boolean departmentWideByDefault;
    private final Set<MbmcPermission> permissions;

    MbmcRole(String displayName, boolean departmentWideByDefault, Set<MbmcPermission> permissions) {
        this.displayName = displayName;
        this.departmentWideByDefault = departmentWideByDefault;
        this.permissions = permissions;
    }

    public String getDisplayName() {
        return displayName;
    }

    public boolean isDepartmentWideByDefault() {
        return departmentWideByDefault;
    }

    public Set<MbmcPermission> getPermissions() {
        return permissions;
    }

    public boolean has(MbmcPermission permission) {
        return permissions.contains(permission);
    }

    public static MbmcRole parseOrNull(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return MbmcRole.valueOf(raw.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
