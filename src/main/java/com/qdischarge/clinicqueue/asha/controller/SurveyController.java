package com.qdischarge.clinicqueue.asha.controller;

import com.qdischarge.clinicqueue.asha.dto.SurveyResponseDto;
import com.qdischarge.clinicqueue.asha.dto.SurveyTemplateDto;
import com.qdischarge.clinicqueue.asha.service.AshaWorkerService;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.asha.service.SurveyService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/surveys")
@RequiredArgsConstructor
@Slf4j
public class SurveyController {

    private final SurveyService surveyService;
    private final AshaWorkerService ashaWorkerService;
    private final ChoReferralService choReferralService;
    private final CurrentUser currentUser;

    @GetMapping("/categories")
    public ResponseEntity<List<Map<String, Object>>> listCategories() {
        return ResponseEntity.ok(surveyService.listCategories());
    }

    @GetMapping("/templates")
    public ResponseEntity<List<SurveyTemplateDto>> getTemplates(@RequestParam(required = false) String category) {
        return ResponseEntity.ok(surveyService.getTemplate(category));
    }

    @GetMapping("/templates/{id}")
    public ResponseEntity<SurveyTemplateDto> getTemplateById(@PathVariable Integer id) {
        return ResponseEntity.ok(surveyService.getTemplateById(id));
    }

    @PostMapping("/responses")
    public ResponseEntity<SurveyResponseDto> submitResponse(@RequestBody SurveyResponseDto body) {
        String phone = currentUser.requireAshaPhone();
        if (body.getFamilyUnitId() != null) {
            String owner = ashaWorkerService.getFamilyOwnerPhone(body.getFamilyUnitId())
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Family not found"));
            if (!ChoReferralService.lastTenDigits(phone).equals(ChoReferralService.lastTenDigits(owner))) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Family owned by another worker");
            }
        }
        body.setAshaWorkerPhone(phone);
        return ResponseEntity.status(HttpStatus.CREATED).body(surveyService.submitResponse(body));
    }

    @GetMapping("/responses")
    public ResponseEntity<List<SurveyResponseDto>> listResponses(
            @RequestParam(required = false) Integer familyUnitId,
            @RequestParam(required = false) Integer memberId,
            @RequestParam(required = false) String category) {
        JwtService.DecodedToken caller = currentUser.get();
        String role = caller != null ? caller.role() : null;
        if (JwtService.ADMIN_ROLE.equals(role)) {
            return ResponseEntity.ok(surveyService.listResponses(familyUnitId, memberId, category));
        }
        String phone = currentUser.requireAshaPhone();
        if (JwtService.CHO_ROLE.equals(role) || JwtService.ANM_ROLE.equals(role)) {
            List<SurveyResponseDto> all = surveyService.listResponses(familyUnitId, memberId, category);
            return ResponseEntity.ok(all.stream().filter(r -> canSupervisorRead(role, phone, r.getAshaWorkerPhone())).toList());
        }
        return ResponseEntity.ok(surveyService.listResponses(familyUnitId, memberId, category, ChoReferralService.lastTenDigits(phone)));
    }

    @GetMapping("/responses/{id}")
    public ResponseEntity<SurveyResponseDto> getResponse(@PathVariable Integer id) {
        SurveyResponseDto dto = surveyService.getResponse(id);
        JwtService.DecodedToken caller = currentUser.get();
        String role = caller != null ? caller.role() : null;
        if (!JwtService.ADMIN_ROLE.equals(role)) {
            String phone = currentUser.requireAshaPhone();
            String owner10 = ChoReferralService.lastTenDigits(dto.getAshaWorkerPhone());
            String caller10 = ChoReferralService.lastTenDigits(phone);
            boolean allowed = JwtService.CHO_ROLE.equals(role) || JwtService.ANM_ROLE.equals(role)
                    ? canSupervisorRead(role, phone, dto.getAshaWorkerPhone())
                    : !caller10.isEmpty() && caller10.equals(owner10);
            if (!allowed) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied to survey");
        }
        return ResponseEntity.ok(dto);
    }

    private boolean canSupervisorRead(String role, String callerPhone, String ownerPhone) {
        if (JwtService.CHO_ROLE.equals(role)) return choReferralService.isAshaInSector(callerPhone, ownerPhone);
        if (JwtService.ANM_ROLE.equals(role)) return choReferralService.isAshaAssignedToAnm(callerPhone, ownerPhone);
        return false;
    }
}
