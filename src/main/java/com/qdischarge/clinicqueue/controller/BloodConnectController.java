package com.qdischarge.clinicqueue.controller;

import com.qdischarge.clinicqueue.security.CurrentUser;
import com.qdischarge.clinicqueue.service.BloodConnectService;
import com.qdischarge.clinicqueue.service.EkaCareBloodBankService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.Map;

@RestController
@RequestMapping("/api/blood-connect")
@RequiredArgsConstructor
public class BloodConnectController {

    private final BloodConnectService bloodConnectService;
    private final EkaCareBloodBankService ekaCareBloodBankService;
    private final CurrentUser currentUser;

    public record DonorRegistrationRequest(
            @NotBlank @Pattern(regexp = "^(AB|A|B|O)[+-]$") String bloodGroup,
            @NotNull @DecimalMin("-90.0") @DecimalMax("90.0") Double latitude,
            @NotNull @DecimalMin("-180.0") @DecimalMax("180.0") Double longitude,
            @AssertTrue boolean notificationConsent,
            @AssertTrue boolean locationConsent
    ) {}

    public record AvailabilityRequest(
            @NotBlank @Pattern(regexp = "^(AVAILABLE|UNAVAILABLE)$") String availabilityStatus
    ) {}

    public record BloodSearchRequest(
            @NotBlank @Pattern(regexp = "^(AB|A|B|O)[+-]$") String bloodGroup,
            @NotBlank @Size(max = 80) String bloodComponent,
            @NotNull @DecimalMin("-90.0") @DecimalMax("90.0") Double latitude,
            @NotNull @DecimalMin("-180.0") @DecimalMax("180.0") Double longitude,
            @NotNull @DecimalMin("1.0") @DecimalMax("100.0") Double radiusKm
    ) {}

    public record ContactRequest(
            @NotNull @Positive Long donorId,
            @NotBlank @Size(max = 80) String bloodComponent,
            boolean shareRequesterContact
    ) {}

    public record ContactDecision(
            @NotBlank @Pattern(regexp = "^(ACCEPTED|DECLINED)$") String status,
            boolean shareContact
    ) {}

    @GetMapping("/donor/me")
    public Map<String, Object> getMyDonorProfile() {
        return ok(bloodConnectService.findProfile(currentUser.requirePatientPhone()));
    }

    @PostMapping("/donor")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> registerAsDonor(@Valid @RequestBody DonorRegistrationRequest request) {
        return ok(bloodConnectService.register(
                currentUser.requirePatientPhone(),
                request.bloodGroup(),
                request.latitude(),
                request.longitude()
        ));
    }

    @PutMapping("/donor/me/availability")
    public Map<String, Object> updateAvailability(@Valid @RequestBody AvailabilityRequest request) {
        return ok(bloodConnectService.setAvailability(
                currentUser.requirePatientPhone(), request.availabilityStatus()));
    }

    @PostMapping("/donor/me/withdraw")
    public Map<String, Object> withdrawDonorRegistration() {
        boolean deleted = bloodConnectService.withdraw(currentUser.requirePatientPhone());
        return ok(Map.of("withdrawn", deleted));
    }

    @PostMapping("/search")
    public Map<String, Object> searchBlood(@Valid @RequestBody BloodSearchRequest request) {
        String requesterPhone = currentUser.requirePatientPhone();
        CompletableFuture<List<BloodConnectService.DonorMatch>> localDonorsFuture =
                CompletableFuture.supplyAsync(() -> bloodConnectService.findNearbyDonors(
                        requesterPhone, request.bloodGroup(), request.latitude(),
                        request.longitude(), request.radiusKm()));

        CompletableFuture<EkaCareBloodBankService.UhiSearchResult> uhiFuture =
                CompletableFuture.supplyAsync(() -> ekaCareBloodBankService.startLocationSearch(
                        request.bloodGroup(), request.bloodComponent(),
                        request.latitude(), request.longitude(), request.radiusKm()));

        // Both sources are queried concurrently; neither source is treated as the other's inventory.
        var localDonors = localDonorsFuture.join();
        var uhi = uhiFuture.join();

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("localDonors", localDonors);
        data.put("ekaCare", uhi);
        data.put("notice", "Local donors and UHI blood-bank inventory are separate sources. Confirm stock and compatibility with the blood bank before travelling.");
        return ok(data);
    }

    @GetMapping("/search/uhi/{requestId}")
    public Map<String, Object> refreshUhiSearch(@PathVariable @Size(max = 160) String requestId) {
        return ok(ekaCareBloodBankService.getSearchResults(requestId));
    }

    @PostMapping("/requests")
    public Map<String, Object> createContactRequest(@Valid @RequestBody ContactRequest request) {
        long id = bloodConnectService.createContactRequest(
                currentUser.requirePatientPhone(),
                request.donorId(),
                request.bloodComponent(),
                request.shareRequesterContact()
        );
        return ok(Map.of("requestId", id));
    }

    @GetMapping("/requests/incoming")
    public Map<String, Object> getIncomingRequests() {
        return ok(bloodConnectService.getIncomingRequests(currentUser.requirePatientPhone()));
    }

    @GetMapping("/requests/outgoing")
    public Map<String, Object> getOutgoingRequests() {
        return ok(bloodConnectService.getOutgoingRequests(currentUser.requirePatientPhone()));
    }

    @PutMapping("/requests/{requestId}")
    public Map<String, Object> respondToRequest(
            @PathVariable long requestId,
            @Valid @RequestBody ContactDecision decision) {
        bloodConnectService.respondToRequest(
                currentUser.requirePatientPhone(),
                requestId,
                decision.status(),
                decision.shareContact()
        );
        return ok(Map.of("updated", true));
    }

    private Map<String, Object> ok(Object data) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("data", data);
        return body;
    }
}
