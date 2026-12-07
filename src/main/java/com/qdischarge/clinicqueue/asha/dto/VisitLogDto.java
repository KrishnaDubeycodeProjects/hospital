package com.qdischarge.clinicqueue.asha.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class VisitLogDto {
    private Integer id;
    private String offlineId;
    private Integer familyUnitId;
    private Integer familyMemberId;
    private Integer broadcastId;
    private String buildingName;
    private String wing;
    private String floor;
    private String flatUnitNumber;
    private String startTime;
    private String endTime;
    private Integer durationMins;
    private String visitStatus;
    private String outcome;
    private String notes;
    private String visitDate;
}
