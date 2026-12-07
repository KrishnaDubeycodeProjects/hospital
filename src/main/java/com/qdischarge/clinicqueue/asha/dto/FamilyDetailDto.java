package com.qdischarge.clinicqueue.asha.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * Full family folder detail — shown when a family folder is opened.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class FamilyDetailDto {
    private Integer id;
    /** Offline client UUID this family was created with (sync contract v2). */
    private String clientUuid;
    private String primaryPhone;
    private String headName;
    private String villageName;
    private String houseNumber;
    private String buildingName;
    private String wing;
    private String floor;
    private String flatUnitNumber;
    private String toiletType;
    private String waterSource;
    private Boolean bplCard;
    private String rationCardType;
    private String rationCardNumber;
    private Integer sequentialNumber;
    private Integer visitIntervalDays;
    private LocalDate nextVisitDate;
    private LocalDateTime lastVisitedAt;
    private LocalDateTime createdAt;
    private List<MemberDto> members;
}
