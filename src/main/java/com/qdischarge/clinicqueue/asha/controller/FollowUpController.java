package com.qdischarge.clinicqueue.asha.controller;

import com.qdischarge.clinicqueue.asha.dto.FollowUpTaskDto;
import com.qdischarge.clinicqueue.asha.service.ChoReferralService;
import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.security.JwtService;
import com.qdischarge.clinicqueue.asha.service.FollowUpService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/followups")
@RequiredArgsConstructor
@Slf4j
public class FollowUpController {

    private final FollowUpService followUpService;
    private final ChoReferralService choReferralService;
    private final CurrentUser currentUser;

    private void requireTaskAccess(Integer id) {
        JwtService.DecodedToken caller = currentUser.get();
        String role = caller != null ? caller.role() : null;
        if (JwtService.ADMIN_ROLE.equals(role)) return;
        String callerPhone = currentUser.requireAshaPhone();
        String owner = followUpService.getTaskOwnerPhone(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Follow-up task not found"));
        if (JwtService.CHO_ROLE.equals(role)) {
            if (choReferralService.isAshaInSector(callerPhone, owner)) return;
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Task outside CHO sector");
        }
        String c10 = ChoReferralService.lastTenDigits(callerPhone);
        String o10 = ChoReferralService.lastTenDigits(owner);
        if (c10.isEmpty() || !c10.equals(o10)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied to task");
        }
    }

    @GetMapping({"", "/"})
    public ResponseEntity<List<FollowUpTaskDto>> listFollowUps(@RequestParam(required = false) String status) {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(followUpService.listFollowUps(phone, status));
    }

    @GetMapping("/overdue")
    public ResponseEntity<List<FollowUpTaskDto>> listOverdue() {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(followUpService.listOverdue(phone));
    }

    @GetMapping("/today")
    public ResponseEntity<List<FollowUpTaskDto>> listToday() {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(followUpService.listToday(phone));
    }

    @PutMapping("/{id}/complete")
    public ResponseEntity<FollowUpTaskDto> completeFollowUp(@PathVariable Integer id, @RequestBody Map<String, String> body) {
        requireTaskAccess(id);
        String notes = body != null ? body.get("notes") : null;
        return ResponseEntity.ok(followUpService.completeFollowUp(id, notes));
    }

    @PutMapping("/{id}/cancel")
    public ResponseEntity<FollowUpTaskDto> cancelFollowUp(@PathVariable Integer id) {
        requireTaskAccess(id);
        return ResponseEntity.ok(followUpService.cancelFollowUp(id));
    }

    @PostMapping("/simulate-missed-referral")
    public ResponseEntity<Map<String, Object>> simulateMissedReferral(
            @RequestParam(defaultValue = "7") int daysOverdue,
            @RequestParam(defaultValue = "12") int houseNumber,
            @RequestParam(defaultValue = "High-Risk ANC Checkup") String referralReason) {
        String phone = currentUser.requireAshaPhone();
        return ResponseEntity.ok(followUpService.simulateMissedReferral(phone, daysOverdue, houseNumber, referralReason));
    }
}
